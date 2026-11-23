import { useEffect, useState } from "react";
import type { CSSProperties } from "react";
import { api, post, query } from "../api";
import type { Tree, Survey, User, Observation } from "../types";
import { conditionLabels, formatNumber, formatDate } from "../types";
import {
  branchesOf,
  hasRealBranches,
  sumOfSquares,
  squareOfSum,
  equivalentDbh,
} from "../utils/branchCarbon";
import {
  Btn,
  EmptyNote,
  GroupLabel,
  Hint,
  KeyValueList,
  P,
  Pill,
  card,
} from "./mapPanelUi";
import type { KV, Tone } from "./mapPanelUi";
import { PopActions, PopError, PopField, PopupShell, ppInput } from "./popupUi";

export type PlotSummary = {
  name: string;
  count: number;
  avgCarbon: number | null;
};
type Props = {
  treeId: string;
  siteId: string;
  survey: Survey | undefined;
  surveys: Survey[];
  user: User;
  refreshKey: number;
  plotSummary?: PlotSummary;
  onEdit: (tree: Tree) => void;
  onSaved: () => void;
  onInspect: () => void;
  notify: (m: string) => void;
};

/* ---------- Gaya & pembantu tampilan (hanya untuk panel, logika tidak diubah) ---------- */

const MISSING = "Belum ada";

const smallLabel: CSSProperties = { fontSize: 11, color: P.text2 };
const bigNumber: CSSProperties = {
  fontWeight: 600,
  color: P.text,
  letterSpacing: -0.3,
  fontVariantNumeric: "tabular-nums",
};
const th: CSSProperties = {
  padding: "6px 10px",
  background: P.canvas,
  color: P.text2,
  fontSize: 11,
  fontWeight: 600,
  textAlign: "right",
};
const td: CSSProperties = {
  padding: "6px 10px",
  borderTop: `1px solid ${P.hairline}`,
  fontSize: 12,
  color: P.text,
  textAlign: "right",
  fontVariantNumeric: "tabular-nums",
};

const humanize = (v: string) => {
  const s = v.replaceAll("_", " ");
  return s.charAt(0).toUpperCase() + s.slice(1);
};

/** Angka atau teks "Belum ada" bila nilainya kosong. */
const fmt = (v: number | null | undefined, digits?: number) =>
  v == null || !Number.isFinite(v) ? MISSING : formatNumber(v, digits);

/** Angka dengan satuan; tanpa satuan bila nilainya kosong. */
const fmtUnit = (v: number | null | undefined, unit: string, digits?: number) =>
  v == null || !Number.isFinite(v)
    ? MISSING
    : `${formatNumber(v, digits)} ${unit}`;

const statusLabels: Record<string, string> = {
  draft: "Draf",
  submitted: "Diajukan",
  approved: "Disetujui",
  changes_requested: "Perlu perbaikan",
  rejected: "Ditolak",
};
const statusTone = (v: string): Tone =>
  v === "approved"
    ? "green"
    : v === "submitted"
    ? "blue"
    : v === "changes_requested"
    ? "amber"
    : v === "rejected"
    ? "red"
    : "neutral";

function StatusPill({ value }: { value: string }) {
  return (
    <Pill tone={statusTone(value)}>
      {statusLabels[value] || humanize(value)}
    </Pill>
  );
}

const conditionTone = (v: string): Tone =>
  /dead|mati/i.test(v)
    ? "red"
    : /alive|healthy|sehat|hidup/i.test(v)
    ? "green"
    : /unknown|not_observed|belum/i.test(v)
    ? "neutral"
    : "amber";

const conditionText = (v: string) =>
  (conditionLabels as Record<string, string>)[v] || humanize(v);

function ConditionPill({ value }: { value: string }) {
  return <Pill tone={conditionTone(value)}>{conditionText(value)}</Pill>;
}

