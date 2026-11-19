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
} from "lucide-react";
import type { Site, Survey, User } from "../types";
import { formatDate, statusLabels } from "../types";
import { api, post, patch, query } from "../api";
import { Badge, Empty, ErrorNote, Modal } from "./UI";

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
  const [imports, setImports] = useState<any[]>([]);
  const [error, setError] = useState("");
  const [editing, setEditing] = useState<Survey | undefined>();
  const [refresh, setRefresh] = useState(0);
  const [hoveredCard, setHoveredCard] = useState<string | null>(null);
  const [hoveredAction, setHoveredAction] = useState<string | null>(null);

  const canEdit = user.role !== "viewer";

  useEffect(() => {
    setError("");
    api<any[]>(`/layers?${query({ site_id: site.id })}`)
      .then(setLayers)
      .catch((e) => setError(e.message));
    if (canEdit) {
      api<any[]>(`/imports?site_id=${site.id}`)
        .then(setImports)
        .catch((e) => setError(e.message));
    }
  }, [site.id, refresh, canEdit]);

  const saved = () => {
    setDialog("");
    setEditing(undefined);
    setRefresh((n) => n + 1);
    onRefresh();
  };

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
                : "repeat(auto-fill, minmax(290px, 1fr))",
              gap: 12,
            }}
          >
            {surveys.map((s) => {
              const isSelected = survey?.id === s.id;
              const isHovered = hoveredCard === s.id;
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
                    padding: "14px 16px",
                    display: "flex",
                    flexDirection: "column",
                    gap: 10,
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

                  <div
                    style={{
                      fontSize: 12,
                      lineHeight: 1.45,
                      color: s.notes ? "#4b5563" : "#8c96a0",
                      flex: 1,
                    }}
                  >
                    {s.notes || "Belum ada catatan kampanye."}
                  </div>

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

          {layers.length ? (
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
                      {l.kind} ·{" "}
                      {surveys.find((s) => s.id === l.survey_id)?.name}
                    </small>
                  </div>
                  <Badge value="ready" />
                </div>
              ))}
            </div>
          ) : (
            <Empty title="Belum ada lapisan peta">
              Hubungkan tile orthomosaic, tinggi kanopi, atau citra
              multispektral.
            </Empty>
          )}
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

          {imports.length ? (
            <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              {imports.map((b) => (
                <div
                  key={b.id}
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
                      background: "#eef1f4",
                      color: "#3b434b",
                      display: "grid",
                      placeItems: "center",
                      flex: "none",
                    }}
                  >
                    <FileSpreadsheet size={16} />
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
                      {b.filename}
                    </strong>
                    <small style={{ fontSize: 11, color: "#68717a" }}>
                      {b.valid_rows} baris valid · {formatDate(b.created_at)}
                    </small>
                  </div>
                  <Badge value={b.status} />
                </div>
              ))}
            </div>
          ) : (
            <Empty title="Belum ada riwayat impor">
              Unggah berkas CSV atau GeoJSON untuk menambahkan data pohon secara
              massal.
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
        <ImportModal
          site={site}
          survey={survey}
          onClose={() => setDialog("")}
          onSaved={() => {
            saved();
            notify("Data inventaris berhasil diimpor.");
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

export function ImportModal({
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
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<any>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function inspect() {
    if (!file) return;
    setBusy(true);
    setError("");
    try {
      const form = new FormData();
      form.append("file", file);
      form.append("site_id", site.id);
      form.append("survey_id", survey.id);
      setPreview(await post("/imports/preview", form));
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  async function commit() {
    setBusy(true);
    setError("");
    try {
      await post(`/imports/${preview.id}/commit`);
      onSaved();
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  const hasErrors = Boolean(preview?.errors?.length);
  const canCommit = Boolean(preview && !hasErrors && preview.valid_rows > 0);

  return (
    <Modal
      title="Impor data pohon"
      subtitle={`${site.name} · ${survey.name}`}
      wide
      onClose={onClose}
    >
      <div
        style={{
          display: "flex",
          flexDirection: "column",
          gap: 13,
          fontFamily: FONT_STACK,
        }}
      >
        {/* Indikator Langkah Jelas */}
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 8,
            fontSize: 11.5,
            fontWeight: 600,
          }}
        >
          <span
            style={{
              padding: "4px 10px",
              borderRadius: 99,
              background: !preview ? DARK_GREEN : DARK_GREEN_SOFT,
              color: !preview ? "#ffffff" : DARK_GREEN,
            }}
          >
            1. Pilih berkas
          </span>
          <span style={{ color: "#9ca3af" }}>→</span>
          <span
            style={{
              padding: "4px 10px",
              borderRadius: 99,
              background: preview ? DARK_GREEN : "#f1f3f5",
              color: preview ? "#ffffff" : "#6b747d",
            }}
          >
            2. Pratinjau &amp; simpan
          </span>
        </div>

        {/* Zona Unggah Ringkas */}
        <label
          style={{
            display: "flex",
            alignItems: "center",
            gap: 12,
            padding: "14px 16px",
            borderRadius: 9,
            border: `1.5px dashed ${file ? DARK_GREEN : "#cbd2d9"}`,
            background: file ? DARK_GREEN_TINT : "#f9fafb",
            cursor: "pointer",
            transition: "border-color 0.15s ease, background-color 0.15s ease",
          }}
        >
          <div
            style={{
              width: 38,
              height: 38,
              borderRadius: 8,
              background: file ? DARK_GREEN : "#e5e7eb",
              color: file ? "#ffffff" : "#4b5563",
              display: "grid",
              placeItems: "center",
              flex: "none",
            }}
          >
            {file ? <FileCheck2 size={19} /> : <Upload size={19} />}
          </div>
          <div style={{ flex: 1, minWidth: 0 }}>
            <strong
              style={{
                display: "block",
                fontSize: 13,
                color: "#191919",
                whiteSpace: "nowrap",
                overflow: "hidden",
                textOverflow: "ellipsis",
              }}
            >
              {file ? file.name : "Klik untuk memilih berkas CSV atau GeoJSON"}
            </strong>
            <span style={{ fontSize: 11.5, color: "#68717a" }}>
              Koordinat wajib WGS84 (longitude, latitude)
            </span>
          </div>
          <span
            style={{
              padding: "5px 10px",
              borderRadius: 6,
              background: "#ffffff",
              border: "1px solid #d5dbe0",
              fontSize: 11.5,
              fontWeight: 600,
              color: "#252b31",
              flex: "none",
            }}
          >
            {file ? "Ganti berkas" : "Pilih berkas"}
          </span>
          <input
            type="file"
            accept=".csv,.geojson,.json"
            onChange={(e) => {
              setFile(e.target.files?.[0] || null);
              setPreview(null);
              setError("");
            }}
            style={{ display: "none" }}
          />
        </label>

        {/* Format Kolom CSV Ringkas */}
        {!preview && (
          <div
            style={{
              padding: "10px 12px",
              borderRadius: 8,
              background: "#f8faf9",
              border: "1px solid #e4e9e6",
            }}
          >
            <div
              style={{
                fontSize: 11,
                fontWeight: 600,
                color: "#3b434b",
                marginBottom: 6,
              }}
            >
              Kolom CSV yang didukung (kosongkan jika belum diukur):
            </div>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 5 }}>
              {CSV_COLUMNS.map((col) => (
                <code
                  key={col}
                  style={{
                    padding: "2px 7px",
                    borderRadius: 4,
                    background: "#ffffff",
                    border: "1px solid #dce2df",
                    fontSize: 11,
                    color: DARK_GREEN,
                  }}
                >
                  {col}
                </code>
              ))}
            </div>
          </div>
        )}

        <ErrorNote message={error} />

        {/* Hasil Pratinjau */}
        {preview && (
          <div
            style={{
              display: "flex",
              flexDirection: "column",
              gap: 10,
              padding: "12px",
              borderRadius: 8,
              background: "#f8faf9",
              border: "1px solid #e1e6e3",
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
              <strong style={{ fontSize: 13, color: "#191919" }}>
                {preview.valid_rows} baris siap diimpor
              </strong>
              <Badge
                value={hasErrors ? "changes_requested" : "approved"}
                label={
                  hasErrors
                    ? `${preview.errors.length} baris bermasalah`
                    : "Valid & siap simpan"
                }
              />
            </div>

            {preview.errors?.map((r: any, i: number) => (
              <div
                key={i}
                style={{
                  display: "flex",
                  alignItems: "flex-start",
                  gap: 6,
                  padding: "7px 10px",
                  borderRadius: 6,
                  background: "#fef2f2",
                  border: "1px solid #fecaca",
                  color: "#b91c1c",
                  fontSize: 11.5,
                }}
              >
                <AlertCircle size={14} style={{ flex: "none", marginTop: 1 }} />
                <span>{typeof r === "string" ? r : JSON.stringify(r)}</span>
              </div>
            ))}

            <div
              style={{
                overflowX: "auto",
                borderRadius: 6,
                border: "1px solid #e1e4e7",
                background: "#ffffff",
              }}
            >
              <table
                style={{
                  width: "100%",
                  borderCollapse: "collapse",
                  fontSize: 12,
                }}
              >
                <thead>
                  <tr style={{ background: "#f4f5f6", color: "#68717a" }}>
                    {["Tag", "Lintang", "Bujur", "DBH (cm)", "Tinggi (m)"].map(
                      (h) => (
                        <th
                          key={h}
                          style={{
                            textAlign: "left",
                            padding: "8px 10px",
                            fontSize: 10.5,
                            textTransform: "uppercase",
                            borderBottom: "1px solid #e1e4e7",
                          }}
                        >
                          {h}
                        </th>
                      )
                    )}
                  </tr>
                </thead>
                <tbody>
                  {(preview.preview || [])
                    .slice(0, 8)
                    .map((r: any, i: number) => (
                      <tr key={i}>
                        <td
                          style={{
                            padding: "7px 10px",
                            fontWeight: 600,
                            borderBottom: "1px solid #f0f2f4",
                          }}
                        >
                          {r.tag || r.tree?.tag}
                        </td>
                        <td
                          style={{
                            padding: "7px 10px",
                            borderBottom: "1px solid #f0f2f4",
                          }}
                        >
                          {r.latitude ?? r.tree?.latitude}
                        </td>
                        <td
                          style={{
                            padding: "7px 10px",
                            borderBottom: "1px solid #f0f2f4",
                          }}
                        >
                          {r.longitude ?? r.tree?.longitude}
                        </td>
                        <td
                          style={{
                            padding: "7px 10px",
                            borderBottom: "1px solid #f0f2f4",
                          }}
                        >
                          {r.dbh_cm ?? r.observation?.dbh_cm ?? "—"}
                        </td>
                        <td
                          style={{
                            padding: "7px 10px",
                            borderBottom: "1px solid #f0f2f4",
                          }}
                        >
                          {r.height_m ?? r.observation?.height_m ?? "—"}
                        </td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* CTA To-The-Point */}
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
          {preview ? (
            <PrimaryCta
              type="button"
              label={`Simpan ${preview.valid_rows} pohon`}
              busyLabel="Menyimpan data…"
              busy={busy}
              disabled={!canCommit}
              onClick={commit}
            />
          ) : (
            <PrimaryCta
              type="button"
              label="Periksa berkas"
              busyLabel="Memeriksa…"
              busy={busy}
              disabled={!file}
              onClick={inspect}
            />
          )}
        </div>
      </div>
    </Modal>
  );
}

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
