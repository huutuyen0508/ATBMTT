import hashlib
import hmac
import os
import secrets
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
