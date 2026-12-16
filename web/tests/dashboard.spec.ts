import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";

async function login(page: Page, username: string) {
  await page.getByLabel("Tên đăng nhập").fill(username);
  await page.getByLabel("Mật khẩu", { exact: true }).fill("test-password");
  await page.getByRole("button", { name: "Đăng nhập", exact: true }).click();
}

async function capture(page: Page, name: string) {
  if (process.env.WEB_CAPTURE_DIR) {
    await page.screenshot({ path: join(process.env.WEB_CAPTURE_DIR, name + ".png"), fullPage: true });
  }
}

test("routes a teacher through TLS-backed login, result filtering, CSV export and logout", async ({ page }) => {
  await page.goto("/results");
  await expect(page).toHaveURL(/\/login$/);
  await capture(page, "login");
  await login(page, "student1");
  await expect(page.getByRole("main").getByRole("alert")).toHaveText("Hãy dùng tài khoản giảng viên.");
  await login(page, "teacher");
  await expect(page).toHaveURL(/\/results$/);
  const cookies = await page.context().cookies();
  expect(cookies).toEqual(expect.arrayContaining([
    expect.objectContaining({ name: "__Host-atbmtt-teacher", httpOnly: true, secure: true, sameSite: "Lax" }),
    expect.objectContaining({ name: "__Host-atbmtt-refresh", httpOnly: true, secure: true, sameSite: "Lax" }),
  ]));
  await expect(page.getByRole("row", { name: /student1/ })).toContainText("0/2");
  await expect(page.getByRole("row", { name: /student2/ })).toContainText("Đang thi");
  await expect(page.getByText("Rời ứng dụng trong phiên thi")).toHaveCount(0);
  await page.getByRole("button", { name: /Chi tiết phiên s1/ }).click();
  await expect(page.getByText("Rời ứng dụng trong phiên thi")).toBeVisible();
  await page.getByRole("button", { name: "Đóng chi tiết phiên" }).click();
  await expect(page.getByText("Rời ứng dụng trong phiên thi")).toHaveCount(0);
  await capture(page, "results");

  await page.getByLabel("Lọc theo cảnh báo").selectOption("flagged");
  await expect(page.getByRole("row", { name: /student2/ })).toHaveCount(0);
  const outgoing = page.waitForEvent("download");
  await page.getByRole("button", { name: "Xuất CSV" }).click();
  const csv = await readFile(await (await outgoing).path(), "utf8");
  expect(csv).toContain("student1,s1,Đã nộp,0/2");
  expect(csv).not.toContain("student2");
  await page.getByLabel("Đề thi đang xem").selectOption("de-moi");
  await expect(page.getByText("Đề thi này chưa có phiên.")).toBeVisible();
  await page.getByRole("button", { name: "Đăng xuất" }).click();
  await expect(page).toHaveURL(/\/login$/);
  expect((await page.request.get("/api/dashboard/students")).status()).toBe(401);
});

test("keeps the exam form blocked after a roster failure and sends the explicit selections", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/login");
  await login(page, "teacher");
  await expect(page).toHaveURL(/\/results$/);
  await page.route("**/api/dashboard/students", (route) =>
    route.fulfill({ status: 502, json: { message: "Không thể tải danh sách thí sinh." } }),
  );
  await page.getByRole("link", { name: "Tạo đề thi mới" }).click();
  await expect(page.getByRole("main").getByRole("alert")).toHaveText(/Không thể tải danh sách thí sinh/);
  await page.getByRole("button", { name: "Dùng dữ liệu mẫu" }).click();
  await page.getByRole("textbox", { name: "Tên đề thi" }).fill("Đề luyện tập");
  await expect(page.getByRole("button", { name: "Tạo đề thi", exact: true })).toBeDisabled();
  await page.unroute("**/api/dashboard/students");
  await page.getByRole("button", { name: "Thử lại" }).click();
  await page.getByRole("checkbox", { name: "student2" }).uncheck();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  await capture(page, "create-mobile");
  await page.setViewportSize({ width: 1440, height: 1000 });
  await capture(page, "create");
  const submit = page.waitForRequest((request) =>
    request.url().endsWith("/api/dashboard/exams") && request.method() === "POST");
  await page.getByLabel("Số lượt thi tối đa").fill("2");
  await page.getByRole("button", { name: "Tạo đề thi", exact: true }).click();
  const body = (await submit).postDataJSON();
  expect(body.student_ids).toEqual(["student1"]);
  expect(body.max_attempts).toBe(2);
  await expect(page.getByLabel("Thông báo hệ thống").getByRole("status")).toContainText("2 câu · 1 thí sinh");
});

test("rejects a cross-origin write before contacting the upstream", async ({ request }) => {
  const response = await request.post("/api/dashboard/login", {
    headers: { Origin: "https://example.org" }, data: { username: "teacher", password: "test-password" },
  });
  expect(response.status()).toBe(403);
});

