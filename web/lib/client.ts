export async function dashboardRequest<T>(path: string, options?: RequestInit): Promise<T> {
  const response = await fetch("/api/dashboard/" + path, { cache: "no-store", ...options });
  const data = await response.json();
  if (!response.ok) {
    if (response.status === 401 && path !== "login") window.location.replace("/login?expired=1");
    throw new Error(data.message ?? "Không thể xử lý yêu cầu. Hãy thử lại.");
  }
  return data as T;
}

export function postJson(body: unknown): RequestInit {
  return { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) };
}

export function putJson(body: unknown): RequestInit {
  return { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) };
}

export function patchJson(body: unknown): RequestInit {
  return { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) };
}

export function downloadFile(filename: string, content: string | BlobPart, type: string) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1_000);
}

export async function downloadDashboardBinary(path: string, filename: string): Promise<void> {
  const response = await fetch("/api/dashboard/" + path, { cache: "no-store" });
  if (!response.ok) {
    if (response.status === 401) window.location.replace("/login?expired=1");
    throw new Error("Không thể tải tệp mẫu. Hãy thử lại.");
  }
  const blob = await response.blob();
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1_000);
}
