import { useEffect, useState } from "react";
import type { CSSProperties } from "react";
import {
  Plus,
  Upload,
  CalendarDays,
  FileSpreadsheet,
  Layers,
  ArrowUpRight,
  Download,
  CheckCircle2,
  Pencil,
  FileCheck2,
  AlertCircle,
  Trash2,
  Search,
  ChevronDown,
  ChevronUp,
} from "lucide-react";
import type { Site, Survey, User } from "../types";
import { formatDate, statusLabels } from "../types";
import { api, post, patch, query } from "../api";
import { Badge, Empty, ErrorNote, Modal } from "./UI";
import DataImportModal from "./DataImportModal";

const DARK_GREEN = "#1e5631";
const DARK_GREEN_HOVER = "#164225";
const DARK_GREEN_SOFT = "#e8f3ec";
const DARK_GREEN_TINT = "#f1f6f3";
const FONT_STACK = '"Ubuntu", "Segoe UI", system-ui, sans-serif';

function useIsCompact(breakpoint = 768) {
  const [compact, setCompact] = useState(() =>
    typeof window !== "undefined" ? window.innerWidth <= breakpoint : false
  );

  useEffect(() => {
    const mq = window.matchMedia(`(max-width: ${breakpoint}px)`);
    const update = () => setCompact(mq.matches);
    update();
    mq.addEventListener("change", update);
    return () => mq.removeEventListener("change", update);
  }, [breakpoint]);

  return compact;
}

const inputStyle: CSSProperties = {
  width: "100%",
  height: 36,
  padding: "0 11px",
  borderRadius: 7,
  border: "1px solid #d5dbe0",
  background: "#ffffff",
  color: "#191919",
  fontFamily: FONT_STACK,
  fontSize: 13,
  boxSizing: "border-box",
  outline: "none",
};

const textareaStyle: CSSProperties = {
  width: "100%",
  padding: "9px 11px",
  borderRadius: 7,
  border: "1px solid #d5dbe0",
  background: "#ffffff",
  color: "#191919",
  fontFamily: FONT_STACK,
  fontSize: 13,
  lineHeight: 1.45,
  boxSizing: "border-box",
  outline: "none",
  resize: "vertical",
};

const labelTitleStyle: CSSProperties = {
  display: "block",
  fontSize: 12,
  fontWeight: 600,
  color: "#2b333b",
  marginBottom: 5,
};

const hintTextStyle: CSSProperties = {
  margin: "4px 0 0",
  fontSize: 11,
  lineHeight: 1.4,
  color: "#6b747d",
};

function committedImportLabel(status: string) {
  return status === "committed" ? "Hapus hasil impor" : "Hapus pratinjau impor";
}

function PrimaryCta({
  label,
  busyLabel,
  busy,
  disabled,
  type = "submit",
  onClick,
  icon,
}: {
  label: string;
  busyLabel?: string;
  busy?: boolean;
  disabled?: boolean;
  type?: "submit" | "button";
  onClick?: () => void;
  icon?: React.ReactNode;
}) {
  const [hovered, setHovered] = useState(false);
  const isDisabled = Boolean(disabled || busy);

  return (
    <button
      type={type}
      disabled={isDisabled}
      onClick={onClick}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      style={{
        height: 36,
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "center",
        gap: 7,
        padding: "0 16px",
        borderRadius: 7,
        border: `1px solid ${isDisabled ? "#cbd2d9" : "#184728"}`,
        background: isDisabled
          ? "#cbd2d9"
          : hovered
          ? DARK_GREEN_HOVER
          : DARK_GREEN,
        color: "#ffffff",
        fontFamily: FONT_STACK,
        fontSize: 12.5,
        fontWeight: 600,
        cursor: isDisabled ? "not-allowed" : "pointer",
        whiteSpace: "nowrap",
        transition: "background-color 0.15s ease",
      }}
    >
      {icon}
      <span>{busy ? busyLabel || "Menyimpan…" : label}</span>
    </button>
  );
}

function SecondaryCta({
  label = "Batal",
  disabled,
  onClick,
  icon,
}: {
  label?: string;
  disabled?: boolean;
  onClick: () => void;
  icon?: React.ReactNode;
}) {
  const [hovered, setHovered] = useState(false);

  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      style={{
        height: 36,
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "center",
        gap: 7,
        padding: "0 14px",
        borderRadius: 7,
        border: "1px solid #d5dbe0",
        background: hovered && !disabled ? "#f3f5f7" : "#ffffff",
        color: "#374151",
        fontFamily: FONT_STACK,
        fontSize: 12.5,
        fontWeight: 600,
        cursor: disabled ? "not-allowed" : "pointer",
        opacity: disabled ? 0.5 : 1,
        whiteSpace: "nowrap",
        transition: "background-color 0.15s ease",
      }}
    >
      {icon}
      <span>{label}</span>
    </button>
  );
}