test("displays audit hash-chain verification, analytics, GDPR retention, and emergency session revocation", async ({ page }) => {
  await page.goto("/login");
  await login(page, "teacher");
  await expect(page).toHaveURL(/\/results$/);

  await page.getByRole("link", { name: "Bảo mật & Quyền riêng tư" }).click();
  await expect(page).toHaveURL(/\/security$/);
  await expect(page.getByText("HMAC-SHA256 hợp lệ")).toBeVisible();
  await expect(page.getByText("auth.login_succeeded")).toBeVisible();
  await expect(page.getByRole("row", { name: /q1.*student1.*-3\.48/ })).toBeVisible();

  const validReceipt = {
    receipt: {
      session_id: "s1",
      exam_id: "ky-thi",
      student_id: "student1",
      attempt_number: 1,
      status: "submitted",
      score: 0,
      total_questions: 2,
      closed_at: "2026-12-10T08:30:00Z",
      answers_sha256: "a".repeat(64),
    },
    receipt_signature: "ed25519_fixture_valid_signature_000000000000000000000000",
  };
  const receiptBox = page.getByLabel(/Nội dung biên lai JSON/);
  await receiptBox.fill(JSON.stringify(validReceipt));
  await page.getByRole("button", { name: "Xác minh chữ ký Ed25519" }).click();
  await expect(page.getByText(/Chữ ký Ed25519 hợp lệ — Điểm số và mã băm bài làm nguyên vẹn/)).toBeVisible();

  const tamperedReceipt = {
    ...validReceipt,
    receipt: { ...validReceipt.receipt, score: 2 },
  };
  await receiptBox.fill(JSON.stringify(tamperedReceipt));
  await page.getByRole("button", { name: "Xác minh chữ ký Ed25519" }).click();
  await expect(page.getByText(/Chữ ký Ed25519 không hợp lệ — Biên lai đã bị sửa đổi/)).toBeVisible();

  await page.getByRole("button", { name: "Chạy dọn dữ liệu quá hạn ngay" }).click();
  await expect(page.getByLabel("Thông báo hệ thống")).toContainText("2 sự kiện (>14 ngày), 1 phiên (>30 ngày)");

  await page.getByRole("link", { name: "Kết quả & Cảnh báo" }).click();
  await page.getByRole("button", { name: /Chi tiết phiên s2/ }).click();
  await page.getByRole("button", { name: "Thu hồi phiên" }).click();
  await page.getByLabel("Lý do thu hồi phiên khẩn cấp").fill("Vi phạm quy chế phòng thi");
  await page.getByRole("button", { name: "Xác nhận thu hồi" }).click();
  await expect(page.getByRole("row", { name: /student2/ })).toContainText("Đã thu hồi");
});

