"""Generate Ed25519 JWT keys, separated HMAC secrets, and least-privilege DB password."""

import base64
import secrets

from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey


def generate_key_material() -> dict[str, str]:
    private_key = Ed25519PrivateKey.generate()
    private_pem = private_key.private_bytes(
        encoding=serialization.Encoding.PEM,
        format=serialization.PrivateFormat.PKCS8,
        encryption_algorithm=serialization.NoEncryption(),
    )
    public_pem = private_key.public_key().public_bytes(
        encoding=serialization.Encoding.PEM,
        format=serialization.PublicFormat.SubjectPublicKeyInfo,
    )
    return {
        "JWT_PRIVATE_KEY": base64.b64encode(private_pem).decode("ascii"),
        "JWT_PUBLIC_KEY": base64.b64encode(public_pem).decode("ascii"),
        "DEVICE_HMAC_SECRET": secrets.token_hex(32),
        "AUDIT_HMAC_SECRET": secrets.token_hex(32),
        "POSTGRES_APP_PASSWORD": secrets.token_hex(24),
    }


if __name__ == "__main__":
    for key, value in generate_key_material().items():
        print(f"{key}={value}")
