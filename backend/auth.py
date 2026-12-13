import base64
import hashlib
import hmac
import json
import math
import os
import secrets
import threading
import time
from collections import deque
from datetime import UTC, datetime, timedelta
from functools import lru_cache
from pathlib import Path
from uuid import UUID, uuid4

import jwt
from cryptography.exceptions import InvalidSignature
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric.ed25519 import (
    Ed25519PrivateKey,
    Ed25519PublicKey,
)
from cryptography.hazmat.primitives.kdf.hkdf import HKDF

JWT_ISSUER = "atbmtt-api"
JWT_AUDIENCE = "atbmtt-client"
DEFAULT_ACCESS_TTL_SECONDS = 900  # 15 minutes
DEFAULT_REFRESH_TTL_SECONDS = 43_200  # 12 hours


def _strict_key_separation() -> bool:
    return os.environ.get("STRICT_KEY_SEPARATION", "0").strip() == "1"


def _hkdf_bytes(master: bytes, info: bytes, length: int = 32) -> bytes:
    return HKDF(algorithm=hashes.SHA256(), length=length, salt=None, info=info).derive(master)


def _master_fallback_bytes() -> bytes | None:
    if _strict_key_separation():
        return None
    raw = os.environ.get("JWT_SECRET", "")
    if not raw:
        return None
    encoded = raw.encode()
    if len(encoded) < 32:
        raise RuntimeError("JWT_SECRET must contain at least 32 bytes")
    return encoded


def _decode_pem_value(raw: str) -> bytes:
    cleaned = raw.strip()
    if cleaned.startswith("-----BEGIN"):
        return cleaned.replace("\\n", "\n").encode("utf-8")
    return base64.b64decode(cleaned)


def _read_pem_source(env_var: str, file_env_var: str) -> bytes | None:
    file_path = os.environ.get(file_env_var, "").strip()
    if file_path:
        return Path(file_path).read_bytes()
    value = os.environ.get(env_var, "").strip()
    if value:
        return _decode_pem_value(value)
    return None


@lru_cache(maxsize=8)
def _load_private_key(pem_bytes: bytes) -> Ed25519PrivateKey:
    loaded = serialization.load_pem_private_key(pem_bytes, password=None)
    if not isinstance(loaded, Ed25519PrivateKey):
        raise TypeError("JWT_PRIVATE_KEY must be an Ed25519 private key")
    return loaded


@lru_cache(maxsize=8)
def _load_public_key(pem_bytes: bytes) -> Ed25519PublicKey:
    loaded = serialization.load_pem_public_key(pem_bytes)
    if not isinstance(loaded, Ed25519PublicKey):
        raise TypeError("JWT_PUBLIC_KEY must be an Ed25519 public key")
    return loaded


@lru_cache(maxsize=8)
def _derived_private_key(master: bytes) -> Ed25519PrivateKey:
    return Ed25519PrivateKey.from_private_bytes(_hkdf_bytes(master, b"atbmtt:jwt:ed25519:v1", 32))


def jwt_private_key() -> Ed25519PrivateKey:
    pem = _read_pem_source("JWT_PRIVATE_KEY", "JWT_PRIVATE_KEY_FILE")
    if pem is not None:
        return _load_private_key(pem)
    master = _master_fallback_bytes()
    if master is not None:
        return _derived_private_key(master)
    raise RuntimeError("Configure dedicated JWT_PRIVATE_KEY (Ed25519 PEM/base64)")


def jwt_public_key() -> Ed25519PublicKey:
    pem = _read_pem_source("JWT_PUBLIC_KEY", "JWT_PUBLIC_KEY_FILE")
    if pem is not None:
        return _load_public_key(pem)
    return jwt_private_key().public_key()


def _separated_secret(env_var: str, hkdf_info: bytes) -> bytes:
    value = os.environ.get(env_var, "").encode()
    if value:
        if len(value) < 32:
            raise RuntimeError(f"{env_var} must contain at least 32 bytes")
        return value
    master = _master_fallback_bytes()
    if master is not None:
        return _hkdf_bytes(master, hkdf_info, 32)
    raise RuntimeError(f"{env_var} must be configured with at least 32 bytes")


