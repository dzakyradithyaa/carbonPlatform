import { useRef } from "react";
import { Loader2, X } from "lucide-react";
import { DARK_GREEN, DARK_GREEN_TINT } from "./Navbar";

export type UploadPhase = "idle" | "uploading" | "processing";

export type UploadProgressState = {
  phase: UploadPhase;
  percent: number;
  loadedBytes: number;
  totalBytes: number;
  speedBps: number;
  label: string;
};

export const INITIAL_UPLOAD_STATE: UploadProgressState = {
  phase: "idle",
  percent: 0,
  loadedBytes: 0,
  totalBytes: 0,
  speedBps: 0,
  label: "",
};

function getCsrfToken(): string {
  const match = document.cookie
    .split("; ")
    .find((row) => row.toLowerCase().includes("csrf"));
  return match ? decodeURIComponent(match.split("=")[1] || "") : "";
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB"];
  const idx = Math.min(
    Math.floor(Math.log(bytes) / Math.log(1024)),
    units.length - 1
  );
  const val = bytes / Math.pow(1024, idx);
  return `${val >= 100 || idx === 0 ? val.toFixed(0) : val.toFixed(1)} ${
    units[idx]
  }`;
}

function parseErrorResponse(xhr: XMLHttpRequest): string {
  let payload: any = null;
  try {
    payload = xhr.responseText ? JSON.parse(xhr.responseText) : null;
  } catch {
    payload = null;
  }

  if (typeof payload?.detail === "string") return payload.detail;
  if (Array.isArray(payload?.detail)) {
    const joined = payload.detail
      .map((err: any) => {
        const loc = Array.isArray(err?.loc) ? err.loc.slice(1).join(".") : "";
        return loc ? `${loc}: ${err?.msg || "tidak valid"}` : err?.msg;
      })
      .filter(Boolean)
      .join(" | ");
    if (joined) return joined;
  }
  if (payload?.detail?.message) return payload.detail.message;
  if (payload?.message) return payload.message;
  return `Gagal mengunggah (HTTP ${xhr.status}).`;
}

function sendXhrWithProgress<T>({
  fullUrl,
  body,
  contentType,
  processingLabel,
  onProgress,
  onXhrReady,
}: {
  fullUrl: string;
  body: Document | XMLHttpRequestBodyInit;
  contentType?: string;
  processingLabel: string;
  onProgress: (state: UploadProgressState) => void;
  onXhrReady?: (xhr: XMLHttpRequest) => void;
}): Promise<T> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    onXhrReady?.(xhr);

    xhr.open("POST", fullUrl, true);
    xhr.withCredentials = true;
    xhr.setRequestHeader("Accept", "application/json");
    if (contentType) {
      xhr.setRequestHeader("Content-Type", contentType);
    }

    const csrf = getCsrfToken();
    if (csrf) {
      xhr.setRequestHeader("X-CSRF-Token", csrf);
    }

    const startedAt = performance.now();
    let lastLoaded = 0;
    let lastTime = startedAt;
    let smoothSpeed = 0;

    onProgress({
      phase: "uploading",
      percent: 0,
      loadedBytes: 0,
      totalBytes: body instanceof File ? body.size : 0,
      speedBps: 0,
      label: "Menyiapkan unggahan…",
    });

    xhr.upload.onprogress = (event) => {
      if (!event.lengthComputable) return;
      const now = performance.now();
      const dt = (now - lastTime) / 1000;
      if (dt >= 0.15) {
        const instantSpeed = (event.loaded - lastLoaded) / dt;
        smoothSpeed =
          smoothSpeed > 0
            ? smoothSpeed * 0.7 + instantSpeed * 0.3
            : instantSpeed;
        lastLoaded = event.loaded;
        lastTime = now;
      }

      const percent = Math.min(
        100,
        Math.round((event.loaded / event.total) * 100)
      );

      if (percent >= 100) {
        onProgress({
          phase: "processing",
          percent: 100,
          loadedBytes: event.total,
          totalBytes: event.total,
          speedBps: smoothSpeed,
          label: processingLabel,
        });
      } else {
        onProgress({
          phase: "uploading",
          percent,
          loadedBytes: event.loaded,
          totalBytes: event.total,
          speedBps: smoothSpeed,
          label: "Mengunggah berkas…",
        });
      }
    };

    xhr.upload.onload = () => {
      onProgress({
        phase: "processing",
        percent: 100,
        loadedBytes: lastLoaded,
        totalBytes: lastLoaded,
        speedBps: 0,
        label: processingLabel,
      });
    };

    xhr.onload = () => {
      onProgress(INITIAL_UPLOAD_STATE);
      if (xhr.status >= 200 && xhr.status < 300) {
        let payload: any = null;
        try {
          payload = xhr.responseText ? JSON.parse(xhr.responseText) : null;
        } catch {
          payload = null;
        }
        resolve(payload as T);
      } else {
        reject(new Error(parseErrorResponse(xhr)));
      }
    };

    xhr.onerror = () => {
      onProgress(INITIAL_UPLOAD_STATE);
      reject(new Error("Koneksi terputus saat mengunggah berkas."));
    };

    xhr.onabort = () => {
      onProgress(INITIAL_UPLOAD_STATE);
      reject(new Error("Unggahan dibatalkan."));
    };

    xhr.send(body);
  });
}

