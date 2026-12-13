"""Pluggable Android Play Integrity verifier (M6: disabled | mock | google)."""

import hashlib
import http.client
import json
import os
import re
import ssl

DEFAULT_PACKAGE_NAME = "vn.atbmtt.atbmtt_mobile"
PACKAGE_PATTERN = re.compile(r"^[A-Za-z0-9._-]+$")


def integrity_mode() -> str:
    mode = os.environ.get("PLAY_INTEGRITY_MODE", "disabled").strip().lower()
    if mode not in ("disabled", "mock", "google"):
        raise RuntimeError("PLAY_INTEGRITY_MODE must be one of: disabled, mock, google")
    return mode


def session_hash(exam_id: str, device_id: str, version: str) -> str:
    data = json.dumps([exam_id, device_id, version], ensure_ascii=False, separators=(",", ":"))
    return hashlib.sha256(data.encode()).hexdigest()


def verify_play_integrity(
    integrity_token: str | None,
    *,
    expected_package: str | None = None,
    expected_hash: str | None = None,
) -> dict:
    mode = integrity_mode()
    package_name = expected_package or os.environ.get("ANDROID_PACKAGE_NAME", DEFAULT_PACKAGE_NAME)
    if not PACKAGE_PATTERN.match(package_name):
        raise ValueError("Invalid Android package name")

    if mode == "disabled":
        return {"verified": True, "mode": "disabled", "verdict": "SKIPPED"}

    if not integrity_token or not integrity_token.strip():
        return {"verified": False, "mode": mode, "verdict": "MISSING_TOKEN"}

    token = integrity_token.strip()
    if mode == "mock":
        if token == "mock-valid" or token.startswith("mock-valid:"):
            return {"verified": True, "mode": "mock", "verdict": "MEETS_DEVICE_INTEGRITY"}
        if token == "mock-compromised" or token.startswith("mock-compromised:"):
            return {"verified": False, "mode": "mock", "verdict": "COMPROMISED_DEVICE"}
        return {"verified": False, "mode": "mock", "verdict": "INVALID_MOCK_TOKEN"}

    access_token = os.environ.get("GOOGLE_PLAY_INTEGRITY_ACCESS_TOKEN", "").strip()
    if not access_token:
        return {"verified": False, "mode": "google", "verdict": "MISCONFIGURED_CREDENTIALS"}

    body = json.dumps({"integrityToken": token}).encode()
    headers = {
        "Authorization": f"Bearer {access_token}",
        "Content-Type": "application/json",
        "Accept": "application/json",
    }
    conn = http.client.HTTPSConnection(
        "playintegrity.googleapis.com",
        timeout=5,
        context=ssl.create_default_context(),
    )
    try:
        conn.request("POST", f"/v1/{package_name}:decodeIntegrityToken", body=body, headers=headers)
        response = conn.getresponse()
        raw = response.read()
        if response.status != 200:
            return {"verified": False, "mode": "google", "verdict": f"UPSTREAM_HTTP_{response.status}"}
        payload = json.loads(raw.decode())
    except (OSError, http.client.HTTPException, json.JSONDecodeError):
        return {"verified": False, "mode": "google", "verdict": "UPSTREAM_ERROR"}
    finally:
        conn.close()

    details = payload.get("tokenPayloadExternal", {})
    app_verdict = details.get("appIntegrity", {}).get("appRecognitionVerdict")
    device_verdicts = details.get("deviceIntegrity", {}).get("deviceRecognitionVerdict", [])
    req_package = details.get("requestDetails", {}).get("requestPackageName")
    ok = (
        req_package == package_name
        and bool(expected_hash)
        and details.get("requestDetails", {}).get("requestHash") == expected_hash
        and app_verdict == "PLAY_RECOGNIZED"
        and "MEETS_DEVICE_INTEGRITY" in device_verdicts
    )
    return {
        "verified": ok,
        "mode": "google",
        "verdict": "MEETS_DEVICE_INTEGRITY" if ok else f"REJECTED:{app_verdict}",
    }
