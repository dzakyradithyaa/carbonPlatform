export class ApiError extends Error {
  status: number;
  detail: any;

  constructor(message: string, status: number, detail: any) {
    super(message);
    this.status = status;
    this.detail = detail;
  }
}

function getCsrfToken(): string | undefined {
  if (typeof document === "undefined") return undefined;

  return document.cookie
    .split("; ")
    .find((cookie) => cookie.startsWith("primestep_csrf="))
    ?.split("=")
    .slice(1)
    .join("=");
}

function getErrorMessage(data: any, fallback: string): string {
  const detail = data?.detail;

  const message =
    typeof detail === "string"
      ? detail
      : Array.isArray(detail)
      ? detail
          .map(
            (item: any) => `${item.loc?.slice(1).join(".") || ""}: ${item.msg}`
          )
          .join("; ")
      : detail?.message || (detail ? JSON.stringify(detail) : "");

  return message || fallback;
}

export async function api<T = any>(
  path: string,
  options: RequestInit = {}
): Promise<T> {
  const headers = new Headers(options.headers);

  if (options.body && !(options.body instanceof FormData)) {
    headers.set("Content-Type", "application/json");
  }

  if (
    options.method &&
    !["GET", "HEAD"].includes(options.method.toUpperCase())
  ) {
    const token = getCsrfToken();
    if (token) {
      headers.set("X-CSRF-Token", decodeURIComponent(token));
    }
  }

  const response = await fetch(`/api${path}`, {
    ...options,
    headers,
    credentials: "same-origin",
  });

  if (!response.ok) {
    const data = await response
      .json()
      .catch(() => ({ detail: response.statusText }));

    throw new ApiError(
      getErrorMessage(data, "Permintaan belum berhasil. Coba lagi."),
      response.status,
      data?.detail
    );
  }

  if (response.status === 204) {
    return undefined as T;
  }

  return response.json();
}

export const post = <T = any>(path: string, body?: unknown) =>
  api<T>(path, {
    method: "POST",
    body:
      body instanceof FormData
        ? body
        : body === undefined
        ? undefined
        : JSON.stringify(body),
  });

/**
 * Mengirim FormData menggunakan XMLHttpRequest agar progress transfer
 * unggah dapat dipantau dari browser.
 *
 * Progress 100% berarti transfer request selesai dikirim, bukan berarti
 * pemrosesan berkas di backend sudah selesai.
 */
export function uploadWithProgress<T = any>(
  path: string,
  body: FormData,
  onProgress?: (loaded: number, total: number | null) => void
): Promise<T> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();

    xhr.open("POST", `/api${path}`);
    xhr.withCredentials = true;

    const token = getCsrfToken();

    if (token) {
      xhr.setRequestHeader("X-CSRF-Token", decodeURIComponent(token));
    }

    xhr.upload.onprogress = (event) => {
      onProgress?.(event.loaded, event.lengthComputable ? event.total : null);
    };

    xhr.onload = () => {
      let data: any;

      if (xhr.responseText) {
        try {
          data = JSON.parse(xhr.responseText);
        } catch {
          data = { detail: xhr.responseText };
        }
      }

      if (xhr.status >= 200 && xhr.status < 300) {
        resolve(data as T);
        return;
      }

      reject(
        new ApiError(
          getErrorMessage(
            data,
            xhr.statusText || "Unggah berkas gagal. Silakan coba kembali."
          ),
          xhr.status,
          data?.detail
        )
      );
    };

    xhr.onerror = () => {
      reject(
        new ApiError(
          "Koneksi terputus saat mengunggah berkas. Periksa jaringan dan coba kembali.",
          0,
          null
        )
      );
    };

    xhr.onabort = () => {
      reject(new ApiError("Unggah berkas dibatalkan.", 0, null));
    };

    xhr.send(body);
  });
}

export const patch = <T = any>(path: string, body: unknown) =>
  api<T>(path, {
    method: "PATCH",
    body: JSON.stringify(body),
  });

export const query = (params: Record<string, unknown>) =>
  new URLSearchParams(
    Object.entries(params)
      .filter(([, value]) => value !== "" && value != null)
      .map(([key, value]) => [key, String(value)])
  ).toString();
