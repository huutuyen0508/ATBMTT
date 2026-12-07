import hashlib
import hmac
import math
import os
import secrets
import threading
import time
from collections import deque
from datetime import UTC, datetime, timedelta

import jwt


def signing_key():
    value = os.environ["JWT_SECRET"].encode()
    if len(value) < 32:
        raise RuntimeError("JWT_SECRET must contain at least 32 bytes")
    return value


def password_hash(password, salt=None):
    salt = salt if salt is not None else secrets.token_bytes(16)
    digest = hashlib.scrypt(password.encode(), salt=salt, n=2**14, r=8, p=1)
    return f"{salt.hex()}:{digest.hex()}"


def verify_password(password, encoded):
    return hmac.compare_digest(password_hash(password, bytes.fromhex(encoded.split(":")[0])), encoded)


def make_token(account_id, role):
    return jwt.encode(
        {"sub": account_id, "role": role, "exp": datetime.now(UTC) + timedelta(hours=2)},
        signing_key(), algorithm="HS256",
    )


def decode_token(token):
    return jwt.decode(token, signing_key(), algorithms=["HS256"], options={"require": ["exp", "sub", "role"]})


def device_key(device_id):
    return hmac.digest(signing_key(), b"exam-device:" + device_id.encode(), "sha256").hex()


class LoginRateLimiter:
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
