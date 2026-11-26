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
  const [imports, setImports] = useState<any[]>([]);
  const [error, setError] = useState("");
  const [editing, setEditing] = useState<Survey | undefined>();
  const [refresh, setRefresh] = useState(0);
  const [hoveredCard, setHoveredCard] = useState<string | null>(null);
  const [hoveredAction, setHoveredAction] = useState<string | null>(null);
  const [deletingBatchId, setDeletingBatchId] = useState<string | null>(null);
  const [demoSummary, setDemoSummary] = useState<any | null>(null);
  const [demoBusy, setDemoBusy] = useState(false);

  const canEdit = user.role !== "viewer";
  const canCleanDemo =
    site.is_demo && ["admin", "researcher"].includes(user.role);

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

  useEffect(() => {
    if (!canCleanDemo) {
      setDemoSummary(null);
      return;
    }
    let alive = true;
    api<any>(`/sites/${encodeURIComponent(site.id)}/demo-fixtures`)
      .then((summary) => {
        if (alive) setDemoSummary(summary);
      })
      .catch(() => {
        if (alive) setDemoSummary(null);
      });
    return () => {
      alive = false;
    };
  }, [site.id, canCleanDemo, refresh]);

  const saved = () => {
    setDialog("");
    setEditing(undefined);
    setRefresh((n) => n + 1);
    onRefresh();
  };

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

  async function deleteDemoFixtures() {
    if (!demoSummary) return;
    const count = Number(demoSummary.trees || 0);
    const scans = Number(demoSummary.scans || 0);
    const carbon = Number(demoSummary.carbon_estimates || 0);
    const message =
      `Hapus data demonstrasi sintetis dari situs "${site.name}"?\n\n` +
      `${count} pohon sintetis, ${scans} scan LiDAR demonstrasi, dan ${carbon} estimasi karbon demonstrasi akan dihapus.\n\n` +
      `Data CSV/Excel yang Anda unggah, pohon manual, situs, survei, plot lapangan, dan riwayat audit akan dipertahankan.\n\n` +
      `Penghapusan ini permanen dan tidak dapat dibatalkan.`;
    if (!window.confirm(message)) return;
    setDemoBusy(true);
    setError("");
    try {
      const result = await api<any>(
        `/sites/${encodeURIComponent(site.id)}/demo-fixtures`,
        {
          method: "DELETE",
        }
      );
      setDemoSummary({
        ...demoSummary,
        trees: 0,
        scans: 0,
        carbon_models: 0,
        carbon_estimates: 0,
      });
      setRefresh((value) => value + 1);
      onRefresh();
      notify(
        `Data demonstrasi dibersihkan: ${result.trees_deleted || 0} pohon, ${
          result.scans_deleted || 0
        } scan LiDAR, dan ${result.carbon_models_deleted || 0} model karbon.`
      );
    } catch (e: any) {
      setError(e?.message || "Gagal menghapus data demonstrasi.");
    } finally {
      setDemoBusy(false);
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
      {canCleanDemo && demoSummary && (
        <section
          style={{
            border: "1px solid #e5c98d",
            borderRadius: 10,
            background: "#fffaf0",
            padding: "14px 16px",
            display: "flex",
            alignItems: isMobile ? "stretch" : "center",
            justifyContent: "space-between",
            flexDirection: isMobile ? "column" : "row",
            gap: 12,
          }}
        >
          <div style={{ minWidth: 0 }}>
            <strong
              style={{ display: "block", fontSize: 13, color: "#684b11" }}
            >
              Data demonstrasi bawaan aplikasi
            </strong>
            <p
              style={{
                margin: "4px 0 0",
                fontSize: 12,
                lineHeight: 1.5,
                color: "#765e2c",
              }}
            >
              Situs ini berisi fixture sintetis yang bukan hasil unggahan CSV.
              Saat ini terdapat {demoSummary.trees || 0} pohon sintetis,{" "}
              {demoSummary.scans || 0} scan LiDAR, dan{" "}
              {demoSummary.carbon_estimates || 0} estimasi karbon demonstrasi.
              Pembersihan hanya menyasar fixture tersebut.
            </p>
            <p
              style={{
                margin: "5px 0 0",
                fontSize: 11,
                lineHeight: 1.45,
                color: "#806c45",
              }}
            >
              Agar tidak dibuat ulang saat aplikasi restart, set{" "}
              <code>DEMO_SEED=false</code> di file <code>.env</code> sebelum
              membersihkan.
            </p>
          </div>
          <button
            type="button"
            disabled={
              demoBusy ||
              (!demoSummary.trees &&
                !demoSummary.scans &&
                !demoSummary.carbon_models &&
                !demoSummary.carbon_estimates)
            }
            onClick={deleteDemoFixtures}
            style={{
              height: 36,
              padding: "0 12px",
              borderRadius: 7,
              border: "1px solid #c85a4e",
              background: demoBusy ? "#f7e4e1" : "#fff",
              color: "#a33328",
              fontFamily: FONT_STACK,
              fontSize: 12,
              fontWeight: 700,
              cursor: demoBusy ? "wait" : "pointer",
              whiteSpace: "nowrap",
              flex: "none",
            }}
          >
            <span
              style={{ display: "inline-flex", alignItems: "center", gap: 7 }}
            >
              <Trash2 size={14} />{" "}
              {demoBusy ? "Membersihkan…" : "Hapus data seeding"}
            </span>
          </button>
        </section>
      )}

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
                      width: 32,
                      height: 32,
                      flex: "none",
                      display: "grid",
                      placeItems: "center",
                      borderRadius: 7,
                      border: "1px solid #f0caca",
                      background: "#fff7f7",
                      color: "#b42318",
                      cursor:
                        deletingBatchId !== null ? "not-allowed" : "pointer",
                      opacity: deletingBatchId !== null ? 0.55 : 1,
                    }}
                  >
                    {deletingBatchId === b.id ? (
                      <span style={{ fontSize: 10, fontWeight: 700 }}>…</span>
                    ) : (
                      <Trash2 size={15} />
                    )}
                  </button>
                </div>
              ))}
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
