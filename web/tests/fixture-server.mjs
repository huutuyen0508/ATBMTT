import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, readFileSync, rmSync, rmdirSync } from "node:fs";
import { createServer } from "node:https";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const directory = mkdtempSync(join(tmpdir(), "atbmtt-web-"));
const keyPath = join(directory, "test.key");
const certPath = join(directory, "test.crt");
process.once("exit", () => {
  rmSync(keyPath, { force: true });
  rmSync(certPath, { force: true });
  rmdirSync(directory);
});
execFileSync(process.env.TEST_OPENSSL ?? "openssl", [
  "req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "1", "-subj", "/CN=localhost",
  "-addext", "subjectAltName=IP:127.0.0.1", "-keyout", keyPath, "-out", certPath,
], { stdio: "ignore" });

const expires = Math.floor(Date.now() / 1000) + 3600;
const makeFixtureToken = (role) => `eyJhbGciOiJIUzI1NiJ9.${Buffer.from(JSON.stringify({ role, exp: expires })).toString("base64url")}.test-signature`;
const teacher = makeFixtureToken("teacher");
const exams = [{ id: "ky-thi", title: "Kiểm tra giữa kỳ ATBMTT", duration_seconds: 2700 }, { id: "de-moi", title: "Đề thi chưa có phiên", duration_seconds: 600 }];
const submitted = {
  student_id: "student1", session_id: "s1", status: "submitted", score: 0, total_questions: 2,
  started_at: "2026-12-10T08:00:00Z", deadline_at: "2026-12-10T08:45:00Z", closed_at: "2026-12-10T08:30:00Z",
  anomaly_score: 1, warnings: [{ rule: "R03", reason: "Rời ứng dụng trong phiên thi", observed: 2, threshold: "≥ 2" }],
};
const live = {
  ...submitted, student_id: "student2", session_id: "s2", status: "active",
  score: null, closed_at: null, anomaly_score: 0, warnings: [],
};

const server = createServer({ key: readFileSync(keyPath), cert: readFileSync(certPath) }, async (req, res) => {
  const send = (status, body) => {
    res.writeHead(status, { "Content-Type": "application/json" });
    res.end(JSON.stringify(body));
  };
  const input = async () => {
    const fragments = [];
    for await (const fragment of req) fragments.push(fragment);
    return JSON.parse(Buffer.concat(fragments).toString("utf8"));
  };
  if (req.method === "POST" && req.url === "/api/v1/auth/login") {
    const { username, password } = await input();
    if (password !== "test-password") return send(401, { error: { code: "invalid_credentials" } });
    if (username === "student1") return send(200, { role: "student", access_token: makeFixtureToken("student") });
    if (username === "teacher") return send(200, { role: "teacher", access_token: teacher });
    return send(401, {});
  }
  if (req.headers.authorization !== "Bearer " + teacher) return send(401, {});
  if (req.method === "POST" && req.url === "/api/v1/exams") {
    const exam = await input();
    if (!exam.title || !exam.questions?.length || !Array.isArray(exam.student_ids)) return send(422, {});
    return send(201, { id: exam.id || "atbmtt-2026", title: exam.title,
      question_count: exam.questions.length, assigned_students: exam.student_ids });
  }
  if (req.url === "/api/v1/exams") return send(200, { exams });
  if (req.url === "/api/v1/students") return send(200, { students: ["student1", "student2"] });
  if (req.url === "/api/v1/exams/ky-thi/results") return send(200, { results: [submitted, live] });
  if (req.url === "/api/v1/exams/de-moi/results") return send(200, { results: [] });
  return send(404, {});
});
server.listen(0, "127.0.0.1");
await once(server, "listening");
const next = spawn(process.execPath, [fileURLToPath(new URL("../scripts/start.mjs", import.meta.url))], {
  stdio: "inherit",
  env: { ...process.env, API_BASE_URL: `https://127.0.0.1:${server.address().port}/api/v1`,
    NODE_EXTRA_CA_CERTS: certPath, NEXT_TELEMETRY_DISABLED: "1", HOSTNAME: "127.0.0.1", PORT: "3017" },
});
next.on("exit", (code) => process.exit(code ?? 0));
for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => next.kill(signal));
}
