import "server-only";

export const sessionCookie = "__Host-atbmtt-teacher";

export function teacherExpiry(token: string | undefined): number | null {
  if (!token) return null;
  try {
    const parts = token.split(".");
    if (parts.length !== 3) return null;
    const payload = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8"));
    // FastAPI verifies the signature and scope for every authenticated request.
    if (payload.role === "teacher" && Number.isFinite(payload.exp) && payload.exp * 1000 > Date.now()) {
      return payload.exp;
    }
  } catch {
    return null;
  }
  return null;
}

export async function fastApi(path: string, method: string, token?: string, data?: unknown) {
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
    },
    body: data === undefined ? undefined : JSON.stringify(data),
    cache: "no-store",
    redirect: "error",
    signal: AbortSignal.timeout(5_000),
  });
}
