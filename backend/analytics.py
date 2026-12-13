"""Advisory statistical signals for M7 (answer similarity) and M8 (z-score, entropy)."""

import math
from collections import Counter, defaultdict
from itertools import combinations


def shannon_entropy(values: list[int]) -> float:
    total = len(values)
    if total == 0:
        return 0.0
    counts = Counter(values)
    entropy = 0.0
    for count in counts.values():
        p = count / total
        entropy -= p * math.log2(p)
    return round(entropy, 4)


def compute_exam_analytics(db, exam_id: str) -> dict:
    sessions = db.execute(
        """SELECT id, student_id, status, questions
           FROM sessions
           WHERE exam_id = %s
           ORDER BY started_at ASC, id ASC""",
        (exam_id,),
    ).fetchall()
    if not sessions:
        return {
            "exam_id": exam_id,
            "session_count": 0,
            "similar_pairs": [],
            "question_timing_zscores": [],
            "session_entropy": [],
            "note": "Advisory M7-M8 statistical signals only; never modifies scores or R01-R04 warnings.",
        }

    session_ids = [row["id"] for row in sessions]
    answer_rows = db.execute(
        """SELECT session_id, question_id, choice_id, first_elapsed_ms
           FROM answers
           WHERE session_id = ANY(%s)""",
        (session_ids,),
    ).fetchall()

    answers_by_session: dict = defaultdict(dict)
    timings_by_question: dict[str, list[tuple[str, str, int]]] = defaultdict(list)
    session_student = {row["id"]: row["student_id"] for row in sessions}

    for row in answer_rows:
        sid = row["session_id"]
        answers_by_session[sid][row["question_id"]] = row["choice_id"]
        if row["first_elapsed_ms"] is not None:
            timings_by_question[row["question_id"]].append(
                (str(sid), session_student[sid], int(row["first_elapsed_ms"]))
            )

    # M7: Cross-session answer similarity aligned by question_id (independent of shuffling).
    similar_pairs = []
    for s1, s2 in combinations(sessions, 2):
        if s1["student_id"] == s2["student_id"]:
            continue
        a1 = answers_by_session.get(s1["id"], {})
        a2 = answers_by_session.get(s2["id"], {})
        shared = set(a1).intersection(a2)
        if len(shared) < 5:
            continue
        matches = sum(1 for qid in shared if a1[qid] == a2[qid])
        ratio = round(matches / len(shared), 4)
        if ratio >= 0.85:
            similar_pairs.append({
                "session_a": str(s1["id"]),
                "student_a": s1["student_id"],
                "session_b": str(s2["id"]),
                "student_b": s2["student_id"],
                "shared_questions": len(shared),
                "matching_choices": matches,
                "similarity_ratio": ratio,
            })
    similar_pairs.sort(key=lambda item: item["similarity_ratio"], reverse=True)

    # M8: Per-question first-answer timing z-score (requires >= 3 observations with non-zero variance).
    timing_zscores = []
    for question_id, entries in sorted(timings_by_question.items()):
        if len(entries) < 3:
            continue
        values = [ms for _, _, ms in entries]
        mean = sum(values) / len(values)
        variance = sum((ms - mean) ** 2 for ms in values) / len(values)
        std = math.sqrt(variance)
        if std == 0:
            continue
        outliers = []
        for sid, student_id, ms in entries:
            z = round((ms - mean) / std, 3)
            if z <= -1.5:
                outliers.append({
                    "session_id": sid,
                    "student_id": student_id,
                    "elapsed_ms": ms,
                    "z_score": z,
                })
        if outliers:
            timing_zscores.append({
                "question_id": question_id,
                "sample_size": len(entries),
                "mean_ms": round(mean, 1),
                "std_ms": round(std, 1),
                "fast_outliers": outliers,
            })

    # M8: Choice position Shannon entropy per session (detects repetitive single-position guessing).
    session_entropy = []
    for row in sessions:
        ans = answers_by_session.get(row["id"], {})
        positions = []
        for q in row["questions"]:
            chosen = ans.get(q["id"])
            if chosen is None:
                continue
            for idx, choice in enumerate(q["choices"]):
                if choice["id"] == chosen:
                    positions.append(idx)
                    break
        session_entropy.append({
            "session_id": str(row["id"]),
            "student_id": row["student_id"],
            "answered_count": len(positions),
            "position_entropy_bits": shannon_entropy(positions),
        })

    return {
        "exam_id": exam_id,
        "session_count": len(sessions),
        "similar_pairs": similar_pairs,
        "question_timing_zscores": timing_zscores,
        "session_entropy": session_entropy,
        "note": "Advisory M7-M8 statistical signals only; never modifies scores or R01-R04 warnings.",
    }