function Metric({
  label,
  value,
  unit,
  digits,
}: {
  label: string;
  value: number | null | undefined;
  unit: string;
  digits?: number;
}) {
  const empty = value == null || !Number.isFinite(value);
  return (
    <div style={{ ...card, flex: 1, minWidth: 0, padding: "8px 10px" }}>
      <div style={smallLabel}>{label}</div>
      <div style={{ marginTop: 2 }}>
        {empty ? (
          <span style={{ fontSize: 12, color: P.text2 }}>{MISSING}</span>
        ) : (
          <>
            <span style={{ ...bigNumber, fontSize: 18 }}>
              {formatNumber(value, digits)}
            </span>
            <span
              style={{
                marginLeft: 4,
                fontSize: 11.5,
                fontWeight: 500,
                color: P.text2,
              }}
            >
              {unit}
            </span>
          </>
        )}
      </div>
    </div>
  );
}

function ErrorBox({ message }: { message: string }) {
  if (!message) return null;
  return (
    <div
      role="alert"
      style={{
        padding: "8px 10px",
        borderRadius: 6,
        background: P.dangerSoft,
        color: "#9a3d36",
        fontSize: 11.5,
        lineHeight: 1.45,
      }}
    >
      {message}
    </div>
  );
}

function Segmented({
  items,
  value,
  onChange,
}: {
  items: [string, string][];
  value: string;
  onChange: (key: string) => void;
}) {
  const [hoverKey, setHoverKey] = useState<string | null>(null);
  return (
    <div
      role="tablist"
      style={{
        display: "flex",
        gap: 2,
        padding: 2,
        borderRadius: 6,
        background: P.track,
      }}
    >
      {items.map(([key, label]) => {
        const selected = value === key;
        return (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={selected}
            onClick={() => onChange(key)}
            onMouseEnter={() => setHoverKey(key)}
            onMouseLeave={() => setHoverKey(null)}
            style={{
              flex: 1,
              minWidth: 0,
              height: 26,
              border: 0,
              borderRadius: 4,
              background: selected
                ? P.surface
                : hoverKey === key
                ? P.press
                : P.track,
              boxShadow: selected ? "0 1px 2px rgba(0, 0, 0, 0.12)" : "none",
              color: selected ? P.text : P.text2,
              fontFamily: "inherit",
              fontSize: 11.5,
              fontWeight: selected ? 600 : 500,
              cursor: "pointer",
              transition: "background-color 0.15s ease",
            }}
          >
            {label}
          </button>
        );
      })}
    </div>
  );
}

