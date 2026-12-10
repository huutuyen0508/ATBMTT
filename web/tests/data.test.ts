import assert from "node:assert/strict";
import test from "node:test";
import { parseQuestions } from "../lib/questions.ts";
import { buildResultsCsv, filterResults, type Attempt } from "../lib/results.ts";

test("reads Excel BOM, quoted Vietnamese fields, and 1-based CSV answers", () => {
  const csv = '\uFEFFquestion,choice_a,choice_b,correct\r\n"Hỏi, thử","Đáp án A",Đáp án B,2';
  assert.deepEqual(parseQuestions(csv, "csv"), [
    { text: "Hỏi, thử", choices: ["Đáp án A", "Đáp án B"], correct_index: 1 },
  ]);
  assert.throws(() => parseQuestions("question,choice_a,choice_b,correct\nQ,A,B,F", "csv"), /Dòng 2/);
});

test("validates JSON answers before preview", () => {
  assert.throws(() => parseQuestions('[{"text":"Hỏi","choices":["A","B"],"correct_index":true}]', "json"), /Câu 1/);
  assert.equal(parseQuestions('{"questions":[{"text":"Hỏi","choices":["A","B"],"correct_index":0}]}', "json").length, 1);
});

test("CSV includes filtered attempts and preserves zero distinct from null", () => {
  const first: Attempt = {
    student_id: "sv1", session_id: "s1", status: "submitted", score: 0, total_questions: 2,
    started_at: "2026-12-10T08:00:00Z", deadline_at: "2026-12-10T08:05:00Z", closed_at: "2026-12-10T08:04:00Z",
    anomaly_score: 1, warnings: [{ rule: "R03", reason: "Rời app", observed: 2, threshold: "≥ 2" }],
  };
  const live: Attempt = { ...first, student_id: "sv2", score: null, closed_at: null, status: "active", warnings: [], anomaly_score: 0 };
  const filtered = buildResultsCsv(filterResults([first, live], "flagged"));
  assert.ok(filtered.startsWith("\uFEFF"));
  assert.match(filtered, /sv1,s1,Đã nộp,0\/2,10\/12\/2026 15:00:00/);
  assert.doesNotMatch(filtered, /sv2/);
  assert.match(buildResultsCsv([live]), /sv2,s1,Đang thi,—/);
});
