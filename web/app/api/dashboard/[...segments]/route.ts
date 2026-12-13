import { NextRequest, NextResponse } from "next/server";
import { fastApi, refreshCookie, replayHeaders, sessionCookie, teacherExpiry } from "@/lib/server";

type Context = { params: Promise<{ segments: string[] }> };
type TokenPair = { accessToken: string; accessExpiry: number; refreshToken?: string };

const cookieOptions = { httpOnly: true, secure: true, sameSite: "lax", path: "/" } as const;
const REFRESH_MAX_AGE_SECONDS = 43_200;

const response = (data: unknown, status = 200) =>
  NextResponse.json(data, { status, headers: { "Cache-Control": "private, no-store" } });

function clearSession(result: NextResponse) {
  result.cookies.set(sessionCookie, "", { ...cookieOptions, maxAge: 0 });
  result.cookies.set(refreshCookie, "", { ...cookieOptions, maxAge: 0 });
  return result;
}

function attachTokens(result: NextResponse, pair: TokenPair) {
  result.cookies.set(sessionCookie, pair.accessToken, {
    ...cookieOptions,
    expires: new Date(pair.accessExpiry * 1000),
  });
  if (pair.refreshToken) {
    result.cookies.set(refreshCookie, pair.refreshToken, {
      ...cookieOptions,
      maxAge: REFRESH_MAX_AGE_SECONDS,
    });
  }
  return result;
}

function errorResponse(status: number, message: string) {
  return response({ message }, status);
}

function fromSameOrigin(request: NextRequest) {
  const host = request.headers.get("host");
  const protocol = request.headers.get("x-forwarded-proto") ?? request.nextUrl.protocol.slice(0, -1);
  return Boolean(host && request.headers.get("origin") === `${protocol}://${host}`);
}

function clientIpHeaders(request: NextRequest): Record<string, string> {
  const forwarded = request.headers.get("x-forwarded-for");
  if (!forwarded) return {};
  const hop = forwarded.split(",").at(-1)?.trim();
  return hop ? { "X-Real-Client-IP": hop } : {};
}

async function tryRefresh(refreshToken: string | undefined, extraHeaders: Record<string, string>): Promise<TokenPair | null> {
  if (!refreshToken) return null;
  try {
    const upstream = await fastApi("/auth/refresh", "POST", undefined, { refresh_token: refreshToken }, extraHeaders);
    if (!upstream.ok) return null;
    const payload = await upstream.json();
    if (payload.role !== "teacher") return null;
    const expiry = teacherExpiry(payload.access_token);
    if (!expiry) return null;
    return {
      accessToken: payload.access_token,
      accessExpiry: expiry,
      refreshToken: typeof payload.refresh_token === "string" ? payload.refresh_token : undefined,
    };
  } catch {
    return null;
  }
}

async function upstreamError(upstream: Response, login = false) {
  const status = upstream.status;
  if (status === 401 && !login) return clearSession(errorResponse(401, "Phiên đăng nhập đã hết hạn."));
  const message =
    status === 401 ? "Tên đăng nhập hoặc mật khẩu không đúng." :
    status === 429 ? "Đăng nhập sai quá nhiều lần. Hãy chờ một lát rồi thử lại." :
    status === 403 || status === 404 ? "Bạn không có quyền truy cập hoặc dữ liệu không tồn tại." :
    status === 409 ? "Xung đột dữ liệu hoặc phiên đã đóng." :
    status === 422 ? "Dữ liệu chưa hợp lệ. Hãy kiểm tra thông tin đã nhập." :
    "Không thể kết nối hoặc xử lý dữ liệu từ máy chủ. Hãy thử lại.";
  const result = errorResponse(status >= 500 ? 502 : status, message);
  const retryAfter = upstream.headers.get("retry-after");
  if (status === 429 && retryAfter) result.headers.set("Retry-After", retryAfter);
  return result;
}

async function authenticatedCall(
  request: NextRequest,
  method: "GET" | "POST" | "DELETE",
  path: string,
  options: { data?: unknown; withReplay?: boolean; successStatus?: number } = {},
) {
  const ipHeaders = clientIpHeaders(request);
  let token = request.cookies.get(sessionCookie)?.value;
  const refresh = request.cookies.get(refreshCookie)?.value;
  let rotated: TokenPair | null = null;

  if (!teacherExpiry(token)) {
    rotated = await tryRefresh(refresh, ipHeaders);
    if (!rotated) return clearSession(errorResponse(401, "Phiên đăng nhập đã hết hạn."));
    token = rotated.accessToken;
  }

  const makeHeaders = () => ({ ...ipHeaders, ...(options.withReplay ? replayHeaders() : {}) });
  try {
    let upstream = await fastApi(path, method, token, options.data, makeHeaders());
    if (upstream.status === 401 && !rotated && refresh) {
      rotated = await tryRefresh(refresh, ipHeaders);
      if (rotated) {
        token = rotated.accessToken;
        upstream = await fastApi(path, method, token, options.data, makeHeaders());
      }
    }
    const result = upstream.ok
      ? response(await upstream.json(), options.successStatus ?? 200)
      : await upstreamError(upstream);
    return rotated && upstream.ok ? attachTokens(result, rotated) : result;
  } catch {
    return errorResponse(502, "Không thể kết nối hoặc xử lý dữ liệu từ máy chủ. Hãy thử lại.");
  }
}