test("supports Word (.docx) import, inline question authoring, exam management, and student account lifecycle", async ({ page }) => {
  await page.goto("/login");
  await login(page, "teacher");
  await expect(page).toHaveURL(/\/results$/);

  // 1. Download real Word template, upload it, and add a 4th question directly on web
  await page.getByRole("link", { name: "Tạo đề thi mới" }).click();
  const docxDownloadPromise = page.waitForEvent("download");
  await page.getByRole("button", { name: "Mẫu Word" }).click();
  const docxDownload = await docxDownloadPromise;
  const docxPath = await docxDownload.path();
  expect(docxPath).toBeTruthy();

  await page.locator('input[type="file"]').setInputFiles({
    name: "de-mau.docx",
    mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    buffer: await readFile(docxPath!),
  });
  await expect(page.getByText("3 câu hỏi", { exact: true })).toBeVisible();
  await expect(page.getByLabel("Thông báo hệ thống")).toContainText('Đã nhập 3 câu hỏi từ "de-mau.docx"');
  await page.getByRole("button", { name: "Đóng thông báo" }).first().click();
  await expect(page.getByText(/FLAG_SECURE/)).toBeVisible();

  await page.getByRole("button", { name: "Thêm câu hỏi" }).click();
  await page.getByLabel("Nội dung câu hỏi").fill("Chuỗi băm Audit Log dùng thuật toán nào?");
  await page.getByLabel("Lựa chọn A", { exact: true }).fill("HMAC-SHA256");
  await page.getByLabel("Lựa chọn B", { exact: true }).fill("MD5");
  await page.getByRole("button", { name: "Lưu câu hỏi" }).click();
  await expect(page.getByText("4 câu hỏi")).toBeVisible();

  // Verify schedule UX guardrails: close time is locked until open time is chosen, and requires >= +5 minutes
  await page.getByRole("button", { name: "Hẹn giờ mở tự động" }).click();
  const closesInput = page.locator("#create-closes-at");
  await expect(closesInput).toBeDisabled();
  await page.getByLabel("Giờ tự động mở đề (UTC+7)").fill("2026-12-20T08:00");
  await expect(closesInput).toBeEnabled();
  await expect(closesInput).toHaveAttribute("min", "2026-12-20T08:05");
  await closesInput.fill("2026-12-20T08:02");
  await expect(page.getByRole("main").getByRole("alert")).toContainText("ít nhất 5 phút");
  await expect(page.getByRole("button", { name: "Tạo đề thi" })).toBeDisabled();
  await page.getByRole("button", { name: "+5 phút" }).click();
  await expect(closesInput).toHaveValue("2026-12-20T08:05");
  await expect(page.getByRole("button", { name: "Tạo đề thi" })).toBeEnabled();

  // 2. Manage exams: publish draft exam, close, edit unused exam content/questions, verify locked edit/delete, delete unused exam
  await page.getByRole("link", { name: "Quản lý đề thi" }).click();
  await expect(page).toHaveURL(/\/exams$/);
  await page.getByRole("button", { name: "Phát đề de-moi" }).click();
  await expect(page.getByRole("row", { name: /de-moi/ })).toContainText("Đang mở thi");
  await page.getByRole("button", { name: "Đóng đề de-moi" }).click();
  await expect(page.getByRole("row", { name: /de-moi/ })).toContainText("Đã đóng");

  // Edit unused exam (0 sessions): Save stays disabled until something changes, then update title and add a 3rd question
  await page.getByRole("button", { name: "Xem đề de-moi" }).click();
  await page.getByRole("button", { name: "Chỉnh sửa đề thi" }).click();
  await expect(page.getByRole("button", { name: "Lưu thay đổi" })).toBeDisabled();
  await page.getByLabel("Tên đề thi", { exact: true }).fill("Đề thi đã chỉnh sửa");
  await expect(page.getByRole("button", { name: "Lưu thay đổi" })).toBeEnabled();
  await page.getByRole("button", { name: "Thêm câu hỏi" }).click();
  await page.getByLabel("Nội dung câu hỏi").fill("Argon2id dùng để băm gì?");
  await page.getByLabel("Lựa chọn A", { exact: true }).fill("Mật khẩu");
  await page.getByLabel("Lựa chọn B", { exact: true }).fill("Hình ảnh");
  await page.getByRole("button", { name: "Lưu câu hỏi" }).click();
  await page.getByRole("button", { name: "Lưu thay đổi" }).click();
  await expect(page.getByRole("row", { name: /de-moi/ })).toContainText("Đề thi đã chỉnh sửa");
  await expect(page.getByText("Argon2id dùng để băm gì?")).toBeVisible();

  // Inspect exam with existing sessions: locked from content edit and deletion
  await page.getByRole("button", { name: "Xem đề ky-thi" }).click();
  await expect(page.getByText("Ed25519 dùng để làm gì?")).toBeVisible();
  await expect(page.getByText("Khóa sửa nội dung")).toBeVisible();
  await page.getByRole("button", { name: "Xóa đề ky-thi" }).click();
  await expect(page.getByRole("main").getByRole("alert")).toContainText("Không thể xóa đề");
  await page.getByRole("button", { name: "Xóa đề de-moi" }).click();
  await page.getByRole("button", { name: "Xác nhận xóa đề de-moi" }).click();
  await expect(page.getByLabel("Thông báo hệ thống")).toContainText("Đã xóa đề thi");

  // 3. Manage student accounts: create new student, lock/unlock, verify locked delete on student1, delete unused sv2026_01
  await page.getByRole("link", { name: "Quản lý thí sinh" }).click();
  await expect(page).toHaveURL(/\/students$/);
  await page.getByLabel("Mã thí sinh", { exact: true }).fill("sv2026_01");
  await page.getByLabel("Mật khẩu khởi tạo").fill("Atbmtt@2026!");
  await page.getByRole("button", { name: "Tạo thí sinh" }).click();
  await expect(page.getByRole("row", { name: /sv2026_01/ })).toBeVisible();

  await page.getByRole("button", { name: "Khóa tài khoản student2" }).click();
  await expect(page.getByRole("row", { name: /student2/ })).toContainText("Đã khóa");
  await page.getByRole("button", { name: "Mở khóa tài khoản student2" }).click();
  await expect(page.getByRole("row", { name: /student2/ })).toContainText("Đang hoạt động");

  await page.getByRole("button", { name: "Xóa thí sinh student1" }).click();
  await expect(page.getByLabel("Thông báo hệ thống")).toContainText("Không thể xóa tài khoản");
  await page.getByRole("button", { name: "Xóa thí sinh sv2026_01" }).click();
  await page.getByRole("button", { name: "Xác nhận xóa thí sinh sv2026_01" }).click();
  await expect(page.getByLabel("Thông báo hệ thống")).toContainText('Đã xóa tài khoản thí sinh "sv2026_01"');
  await expect(page.getByRole("row", { name: /sv2026_01/ })).toHaveCount(0);
});
