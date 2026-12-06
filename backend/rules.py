def warnings_for(fastest_ms, changes, backgrounds, root_signal):
    checks = [
        ("R01", "First saved answer was unusually fast", fastest_ms, "< 2000 ms", fastest_ms is not None and fastest_ms < 2000),
        ("R02", "Many saved answer changes", changes, "> 5", changes > 5),
        ("R03", "Exam app moved into the background", backgrounds, ">= 2", backgrounds >= 2),
        ("R04", "Android reported a root signal", root_signal, "1 signal", root_signal is not None),
    ]
    return [
        {"rule": rule, "reason": reason, "observed": observed, "threshold": threshold}
        for rule, reason, observed, threshold, triggered in checks if triggered
    ]
