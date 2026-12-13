import json
from unittest.mock import MagicMock

from backend.integrity import session_hash, verify_play_integrity


def test_pluggable_play_integrity_modes(monkeypatch):
    monkeypatch.setenv("PLAY_INTEGRITY_MODE", "disabled")
    assert verify_play_integrity(None)["verified"] is True

    monkeypatch.setenv("PLAY_INTEGRITY_MODE", "mock")
    assert verify_play_integrity(None)["verified"] is False
    assert verify_play_integrity("mock-compromised")["verified"] is False
    assert verify_play_integrity("mock-valid")["verified"] is True

    monkeypatch.setenv("PLAY_INTEGRITY_MODE", "google")
    monkeypatch.delenv("GOOGLE_PLAY_INTEGRITY_ACCESS_TOKEN", raising=False)
    res = verify_play_integrity("some-token")
    assert res["verified"] is False
    assert res["verdict"] == "MISCONFIGURED_CREDENTIALS"


def test_google_session_integrity(monkeypatch):
    monkeypatch.setenv("PLAY_INTEGRITY_MODE", "google")
    monkeypatch.setenv("GOOGLE_PLAY_INTEGRITY_ACCESS_TOKEN", "test")
    monkeypatch.delenv("ANDROID_PACKAGE_NAME", raising=False)
    connection = MagicMock()
    monkeypatch.setattr("backend.integrity.http.client.HTTPSConnection", lambda *a, **kw: connection)
    response = connection.getresponse.return_value
    response.status = 200
    digest = session_hash("exam", "device", "v1")
    assert digest == "17b3893723e215ca51d671e992bdb8caf89f559d1855770beb091a80b453eae5"
    response.read.return_value = json.dumps({"tokenPayloadExternal": {
        "requestDetails": {"requestPackageName": "vn.atbmtt.atbmtt_mobile", "requestHash": digest},
        "appIntegrity": {"appRecognitionVerdict": "PLAY_RECOGNIZED"},
        "deviceIntegrity": {"deviceRecognitionVerdict": ["MEETS_DEVICE_INTEGRITY"]},
    }}).encode()
    assert verify_play_integrity("token", expected_hash=digest)["verified"]
    assert not verify_play_integrity("token", expected_hash=session_hash("other", "device", "v1"))["verified"]
