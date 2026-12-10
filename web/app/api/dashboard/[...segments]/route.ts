import { NextRequest, NextResponse } from "next/server";
import { fastApi, sessionCookie, teacherExpiry } from "@/lib/server";

type Context = { params: Promise<{ segments: string[] }> };
const cookieOptions = { httpOnly: true, secure: true, sameSite: "lax", path: "/" } as const;
const response = (data: unknown, status = 200) =>
  NextResponse.json(data, { status, headers: { "Cache-Control": "private, no-store" } });

function clearSession(result: NextResponse) {
  result.cookies.set(sessionCookie, "", { ...cookieOptions, maxAge: 0 });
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

async function upstreamError(upstream: Response, login = false) {
  const status = upstream.status;
  if (status === 401 && !login) return clearSession(errorResponse(401, "Phiên đăng nhập đã hết hạn."));
  const message =
    status === 401 ? "Tên đăng nhập hoặc mật khẩu không đúng." :
    status === 429 ? "Đăng nhập sai quá nhiều lần. Hãy chờ một lát rồi thử lại." :
    status === 403 || status === 404 ? "Bạn không có quyền truy cập hoặc dữ liệu không tồn tại." :
    status === 409 ? "Mã đề thi đã tồn tại." :
    status === 422 ? "Dữ liệu chưa hợp lệ. Hãy kiểm tra thông tin đã nhập." :
    "Không thể kết nối hoặc xử lý dữ liệu từ máy chủ. Hãy thử lại.";
  const result = errorResponse(status >= 500 ? 502 : status, message);
  const retryAfter = upstream.headers.get("retry-after");
  if (status === 429 && retryAfter) result.headers.set("Retry-After", retryAfter);
  return result;
}

export async function GET(request: NextRequest, { params }: Context) {
  const parts = await params;
  const [area, id, detail] = parts.segments;
  let path: string;
  if (parts.segments.length === 1 && (area === "exams" || area === "students")) {
    path = "/" + area;
  } else if (parts.segments.length === 3 && area === "exams" && id && detail === "results") {
    path = `/exams/${encodeURIComponent(id)}/results`;
  } else {
    return errorResponse(404, "Không tìm thấy dữ liệu.");
  }
  const token = request.cookies.get(sessionCookie)?.value;
  if (!teacherExpiry(token)) return clearSession(errorResponse(401, "Phiên đăng nhập đã hết hạn."));
  try {
    const upstream = await fastApi(path, "GET", token);
    return upstream.ok ? response(await upstream.json()) : await upstreamError(upstream);
  } catch {
    return errorResponse(502, "Không thể tải dữ liệu từ máy chủ. Hãy thử lại.");
  }
}

export async function POST(request: NextRequest, { params }: Context) {
  const { segments } = await params;
  const [area] = segments;
  if (segments.length !== 1 || !["login", "logout", "exams"].includes(area)) {
    return errorResponse(404, "Không tìm thấy thao tác.");
  }
  if (!fromSameOrigin(request)) return errorResponse(403, "Yêu cầu không đến từ dashboard.");
  if (area === "logout") return clearSession(response({ ok: true }));

  const token = request.cookies.get(sessionCookie)?.value;
  if (area !== "login" && !teacherExpiry(token)) {
    return clearSession(errorResponse(401, "Phiên đăng nhập đã hết hạn."));
  }

  let data;
  try {
    data = await request.json();
  } catch {
    return errorResponse(400, "Dữ liệu gửi lên không hợp lệ.");
  }
  try {
    if (area === "login") {
      if (typeof data?.username !== "string" || typeof data.password !== "string" ||
          !data.username.trim() || !data.password) {
        return errorResponse(400, "Hãy nhập tên đăng nhập và mật khẩu.");
      }
      const upstream = await fastApi("/auth/login", "POST", undefined, {
        username: data.username.trim(), password: data.password,
      });
      if (!upstream.ok) return await upstreamError(upstream, true);
      const account = await upstream.json();
      if (account.role !== "teacher") return errorResponse(403, "Hãy dùng tài khoản giảng viên.");
      const expiry = teacherExpiry(account.access_token);
      if (!expiry) return errorResponse(502, "Máy chủ trả về phiên đăng nhập không hợp lệ.");
      const result = response({ ok: true });
      result.cookies.set(sessionCookie, account.access_token, {
        ...cookieOptions, expires: new Date(expiry * 1000),
      });
      return result;
    }
    if (!Array.isArray(data?.student_ids) || data.student_ids.some((id: unknown) => typeof id !== "string")) {
      return errorResponse(400, "Hãy xác nhận danh sách thí sinh được phân công.");
    }
    const upstream = await fastApi("/exams", "POST", token, data);
    return upstream.ok ? response(await upstream.json(), 201) : await upstreamError(upstream);
  } catch {
    return errorResponse(502, "Không thể kết nối hoặc xử lý dữ liệu từ máy chủ. Hãy thử lại.");
  }
}