/** Untuk FormData ukuran kecil (mis. CSV) */
export function uploadWithProgress<T = any>({
  url,
  formData,
  processingLabel = "Memproses data di server…",
  onProgress,
  onXhrReady,
}: {
  url: string;
  formData: FormData;
  processingLabel?: string;
  onProgress: (state: UploadProgressState) => void;
  onXhrReady?: (xhr: XMLHttpRequest) => void;
}): Promise<T> {
  const fullUrl = url.startsWith("/api") ? url : `/api${url}`;
  return sendXhrWithProgress<T>({
    fullUrl,
    body: formData,
    processingLabel,
    onProgress,
    onXhrReady,
  });
}

/** Streaming binary langsung untuk file besar (GeoTIFF .tiff & LiDAR) tanpa overhead multipart */
export function uploadFileStreamWithProgress<T = any>({
  url,
  file,
  params = {},
  processingLabel = "Memproses data di server…",
  onProgress,
  onXhrReady,
}: {
  url: string;
  file: File;
  params?: Record<string, string>;
  processingLabel?: string;
  onProgress: (state: UploadProgressState) => void;
  onXhrReady?: (xhr: XMLHttpRequest) => void;
}): Promise<T> {
  const base = url.startsWith("/api") ? url : `/api${url}`;
  const qs = new URLSearchParams({ filename: file.name, ...params });
  return sendXhrWithProgress<T>({
    fullUrl: `${base}?${qs.toString()}`,
    body: file,
    contentType: "application/octet-stream",
    processingLabel,
    onProgress,
    onXhrReady,
  });
}

export function UploadProgressBar({
  state,
  onCancel,
}: {
  state: UploadProgressState;
  onCancel?: () => void;
}) {
  const styleInjected = useRef(false);
  if (state.phase === "idle") return null;

  const isProcessing = state.phase === "processing";

  return (
    <div
      role="status"
      aria-live="polite"
      style={{
        display: "flex",
        flexDirection: "column",
        gap: 7,
        padding: "10px 12px",
        borderRadius: 8,
        background: DARK_GREEN_TINT,
        borderWidth: 1,
        borderStyle: "solid",
        borderColor: "#cce3d4",
      }}
    >
      {!styleInjected.current && (
        <style>{`
          @keyframes primestepUploadShimmer {
            0% { background-position: 200% 0; }
            100% { background-position: -200% 0; }
          }
          @keyframes primestepServerPulse {
            0% { transform: translateX(-100%); }
            100% { transform: translateX(260%); }
          }
          @keyframes primestepSpin {
            to { transform: rotate(360deg); }
          }
        `}</style>
      )}

      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 8,
        }}
      >
        <div
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: 6,
            minWidth: 0,
            fontSize: 12,
            fontWeight: 600,
            color: DARK_GREEN,
          }}
        >
          <Loader2
            size={14}
            style={{
              flex: "none",
              animation: "primestepSpin 0.9s linear infinite",
            }}
          />
          <span
            style={{
              whiteSpace: "nowrap",
              overflow: "hidden",
              textOverflow: "ellipsis",
            }}
          >
            {state.label}
          </span>
        </div>

        <div
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: 6,
            flex: "none",
          }}
        >
          {!isProcessing && (
            <span
              style={{
                fontSize: 12,
                fontWeight: 700,
                color: DARK_GREEN,
                fontVariantNumeric: "tabular-nums",
              }}
            >
              {state.percent}%
            </span>
          )}

          {onCancel && !isProcessing && (
            <button
              type="button"
              onClick={onCancel}
              title="Batalkan unggahan"
              aria-label="Batalkan unggahan"
              style={{
                width: 20,
                height: 20,
                display: "grid",
                placeItems: "center",
                border: 0,
                borderRadius: 4,
                background: "rgba(30, 86, 49, 0.12)",
                color: DARK_GREEN,
                cursor: "pointer",
              }}
            >
              <X size={12} />
            </button>
          )}
        </div>
      </div>

      {/* Track Progress Bar */}
      <div
        style={{
          width: "100%",
          height: 7,
          borderRadius: 99,
          background: "rgba(30, 86, 49, 0.15)",
          overflow: "hidden",
          position: "relative",
        }}
      >
        {isProcessing ? (
          <div
            style={{
              width: "42%",
              height: "100%",
              borderRadius: 99,
              background: `linear-gradient(90deg, transparent, ${DARK_GREEN}, #2e7d32, transparent)`,
              animation: "primestepServerPulse 1.35s ease-in-out infinite",
            }}
          />
        ) : (
          <div
            style={{
              width: `${Math.max(3, state.percent)}%`,
              height: "100%",
              borderRadius: 99,
              background: `linear-gradient(90deg, ${DARK_GREEN} 0%, #2e7d32 50%, ${DARK_GREEN} 100%)`,
              backgroundSize: "200% 100%",
              animation: "primestepUploadShimmer 1.6s linear infinite",
              transition: "width 0.18s ease-out",
            }}
          />
        )}
      </div>

      {/* Detail Byte & Kecepatan */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          fontSize: 11,
          color: "#43594a",
          fontVariantNumeric: "tabular-nums",
        }}
      >
        {isProcessing ? (
          <span>Berkas diterima penuh · Sedang menyinkronkan data…</span>
        ) : (
          <>
            <span>
              {formatBytes(state.loadedBytes)} / {formatBytes(state.totalBytes)}
            </span>
            <span>
              {state.speedBps > 0 ? `${formatBytes(state.speedBps)}/dtk` : ""}
            </span>
          </>
        )}
      </div>
    </div>
  );
}