def device_hmac_key() -> bytes:
    return _separated_secret("DEVICE_HMAC_SECRET", b"atbmtt:device:hmac:v1")


def audit_hmac_key() -> bytes:
    return _separated_secret("AUDIT_HMAC_SECRET", b"atbmtt:audit:hmac:v1")


def access_token_ttl() -> int:
    raw = os.environ.get("ACCESS_TOKEN_TTL_SECONDS", "").strip()
    if not raw:
        return DEFAULT_ACCESS_TTL_SECONDS
    value = int(raw)
    if not 60 <= value <= 7200:
        raise RuntimeError("ACCESS_TOKEN_TTL_SECONDS must be between 60 and 7200")
    return value


def refresh_token_ttl() -> int:
    raw = os.environ.get("REFRESH_TOKEN_TTL_SECONDS", "").strip()
    if not raw:
        return DEFAULT_REFRESH_TTL_SECONDS
    value = int(raw)
    if not 300 <= value <= 86_400:
        raise RuntimeError("REFRESH_TOKEN_TTL_SECONDS must be between 300 and 86400")
    return value


def validate_password_strength(password: str) -> str | None:
    if not 10 <= len(password) <= 256:
        return "Password must be between 10 and 256 characters."
    if not any(ch.isalpha() for ch in password) or not any(ch.isdigit() for ch in password):
        return "Password must contain at least one letter and one digit."
    return None


def password_hash(password: str, salt: bytes | None = None) -> str:
    salt = salt if salt is not None else secrets.token_bytes(16)
    digest = hashlib.scrypt(password.encode(), salt=salt, n=2**14, r=8, p=1)
    return f"{salt.hex()}:{digest.hex()}"


def verify_password(password: str, encoded: str) -> bool:
    return hmac.compare_digest(password_hash(password, bytes.fromhex(encoded.split(":")[0])), encoded)


def make_token(
    account_id: str,
    role: str,
    *,
    token_version: int = 1,
    family_id: UUID | str | None = None,
    device_key_hash: str | None = None,
    ttl_seconds: int | None = None,
) -> tuple[str, UUID, int]:
    now = datetime.now(UTC)
    ttl = ttl_seconds if ttl_seconds is not None else access_token_ttl()
    jti = uuid4()
    fam = str(family_id) if family_id is not None else str(uuid4())
    payload: dict = {
        "sub": account_id,
        "role": role,
        "ver": token_version,
        "fam": fam,
        "jti": str(jti),
        "iss": JWT_ISSUER,
        "aud": JWT_AUDIENCE,
        "iat": now,
        "nbf": now,
        "exp": now + timedelta(seconds=ttl),
    }
    if device_key_hash is not None:
        payload["dvk"] = device_key_hash
    token = jwt.encode(payload, jwt_private_key(), algorithm="EdDSA")
    return token, jti, ttl


def decode_token(token: str) -> dict:
    return jwt.decode(
        token,
        jwt_public_key(),
        algorithms=["EdDSA"],
        issuer=JWT_ISSUER,
        audience=JWT_AUDIENCE,
        options={"require": ["exp", "iat", "nbf", "iss", "aud", "sub", "role", "jti", "ver", "fam"]},
    )


def generate_refresh_token() -> str:
    return secrets.token_urlsafe(32)


def hash_refresh_token(raw_token: str) -> str:
    return hashlib.sha256(raw_token.encode()).hexdigest()


def device_key(device_id: str) -> str:
    return hmac.digest(device_hmac_key(), b"exam-device:" + device_id.encode(), "sha256").hex()


def answers_digest(selected_answers: dict[str, str]) -> str:
    canonical = json.dumps(sorted(selected_answers.items()), separators=(",", ":"), ensure_ascii=False)
    return hashlib.sha256(canonical.encode()).hexdigest()


def _receipt_signing_bytes(receipt: dict) -> bytes:
    canonical = json.dumps(receipt, sort_keys=True, separators=(",", ":"), ensure_ascii=False)
    return b"atbmtt-score-receipt-v1|" + canonical.encode()


