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

export function downloadFile(filename: string, text: string, type: string) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1_000);
}
