from backend.rules import warnings_for


def test_warning_boundaries_and_single_point_per_rule():
    assert warnings_for(2000, 5, 1, None) == []
    warnings = warnings_for(1999, 6, 2, "su")
    assert [item["rule"] for item in warnings] == ["R01", "R02", "R03", "R04"]
    assert [item["observed"] for item in warnings] == [1999, 6, 2, "su"]
