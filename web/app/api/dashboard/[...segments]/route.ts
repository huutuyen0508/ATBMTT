import { NextRequest, NextResponse } from "next/server";
import {
  MAX_OFFICE_UPLOAD_BYTES,
  buildSampleDocx,
  buildSampleXlsx,
  parseDocxQuestions,
  parseXlsxQuestions,
} from "@/lib/office";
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

async function resolveTeacherSession(request: NextRequest): Promise<{ token: string; rotated: TokenPair | null } | NextResponse> {
  const ipHeaders = clientIpHeaders(request);
  let token = request.cookies.get(sessionCookie)?.value;
  const refresh = request.cookies.get(refreshCookie)?.value;
  let rotated: TokenPair | null = null;
  if (!teacherExpiry(token)) {
    rotated = await tryRefresh(refresh, ipHeaders);
    if (!rotated) return clearSession(errorResponse(401, "Phiên đăng nhập đã hết hạn."));
    token = rotated.accessToken;
  }
  return { token: token!, rotated };
}

async function upstreamError(upstream: Response, login = false) {
  const status = upstream.status;
  if (status === 401 && !login) return clearSession(errorResponse(401, "Phiên đăng nhập đã hết hạn."));
  let detailMessage: string | undefined;
  let errorCode: string | undefined;
  try {
    const parsed = await upstream.json();
    if (typeof parsed?.error?.message === "string") detailMessage = parsed.error.message;
    if (typeof parsed?.error?.code === "string") errorCode = parsed.error.code;
  } catch {
    // Ignore non-JSON error bodies.
  }

  const message =
    status === 401 ? "Tên đăng nhập hoặc mật khẩu không đúng." :
    status === 429 ? "Đăng nhập sai quá nhiều lần. Hãy chờ một lát rồi thử lại." :
    status === 403 || status === 404 ? "Bạn không có quyền truy cập hoặc dữ liệu không tồn tại." :
    status === 409 && errorCode === "exam_has_sessions" ? "Không thể sửa nội dung hoặc xóa đề thi đã có thí sinh mở phiên để bảo toàn tính toàn vẹn dữ liệu." :
    status === 409 && errorCode === "student_has_sessions" ? "Không thể xóa tài khoản đã có phiên thi để bảo toàn toàn vẹn bảng điểm. Hãy dùng chức năng Khóa tài khoản." :
    status === 409 && errorCode === "account_exists" ? "Mã tài khoản thí sinh đã tồn tại." :
    status === 409 && errorCode === "exam_exists" ? "Mã đề thi này đã tồn tại." :
    status === 409 ? "Xung đột dữ liệu hoặc phiên đã đóng." :
    status === 422 && detailMessage ? detailMessage :
    status === 422 ? "Dữ liệu chưa hợp lệ. Hãy kiểm tra thông tin đã nhập." :
    "Không thể kết nối hoặc xử lý dữ liệu từ máy chủ. Hãy thử lại.";
  const result = errorResponse(status >= 500 ? 502 : status, message);
  const retryAfter = upstream.headers.get("retry-after");
  if (status === 429 && retryAfter) result.headers.set("Retry-After", retryAfter);
  return result;
}