export default function TreePanel({
  treeId,
  siteId,
  survey,
  surveys,
  user,
  refreshKey,
  plotSummary,
  onEdit,
  onSaved,
  onInspect,
  notify,
}: Props) {
  const [tree, setTree] = useState<Tree | null>(null),
    [tab, setTab] = useState("profile"),
    [error, setError] = useState(""),
    [loading, setLoading] = useState(true),
    [estimates, setEstimates] = useState<any[]>([]);
  const [observation, setObservation] = useState<
      Observation | null | undefined
    >(undefined),
    [review, setReview] = useState<{
      observation: Observation;
      status: string;
    } | null>(null),
    [reason, setReason] = useState(""),
    [busy, setBusy] = useState(false),
    [modalError, setModalError] = useState("");
  const canEdit = ["admin", "researcher", "surveyor"].includes(user.role),
    canReview = ["admin", "researcher"].includes(user.role);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError("");
    api<Tree>(`/trees/${treeId}?${query({ survey_id: survey?.id })}`)
      .then((t) => {
        if (active) setTree(t);
      })
      .catch((e) => {
        if (active) setError(e.message);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    api<any[]>(
      `/carbon/estimates?${query({
        site_id: siteId,
        tree_id: treeId,
        survey_id: survey?.id,
      })}`
    )
      .then((v) => {
        if (active) setEstimates(v);
      })
      .catch(() => {
        if (active) setEstimates([]);
      });
    return () => {
      active = false;
    };
  }, [treeId, survey?.id, refreshKey]);

  const current = tree?.observation;
  const estimate =
    estimates.find((e) => e.status === "approved" && !e.stale) || estimates[0];
  const branches = tree ? branchesOf(tree) : [];
  const realBranches = tree ? hasRealBranches(tree) : false;
  const sumSq = sumOfSquares(branches);

  async function upload(file: File) {
    setBusy(true);
    try {
      const form = new FormData();
      form.append("file", file);
      if (survey) form.append("survey_id", survey.id);
      await post(`/trees/${treeId}/attachments`, form);
      notify("Foto ditambahkan ke catatan pohon.");
      onSaved();
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  async function submitReview() {
    if (!review) return;
    setBusy(true);
    setModalError("");
    try {
      await post(`/observations/${review.observation.id}/review`, {
        status: review.status,
        reason,
        revision: review.observation.revision,
      });
      setReview(null);
      onSaved();
      notify("Status pengamatan diperbarui.");
    } catch (e: any) {
      setModalError(e.message);
    } finally {
      setBusy(false);
    }
  }

  const tabs: [string, string][] = [
    ["profile", "Profil"],
    ["observations", "Pengukuran"],
    ["history", "Riwayat"],
    ["photos", "Foto"],
  ];

  const openReview = (obs: Observation, status: string) => {
    setReview({ observation: obs, status });
    setReason("");
    setModalError("");
  };

  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        gap: 6,
        minWidth: 0,
      }}
    >
      {loading ? (
        <div style={{ ...card, padding: 12, fontSize: 12, color: P.text2 }}>
          Memuat detail pohon…
        </div>
      ) : error && !tree ? (
        <ErrorBox message={error} />
      ) : (
        tree && (
          <>
            {/* Identitas pohon */}
            <div style={{ ...card, padding: "10px 12px" }}>
              <div
                style={{
                  display: "flex",
                  alignItems: "flex-start",
                  justifyContent: "space-between",
                  gap: 12,
                }}
              >
                <div style={{ minWidth: 0 }}>
                  <h2
                    style={{
                      margin: 0,
                      fontSize: 15,
                      fontWeight: 600,
                      letterSpacing: -0.2,
                      color: P.text,
                      overflowWrap: "anywhere",
                    }}
                  >
                    {tree.tag}
                  </h2>
                  <p
                    style={{
                      margin: "1px 0 0",
                      fontSize: 12,
                      color: P.text2,
                    }}
                  >
                    {tree.species === "Calophyllum inophyllum"
                      ? "Nyamplung"
                      : tree.species || "Jenis belum diketahui"}
                  </p>
                </div>
                <Btn
                  size="sm"
                  variant="secondary"
                  title="Buka LiDAR"
                  onClick={onInspect}
                >
                  Lihat 3D
                </Btn>
              </div>
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  flexWrap: "wrap",
                  gap: 6,
                  marginTop: 8,
                }}
              >
                <Pill>{tree.plot || "Plot belum ditentukan"}</Pill>
                <ConditionPill
                  value={current?.condition || tree.condition || "unknown"}
                />
              </div>
            </div>

            <Segmented items={tabs} value={tab} onChange={setTab} />

            <ErrorBox message={error} />

            {tab === "profile" && (
              <>
                <GroupLabel
                  right={
                    survey ? formatDate(survey.acquired_at) : "Belum ada survei"
                  }
                >
                  Survei terpilih
                </GroupLabel>
                <div style={{ display: "flex", gap: 6 }}>
                  <Metric
                    label="DBH ekuivalen"
                    value={branches.length ? Math.sqrt(sumSq) : current?.dbh_cm}
                    unit="cm"
                    digits={1}
                  />
                  <Metric
                    label="Tinggi pohon"
                    value={current?.height_m}
                    unit="m"
                  />
                </div>

                <div style={{ ...card, padding: "10px 12px" }}>
                  <div style={smallLabel}>Estimasi stok karbon</div>
                  {estimate ? (
                    <>
                      <div style={{ marginTop: 2 }}>
                        <span style={{ ...bigNumber, fontSize: 22 }}>
                          {fmt(estimate.carbon_kg)}
                        </span>
                        <span
                          style={{
                            marginLeft: 4,
                            fontSize: 12,
                            fontWeight: 500,
                            color: P.text2,
                          }}
                        >
                          kg C
                        </span>
                      </div>
                      <div
                        style={{
                          display: "flex",
                          flexWrap: "wrap",
                          gap: 6,
                          marginTop: 8,
                        }}
                      >
                        {estimate.stale && (
                          <Pill tone="amber">Perlu dihitung ulang</Pill>
                        )}
                        {estimate.is_demo && <Pill>Model demonstrasi</Pill>}
                        <Pill
                          tone={
                            estimate.status === "approved" ? "green" : "neutral"
                          }
                        >
                          {estimate.status === "approved"
                            ? "Hasil disetujui"
                            : "Otomatis, belum disetujui"}
                        </Pill>
                      </div>
                      {estimate.stddev_kg != null && (
                        <div style={{ ...smallLabel, marginTop: 8 }}>
                          Simpangan baku {fmt(estimate.stddev_kg)} kg C
                        </div>
                      )}
                    </>
                  ) : (
                    <div style={{ marginTop: 4, fontSize: 12, color: P.text2 }}>
                      Belum tersedia untuk survei ini
                    </div>
                  )}
                </div>

                <GroupLabel
                  right={
                    canEdit ? (
                      <Btn
                        size="sm"
                        variant="quiet"
                        onClick={() => onEdit(tree)}
                      >
                        Edit
                      </Btn>
                    ) : undefined
                  }
                >
                  Jenis dan koordinat pohon
                </GroupLabel>
                <KeyValueList
                  rows={
                    [
                      {
                        id: "species",
                        label: "Jenis / nama ilmiah",
                        value: <em>{tree.species || "Belum diketahui"}</em>,
                      },
                      {
                        id: "lat",
                        label: "Lintang",
                        value: tree.latitude.toFixed(7),
                      },
                      {
                        id: "lng",
                        label: "Bujur",
                        value: tree.longitude.toFixed(7),
                      },
                      {
                        id: "source",
                        label: "Sumber posisi",
                        value: tree.location_source || MISSING,
                      },
                      {
                        id: "accuracy",
                        label: "Akurasi posisi",
                        value:
                          tree.position_accuracy_m == null
                            ? "Belum dinilai"
                            : `${formatNumber(tree.position_accuracy_m)} m`,
                      },
                      {
                        id: "branches",
                        label: "Jumlah cabang",
                        value: realBranches ? branches.length : MISSING,
                      },
                      ...(plotSummary
                        ? [
                            {
                              id: "plot",
                              label: `Plot ${plotSummary.name}`,
                              value: `${plotSummary.count} pohon${
                                plotSummary.avgCarbon != null
                                  ? `, rata-rata ${formatNumber(
                                      plotSummary.avgCarbon,
                                      0
                                    )} kg C`
                                  : ""
                              }`,
                            },
                          ]
                        : []),
                      {
                        id: "revision",
                        label: "Revisi catatan",
                        value: `v${tree.revision}`,
                      },
                    ] as KV[]
                  }
                />

                {tree.notes && (
                  <div style={{ ...card, padding: "9px 10px" }}>
                    <div
                      style={{ fontSize: 12, fontWeight: 600, color: P.text }}
                    >
                      Catatan lapangan
                    </div>
                    <p
                      style={{
                        margin: "3px 0 0",
                        fontSize: 11.5,
                        lineHeight: 1.5,
                        color: P.text2,
                      }}
                    >
                      {tree.notes}
                    </p>
                  </div>
                )}
                <Hint>
                  Setiap pengukuran disimpan sesuai tanggal survei. Catatan
                  sebelumnya tetap tersedia.
                </Hint>
              </>
            )}

            {tab === "observations" && (
              <>
                <GroupLabel right={`${branches.length} cabang`}>
                  Cabang dan perhitungan karbon
                </GroupLabel>
                {branches.length ? (
                  <>
                    <div style={{ ...card, overflowX: "auto" }}>
                      <table
                        style={{ width: "100%", borderCollapse: "collapse" }}
                      >
                        <thead>
                          <tr>
                            <th style={{ ...th, textAlign: "left" }}>Cabang</th>
                            <th style={th}>d (cm)</th>
                            <th style={th}>d² (cm²)</th>
                          </tr>
                        </thead>
                        <tbody>
                          {branches.map((b, i) => (
                            <tr key={b.id || i}>
                              <td style={{ ...td, textAlign: "left" }}>
                                {b.label || `Cabang ${i + 1}`}
                              </td>
                              <td style={td}>
                                {formatNumber(b.diameter_cm, 2)}
                              </td>
                              <td style={td}>
                                {formatNumber(b.diameter_cm ** 2, 2)}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                        <tfoot>
                          <tr>
                            <td
                              style={{
                                ...td,
                                textAlign: "left",
                                fontWeight: 600,
                                background: P.canvas,
                              }}
                              colSpan={2}
                            >
                              Σ d²
                            </td>
                            <td
                              style={{
                                ...td,
                                fontWeight: 600,
                                background: P.canvas,
                              }}
                            >
                              {formatNumber(sumSq, 2)}
                            </td>
                          </tr>
                        </tfoot>
                      </table>
                    </div>
                    <KeyValueList
                      rows={[
                        {
                          id: "eqdbh",
                          label: "DBH ekuivalen √Σd²",
                          value: `${formatNumber(
                            equivalentDbh(branches),
                            2
                          )} cm`,
                        },
                        {
                          id: "carbon",
                          label: "Estimasi karbon",
                          value: estimate
                            ? `${formatNumber(estimate.carbon_kg)} kg C`
                            : MISSING,
                        },
                      ]}
                    />
                    <Hint>
                      Karbon dihitung dari kuadrat diameter{" "}
                      <b style={{ color: P.text }}>
                        tiap cabang lalu dijumlahkan
                      </b>{" "}
                      (Σd²), bukan kuadrat dari jumlah diameter ((Σd)² ={" "}
                      {formatNumber(squareOfSum(branches), 2)} cm²).
                      {!realBranches
                        ? " Data cabang belum ada, jadi DBH dipakai sebagai satu batang."
                        : ""}
                    </Hint>
                  </>
                ) : (
                  <EmptyNote title="Data cabang belum ada">
                    Isi diameter cabang atau DBH agar karbon dapat dihitung.
                  </EmptyNote>
                )}

                <GroupLabel>Pengamatan saat ini</GroupLabel>
                {current ? (
                  <>
                    <div
                      style={{
                        ...card,
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "space-between",
                        gap: 8,
                        padding: "7px 10px",
                      }}
                    >
                      <StatusPill value={current.status} />
                      <span style={smallLabel}>
                        {formatDate(current.observed_at)}
                      </span>
                    </div>
                    <KeyValueList
                      rows={[
                        {
                          id: "dbh",
                          label: "DBH",
                          value: fmtUnit(current.dbh_cm, "cm"),
                        },
                        {
                          id: "height",
                          label: "Tinggi",
                          value: fmtUnit(current.height_m, "m"),
                        },
                        {
                          id: "condition",
                          label: "Kondisi",
                          value: conditionText(current.condition),
                        },
                      ]}
                    />
                    <Hint>
                      {current.notes || "Tidak ada catatan tambahan."}
                    </Hint>
                    <div
                      style={{
                        display: "flex",
                        flexDirection: "column",
                        gap: 6,
                      }}
                    >
                      {canEdit && (
                        <Btn
                          full
                          variant="secondary"
                          onClick={() => {
                            setObservation(current);
                            setModalError("");
                          }}
                        >
                          Koreksi catatan
                        </Btn>
                      )}
                      {canEdit &&
                        ["draft", "changes_requested"].includes(
                          current.status
                        ) && (
                          <Btn
                            full
                            variant="secondary"
                            onClick={() => openReview(current, "submitted")}
                          >
                            Ajukan tinjauan
                          </Btn>
                        )}
                      {canReview && current.status === "submitted" && (
                        <>
                          <Btn
                            full
                            variant="primary"
                            onClick={() => openReview(current, "approved")}
                          >
                            Setujui pengamatan
                          </Btn>
                          <Btn
                            full
                            variant="secondary"
                            onClick={() =>
                              openReview(current, "changes_requested")
                            }
                          >
                            Minta perbaikan
                          </Btn>
                        </>
                      )}
                    </div>
                  </>
                ) : (
                  <EmptyNote title="Belum ada pengamatan">
                    Tambahkan pengukuran untuk survei yang dipilih.
                  </EmptyNote>
                )}
              </>
            )}

            {tab === "history" && (
              <>
                <GroupLabel>Riwayat pengukuran</GroupLabel>
                {tree.observations?.length ? (
                  <div
                    style={{ display: "flex", flexDirection: "column", gap: 6 }}
                  >
                    {tree.observations.map((o) => (
                      <article
                        key={o.id}
                        style={{ ...card, padding: "9px 10px" }}
                      >
                        <div
                          style={{
                            display: "flex",
                            alignItems: "center",
                            justifyContent: "space-between",
                            gap: 8,
                          }}
                        >
                          <strong
                            style={{
                              minWidth: 0,
                              fontSize: 12,
                              color: P.text,
                              overflowWrap: "anywhere",
                            }}
                          >
                            {surveys.find((s) => s.id === o.survey_id)?.name ||
                              formatDate(o.observed_at)}
                          </strong>
                          <StatusPill value={o.status} />
                        </div>
                        <div style={{ ...smallLabel, marginTop: 2 }}>
                          {formatDate(o.observed_at)}, revisi {o.revision}
                        </div>
                        <div
                          style={{
                            display: "flex",
                            flexWrap: "wrap",
                            gap: "4px 16px",
                            marginTop: 8,
                            fontSize: 12,
                            color: P.text2,
                          }}
                        >
                          <span>
                            DBH{" "}
                            <b style={{ color: P.text }}>
                              {fmtUnit(o.dbh_cm, "cm")}
                            </b>
                          </span>
                          <span>
                            Tinggi{" "}
                            <b style={{ color: P.text }}>
                              {fmtUnit(o.height_m, "m")}
                            </b>
                          </span>
                        </div>
                        {o.notes && (
                          <p
                            style={{
                              margin: "6px 0 0",
                              fontSize: 11.5,
                              lineHeight: 1.5,
                              color: P.text2,
                            }}
                          >
                            {o.notes}
                          </p>
                        )}
                        {o.supersedes_id && (
                          <div style={{ ...smallLabel, marginTop: 6 }}>
                            Revisi dari pengamatan sebelumnya
                          </div>
                        )}
                      </article>
                    ))}
                  </div>
                ) : (
                  <EmptyNote title="Riwayat masih kosong" />
                )}

                <GroupLabel>Aktivitas catatan</GroupLabel>
                {tree.audit?.length ? (
                  <div style={card}>
                    {tree.audit.map((event: any, i: number) => (
                      <div
                        key={event.id}
                        style={{
                          padding: "7px 10px",
                          borderTop: i ? `1px solid ${P.hairline}` : "none",
                        }}
                      >
                        <div
                          style={{
                            fontSize: 12,
                            fontWeight: 600,
                            color: P.text,
                          }}
                        >
                          {humanize(String(event.action))}
                        </div>
                        <div
                          style={{
                            marginTop: 2,
                            fontSize: 11.5,
                            lineHeight: 1.45,
                            color: P.text2,
                          }}
                        >
                          {event.reason || "Perubahan catatan tersimpan"}
                        </div>
                        <div style={{ ...smallLabel, marginTop: 2 }}>
                          {formatDate(event.created_at)}
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <EmptyNote title="Belum ada aktivitas" />
                )}
              </>
            )}

            {tab === "photos" && (
              <>
                {canEdit && (
                  <label
                    style={{
                      ...card,
                      display: "block",
                      padding: "12px 10px",
                      textAlign: "center",
                      cursor: busy ? "default" : "pointer",
                    }}
                  >
                    <span
                      style={{
                        display: "block",
                        fontSize: 12,
                        fontWeight: 600,
                        color: P.text,
                      }}
                    >
                      {busy ? "Mengunggah…" : "Tambahkan foto lapangan"}
                    </span>
                    <span
                      style={{ display: "block", marginTop: 2, ...smallLabel }}
                    >
                      JPG, PNG, atau WebP
                    </span>
                    <input
                      disabled={busy}
                      type="file"
                      accept="image/jpeg,image/png,image/webp"
                      style={{ display: "none" }}
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        if (f) upload(f);
                        e.target.value = "";
                      }}
                    />
                  </label>
                )}
                {tree.attachments?.length ? (
                  <div
                    style={{
                      display: "grid",
                      gridTemplateColumns: "repeat(2, minmax(0, 1fr))",
                      gap: 6,
                    }}
                  >
                    {tree.attachments.map((a: any) => (
                      <a
                        key={a.id}
                        href={`/api/attachments/${a.id}/file`}
                        target="_blank"
                        rel="noreferrer"
                        style={{
                          ...card,
                          display: "block",
                          color: P.text2,
                          textDecoration: "none",
                        }}
                      >
                        <img
                          src={`/api/attachments/${a.id}/file`}
                          alt={
                            a.filename || a.original_name || `Foto ${tree.tag}`
                          }
                          loading="lazy"
                          style={{
                            display: "block",
                            width: "100%",
                            aspectRatio: "4 / 3",
                            objectFit: "cover",
                            background: P.track,
                          }}
                        />
                        <span
                          style={{
                            display: "block",
                            padding: "6px 8px",
                            fontSize: 11,
                            whiteSpace: "nowrap",
                            overflow: "hidden",
                            textOverflow: "ellipsis",
                          }}
                        >
                          {a.filename || a.original_name || "Foto lapangan"}
                        </span>
                      </a>
                    ))}
                  </div>
                ) : (
                  <EmptyNote title="Belum ada foto">
                    Foto akan tersimpan bersama identitas pohon dan surveinya.
                  </EmptyNote>
                )}
              </>
            )}

            {canEdit && (
              <div
                style={{
                  position: "sticky",
                  bottom: 0,
                  padding: "6px 0 8px",
                  background: P.canvas,
                  zIndex: 1,
                }}
              >
                <Btn
                  full
                  variant="primary"
                  disabled={!survey || !!current}
                  onClick={() => setObservation(null)}
                >
                  Tambah pengamatan
                </Btn>
              </div>
            )}
          </>
        )
      )}

      {observation !== undefined && tree && survey && (
        <ObservationModal
          tree={tree}
          survey={survey}
          existing={observation}
          onClose={() => setObservation(undefined)}
          onSaved={() => {
            setObservation(undefined);
            onSaved();
            notify(
              observation
                ? "Koreksi tersimpan sebagai revisi baru."
                : "Pengamatan baru tersimpan."
            );
          }}
        />
      )}
      {review && (
        <PopupShell
          title={
            review.status === "approved"
              ? "Setujui pengamatan"
              : review.status === "submitted"
              ? "Ajukan pengamatan"
              : "Minta perbaikan"
          }
          onClose={() => setReview(null)}
        >
          <form
            onSubmit={(e) => {
              e.preventDefault();
              submitReview();
            }}
          >
            <PopField label="Catatan tinjauan">
              <textarea
                required
                style={ppInput}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                rows={3}
              />
            </PopField>
            <PopError message={modalError} />
            <PopActions
              onCancel={() => setReview(null)}
              busy={busy}
              submitLabel="Simpan keputusan"
            />
          </form>
        </PopupShell>
      )}
    </div>
  );
}

function ObservationModal({
  tree,
  survey,
  existing,
  onClose,
  onSaved,
}: {
  tree: Tree;
  survey: Survey;
  existing: Observation | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [date, setDate] = useState(
      existing?.observed_at?.slice(0, 10) || survey.acquired_at.slice(0, 10)
    ),
    [dbh, setDbh] = useState(String(existing?.dbh_cm ?? "")),
    [height, setHeight] = useState(String(existing?.height_m ?? "")),
    [condition, setCondition] = useState(existing?.condition || "alive"),
    [notes, setNotes] = useState(existing?.notes || ""),
    [method, setMethod] = useState(
      existing?.measurement_method || "field_measurement"
    ),
    [missingReason, setMissingReason] = useState(
      existing?.missing_reason || ""
    ),
    [reason, setReason] = useState(""),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  async function save() {
    setBusy(true);
    setError("");
    const data = {
      survey_id: survey.id,
      observed_at: date,
      dbh_cm: dbh === "" ? null : Number(dbh),
      height_m: height === "" ? null : Number(height),
      condition,
      notes,
      measurement_method: method,
      missing_reason: missingReason,
    };
    try {
      if (existing) {
        const { survey_id, ...correction } = data;
        await post(`/observations/${existing.id}/correct`, {
          ...correction,
          revision: existing.revision,
          reason,
        });
      } else await post(`/trees/${tree.id}/observations`, data);
      onSaved();
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <PopupShell
      title={existing ? "Koreksi pengamatan" : "Tambah pengamatan"}
      subtitle={`${tree.tag} · ${survey.name}`}
      onClose={onClose}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
      >
        <PopField label="Tanggal pengamatan">
          <input
            style={ppInput}
            type="date"
            required
            value={date}
            onChange={(e) => setDate(e.target.value)}
          />
        </PopField>
        <div
          style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}
        >
          <PopField label="DBH (cm)" hint="Kosongkan jika belum diukur">
            <input
              style={ppInput}
              type="number"
              min="0.01"
              step="0.01"
              value={dbh}
              onChange={(e) => setDbh(e.target.value)}
              placeholder="Contoh: 24,5"
            />
          </PopField>
          <PopField label="Tinggi (m)" hint="Kosongkan jika belum diukur">
            <input
              style={ppInput}
              type="number"
              min="0.01"
              step="0.01"
              value={height}
              onChange={(e) => setHeight(e.target.value)}
              placeholder="Contoh: 8,2"
            />
          </PopField>
        </div>
        <PopField label="Kondisi pohon">
          <select
            style={ppInput}
            value={condition}
            onChange={(e) => setCondition(e.target.value)}
          >
            {Object.entries(conditionLabels)
              .filter(([k]) => k !== "healthy")
              .map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
          </select>
        </PopField>
        <PopField label="Metode pengukuran">
          <input
            style={ppInput}
            required
            value={method}
            onChange={(e) => setMethod(e.target.value)}
            placeholder="Contoh: pita diameter dan hypsometer"
          />
        </PopField>
        {(dbh === "" || height === "") && (
          <PopField label="Alasan pengukuran belum tersedia">
            <textarea
              style={ppInput}
              required={!["dead", "not_observed"].includes(condition)}
              rows={2}
              value={missingReason}
              onChange={(e) => setMissingReason(e.target.value)}
              placeholder="Contoh: puncak tertutup tajuk pohon lain"
            />
          </PopField>
        )}
        <PopField label="Catatan lapangan">
          <textarea
            style={ppInput}
            rows={3}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="Alat, metode, dan kondisi yang perlu dicatat…"
          />
        </PopField>
        {existing && (
          <PopField label="Alasan koreksi">
            <textarea
              style={ppInput}
              rows={2}
              required
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          </PopField>
        )}
        <PopError message={error} />
        <PopActions
          onCancel={onClose}
          busy={busy}
          submitLabel={
            busy
              ? "Menyimpan…"
              : existing
              ? "Simpan revisi"
              : "Simpan pengamatan"
          }
        />
      </form>
    </PopupShell>
  );
}