def sign_score_receipt(receipt: dict) -> str:
    signature = jwt_private_key().sign(_receipt_signing_bytes(receipt))
    return base64.urlsafe_b64encode(signature).rstrip(b"=").decode("ascii")


def verify_score_receipt(receipt: dict, signature: str) -> bool:
    try:
        padding = "=" * (-len(signature) % 4)
        raw_sig = base64.urlsafe_b64decode(signature + padding)
        jwt_public_key().verify(raw_sig, _receipt_signing_bytes(receipt))
    except (InvalidSignature, ValueError, TypeError):
        return False
    return True


def check_login_rate_limit(db, client_ip: str, username: str) -> int | None:
    """Enforce 3-tier PostgreSQL login rate limits: (ip,user), ip-only, and user-only."""
    tiers = (
        (
            """SELECT count(*) AS failures,
                      EXTRACT(EPOCH FROM (clock_timestamp() - min(occurred_at))) AS oldest_age
               FROM login_attempts
               WHERE client_ip = %s AND username = %s
                 AND occurred_at > clock_timestamp() - make_interval(secs => %s)""",
            (client_ip, username, 60),
            10,
            60,
        ),
        (
            """SELECT count(*) AS failures,
                      EXTRACT(EPOCH FROM (clock_timestamp() - min(occurred_at))) AS oldest_age
               FROM login_attempts
               WHERE client_ip = %s
                 AND occurred_at > clock_timestamp() - make_interval(secs => %s)""",
            (client_ip, 60),
            30,
            60,
        ),
        (
            """SELECT count(*) AS failures,
                      EXTRACT(EPOCH FROM (clock_timestamp() - min(occurred_at))) AS oldest_age
               FROM login_attempts
               WHERE username = %s
                 AND occurred_at > clock_timestamp() - make_interval(secs => %s)""",
            (username, 300),
            20,
            300,
        ),
    )
    max_retry: int | None = None
    for query, params, limit, window in tiers:
        row = db.execute(query, params).fetchone()
        if row and row["failures"] >= limit and row["oldest_age"] is not None:
            retry = max(1, math.ceil(window - float(row["oldest_age"])))
            max_retry = retry if max_retry is None else max(max_retry, retry)
    return max_retry


def record_login_failure(db, client_ip: str, username: str) -> None:
    db.execute(
        "INSERT INTO login_attempts (client_ip, username, occurred_at) VALUES (%s, %s, clock_timestamp())",
        (client_ip, username),
    )


def clear_login_failures(db, client_ip: str, username: str) -> None:
    db.execute(
        "DELETE FROM login_attempts WHERE client_ip = %s AND username = %s",
        (client_ip, username),
    )


class LoginRateLimiter:
    """In-memory sliding-window helper retained for deterministic unit tests."""

    def __init__(self, max_failures=10, window_seconds=60, clock=time.monotonic):
        self.max_failures = max_failures
        self.window_seconds = window_seconds
        self._clock = clock
        self._failures: dict[tuple[str, str], deque[float]] = {}
        self._lock = threading.Lock()

    def _prune(self, bucket: deque[float], now: float) -> None:
        cutoff = now - self.window_seconds
        while bucket and bucket[0] <= cutoff:
            bucket.popleft()

    def retry_after(self, client_ip: str, username: str) -> int | None:
        key = (client_ip, username)
        with self._lock:
            bucket = self._failures.get(key)
            if not bucket:
                return None
            now = self._clock()
            self._prune(bucket, now)
            if not bucket:
                del self._failures[key]
                return None
            if len(bucket) >= self.max_failures:
                remaining = self.window_seconds - (now - bucket[0])
                return max(1, math.ceil(remaining))
            return None

    def record_failure(self, client_ip: str, username: str) -> None:
        key = (client_ip, username)
        with self._lock:
            now = self._clock()
            bucket = self._failures.setdefault(key, deque())
            self._prune(bucket, now)
            bucket.append(now)

    def reset(self, client_ip: str, username: str) -> None:
        with self._lock:
            self._failures.pop((client_ip, username), None)

    def clear(self) -> None:
        with self._lock:
            self._failures.clear()
