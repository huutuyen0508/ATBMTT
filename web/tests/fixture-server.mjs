import { execFileSync, spawn } from "node:child_process";
import { generateKeyPairSync, sign } from "node:crypto";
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

const { privateKey, publicKey } = generateKeyPairSync("ed25519");
const publicKeyBase64 = Buffer.from(
  publicKey.export({ type: "spki", format: "pem" }).toString(),
  "utf8",
).toString("base64");

function makeEdDsaToken(role) {
  const now = Math.floor(Date.now() / 1000);
  const header = Buffer.from(JSON.stringify({ alg: "EdDSA", typ: "JWT" })).toString("base64url");
  const payload = Buffer.from(JSON.stringify({
    sub: role === "teacher" ? "teacher" : "student1",
    role,
    ver: 1,
    fam: "00000000-0000-4000-8000-000000000001",
    jti: "00000000-0000-4000-8000-000000000002",
    iss: "atbmtt-api",
    aud: "atbmtt-client",
    iat: now,
    nbf: now,
    exp: now + 900,
  })).toString("base64url");
  const sig = sign(null, Buffer.from(`${header}.${payload}`, "utf8"), privateKey).toString("base64url");
  return `${header}.${payload}.${sig}`;
}

let activeTeacherToken = makeEdDsaToken("teacher");
let activeRefreshToken = "refresh-token-fixture-0000000001";
let loggedOut = false;

