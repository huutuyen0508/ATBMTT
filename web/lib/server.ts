import "server-only";
import { createPublicKey, randomUUID, verify, type KeyObject } from "node:crypto";

export const sessionCookie = "__Host-atbmtt-teacher";
export const refreshCookie = "__Host-atbmtt-refresh";

let cachedRawPublicKey: string | undefined;
let cachedPublicKey: KeyObject | null = null;

function configuredPublicKey(): KeyObject | null {
  const raw = (process.env.JWT_PUBLIC_KEY ?? "").trim();
  if (!raw) return null;
  if (raw === cachedRawPublicKey && cachedPublicKey) return cachedPublicKey;
  const pem = raw.startsWith("-----BEGIN")
    ? raw.replaceAll("\\n", "\n")
    : Buffer.from(raw, "base64").toString("utf8");
  cachedPublicKey = createPublicKey(pem);
  cachedRawPublicKey = raw;
  return cachedPublicKey;
}

export function teacherExpiry(token: string | undefined): number | null {
  if (!token) return null;
  try {
    const parts = token.split(".");
    if (parts.length !== 3) return null;
    const header = JSON.parse(Buffer.from(parts[0], "base64url").toString("utf8"));
    const payload = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8"));
    const pubKey = configuredPublicKey();
    if (pubKey) {
      if (header.alg !== "EdDSA") return null;
      const signingInput = Buffer.from(`${parts[0]}.${parts[1]}`, "utf8");
      const signature = Buffer.from(parts[2], "base64url");
      if (!verify(null, signingInput, pubKey, signature)) return null;
      if (payload.iss !== "atbmtt-api" || payload.aud !== "atbmtt-client") return null;
    }
    if (payload.role === "teacher" && Number.isFinite(payload.exp) && payload.exp * 1000 > Date.now()) {
      return payload.exp;
    }
  } catch {
    return null;
  }
  return null;
}

export function replayHeaders(): Record<string, string> {
  return {
    "X-Request-Nonce": randomUUID(),
    "X-Request-Timestamp": new Date().toISOString(),
  };
}

export async function fastApi(
  path: string,
  method: string,
  token?: string,
  data?: unknown,
  extraHeaders?: Record<string, string>,
) {
  const base = new URL(process.env.API_BASE_URL ?? "https://localhost:8443/api/v1");
  if (base.protocol !== "https:" || base.username || base.password || base.search || base.hash) {
    throw new Error("API_BASE_URL must be HTTPS");
  }
  const prefix = base.pathname.replace(/\/$/, "");
  if (prefix && prefix !== "/api/v1") throw new Error("API_BASE_URL must use /api/v1");
  return fetch(base.origin + "/api/v1" + path, {
    method,
    headers: {
      Accept: "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(data === undefined ? {} : { "Content-Type": "application/json" }),
      ...(extraHeaders ?? {}),
    },
    body: data === undefined ? undefined : JSON.stringify(data),
    cache: "no-store",
    redirect: "error",
    signal: AbortSignal.timeout(5_000),
  });
}