export default function DataPage({
  site,
  surveys,
  survey,
  user,
  onSelect,
  onRefresh,
  notify,
}: {
  site: Site;
  surveys: Survey[];
  survey?: Survey;
  user: User;
  onSelect: (id: string) => void;
  onRefresh: () => void;
  notify: (m: string) => void;
}) {
  const isMobile = useIsCompact(768);
  const [dialog, setDialog] = useState("");
  const [layers, setLayers] = useState<any[]>([]);
  const [lidarScans, setLidarScans] = useState<any[]>([]);
  const [deletingScanId, setDeletingScanId] = useState<string | null>(null);
  const [layersLoading, setLayersLoading] = useState(false);
  const [imports, setImports] = useState<any[]>([]);
  const [carbonEstimates, setCarbonEstimates] = useState<any[]>([]);
  const [currentTrees, setCurrentTrees] = useState<any[]>([]);
  const [importSearch, setImportSearch] = useState("");
  const [expandedImportIds, setExpandedImportIds] = useState<string[]>([]);
  const [importDetails, setImportDetails] = useState<Record<string, any>>({});
  const [loadingImportId, setLoadingImportId] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [editing, setEditing] = useState<Survey | undefined>();
  const [refresh, setRefresh] = useState(0);
  const [hoveredCard, setHoveredCard] = useState<string | null>(null);
  const [expandedSurveyIds, setExpandedSurveyIds] = useState<string[]>([]);
  const [hoveredAction, setHoveredAction] = useState<string | null>(null);
  const [deletingBatchId, setDeletingBatchId] = useState<string | null>(null);
  const canEdit = user.role !== "viewer";

  useEffect(() => {
    let active = true;
    setError("");
    setLayers([]);
    setLayersLoading(Boolean(survey));

    // Layer yang didaftarkan manual berada di tabel DatasetLayer, sedangkan
    // GeoTIFF hasil unggahan disimpan sebagai aset per survei di modul LiDAR.
    // Ambil keduanya agar halaman Sumber Data menampilkan sumber yang sama
    // dengan yang tersedia pada halaman Peta.
    if (survey) {
      Promise.all([
        api<any[]>(
          `/layers?${query({ site_id: site.id, survey_id: survey.id })}`
        ),
        api<any>(
          `/surveys/${encodeURIComponent(survey.id)}/multispectral`
        ).catch(() => null),
        api<any[]>(`/scans?${query({ site_id: site.id })}`).catch(() => []),
      ])
        .then(([registeredLayers, raster, scans]) => {
          if (!active) return;
          const merged = [
            ...(Array.isArray(registeredLayers) ? registeredLayers : []),
          ];
          const tileUrl = raster?.tile_url || raster?.url || raster?.tiles?.[0];
          if (raster?.available || tileUrl) {
            merged.unshift({
              id: `survey-multispectral:${survey.id}`,
              site_id: site.id,
              survey_id: survey.id,
              name: raster.name || "GeoTIFF multispektral",
              kind: raster.composite || "multispectral",
              crs: raster.crs || "—",
              tile_url: tileUrl || "",
              source_type: "GeoTIFF",
              is_native_raster: true,
            });
          }
          // Hindari duplikasi jika sumber yang sama juga pernah didaftarkan
          // sebagai DatasetLayer.
          const seen = new Set<string>();
          setLidarScans(
            (Array.isArray(scans) ? scans : []).filter(
              (scan) => scan.survey_id === survey.id && !scan.is_demo
            )
          );
          setLayers(
            merged.filter((layer) => {
              if (layer.survey_id !== survey.id) return false;
              const key = String(
                layer.id || layer.tile_url || layer.name || ""
              );
              if (!key || seen.has(key)) return false;
              seen.add(key);
              return true;
            })
          );
        })
        .catch((e) => {
          if (active)
            setError(e.message || "Gagal memuat lapisan untuk survei aktif.");
        })
        .finally(() => {
          if (active) setLayersLoading(false);
        });
    } else {
      setLayers([]);
      setLidarScans([]);
      setLayersLoading(false);
    }

    if (canEdit) {
      api<any[]>(`/imports?site_id=${site.id}`)
        .then(setImports)
        .catch((e) => setError(e.message));
    } else {
      setImports([]);
    }
    if (survey) {
      api<any[]>(`/carbon/estimates?${query({ site_id: site.id })}`)
        .then(setCarbonEstimates)
        .catch(() => setCarbonEstimates([]));
      api<any[]>(`/trees?${query({ site_id: site.id, survey_id: survey.id })}`)
        .then(setCurrentTrees)
        .catch(() => setCurrentTrees([]));
    } else {
      setCarbonEstimates([]);
      setCurrentTrees([]);
    }

    return () => {
      active = false;
    };
  }, [site.id, survey?.id, refresh, canEdit]);

  const saved = () => {
    setDialog("");
    setEditing(undefined);
    setRefresh((n) => n + 1);
    onRefresh();
  };

  async function toggleImportDetails(batch: any) {
    const isExpanded = expandedImportIds.includes(batch.id);
    if (isExpanded) {
      setExpandedImportIds((ids) => ids.filter((id) => id !== batch.id));
      return;
    }
    setExpandedImportIds((ids) => [...ids, batch.id]);
    if (importDetails[batch.id]) return;
    setLoadingImportId(batch.id);
    try {
      const detail = await api<any>(`/imports/${encodeURIComponent(batch.id)}`);
      setImportDetails((current) => ({ ...current, [batch.id]: detail }));
    } catch (e: any) {
      setError(e?.message || "Detail riwayat impor gagal dimuat.");
    } finally {
      setLoadingImportId(null);
    }
  }

  async function deleteLidarScan(scan: any) {
    if (
      !canEdit ||
      !window.confirm(
        `Hapus scan LiDAR "${scan.name}"?\n\nBerkas LAS/LAZ, hasil analisis, registrasi, anotasi, dan tautan pohon dari scan ini akan dihapus. Tindakan tidak dapat dibatalkan.`
      )
    )
      return;
    setDeletingScanId(scan.id);
    setError("");
    try {
      await api<any>(`/scans/${encodeURIComponent(scan.id)}`, {
        method: "DELETE",
      });
      setLidarScans((current) => current.filter((item) => item.id !== scan.id));
      notify("Scan LiDAR dan aset terkait berhasil dihapus.");
      onRefresh();
    } catch (e: any) {
      setError(e?.message || "Gagal menghapus scan LiDAR.");
    } finally {
      setDeletingScanId(null);
    }
  }

  async function deleteImportBatch(batch: any) {
    const committed = batch.status === "committed";
    const message = committed
      ? `Hapus hasil impor "${batch.filename}"?\n\nSemua pohon yang dibuat oleh batch ini beserta pengukurannya dan tautan pohon pada plot akan dihapus. Riwayat audit dan data plot tetap dipertahankan.\n\nTindakan ini tidak dapat dibatalkan.`
      : `Hapus pratinjau impor "${batch.filename}"?\n\nBelum ada data inventaris yang dihapus karena batch ini belum disimpan.`;

    if (!window.confirm(message)) return;

    setDeletingBatchId(batch.id);
    setError("");
    try {
      const result = await api<any>(
        `/imports/${encodeURIComponent(batch.id)}`,
        {
          method: "DELETE",
        }
      );
      setImports((current) => current.filter((item) => item.id !== batch.id));
      setRefresh((value) => value + 1);
      onRefresh();
      notify(
        committed
          ? `${
              result.trees_deleted || 0
            } pohon dari hasil impor berhasil dihapus.`
          : "Pratinjau impor berhasil dihapus."
      );
    } catch (e: any) {
      setError(e?.message || "Gagal menghapus riwayat impor.");
    } finally {
      setDeletingBatchId(null);
    }
  }

  return (
    <div
      style={{
        padding: isMobile ? "14px 12px 28px" : "20px 24px 36px",
        maxWidth: 1320,
        margin: "0 auto",
        fontFamily: FONT_STACK,
        color: "#252b31",
        display: "flex",
        flexDirection: "column",
        gap: 18,
      }}
    >
      {/* Header Satu Halaman */}
      <div
        style={{
          display: "flex",
          alignItems: isMobile ? "flex-start" : "center",
          justifyContent: "space-between",
          flexDirection: isMobile ? "column" : "row",
          gap: 12,
          padding: isMobile ? "14px" : "16px 20px",
          background: "#ffffff",
          border: "1px solid #e1e4e7",
          borderRadius: 10,
        }}
      >
        <div style={{ minWidth: 0 }}>
          <div
            style={{
              fontSize: 10.5,
              fontWeight: 700,
              letterSpacing: "0.07em",
              textTransform: "uppercase",
              color: DARK_GREEN,
              marginBottom: 4,
            }}
          >
            DATA TERHUBUNG · {site.name}
          </div>
          <h2
            style={{
              margin: 0,
              fontSize: isMobile ? 17 : 19,
              fontWeight: 700,
              color: "#191919",
            }}
          >
            Survei &amp; Sumber Data
          </h2>
          <p
            style={{
              margin: "3px 0 0",
              fontSize: 12.5,
              color: "#657079",
            }}
          >
            Pilih survei aktif, impor inventaris pohon, atau hubungkan lapisan
            peta kawasan.
          </p>
        </div>

        {canEdit && (
          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: 8,
              width: isMobile ? "100%" : "auto",
            }}
          >
            <SecondaryCta
              label="Impor inventaris"
              disabled={!survey}
              onClick={() => setDialog("import")}
              icon={<Upload size={15} />}
            />
            <PrimaryCta
              type="button"
              label="Survei baru"
              onClick={() => {
                setEditing(undefined);
                setDialog("survey");
              }}
              icon={<Plus size={16} />}
            />
          </div>
        )}
      </div>

      <ErrorNote message={error} />

      {/* Bagian 1: Kampanye Survei */}
      <section
        style={{
          display: "flex",
          flexDirection: "column",
          gap: 10,
        }}
      >
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 8,
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <h3
              style={{
                margin: 0,
                fontSize: 14,
                fontWeight: 700,
                color: "#191919",
              }}
            >
              Kampanye survei
            </h3>
            <span
              style={{
                padding: "2px 8px",
                borderRadius: 99,
                background: "#eaedf0",
                color: "#3b434b",
                fontSize: 11,
                fontWeight: 700,
              }}
            >
              {surveys.length}
            </span>
          </div>
          <span style={{ fontSize: 11.5, color: "#737c84" }}>
            Terurut berdasarkan waktu akuisisi
          </span>
        </div>

        {surveys.length > 0 ? (
          <div
            style={{
              display: "grid",
              gridTemplateColumns: isMobile
                ? "1fr"
                : "repeat(auto-fill, minmax(min(100%, 250px), 1fr))",
              gap: 12,
            }}
          >
            {surveys.map((s) => {
              const isSelected = survey?.id === s.id;
              const isHovered = hoveredCard === s.id;
              const isExpanded = expandedSurveyIds.includes(s.id);
              return (
                <article
                  key={s.id}
                  onMouseEnter={() => setHoveredCard(s.id)}
                  onMouseLeave={() => setHoveredCard(null)}
                  style={{
                    background: "#ffffff",
                    border: `1.5px solid ${
                      isSelected
                        ? DARK_GREEN
                        : isHovered
                        ? "#b9c2ca"
                        : "#e1e4e7"
                    }`,
                    borderRadius: 10,
                    padding: "11px 13px",
                    display: "flex",
                    flexDirection: "column",
                    gap: 8,
                    minWidth: 0,
                    boxShadow: isSelected
                      ? "0 4px 14px rgba(30, 86, 49, 0.08)"
                      : "none",
                    transition:
                      "border-color 0.15s ease, box-shadow 0.15s ease",
                  }}
                >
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
                        width: 34,
                        height: 34,
                        borderRadius: 8,
                        background: isSelected ? DARK_GREEN_SOFT : "#f3f5f7",
                        color: isSelected ? DARK_GREEN : "#4b5563",
                        display: "grid",
                        placeItems: "center",
                      }}
                    >
                      <CalendarDays size={18} />
                    </div>
                    <Badge value={s.status} />
                  </div>

                  <div>
                    <h4
                      style={{
                        margin: 0,
                        fontSize: 14.5,
                        fontWeight: 700,
                        color: "#191919",
                      }}
                    >
                      {s.name}
                    </h4>
                    <p
                      style={{
                        margin: "3px 0 0",
                        fontSize: 11.5,
                        color: "#68717a",
                      }}
                    >
                      {s.acquired_at
                        ? formatDate(s.acquired_at)
                        : "Tanggal akuisisi belum diketahui"}
                      {s.is_demo && " · Data sintetis"}
                    </p>
                  </div>

                  {isExpanded && (
                    <div
                      style={{
                        fontSize: 11.5,
                        lineHeight: 1.45,
                        color: s.notes ? "#4b5563" : "#8c96a0",
                        padding: "8px 9px",
                        borderRadius: 7,
                        background: "#f7f9f8",
                      }}
                    >
                      {s.notes || "Belum ada catatan kampanye."}
                    </div>
                  )}

                  <div
                    style={{
                      paddingTop: 10,
                      borderTop: "1px solid #eef0f2",
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      gap: 8,
                    }}
                  >
                    <button
                      type="button"
                      onClick={() => onSelect(s.id)}
                      onMouseEnter={() => setHoveredAction(`use-${s.id}`)}
                      onMouseLeave={() => setHoveredAction(null)}
                      style={{
                        height: 30,
                        display: "inline-flex",
                        alignItems: "center",
                        gap: 6,
                        padding: "0 10px",
                        borderRadius: 6,
                        border: `1px solid ${
                          isSelected ? DARK_GREEN : "#d5dbe0"
                        }`,
                        background: isSelected
                          ? DARK_GREEN_SOFT
                          : hoveredAction === `use-${s.id}`
                          ? DARK_GREEN_TINT
                          : "#ffffff",
                        color:
                          isSelected || hoveredAction === `use-${s.id}`
                            ? DARK_GREEN
                            : "#252b31",
                        fontFamily: "inherit",
                        fontSize: 12,
                        fontWeight: 600,
                        cursor: "pointer",
                        transition:
                          "background-color 0.15s ease, color 0.15s ease",
                      }}
                    >
                      {isSelected ? (
                        <>
                          <CheckCircle2 size={14} /> Survei aktif
                        </>
                      ) : (
                        <>
                          Gunakan survei <ArrowUpRight size={14} />
                        </>
                      )}
                    </button>

                    <button
                      type="button"
                      onClick={() =>
                        setExpandedSurveyIds((current) =>
                          current.includes(s.id)
                            ? current.filter((id) => id !== s.id)
                            : [...current, s.id]
                        )
                      }
                      style={{
                        height: 30,
                        padding: "0 7px",
                        border: 0,
                        background: "transparent",
                        color: "#68717a",
                        fontFamily: "inherit",
                        fontSize: 11.5,
                        fontWeight: 600,
                        cursor: "pointer",
                      }}
                    >
                      {isExpanded ? "Ringkas" : "Detail"}
                    </button>
                    {canEdit && (
                      <button
                        type="button"
                        onClick={() => {
                          setEditing(s);
                          setDialog("survey");
                        }}
                        onMouseEnter={() => setHoveredAction(`edit-${s.id}`)}
                        onMouseLeave={() => setHoveredAction(null)}
                        style={{
                          height: 30,
                          display: "inline-flex",
                          alignItems: "center",
                          gap: 5,
                          padding: "0 9px",
                          borderRadius: 6,
                          border: 0,
                          background:
                            hoveredAction === `edit-${s.id}`
                              ? "#f3f4f6"
                              : "transparent",
                          color:
                            hoveredAction === `edit-${s.id}`
                              ? DARK_GREEN
                              : "#68717a",
                          fontFamily: "inherit",
                          fontSize: 12,
                          fontWeight: 600,
                          cursor: "pointer",
                        }}
                      >
                        <Pencil size={13} /> Edit
                      </button>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
        ) : (
          <div
            style={{
              background: "#ffffff",
              border: "1px solid #e1e4e7",
              borderRadius: 10,
              padding: 20,
            }}
          >
            <Empty title="Mulai dengan survei pertama">
              Buat kampanye survei untuk mengelompokkan pengamatan lapangan dan
              data pemindaian.
            </Empty>
          </div>
        )}
      </section>

      {/* Bagian 2: Lapisan Peta & Riwayat Impor (2 Kolom Sejajar) */}
      <div
        style={{
          display: "grid",
          gridTemplateColumns: isMobile ? "1fr" : "1fr 1fr",
          gap: 14,
          alignItems: "start",
        }}
      >
        {/* Lapisan Peta */}
        <section
          style={{
            background: "#ffffff",
            border: "1px solid #e1e4e7",
            borderRadius: 10,
            padding: "16px",
            display: "flex",
            flexDirection: "column",
            gap: 12,
          }}
        >
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 8,
            }}
          >
            <h3
              style={{
                margin: 0,
                display: "inline-flex",
                alignItems: "center",
                gap: 7,
                fontSize: 14,
                fontWeight: 700,
                color: "#191919",
              }}
            >
              <Layers size={16} style={{ color: DARK_GREEN }} />
              <span>Lapisan peta</span>
            </h3>

            {canEdit && (
              <button
                type="button"
                disabled={!survey}
                onClick={() => setDialog("layer")}
                onMouseEnter={() => setHoveredAction("add-layer")}
                onMouseLeave={() => setHoveredAction(null)}
                style={{
                  height: 30,
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 5,
                  padding: "0 10px",
                  borderRadius: 6,
                  border: "1px solid #d5dbe0",
                  background:
                    hoveredAction === "add-layer" && survey
                      ? DARK_GREEN_TINT
                      : "#ffffff",
                  color:
                    hoveredAction === "add-layer" && survey
                      ? DARK_GREEN
                      : "#252b31",
                  fontFamily: "inherit",
                  fontSize: 12,
                  fontWeight: 600,
                  cursor: survey ? "pointer" : "not-allowed",
                  opacity: survey ? 1 : 0.45,
                }}
              >
                <Plus size={14} /> Tambah lapisan
              </button>
            )}
          </div>

          {layersLoading ? (
            <div
              style={{ padding: "14px 4px", color: "#68717a", fontSize: 12 }}
            >
              Memuat lapisan untuk {survey?.name || "survei aktif"}…
            </div>
          ) : layers.length ? (
            <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              {layers.map((l) => (
                <div
                  key={l.id}
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: 10,
                    padding: "9px 11px",
                    borderRadius: 8,
                    background: "#f8faf9",
                    border: "1px solid #eaeeec",
                  }}
                >
                  <div
                    style={{
                      width: 32,
                      height: 32,
                      borderRadius: 7,
                      background: DARK_GREEN_SOFT,
                      color: DARK_GREEN,
                      display: "grid",
                      placeItems: "center",
                      flex: "none",
                    }}
                  >
                    <Layers size={16} />
                  </div>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <strong
                      style={{
                        display: "block",
                        fontSize: 12.5,
                        color: "#191919",
                        whiteSpace: "nowrap",
                        overflow: "hidden",
                        textOverflow: "ellipsis",
                      }}
                    >
                      {l.name}
                    </strong>
                    <small style={{ fontSize: 11, color: "#68717a" }}>
                      {l.source_type || l.kind || "Layer"} ·{" "}
                      {l.crs || "CRS belum dicatat"} ·{" "}
                      {survey?.name || "Survei aktif"}
                    </small>
                  </div>
                  <Badge value="ready" />
                </div>
              ))}
            </div>
          ) : (
            <Empty
              title={
                survey
                  ? "Belum ada lapisan pada survei ini"
                  : "Pilih survei terlebih dahulu"
              }
            >
              {survey
                ? "GeoTIFF yang sudah diunggah dan layer yang didaftarkan untuk survei aktif akan muncul di sini."
                : "Pilih kampanye survei untuk melihat lapisan peta yang terhubung."}
            </Empty>
          )}

          <div
            style={{
              borderTop: "1px solid #e8ece9",
              paddingTop: 12,
              display: "flex",
              flexDirection: "column",
              gap: 8,
            }}
          >
            <div
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
              }}
            >
              <strong style={{ fontSize: 12.5, color: "#252b31" }}>
                Layer LiDAR
              </strong>
              <Badge value={String(lidarScans.length)} />
            </div>
            {!survey ? (
              <small style={{ color: "#68717a", fontSize: 11.5 }}>
                Pilih survei untuk melihat scan LiDAR.
              </small>
            ) : lidarScans.length ? (
              lidarScans.map((scan) => (
                <div
                  key={scan.id}
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: 10,
                    padding: "9px 11px",
                    borderRadius: 8,
                    background: "#f8faf9",
                    border: "1px solid #eaeeec",
                  }}
                >
                  <div
                    style={{
                      width: 32,
                      height: 32,
                      borderRadius: 7,
                      background: DARK_GREEN_SOFT,
                      color: DARK_GREEN,
                      display: "grid",
                      placeItems: "center",
                      flex: "none",
                    }}
                  >
                    <Layers size={16} />
                  </div>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <strong
                      style={{
                        display: "block",
                        fontSize: 12.5,
                        color: "#191919",
                        overflow: "hidden",
                        textOverflow: "ellipsis",
                        whiteSpace: "nowrap",
                      }}
                    >
                      {scan.name}
                    </strong>
                    <small style={{ fontSize: 11, color: "#68717a" }}>
                      LiDAR ·{" "}
                      {Number(scan.point_count || 0).toLocaleString("id-ID")}{" "}
                      titik · {scan.crs || "CRS belum dicatat"}
                    </small>
                  </div>
                  {canEdit && (
                    <button
                      type="button"
                      disabled={deletingScanId === scan.id}
                      onClick={() => deleteLidarScan(scan)}
                      title="Hapus scan LiDAR"
                      aria-label={`Hapus ${scan.name}`}
                      style={{
                        width: 30,
                        height: 30,
                        border: "1px solid #f1caca",
                        borderRadius: 6,
                        background: "#fff7f7",
                        color: "#b42318",
                        display: "grid",
                        placeItems: "center",
                        cursor: deletingScanId === scan.id ? "wait" : "pointer",
                        flex: "none",
                      }}
                    >
                      <Trash2 size={14} />
                    </button>
                  )}
                </div>
              ))
            ) : (
              <small style={{ color: "#68717a", fontSize: 11.5 }}>
                Belum ada scan LiDAR pada survei ini.
              </small>
            )}
          </div>
        </section>

        {/* Riwayat Impor */}
        <section
          style={{
            background: "#ffffff",
            border: "1px solid #e1e4e7",
            borderRadius: 10,
            padding: "16px",
            display: "flex",
            flexDirection: "column",
            gap: 12,
          }}
        >
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 8,
            }}
          >
            <h3
              style={{
                margin: 0,
                display: "inline-flex",
                alignItems: "center",
                gap: 7,
                fontSize: 14,
                fontWeight: 700,
                color: "#191919",
              }}
            >
              <FileSpreadsheet size={16} style={{ color: DARK_GREEN }} />
              <span>Riwayat impor</span>
            </h3>

            {survey && (
              <a
                href={`/api/exports/trees?${query({
                  site_id: site.id,
                  survey_id: survey.id,
                  format: "csv",
                })}`}
                onMouseEnter={() => setHoveredAction("export-csv")}
                onMouseLeave={() => setHoveredAction(null)}
                style={{
                  height: 30,
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 5,
                  padding: "0 10px",
                  borderRadius: 6,
                  border: "1px solid #d5dbe0",
                  background:
                    hoveredAction === "export-csv"
                      ? DARK_GREEN_TINT
                      : "#ffffff",
                  color:
                    hoveredAction === "export-csv" ? DARK_GREEN : "#252b31",
                  textDecoration: "none",
                  fontSize: 12,
                  fontWeight: 600,
                }}
              >
                <Download size={14} /> Ekspor CSV
              </a>
            )}
          </div>

          {imports.length > 0 && (
            <div style={{ position: "relative" }}>
              <Search
                size={15}
                style={{
                  position: "absolute",
                  left: 11,
                  top: 11,
                  color: "#7a858d",
                }}
              />
              <input
                value={importSearch}
                onChange={(event) => setImportSearch(event.target.value)}
                placeholder="Cari nama file, survei, tag pohon, atau spesies…"
                style={{ ...inputStyle, paddingLeft: 34, height: 38 }}
              />
            </div>
          )}
          {imports.length ? (
            <div style={{ display: "flex", flexDirection: "column", gap: 9 }}>
              {imports
                .filter((b) => {
                  const q = importSearch.trim().toLowerCase();
                  if (!q) return true;
                  const surveyName =
                    surveys.find((item) => item.id === b.survey_id)?.name || "";
                  const previewText = JSON.stringify(
                    b.preview || []
                  ).toLowerCase();
                  return `${b.filename} ${surveyName} ${b.status} ${previewText}`
                    .toLowerCase()
                    .includes(q);
                })
                .map((b) => {
                  const expanded = expandedImportIds.includes(b.id);
                  const detail = importDetails[b.id] || b;
                  const treeIds: string[] = b.result?.tree_ids || [];
                  const remeasuredTreeIds: string[] =
                    b.result?.remeasured_tree_ids || [];
                  // A batch touches the trees it created and the trees it
                  // re-measured. A tree carries one estimate per survey, so
                  // only estimates from this batch's survey belong to it.
                  const batchTreeIds = new Set([
                    ...treeIds,
                    ...remeasuredTreeIds,
                  ]);
                  const estimateRows = carbonEstimates.filter(
                    (estimate) =>
                      estimate.survey_id === b.survey_id &&
                      batchTreeIds.has(estimate.tree_id)
                  );
                  const carbonCount = estimateRows.length;
                  const currentTreeIds = new Set(
                    currentTrees.map((tree) => tree.id)
                  );
                  const linkedTreeCount = [...batchTreeIds].filter((treeId) =>
                    currentTreeIds.has(treeId)
                  ).length;
                  const approvedCarbonCount = estimateRows.filter(
                    (estimate) => estimate.status === "approved"
                  ).length;
                  const surveyName =
                    surveys.find((item) => item.id === b.survey_id)?.name ||
                    "Survei tidak ditemukan";
                  const previewRows = (detail.preview || b.preview || []).slice(
                    0,
                    200
                  );
                  return (
                    <div
                      key={b.id}
                      style={{
                        border: "1px solid #e3e8e5",
                        borderRadius: 9,
                        overflow: "hidden",
                        background: "#fff",
                      }}
                    >
                      <div
                        style={{
                          display: "flex",
                          alignItems: "center",
                          gap: 10,
                          padding: "11px 12px",
                          background: "#fafcfb",
                        }}
                      >
                        <div
                          style={{
                            width: 34,
                            height: 34,
                            borderRadius: 8,
                            background: "#edf3ef",
                            color: DARK_GREEN,
                            display: "grid",
                            placeItems: "center",
                            flex: "none",
                          }}
                        >
                          <FileSpreadsheet size={17} />
                        </div>
                        <button
                          type="button"
                          onClick={() => toggleImportDetails(b)}
                          style={{
                            flex: 1,
                            minWidth: 0,
                            textAlign: "left",
                            border: 0,
                            padding: 0,
                            background: "transparent",
                            cursor: "pointer",
                            color: "inherit",
                          }}
                        >
                          <strong
                            style={{
                              display: "block",
                              fontSize: 12.5,
                              overflow: "hidden",
                              textOverflow: "ellipsis",
                              whiteSpace: "nowrap",
                            }}
                          >
                            {b.filename}
                          </strong>
                          <small
                            style={{
                              display: "block",
                              marginTop: 3,
                              fontSize: 10.5,
                              color: "#68717a",
                            }}
                          >
                            {formatDate(b.created_at)} · {b.valid_rows ?? 0}{" "}
                            baris valid · {surveyName}
                          </small>
                        </button>
                        <Badge value={b.status} />
                        <button
                          type="button"
                          title={expanded ? "Tutup detail" : "Lihat detail"}
                          onClick={() => toggleImportDetails(b)}
                          style={{
                            width: 31,
                            height: 31,
                            flex: "none",
                            display: "grid",
                            placeItems: "center",
                            border: "1px solid #dce3df",
                            borderRadius: 7,
                            background: "#fff",
                            color: "#3d4942",
                            cursor: "pointer",
                          }}
                        >
                          {expanded ? (
                            <ChevronUp size={15} />
                          ) : (
                            <ChevronDown size={15} />
                          )}
                        </button>
                        <button
                          type="button"
                          title={
                            deletingBatchId === b.id
                              ? "Menghapus…"
                              : committedImportLabel(b.status)
                          }
                          aria-label={`Hapus impor ${b.filename}`}
                          disabled={deletingBatchId !== null}
                          onClick={() => deleteImportBatch(b)}
                          style={{
                            width: 31,
                            height: 31,
                            flex: "none",
                            display: "grid",
                            placeItems: "center",
                            borderRadius: 7,
                            border: "1px solid #f0caca",
                            background: "#fff7f7",
                            color: "#b42318",
                            cursor:
                              deletingBatchId !== null
                                ? "not-allowed"
                                : "pointer",
                            opacity: deletingBatchId !== null ? 0.55 : 1,
                          }}
                        >
                          {deletingBatchId === b.id ? (
                            <span style={{ fontSize: 10 }}>…</span>
                          ) : (
                            <Trash2 size={15} />
                          )}
                        </button>
                      </div>
                      {expanded && (
                        <div
                          style={{
                            padding: 13,
                            borderTop: "1px solid #e8ece9",
                            display: "flex",
                            flexDirection: "column",
                            gap: 12,
                          }}
                        >
                          {loadingImportId === b.id && (
                            <small style={{ color: "#6d786f" }}>
                              Memuat detail riwayat impor…
                            </small>
                          )}
                          <div
                            style={{
                              display: "grid",
                              gridTemplateColumns:
                                "repeat(auto-fit, minmax(145px, 1fr))",
                              gap: 8,
                            }}
                          >
                            {[
                              ["Survei sumber", surveyName],
                              [
                                "Status impor",
                                b.status === "committed"
                                  ? "Sudah disimpan ke inventaris"
                                  : "Pratinjau · belum masuk inventaris",
                              ],
                              [
                                "Pohon dibuat",
                                remeasuredTreeIds.length
                                  ? `${treeIds.length} · ${remeasuredTreeIds.length} diukur ulang`
                                  : String(treeIds.length),
                              ],
                              [
                                "Terhubung ke inventaris aktif",
                                `${linkedTreeCount}/${batchTreeIds.size} pohon`,
                              ],
                              [
                                "Pengamatan",
                                String(
                                  b.result?.observations_created ??
                                    detail.observations_count ??
                                    0
                                ),
                              ],
                              [
                                "Hasil karbon",
                                carbonCount
                                  ? `${carbonCount} hasil · ${approvedCarbonCount} disetujui`
                                  : "Belum dihitung",
                              ],
                              [
                                "Baris bermasalah",
                                String((b.errors || []).length),
                              ],
                            ].map(([label, value]) => (
                              <div
                                key={label}
                                style={{
                                  padding: "9px 10px",
                                  borderRadius: 7,
                                  background: "#f7f9f8",
                                  border: "1px solid #edf0ee",
                                }}
                              >
                                <small
                                  style={{
                                    display: "block",
                                    fontSize: 10,
                                    color: "#758078",
                                    marginBottom: 4,
                                  }}
                                >
                                  {label}
                                </small>
                                <strong
                                  style={{
                                    fontSize: 11.5,
                                    lineHeight: 1.4,
                                    color: "#26332b",
                                  }}
                                >
                                  {value}
                                </strong>
                              </div>
                            ))}
                          </div>
                          <div
                            style={{
                              fontSize: 11.5,
                              lineHeight: 1.5,
                              color: "#59655e",
                            }}
                          >
                            {b.status === "committed"
                              ? "Data dari berkas ini sudah dibuat sebagai inventaris pohon."
                              : "Berkas ini baru tersimpan sebagai pratinjau. Belum ada pohon yang ditambahkan ke peta atau inventaris."}
                            {b.survey_id === survey?.id
                              ? ` Batch ini berasal dari survei aktif dan ${linkedTreeCount} dari ${batchTreeIds.size} pohonnya ditemukan pada inventaris aktif.`
                              : " Batch ini berasal dari survei lain, bukan survei aktif."}
                            {carbonCount > 0
                              ? ` Ditemukan ${carbonCount} hasil karbon dari pohon batch ini, dengan ${approvedCarbonCount} hasil berstatus disetujui.`
                              : " Belum ada hasil perhitungan karbon yang terhubung dengan pohon batch ini."}
                          </div>
                          <div>
                            <strong
                              style={{
                                display: "block",
                                fontSize: 11.5,
                                marginBottom: 7,
                              }}
                            >
                              Pratinjau data berkas
                            </strong>
                            {previewRows.length ? (
                              <div
                                style={{
                                  overflowX: "auto",
                                  border: "1px solid #e8ece9",
                                  borderRadius: 7,
                                }}
                              >
                                <table
                                  style={{
                                    width: "100%",
                                    borderCollapse: "collapse",
                                    fontSize: 10.5,
                                    minWidth: 460,
                                  }}
                                >
                                  <thead>
                                    <tr style={{ background: "#f7f9f8" }}>
                                      {[
                                        "No.",
                                        "Tag pohon",
                                        "Plot",
                                        "Spesies",
                                        "DBH (cm)",
                                        "Tinggi (m)",
                                      ].map((head) => (
                                        <th
                                          key={head}
                                          style={{
                                            textAlign: "left",
                                            padding: "8px 9px",
                                            color: "#647068",
                                            borderBottom: "1px solid #e5eae6",
                                          }}
                                        >
                                          {head}
                                        </th>
                                      ))}
                                    </tr>
                                  </thead>
                                  <tbody>
                                    {previewRows
                                      .filter(
                                        (row: any) =>
                                          !importSearch.trim() ||
                                          JSON.stringify(row)
                                            .toLowerCase()
                                            .includes(
                                              importSearch.trim().toLowerCase()
                                            )
                                      )
                                      .slice(0, 20)
                                      .map((row: any, index: number) => (
                                        <tr key={`${b.id}-${row.row || index}`}>
                                          <td
                                            style={{
                                              padding: "7px 9px",
                                              borderBottom: "1px solid #f0f2f0",
                                            }}
                                          >
                                            {row.row || index + 1}
                                          </td>
                                          <td
                                            style={{
                                              padding: "7px 9px",
                                              borderBottom: "1px solid #f0f2f0",
                                            }}
                                          >
                                            {row.tree?.tag || "—"}
                                          </td>
                                          <td
                                            style={{
                                              padding: "7px 9px",
                                              borderBottom: "1px solid #f0f2f0",
                                            }}
                                          >
                                            {row.tree?.plot || "—"}
                                          </td>
                                          <td
                                            style={{
                                              padding: "7px 9px",
                                              borderBottom: "1px solid #f0f2f0",
                                            }}
                                          >
                                            {row.tree?.species || "—"}
                                          </td>
                                          <td
                                            style={{
                                              padding: "7px 9px",
                                              borderBottom: "1px solid #f0f2f0",
                                            }}
                                          >
                                            {row.observation?.dbh_cm ?? "—"}
                                          </td>
                                          <td
                                            style={{
                                              padding: "7px 9px",
                                              borderBottom: "1px solid #f0f2f0",
                                            }}
                                          >
                                            {row.observation?.height_m ?? "—"}
                                          </td>
                                        </tr>
                                      ))}
                                  </tbody>
                                </table>
                              </div>
                            ) : (
                              <small style={{ color: "#78827b" }}>
                                Pratinjau tidak tersedia.
                              </small>
                            )}
                            {previewRows.length > 20 && (
                              <small
                                style={{
                                  display: "block",
                                  marginTop: 6,
                                  color: "#7a857d",
                                }}
                              >
                                Menampilkan maksimal 20 baris dari{" "}
                                {detail.row_count ??
                                  b.row_count ??
                                  previewRows.length}{" "}
                                baris data.{" "}
                                {detail.preview_truncated
                                  ? "Detail dibatasi agar halaman tetap ringan."
                                  : ""}
                              </small>
                            )}
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              {imports.filter((b) => {
                const q = importSearch.trim().toLowerCase();
                const surveyName =
                  surveys.find((item) => item.id === b.survey_id)?.name || "";
                return (
                  !q ||
                  `${b.filename} ${surveyName} ${JSON.stringify(
                    b.preview || []
                  )}`
                    .toLowerCase()
                    .includes(q)
                );
              }).length === 0 && (
                <Empty title="Riwayat tidak ditemukan">
                  Coba kata kunci lain.
                </Empty>
              )}
            </div>
          ) : (
            <Empty title="Belum ada riwayat impor">
              Unggah berkas Excel, CSV, atau GeoJSON untuk menambahkan data
              pohon secara massal.
            </Empty>
          )}
        </section>
      </div>

      {dialog === "survey" && (
        <SurveyModal
          site={site}
          existing={editing}
          canReview={["admin", "researcher"].includes(user.role)}
          onClose={() => setDialog("")}
          onSaved={() => {
            saved();
            notify("Kampanye survei tersimpan.");
          }}
        />
      )}

      {dialog === "import" && survey && (
        <DataImportModal
          site={site}
          survey={survey}
          onClose={() => setDialog("")}
          onSaved={(message) => {
            saved();
            notify(message || "Inventaris berhasil disimpan.");
          }}
        />
      )}

      {dialog === "layer" && survey && (
        <LayerModal
          site={site}
          survey={survey}
          onClose={() => setDialog("")}
          onSaved={() => {
            saved();
            notify("Lapisan peta terhubung ke survei.");
          }}
        />
      )}
    </div>
  );
}

export function SurveyModal({
  site,
  existing,
  canReview,
  onClose,
  onSaved,
}: {
  site: Site;
  existing?: Survey;
  canReview: boolean;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [name, setName] = useState(existing?.name || "");
  const [date, setDate] = useState(existing?.acquired_at ?? "");
  const [unknownDate, setUnknownDate] = useState(
    existing ? !existing.acquired_at : false
  );
  const [notes, setNotes] = useState(existing?.notes || "");
  const [status, setStatus] = useState(existing?.status || "draft");
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const approvalNeedsDate = status === "approved" && (unknownDate || !date);

  async function save() {
    if (approvalNeedsDate) {
      setError(
        "Isi tanggal akuisisi terverifikasi atau ubah status menjadi draf."
      );
      return;
    }
    setBusy(true);
    setError("");
    try {
      const acquired_at = unknownDate ? null : date;
      if (existing) {
        await patch(`/surveys/${existing.id}`, {
          name,
          acquired_at,
          notes,
          status,
          revision: existing.revision,
          reason,
        });
      } else {
        await post("/surveys", { site_id: site.id, name, acquired_at, notes });
      }
      onSaved();
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      title={existing ? "Edit kampanye survei" : "Buat survei baru"}
      subtitle={site.name}
      onClose={onClose}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
        style={{
          display: "flex",
          flexDirection: "column",
          gap: 13,
          fontFamily: FONT_STACK,
        }}
      >
        <div>
          <label style={labelTitleStyle}>Nama survei *</label>
          <input
            required
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Contoh: Pemantauan · Oktober 2026"
            style={inputStyle}
          />
        </div>

        <div>
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 8,
              marginBottom: 5,
            }}
          >
            <label style={{ ...labelTitleStyle, marginBottom: 0 }}>
              Tanggal akuisisi {!unknownDate && "*"}
            </label>
            <label
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 6,
                fontSize: 11.5,
                color: "#4b5563",
                cursor: "pointer",
              }}
            >
              <input
                type="checkbox"
                checked={unknownDate}
                onChange={(e) => setUnknownDate(e.target.checked)}
                style={{ accentColor: DARK_GREEN }}
              />
              <span>Belum diketahui</span>
            </label>
          </div>
          <input
            type="date"
            required={!unknownDate}
            disabled={unknownDate}
            value={unknownDate ? "" : date}
            onChange={(e) => setDate(e.target.value)}
            style={{
              ...inputStyle,
              background: unknownDate ? "#f3f4f6" : "#ffffff",
              color: unknownDate ? "#9ca3af" : "#191919",
            }}
          />
          {unknownDate && (
            <p style={hintTextStyle}>
              Survei tanpa tanggal tetap dapat dilihat, namun belum bisa
              disetujui.
            </p>
          )}
        </div>

        <div>
          <label style={labelTitleStyle}>Catatan singkat (opsional)</label>
          <textarea
            rows={2}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="Keterangan area, tim lapangan, atau metode akuisisi…"
            style={textareaStyle}
          />
        </div>

        {existing && (
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "1fr",
              gap: 11,
              paddingTop: 10,
              borderTop: "1px solid #eceff2",
            }}
          >
            <div>
              <label style={labelTitleStyle}>Status kampanye</label>
              <select
                value={status}
                onChange={(e) => setStatus(e.target.value)}
                style={inputStyle}
              >
                {[
                  "draft",
                  "active",
                  "submitted",
                  ...(canReview ? ["approved", "archived"] : []),
                ].map((s) => (
                  <option
                    key={s}
                    value={s}
                    disabled={s === "approved" && (unknownDate || !date)}
                  >
                    {statusLabels[s] || s}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label style={labelTitleStyle}>Alasan perubahan *</label>
              <textarea
                rows={2}
                required
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="Tuliskan alasan pembaruan data survei…"
                style={textareaStyle}
              />
            </div>
          </div>
        )}

        <ErrorNote
          message={
            approvalNeedsDate
              ? "Isi tanggal akuisisi atau ubah status menjadi Draf sebelum menyimpan."
              : error
          }
        />

        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "flex-end",
            gap: 8,
            paddingTop: 8,
            borderTop: "1px solid #eceff2",
          }}
        >
          <SecondaryCta onClick={onClose} />
          <PrimaryCta
            label={existing ? "Simpan perubahan" : "Buat survei"}
            busyLabel="Menyimpan…"
            busy={busy}
            disabled={approvalNeedsDate}
          />
        </div>
      </form>
    </Modal>
  );
}

const CSV_COLUMNS = [
  "tag",
  "longitude",
  "latitude",
  "plot",
  "species",
  "observed_at",
  "dbh_cm",
  "height_m",
  "condition",
  "notes",
];

function LayerModal({
  site,
  survey,
  onClose,
  onSaved,
}: {
  site: Site;
  survey: Survey;
  onClose: () => void;
  onSaved: () => void;
}) {
  const isMobile = useIsCompact(600);
  const [name, setName] = useState("");
  const [kind, setKind] = useState("rgb");
  const [url, setUrl] = useState("");
  const [attribution, setAttribution] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function save() {
    setBusy(true);
    setError("");
    try {
      await post("/layers", {
        site_id: site.id,
        survey_id: survey.id,
        name,
        kind,
        tile_url: url,
        attribution,
        crs: "EPSG:3857",
      });
      onSaved();
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal title="Tambah lapisan peta" subtitle={survey.name} onClose={onClose}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
        style={{
          display: "flex",
          flexDirection: "column",
          gap: 13,
          fontFamily: FONT_STACK,
        }}
      >
        <div
          style={{
            display: "grid",
            gridTemplateColumns: isMobile ? "1fr" : "1.3fr 1fr",
            gap: 10,
          }}
        >
          <div>
            <label style={labelTitleStyle}>Nama lapisan *</label>
            <input
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Orthomosaic RGB 2026"
              style={inputStyle}
            />
          </div>

          <div>
            <label style={labelTitleStyle}>Jenis data *</label>
            <select
              value={kind}
              onChange={(e) => setKind(e.target.value)}
              style={inputStyle}
            >
              {[
                ["rgb", "Orthomosaic RGB"],
                ["multispectral", "Multispektral"],
                ["canopy_height", "Tinggi kanopi"],
                ["quality_mask", "Mask kualitas"],
                ["other", "Lainnya"],
              ].map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div>
          <label style={labelTitleStyle}>URL tile HTTPS (EPSG:3857) *</label>
          <input
            required
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            placeholder="https://server/survei/{z}/{x}/{y}.png"
            style={inputStyle}
          />
          <p style={hintTextStyle}>
            Gunakan parameter <code>{"{z}"}</code>, <code>{"{x}"}</code>, dan{" "}
            <code>{"{y}"}</code>.
          </p>
        </div>

        <div>
          <label style={labelTitleStyle}>Atribusi sumber (opsional)</label>
          <input
            value={attribution}
            onChange={(e) => setAttribution(e.target.value)}
            placeholder="Contoh: Akuisisi Drone UGM · 2026"
            style={inputStyle}
          />
        </div>

        <ErrorNote message={error} />

        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "flex-end",
            gap: 8,
            paddingTop: 8,
            borderTop: "1px solid #eceff2",
          }}
        >
          <SecondaryCta onClick={onClose} />
          <PrimaryCta
            label="Hubungkan lapisan"
            busyLabel="Menghubungkan…"
            busy={busy}
          />
        </div>
      </form>
    </Modal>
  );
}