const exams = [
  { id: "ky-thi", title: "Kiểm tra giữa kỳ ATBMTT", duration_seconds: 2700, max_attempts: 1, status: "published", question_count: 2, session_count: 2, assigned_count: 2 },
  { id: "de-moi", title: "Đề thi chưa có phiên", duration_seconds: 600, max_attempts: 1, status: "draft", question_count: 2, session_count: 0, assigned_count: 1 },
];
const examAssignments = { "ky-thi": ["student1", "student2"], "de-moi": ["student1"] };
const examQuestions = {
  "ky-thi": [
    { id: "q1", text: "HTTPS bảo vệ yếu tố nào?", choices: ["Bí mật và toàn vẹn", "Tốc độ CPU"], correct_index: 0 },
    { id: "q2", text: "Ed25519 dùng để làm gì?", choices: ["Nén ảnh", "Ký số JWT và biên lai điểm"], correct_index: 1 },
  ],
  "de-moi": [
    { id: "q1", text: "HTTPS bảo vệ yếu tố nào?", choices: ["Bí mật và toàn vẹn", "Tốc độ CPU"], correct_index: 0 },
    { id: "q2", text: "Ed25519 dùng để làm gì?", choices: ["Nén ảnh", "Ký số JWT và biên lai điểm"], correct_index: 1 },
  ],
};
const studentAccounts = [
  { id: "student1", is_active: true, session_count: 1 },
  { id: "student2", is_active: true, session_count: 1 },
];
const submitted = {
  student_id: "student1", session_id: "s1", attempt_number: 1, status: "submitted", score: 0, total_questions: 2,
  started_at: "2026-12-10T08:00:00Z", deadline_at: "2026-12-10T08:45:00Z", closed_at: "2026-12-10T08:30:00Z",
  privacy_notice_accepted_at: "2026-12-10T08:00:00Z",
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
    return fragments.length ? JSON.parse(Buffer.concat(fragments).toString("utf8")) : {};
  };
  if (req.method === "POST" && req.url === "/api/v1/auth/login") {
    const { username, password } = await input();
    if (password !== "test-password") return send(401, { error: { code: "invalid_credentials" } });
    if (username === "student1") {
      return send(200, { role: "student", access_token: makeEdDsaToken("student"), refresh_token: "student-refresh-0001", expires_in: 900 });
    }
    if (username === "teacher") {
      loggedOut = false;
      activeTeacherToken = makeEdDsaToken("teacher");
      activeRefreshToken = "refresh-token-fixture-0000000001";
      return send(200, { role: "teacher", access_token: activeTeacherToken, refresh_token: activeRefreshToken, expires_in: 900 });
    }
    return send(401, {});
  }
  if (req.method === "POST" && req.url === "/api/v1/auth/refresh") {
    const { refresh_token: supplied } = await input();
    if (loggedOut || supplied !== activeRefreshToken) return send(401, { error: { code: "authentication_required" } });
    activeTeacherToken = makeEdDsaToken("teacher");
    activeRefreshToken = "refresh-token-fixture-rotated-002";
    return send(200, { role: "teacher", access_token: activeTeacherToken, refresh_token: activeRefreshToken, expires_in: 900 });
  }
  if (loggedOut || req.headers.authorization !== "Bearer " + activeTeacherToken) return send(401, {});
  if (req.method === "POST" && req.url === "/api/v1/auth/logout") {
    loggedOut = true;
    return send(200, { ok: true });
  }
  if (req.method === "POST" && req.url === "/api/v1/exams") {
    const exam = await input();
    if (!exam.title || !exam.questions?.length || !Array.isArray(exam.student_ids)) return send(422, {});
    return send(201, {
      id: exam.id || "atbmtt-2026",
      title: exam.title,
      max_attempts: exam.max_attempts ?? 1,
      question_count: exam.questions.length,
      assigned_students: exam.student_ids,
    });
  }
  if (req.method === "GET" && req.url === "/api/v1/exams") return send(200, { exams });
  if (req.method === "GET" && req.url === "/api/v1/students") {
    return send(200, { students: studentAccounts.map((s) => s.id), accounts: studentAccounts });
  }
  if (req.method === "POST" && req.url === "/api/v1/students") {
    const body = await input();
    if (!body.id || !body.password || body.password.length < 10) {
      return send(422, { error: { code: "invalid_request", message: "Mật khẩu chưa đạt yêu cầu." } });
    }
    if (studentAccounts.some((s) => s.id === body.id)) {
      return send(409, { error: { code: "account_exists", message: "Account already exists." } });
    }
    const created = { id: body.id, role: "student", is_active: true };
    studentAccounts.push({ id: body.id, is_active: true, session_count: 0 });
    return send(201, created);
  }
  const studentStatusMatch = req.method === "PATCH" && req.url?.match(/^\/api\/v1\/students\/([^/]+)\/status$/);
  if (studentStatusMatch) {
    const sid = decodeURIComponent(studentStatusMatch[1]);
    const body = await input();
    const target = studentAccounts.find((s) => s.id === sid);
    if (!target) return send(404, {});
    target.is_active = Boolean(body.is_active);
    return send(200, { id: target.id, is_active: target.is_active });
  }
  const studentDeleteMatch = req.method === "DELETE" && req.url?.match(/^\/api\/v1\/students\/([^/]+)$/);
  if (studentDeleteMatch) {
    const sid = decodeURIComponent(studentDeleteMatch[1]);
    const idx = studentAccounts.findIndex((s) => s.id === sid);
    if (idx < 0) return send(404, {});
    if ((studentAccounts[idx].session_count ?? 0) > 0) {
      return send(409, { error: { code: "student_has_sessions", message: "Student has sessions." } });
    }
    studentAccounts.splice(idx, 1);
    return send(200, { deleted: true, student_id: sid });
  }
  const examManageMatch = req.method === "GET" && req.url?.match(/^\/api\/v1\/exams\/([^/]+)\/manage$/);
  if (examManageMatch) {
    const eid = decodeURIComponent(examManageMatch[1]);
    const found = exams.find((e) => e.id === eid);
    if (!found) return send(404, {});
    return send(200, {
      ...found,
      assigned_students: examAssignments[eid] ?? [],
      questions: examQuestions[eid] ?? [],
    });
  }
  const examUpdateMatch = req.method === "PUT" && req.url?.match(/^\/api\/v1\/exams\/([^/]+)$/);
  if (examUpdateMatch) {
    const eid = decodeURIComponent(examUpdateMatch[1]);
    const found = exams.find((e) => e.id === eid);
    if (!found) return send(404, {});
    if (found.session_count > 0) {
      return send(409, { error: { code: "exam_has_sessions", message: "Exam has sessions." } });
    }
    const body = await input();
    found.title = body.title;
    found.duration_seconds = body.duration_seconds;
    found.max_attempts = body.max_attempts;
    examQuestions[eid] = body.questions.map((q, i) => ({ id: `q${i + 1}`, ...q }));
    found.question_count = examQuestions[eid].length;
    return send(200, {
      ...found,
      assigned_students: examAssignments[eid] ?? [],
      questions: examQuestions[eid],
    });
  }
  const examStatusMatch = req.method === "PATCH" && req.url?.match(/^\/api\/v1\/exams\/([^/]+)\/status$/);
  if (examStatusMatch) {
    const eid = decodeURIComponent(examStatusMatch[1]);
    const found = exams.find((e) => e.id === eid);
    if (!found) return send(404, {});
    const body = await input();
    if (body.status === "draft" && found.session_count > 0) {
      return send(409, { error: { code: "exam_has_sessions", message: "Exam has sessions." } });
    }
    found.status = body.status;
    if (body.update_schedule) {
      found.opens_at = body.opens_at ?? null;
      found.closes_at = body.closes_at ?? null;
    } else if (body.status === "published") {
      found.opens_at = null;
      found.closes_at = null;
    }
    const nowMs = Date.now();
    const eff =
      found.status === "draft" ? "draft" :
      found.status === "closed" ? "closed" :
      found.opens_at && nowMs < Date.parse(found.opens_at) ? "scheduled" :
      found.closes_at && nowMs >= Date.parse(found.closes_at) ? "closed" :
      "published";
    found.effective_status = eff;
    return send(200, {
      id: eid,
      status: found.status,
      effective_status: eff,
      opens_at: found.opens_at ?? null,
      closes_at: found.closes_at ?? null,
    });
  }
  const examAssignMatch = req.method === "PUT" && req.url?.match(/^\/api\/v1\/exams\/([^/]+)\/assignments$/);
  if (examAssignMatch) {
    const eid = decodeURIComponent(examAssignMatch[1]);
    const found = exams.find((e) => e.id === eid);
    if (!found) return send(404, {});
    const body = await input();
    examAssignments[eid] = body.student_ids;
    found.assigned_count = body.student_ids.length;
    return send(200, { exam_id: eid, assigned_students: body.student_ids });
  }
  const examDeleteMatch = req.method === "DELETE" && req.url?.match(/^\/api\/v1\/exams\/([^/]+)$/);
  if (examDeleteMatch) {
    const eid = decodeURIComponent(examDeleteMatch[1]);
    const idx = exams.findIndex((e) => e.id === eid);
    if (idx < 0) return send(404, {});
    if (exams[idx].session_count > 0) {
      return send(409, { error: { code: "exam_has_sessions", message: "Exam has sessions." } });
    }
    exams.splice(idx, 1);
    return send(200, { deleted: true, exam_id: eid });
  }
  if (req.url === "/api/v1/exams/ky-thi/results") return send(200, { results: [submitted, live] });
  if (req.url === "/api/v1/exams/de-moi/results") return send(200, { results: [] });
  if (req.url?.startsWith("/api/v1/audit-logs?")) {
    return send(200, {
      entries: [
        { id: 1, occurred_at: "2026-12-13T08:00:00Z", actor_id: "teacher", actor_role: "teacher", action: "auth.login_succeeded", target_type: "token_family", target_id: "fam-1", status_code: 200, client_ip: "127.0.0.1" },
      ],
    });
  }
  if (req.url === "/api/v1/audit-logs/verify") {
    return send(200, { valid: true, checked_entries: 1, first_broken_id: null });
  }
  if (req.url === "/api/v1/exams/ky-thi/analytics") {
    return send(200, {
      exam_id: "ky-thi",
      session_count: 3,
      similar_pairs: [],
      question_timing_zscores: [
        {
          question_id: "q1",
          sample_size: 3,
          mean_ms: 8500,
          std_ms: 2100,
          fast_outliers: [
            { session_id: "s1", student_id: "student1", elapsed_ms: 1200, z_score: -3.476 },
          ],
        },
      ],
      session_entropy: [{ session_id: "s1", student_id: "student1", answered_count: 2, position_entropy_bits: 1.0 }],
      note: "Advisory only",
    });
  }
  if (req.method === "POST" && req.url === "/api/v1/receipts/verify") {
    const body = await input();
    const valid =
      body?.receipt?.session_id === "s1" &&
      body?.receipt?.score === 0 &&
      body?.receipt_signature === "ed25519_fixture_valid_signature_000000000000000000000000";
    return send(200, { valid });
  }
  if (req.method === "POST" && req.url === "/api/v1/privacy/retention/run") {
    return send(200, { deleted_events: 2, deleted_sessions: 1, deleted_revoked_tokens: 0, deleted_refresh_tokens: 0, deleted_login_attempts: 0, deleted_nonces: 3 });
  }
  if (req.method === "POST" && req.url === "/api/v1/sessions/s2/revoke") {
    const body = await input();
    live.status = "revoked";
    live.score = 0;
    live.closed_at = "2026-12-13T08:35:00Z";
    live.revoke_reason = body.reason;
    return send(200, { session_id: "s2", status: "revoked", score: 0, total_questions: 2, closed_at: live.closed_at, revoke_reason: body.reason });
  }
  return send(404, {});
});
server.listen(0, "127.0.0.1");
await once(server, "listening");
const next = spawn(process.execPath, [fileURLToPath(new URL("../scripts/start.mjs", import.meta.url))], {
  stdio: "inherit",
  env: {
    ...process.env,
    API_BASE_URL: `https://127.0.0.1:${server.address().port}/api/v1`,
    JWT_PUBLIC_KEY: publicKeyBase64,
    NODE_EXTRA_CA_CERTS: certPath,
    NEXT_TELEMETRY_DISABLED: "1",
    HOSTNAME: "127.0.0.1",
    PORT: "3017",
  },
});
next.on("exit", (code) => process.exit(code ?? 0));
for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => next.kill(signal));
}
