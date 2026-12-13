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

const exams = [{ id: "ky-thi", title: "Kiểm tra giữa kỳ ATBMTT", duration_seconds: 2700, max_attempts: 1 }, { id: "de-moi", title: "Đề thi chưa có phiên", duration_seconds: 600, max_attempts: 1 }];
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
  if (req.url === "/api/v1/exams") return send(200, { exams });
  if (req.url === "/api/v1/students") return send(200, { students: ["student1", "student2"] });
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
      session_count: 2,
      similar_pairs: [],
      question_timing_zscores: [],
      session_entropy: [{ session_id: "s1", student_id: "student1", answered_count: 2, position_entropy_bits: 1.0 }],
      note: "Advisory only",
    });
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
