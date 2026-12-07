from backend.auth import LoginRateLimiter
from backend.rules import warnings_for


def test_warning_boundaries_and_single_point_per_rule():
    assert warnings_for(2000, 5, 1, None) == []
    warnings = warnings_for(1999, 6, 2, "su")
    assert [item["rule"] for item in warnings] == ["R01", "R02", "R03", "R04"]
    assert [item["observed"] for item in warnings] == [1999, 6, 2, "su"]


def test_login_rate_limiter_enforces_10_failures_per_60s_per_ip_and_user():
    now = [100.0]
    limiter = LoginRateLimiter(max_failures=10, window_seconds=60, clock=lambda: now[0])

    for _ in range(9):
        limiter.record_failure("10.0.0.1", "student1")
        assert limiter.retry_after("10.0.0.1", "student1") is None

    limiter.record_failure("10.0.0.1", "student1")
    assert limiter.retry_after("10.0.0.1", "student1") == 60
    # Different IP or username is isolated.
    assert limiter.retry_after("10.0.0.2", "student1") is None
    assert limiter.retry_after("10.0.0.1", "student2") is None

    # After sliding window expires, requests are allowed again.
    now[0] += 61.0
    assert limiter.retry_after("10.0.0.1", "student1") is None

    # Successful login clears recorded failures.
    for _ in range(10):
        limiter.record_failure("10.0.0.1", "student1")
    assert limiter.retry_after("10.0.0.1", "student1") == 60
    limiter.reset("10.0.0.1", "student1")
    assert limiter.retry_after("10.0.0.1", "student1") is None