async function authenticatedCall(
  request: NextRequest,
  method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE",
  path: string,
  options: { data?: unknown; withReplay?: boolean; successStatus?: number } = {},
) {
  const ipHeaders = clientIpHeaders(request);
  const resolved = await resolveTeacherSession(request);
  if (resolved instanceof NextResponse) return resolved;
  let { token, rotated } = resolved;
  const refresh = request.cookies.get(refreshCookie)?.value;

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

  if (parts.segments.length === 2 && area === "templates" && (second === "docx" || second === "xlsx")) {
    const resolved = await resolveTeacherSession(request);
    if (resolved instanceof NextResponse) return resolved;
    const isDocx = second === "docx";
    const binary = isDocx ? buildSampleDocx() : buildSampleXlsx();
    const res = new NextResponse(new Uint8Array(binary), {
      status: 200,
      headers: {
        "Content-Type": isDocx
          ? "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
          : "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename="mau-de-thi.${second}"`,
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "private, no-store",
      },
    });
    return resolved.rotated ? attachTokens(res, resolved.rotated) : res;
  }

  let path: string;
  if (parts.segments.length === 1 && (area === "exams" || area === "students")) {
    path = "/" + area;
  } else if (parts.segments.length === 1 && area === "audit-logs") {
    const rawLimit = Number(request.nextUrl.searchParams.get("limit") ?? "50");
    const limit = Number.isInteger(rawLimit) ? Math.min(200, Math.max(1, rawLimit)) : 50;
    path = `/audit-logs?limit=${limit}`;
  } else if (parts.segments.length === 2 && area === "audit-logs" && second === "verify") {
    path = "/audit-logs/verify";
  } else if (
    parts.segments.length === 3 &&
    area === "exams" &&
    second &&
    (third === "results" || third === "analytics" || third === "manage")
  ) {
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

  if (segments.length === 1 && area === "import-questions") {
    const resolved = await resolveTeacherSession(request);
    if (resolved instanceof NextResponse) return resolved;
    let form: FormData;
    try {
      form = await request.formData();
    } catch {
      return errorResponse(400, "Tệp gửi lên không đúng định dạng multipart/form-data.");
    }
    const uploaded = form.get("file");
    if (!(uploaded instanceof File)) {
      return errorResponse(400, "Vui lòng chọn tệp Word (.docx) hoặc Excel (.xlsx).");
    }
    const filename = uploaded.name.toLowerCase();
    if (filename.endsWith(".docm") || filename.endsWith(".xlsm")) {
      return errorResponse(422, "Tệp chứa Macro (.docm/.xlsm) bị chặn vì lý do bảo mật. Hãy lưu lại dưới dạng .docx hoặc .xlsx.");
    }
    if (filename.endsWith(".doc") || filename.endsWith(".xls")) {
      return errorResponse(422, "Định dạng cũ (.doc/.xls) không được hỗ trợ vì lý do bảo mật. Hãy lưu thành .docx hoặc .xlsx.");
    }
    if (!filename.endsWith(".docx") && !filename.endsWith(".xlsx")) {
      return errorResponse(422, "Chỉ chấp nhận tệp Word (.docx) hoặc Excel (.xlsx) tại điểm nhập này.");
    }
    if (uploaded.size <= 0 || uploaded.size > MAX_OFFICE_UPLOAD_BYTES) {
      return errorResponse(413, "Tệp rỗng hoặc vượt quá giới hạn bảo mật 1 MB.");
    }
    try {
      const buffer = Buffer.from(await uploaded.arrayBuffer());
      const parsed = filename.endsWith(".docx")
        ? parseDocxQuestions(buffer)
        : parseXlsxQuestions(buffer);
      const res = response(parsed, 200);
      return resolved.rotated ? attachTokens(res, resolved.rotated) : res;
    } catch (failure) {
      return errorResponse(422, failure instanceof Error ? failure.message : "Không thể đọc câu hỏi từ tệp Office.");
    }
  }

  if (segments.length === 3 && area === "privacy" && second === "retention" && third === "run") {
    return authenticatedCall(request, "POST", "/privacy/retention/run", { withReplay: true });
  }

  if (segments.length === 2 && area === "receipts" && second === "verify") {
    let body: { receipt?: unknown; receipt_signature?: unknown };
    try {
      body = await request.json();
    } catch {
      return errorResponse(400, "Dữ liệu biên lai JSON không hợp lệ.");
    }
    if (
      !body?.receipt ||
      typeof body.receipt !== "object" ||
      Array.isArray(body.receipt) ||
      typeof body.receipt_signature !== "string" ||
      body.receipt_signature.trim().length < 32
    ) {
      return errorResponse(400, "Biên lai cần chứa đủ trường receipt (đối tượng JSON) và receipt_signature (chữ ký Ed25519).");
    }
    return authenticatedCall(request, "POST", "/receipts/verify", {
      data: { receipt: body.receipt, receipt_signature: body.receipt_signature.trim() },
    });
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

  if (segments.length !== 1 || !["login", "exams", "students"].includes(area)) {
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

  if (area === "students") {
    if (typeof data?.id !== "string" || typeof data?.password !== "string" || !data.id.trim() || !data.password) {
      return errorResponse(400, "Hãy nhập mã tài khoản thí sinh và mật khẩu.");
    }
    return authenticatedCall(
      request,
      "POST",
      "/students",
      { data: { id: data.id.trim(), password: data.password }, withReplay: true, successStatus: 201 },
    );
  }

  if (!Array.isArray(data?.student_ids) || data.student_ids.some((id: unknown) => typeof id !== "string")) {
    return errorResponse(400, "Hãy xác nhận danh sách thí sinh được phân công.");
  }
  return authenticatedCall(request, "POST", "/exams", { data, withReplay: true, successStatus: 201 });
}

export async function PUT(request: NextRequest, { params }: Context) {
  const { segments } = await params;
  const [area, second, third] = segments;
  if (!fromSameOrigin(request)) return errorResponse(403, "Yêu cầu không đến từ dashboard.");

  if (segments.length === 2 && area === "exams" && second) {
    let data: { title?: unknown; duration_seconds?: unknown; max_attempts?: unknown; questions?: unknown };
    try {
      data = await request.json();
    } catch {
      return errorResponse(400, "Dữ liệu gửi lên không hợp lệ.");
    }
    if (typeof data?.title !== "string" || !data.title.trim() || !Array.isArray(data?.questions) || !data.questions.length) {
      return errorResponse(400, "Vui lòng nhập tên đề thi và ít nhất 1 câu hỏi hợp lệ.");
    }
    return authenticatedCall(
      request,
      "PUT",
      `/exams/${encodeURIComponent(second)}`,
      { data, withReplay: true },
    );
  }

  if (segments.length === 3 && area === "exams" && second && third === "assignments") {
    let data: { student_ids?: unknown };
    try {
      data = await request.json();
    } catch {
      return errorResponse(400, "Dữ liệu gửi lên không hợp lệ.");
    }
    if (!Array.isArray(data?.student_ids) || data.student_ids.some((id) => typeof id !== "string")) {
      return errorResponse(400, "Danh sách phân công thí sinh không hợp lệ.");
    }
    return authenticatedCall(
      request,
      "PUT",
      `/exams/${encodeURIComponent(second)}/assignments`,
      { data: { student_ids: data.student_ids }, withReplay: true },
    );
  }
  return errorResponse(404, "Không tìm thấy thao tác.");
}

export async function PATCH(request: NextRequest, { params }: Context) {
  const { segments } = await params;
  const [area, second, third] = segments;
  if (!fromSameOrigin(request)) return errorResponse(403, "Yêu cầu không đến từ dashboard.");

  if (segments.length === 3 && area === "exams" && second && third === "status") {
    let data: { status?: unknown; opens_at?: unknown; closes_at?: unknown; update_schedule?: unknown };
    try {
      data = await request.json();
    } catch {
      return errorResponse(400, "Dữ liệu gửi lên không hợp lệ.");
    }
    if (data?.status !== "draft" && data?.status !== "published" && data?.status !== "closed") {
      return errorResponse(400, "Trạng thái đề thi không hợp lệ (chỉ nhận draft, published hoặc closed).");
    }
    const payload: Record<string, unknown> = { status: data.status };
    if (data.update_schedule === true) {
      payload.update_schedule = true;
      payload.opens_at = typeof data.opens_at === "string" && data.opens_at.trim() ? data.opens_at.trim() : null;
      payload.closes_at = typeof data.closes_at === "string" && data.closes_at.trim() ? data.closes_at.trim() : null;
    }
    return authenticatedCall(
      request,
      "PATCH",
      `/exams/${encodeURIComponent(second)}/status`,
      { data: payload, withReplay: true },
    );
  }

  if (segments.length === 3 && area === "students" && second && third === "status") {
    let data: { is_active?: unknown };
    try {
      data = await request.json();
    } catch {
      return errorResponse(400, "Dữ liệu gửi lên không hợp lệ.");
    }
    if (typeof data?.is_active !== "boolean") {
      return errorResponse(400, "Trạng thái tài khoản không hợp lệ.");
    }
    return authenticatedCall(
      request,
      "PATCH",
      `/students/${encodeURIComponent(second)}/status`,
      { data: { is_active: data.is_active }, withReplay: true },
    );
  }
  return errorResponse(404, "Không tìm thấy thao tác.");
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
  if (segments.length === 2 && area === "exams" && second) {
    return authenticatedCall(
      request,
      "DELETE",
      `/exams/${encodeURIComponent(second)}`,
      { withReplay: true },
    );
  }
  if (segments.length === 2 && area === "students" && second) {
    return authenticatedCall(
      request,
      "DELETE",
      `/students/${encodeURIComponent(second)}`,
      { withReplay: true },
    );
  }
  return errorResponse(404, "Không tìm thấy thao tác.");
}