export async function GET(request: NextRequest, { params }: Context) {
  const parts = await params;
  const [area, second, third] = parts.segments;
  let path: string;
  if (parts.segments.length === 1 && (area === "exams" || area === "students")) {
    path = "/" + area;
  } else if (parts.segments.length === 1 && area === "audit-logs") {
    const rawLimit = Number(request.nextUrl.searchParams.get("limit") ?? "50");
    const limit = Number.isInteger(rawLimit) ? Math.min(200, Math.max(1, rawLimit)) : 50;
    path = `/audit-logs?limit=${limit}`;
  } else if (parts.segments.length === 2 && area === "audit-logs" && second === "verify") {
    path = "/audit-logs/verify";
  } else if (parts.segments.length === 3 && area === "exams" && second && (third === "results" || third === "analytics")) {
    path = `/exams/${encodeURIComponent(second)}/${third}`;
  } else {
    return errorResponse(404, "Không tìm thấy dữ liệu.");
  }
  return authenticatedCall(request, "GET", path);
}

export async function POST(request: NextRequest, { params }: Context) {
  const { segments } = await params;
  const [area, second, third] = segments;
  if (!fromSameOrigin(request)) return errorResponse(403, "Yêu cầu không đến từ dashboard.");

  const ipHeaders = clientIpHeaders(request);
  const token = request.cookies.get(sessionCookie)?.value;
  const refresh = request.cookies.get(refreshCookie)?.value;

  if (segments.length === 1 && area === "logout") {
    if (token && teacherExpiry(token)) {
      try {
        await fastApi(
          "/auth/logout",
          "POST",
          token,
          refresh ? { refresh_token: refresh } : {},
          { ...ipHeaders, ...replayHeaders() },
        );
      } catch {
        // Still clear local browser cookies even if upstream is unreachable.
      }
    }
    return clearSession(response({ ok: true }));
  }

  if (segments.length === 3 && area === "privacy" && second === "retention" && third === "run") {
    return authenticatedCall(request, "POST", "/privacy/retention/run", { withReplay: true });
  }

  if (segments.length === 3 && area === "sessions" && second && third === "revoke") {
    let body: { reason?: unknown };
    try {
      body = await request.json();
    } catch {
      return errorResponse(400, "Dữ liệu gửi lên không hợp lệ.");
    }
    if (typeof body?.reason !== "string" || body.reason.trim().length < 3) {
      return errorResponse(400, "Hãy nhập lý do thu hồi phiên (ít nhất 3 ký tự).");
    }
    return authenticatedCall(
      request,
      "POST",
      `/sessions/${encodeURIComponent(second)}/revoke`,
      { data: { reason: body.reason.trim() }, withReplay: true },
    );
  }

  if (segments.length !== 1 || !["login", "exams"].includes(area)) {
    return errorResponse(404, "Không tìm thấy thao tác.");
  }

  let data;
  try {
    data = await request.json();
  } catch {
    return errorResponse(400, "Dữ liệu gửi lên không hợp lệ.");
  }

  if (area === "login") {
    if (typeof data?.username !== "string" || typeof data.password !== "string" ||
        !data.username.trim() || !data.password) {
      return errorResponse(400, "Hãy nhập tên đăng nhập và mật khẩu.");
    }
    try {
      const upstream = await fastApi(
        "/auth/login",
        "POST",
        undefined,
        { username: data.username.trim(), password: data.password },
        ipHeaders,
      );
      if (!upstream.ok) return await upstreamError(upstream, true);
      const account = await upstream.json();
      if (account.role !== "teacher") return errorResponse(403, "Hãy dùng tài khoản giảng viên.");
      const expiry = teacherExpiry(account.access_token);
      if (!expiry) return errorResponse(502, "Máy chủ trả về phiên đăng nhập không hợp lệ.");
      return attachTokens(response({ ok: true }), {
        accessToken: account.access_token,
        accessExpiry: expiry,
        refreshToken: typeof account.refresh_token === "string" ? account.refresh_token : undefined,
      });
    } catch {
      return errorResponse(502, "Không thể kết nối hoặc xử lý dữ liệu từ máy chủ. Hãy thử lại.");
    }
  }

  if (!Array.isArray(data?.student_ids) || data.student_ids.some((id: unknown) => typeof id !== "string")) {
    return errorResponse(400, "Hãy xác nhận danh sách thí sinh được phân công.");
  }
  return authenticatedCall(request, "POST", "/exams", { data, withReplay: true, successStatus: 201 });
}

export async function DELETE(request: NextRequest, { params }: Context) {
  const { segments } = await params;
  const [area, second, third] = segments;
  if (!fromSameOrigin(request)) return errorResponse(403, "Yêu cầu không đến từ dashboard.");
  if (segments.length === 3 && area === "privacy" && second === "students" && third) {
    return authenticatedCall(
      request,
      "DELETE",
      `/privacy/students/${encodeURIComponent(third)}`,
      { withReplay: true },
    );
  }
  return errorResponse(404, "Không tìm thấy thao tác.");
}
