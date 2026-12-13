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
  await expect(page.getByText("Rời ứng dụng trong phiên thi")).toBeVisible();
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
  await expect(page.getByRole("status")).toContainText("2 câu · 1 thí sinh");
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
  await page.getByRole("button", { name: "Chạy dọn dữ liệu quá hạn ngay" }).click();
  await expect(page.getByRole("status")).toContainText("2 sự kiện (>14 ngày), 1 phiên (>30 ngày)");

  await page.getByRole("link", { name: "Kết quả & Cảnh báo" }).click();
  await page.getByRole("button", { name: /Chi tiết phiên s2/ }).click();
  await page.getByRole("button", { name: "Thu hồi phiên" }).click();
  await page.getByLabel("Lý do thu hồi phiên khẩn cấp").fill("Vi phạm quy chế phòng thi");
  await page.getByRole("button", { name: "Xác nhận thu hồi" }).click();
  await expect(page.getByRole("row", { name: /student2/ })).toContainText("Đã thu hồi");
});
