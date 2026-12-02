import { useEffect, useRef, useState } from "react";
import { api, post } from "../api";
import { Badge, ErrorNote } from "./UI";

type ProcessingJob = {
  id: string;
  scan_id: string;
  status: string;
  attempts: number;
  progress: number;
  error?: string | null;
};

type Props = {
  siteId: string;
  scanId: string;
  canEdit: boolean;
  onComplete: () => void;
};

export default function ProcessingStatus({
  siteId,
  scanId,
  canEdit,
  onComplete,
}: Props) {
  const [job, setJob] = useState<ProcessingJob | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [revision, setRevision] = useState(0);
  const complete = useRef(onComplete);
  complete.current = onComplete;

  useEffect(() => {
    let active = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let sawRunning = false;

    setJob(null);
    setError("");

    async function poll() {
      try {
        const rows = await api<ProcessingJob[]>(
          `/jobs?site_id=${encodeURIComponent(siteId)}`
        );
        if (!active) return;

        const current = rows.find((row) => row.scan_id === scanId) || null;
        setJob(current);

        if (current && ["queued", "running"].includes(current.status)) {
          sawRunning = true;
          timer = setTimeout(poll, 2000);
        } else if (sawRunning && current?.status === "completed") {
          complete.current();
        }
      } catch (e: any) {
        if (active)
          setError(e?.message || "Status pemrosesan tidak dapat dibaca.");
      }
    }

    poll();
    return () => {
      active = false;
      if (timer) clearTimeout(timer);
    };
  }, [siteId, scanId, revision]);

  async function start() {
    setBusy(true);
    setError("");
    try {
      await post(
        job?.status === "failed"
          ? `/jobs/${job.id}/retry`
          : `/scans/${scanId}/prepare`
      );
      setRevision((value) => value + 1);
    } catch (e: any) {
      setError(e?.message || "Gagal menyiapkan indeks spasial.");
    } finally {
      setBusy(false);
    }
  }

  const isRunning = Boolean(job && ["queued", "running"].includes(job.status));
  const progress = Math.max(0, Math.min(1, Number(job?.progress) || 0));

  return (
    <div className="processing-status" aria-live="polite">
      <div>
        <strong>Indeks spasial 3D</strong>
        <span>
          {job?.status === "completed"
            ? "Siap · pencarian titik berdasarkan area telah diindeks."
            : isRunning
            ? `Pemrosesan berjalan · percobaan ${job?.attempts || 1}`
            : job?.status === "failed"
            ? "Persiapan indeks gagal. Periksa pesan kesalahan atau coba ulang."
            : "Opsional untuk scan besar. Mempercepat pencarian titik saat area dipilih."}
        </span>
      </div>

      {job && <Badge value={job.status} />}

      {isRunning && (
        <progress
          aria-label="Progres pembuatan indeks spasial"
          value={progress}
          max={1}
        />
      )}

      {canEdit && (!job || job.status === "failed") && (
        <button
          className="button secondary small"
          type="button"
          disabled={busy}
          onClick={start}
        >
          {busy ? "Menyiapkan…" : job ? "Coba ulang indeks" : "Buat indeks"}
        </button>
      )}

      <ErrorNote message={error || job?.error || ""} />
    </div>
  );
}
