"""Extract SHA-256 certificate pins (leaf DER and SPKI) for Android API_CERT_PINS."""

import base64
import hashlib
import socket
import ssl
import sys
from pathlib import Path

from cryptography import x509
from cryptography.hazmat.primitives import serialization


def pin_from_der(der_bytes: bytes) -> dict[str, str]:
    cert = x509.load_der_x509_certificate(der_bytes)
    spki_der = cert.public_key().public_bytes(
        encoding=serialization.Encoding.DER,
        format=serialization.PublicFormat.SubjectPublicKeyInfo,
    )
    return {
        "cert_sha256_b64": "sha256/" + base64.b64encode(hashlib.sha256(der_bytes).digest()).decode("ascii"),
        "spki_sha256_b64": "sha256/" + base64.b64encode(hashlib.sha256(spki_der).digest()).decode("ascii"),
        "subject": cert.subject.rfc4514_string(),
    }


def pin_from_pem_file(path: Path) -> dict[str, str]:
    cert = x509.load_pem_x509_certificate(path.read_bytes())
    return pin_from_der(cert.public_bytes(serialization.Encoding.DER))


def pin_from_https_host(host: str, port: int = 8443, ca_file: str | None = None) -> dict[str, str]:
    ctx = ssl.create_default_context(cafile=ca_file)
    with socket.create_connection((host, port), timeout=5) as sock, ctx.wrap_socket(sock, server_hostname=host) as tls:
        der = tls.getpeercert(binary_form=True)
    if not der:
        raise RuntimeError("No peer certificate received from server")
    return pin_from_der(der)


if __name__ == "__main__":
    target = sys.argv[1] if len(sys.argv) > 1 else "localhost:8443"
    ca = sys.argv[2] if len(sys.argv) > 2 else "./demo-root.crt"
    target_path = Path(target)
    if target_path.exists():
        info = pin_from_pem_file(target_path)
    else:
        host, _, raw_port = target.partition(":")
        info = pin_from_https_host(host, int(raw_port or "8443"), ca if Path(ca).exists() else None)
    for k, v in info.items():
        print(f"{k}={v}")
