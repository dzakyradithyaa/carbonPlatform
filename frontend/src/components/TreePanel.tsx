import { useEffect, useState } from "react";
import type { CSSProperties } from "react";
import {
  Trees,
  Ruler,
  ArrowUpRight,
  MapPin,
  Plus,
  Pencil,
  History,
  Camera,
  CheckCheck,
  Clock3,
  FileCheck2,
  Leaf,
  ScanLine,
  Sigma,
} from "lucide-react";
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
import { Badge, Empty, ErrorNote, Field, Modal, Spinner } from "./UI";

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

const cell: CSSProperties = {
  padding: "6px 8px",
  fontSize: 12,
  borderBottom: "1px solid #eceff2",
  textAlign: "right",
};
const cellLeft: CSSProperties = { ...cell, textAlign: "left" };
const headCell: CSSProperties = {
  ...cell,
  background: "#f4f5f6",
  color: "#68717a",
  fontSize: 10,
  fontWeight: 700,
  letterSpacing: 0.6,
  textTransform: "uppercase",
};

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

  return (
    <div style={{ display: "flex", flexDirection: "column", minWidth: 0 }}>
      {loading ? (
        <Spinner />
      ) : error && !tree ? (
        <ErrorNote message={error} />
      ) : (
        tree && (
          <>
            <div className="tree-identity">
              <div className="tree-emblem">
                <Trees size={31} strokeWidth={1.45} />
              </div>
              <div>
                <h2>{tree.tag}</h2>
                <p>
                  {tree.species === "Calophyllum inophyllum"
                    ? "Nyamplung"
                    : tree.species || "Jenis belum diketahui"}
                </p>
              </div>
              <button
                className="icon-button"
                title="Buka LiDAR"
                aria-label="Lihat pohon dalam 3D"
                onClick={onInspect}
              >
                <ScanLine size={19} />
              </button>
            </div>
            <div className="tree-meta">
              <span>
                <MapPin size={13} />
                {tree.plot || "Plot belum ditentukan"}
              </span>
              <Badge
                value={current?.condition || tree.condition || "unknown"}
              />
            </div>
            <div className="panel-tabs" role="tablist">
              {tabs.map(([key, label]) => (
                <button
                  key={key}
                  role="tab"
                  aria-selected={tab === key}
                  onClick={() => setTab(key)}
                >
                  {label}
                </button>
              ))}
            </div>

            <div className="panel-scroll">
              <ErrorNote message={error} />

              {tab === "profile" && (
                <>
                  <div className="panel-section-label">
                    SURVEI TERPILIH{" "}
                    <span>{survey ? formatDate(survey.acquired_at) : "—"}</span>
                  </div>
                  <div className="measurement-pair">
                    <div>
                      <Ruler size={16} />
                      <span>DBH ekuivalen</span>
                      <strong>
                        {formatNumber(
                          branches.length ? Math.sqrt(sumSq) : current?.dbh_cm,
                          1
                        )}{" "}
                        <small>cm</small>
                      </strong>
                    </div>
                    <div>
                      <ArrowUpRight size={16} />
                      <span>Tinggi pohon</span>
                      <strong>
                        {formatNumber(current?.height_m)} <small>m</small>
                      </strong>
                    </div>
                  </div>
                  <div className="carbon-card">
                    <div>
                      <Leaf size={17} />
                      <span>Estimasi stok karbon</span>
                    </div>
                    <strong>
                      {formatNumber(estimate?.carbon_kg)} <small>kg C</small>
                    </strong>
                    <p>
                      {estimate
                        ? `${estimate.stale ? "Perlu dihitung ulang · " : ""}${
                            estimate.is_demo ? "Model demonstrasi · " : ""
                          }${
                            estimate.status === "approved"
                              ? "Hasil disetujui"
                              : "Hasil otomatis · belum disetujui"
                          }`
                        : "Belum tersedia untuk survei ini"}
                    </p>
                    {estimate?.stddev_kg != null && (
                      <small>
                        Simpangan baku: {formatNumber(estimate.stddev_kg)} kg C
                      </small>
                    )}
                  </div>
                  <div className="panel-section-label">
                    JENIS & KOORDINAT POHON{" "}
                    {canEdit && (
                      <button
                        className="text-button"
                        onClick={() => onEdit(tree)}
                      >
                        <Pencil size={12} />
                        Edit
                      </button>
                    )}
                  </div>
                  <dl className="detail-list">
                    <div>
                      <dt>Jenis / nama ilmiah</dt>
                      <dd>
                        <em>{tree.species || "Belum diketahui"}</em>
                      </dd>
                    </div>
                    <div>
                      <dt>Lintang</dt>
                      <dd className="mono">{tree.latitude.toFixed(7)}</dd>
                    </div>
                    <div>
                      <dt>Bujur</dt>
                      <dd className="mono">{tree.longitude.toFixed(7)}</dd>
                    </div>
                    <div>
                      <dt>Sumber posisi</dt>
                      <dd>{tree.location_source || "—"}</dd>
                    </div>
                    <div>
                      <dt>Akurasi posisi</dt>
                      <dd>
                        {tree.position_accuracy_m == null
                          ? "Belum dinilai"
                          : `${formatNumber(tree.position_accuracy_m)} m`}
                      </dd>
                    </div>
                    <div>
                      <dt>Jumlah cabang</dt>
                      <dd>{realBranches ? branches.length : "—"}</dd>
                    </div>
                    {plotSummary && (
                      <div>
                        <dt>Plot {plotSummary.name}</dt>
                        <dd>
                          {plotSummary.count} pohon
                          {plotSummary.avgCarbon != null
                            ? ` · rata-rata ${formatNumber(
                                plotSummary.avgCarbon,
                                0
                              )} kg C`
                            : ""}
                        </dd>
                      </div>
                    )}
                    <div>
                      <dt>Revisi catatan</dt>
                      <dd>v{tree.revision}</dd>
                    </div>
                  </dl>
                  {tree.notes && (
                    <div className="note-box">
                      <strong>Catatan lapangan</strong>
                      <p>{tree.notes}</p>
                    </div>
                  )}
                  <div className="panel-info">
                    <Clock3 size={15} />
                    <span>
                      Setiap pengukuran disimpan sesuai tanggal survei. Catatan
                      sebelumnya tetap tersedia.
                    </span>
                  </div>
                </>
              )}

              {tab === "observations" && (
                <>
                  <div className="panel-section-label">
                    CABANG & PERHITUNGAN KARBON{" "}
                    <span>{branches.length} cabang</span>
                  </div>
                  {branches.length ? (
                    <>
                      <div
                        style={{
                          overflowX: "auto",
                          border: "1px solid #eceff2",
                          borderRadius: 7,
                        }}
                      >
                        <table
                          style={{ width: "100%", borderCollapse: "collapse" }}
                        >
                          <thead>
                            <tr>
                              <th style={{ ...headCell, textAlign: "left" }}>
                                Cabang
                              </th>
                              <th style={headCell}>d (cm)</th>
                              <th style={headCell}>d² (cm²)</th>
                            </tr>
                          </thead>
                          <tbody>
                            {branches.map((b, i) => (
                              <tr key={b.id || i}>
                                <td style={cellLeft}>
                                  {b.label || `Cabang ${i + 1}`}
                                </td>
                                <td style={cell}>
                                  {formatNumber(b.diameter_cm, 2)}
                                </td>
                                <td style={cell}>
                                  {formatNumber(b.diameter_cm ** 2, 2)}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                          <tfoot>
                            <tr>
                              <td
                                style={{ ...cellLeft, fontWeight: 700 }}
                                colSpan={2}
                              >
                                Σ d²
                              </td>
                              <td style={{ ...cell, fontWeight: 700 }}>
                                {formatNumber(sumSq, 2)}
                              </td>
                            </tr>
                          </tfoot>
                        </table>
                      </div>
                      <dl className="detail-list">
                        <div>
                          <dt>DBH ekuivalen √Σd²</dt>
                          <dd>{formatNumber(equivalentDbh(branches), 2)} cm</dd>
                        </div>
                        <div>
                          <dt>Estimasi karbon</dt>
                          <dd>{formatNumber(estimate?.carbon_kg)} kg C</dd>
                        </div>
                      </dl>
                      <div className="panel-info">
                        <Sigma size={15} />
                        <span>
                          Karbon dihitung dari kuadrat diameter{" "}
                          <b>tiap cabang lalu dijumlahkan</b> (Σd²), bukan
                          kuadrat dari jumlah diameter ((Σd)² ={" "}
                          {formatNumber(squareOfSum(branches), 2)} cm²).
                          {!realBranches
                            ? " Data cabang belum ada, jadi DBH dipakai sebagai satu batang."
                            : ""}
                        </span>
                      </div>
                    </>
                  ) : (
                    <Empty title="Data cabang belum ada">
                      Isi diameter cabang atau DBH agar karbon dapat dihitung.
                    </Empty>
                  )}

                  <div className="panel-section-label">PENGAMATAN SAAT INI</div>
                  {current ? (
                    <>
                      <div className="observation-summary">
                        <Badge value={current.status} />
                        <span>{formatDate(current.observed_at)}</span>
                      </div>
                      <dl className="detail-list">
                        <div>
                          <dt>DBH</dt>
                          <dd>{formatNumber(current.dbh_cm)} cm</dd>
                        </div>
                        <div>
                          <dt>Tinggi</dt>
                          <dd>{formatNumber(current.height_m)} m</dd>
                        </div>
                        <div>
                          <dt>Kondisi</dt>
                          <dd>
                            {conditionLabels[current.condition] ||
                              current.condition}
                          </dd>
                        </div>
                      </dl>
                      <p className="muted">
                        {current.notes || "Tidak ada catatan tambahan."}
                      </p>
                      <div className="stack-actions">
                        {canEdit && (
                          <button
                            className="button secondary"
                            onClick={() => {
                              setObservation(current);
                              setModalError("");
                            }}
                          >
                            <Pencil size={15} />
                            Koreksi catatan
                          </button>
                        )}
                        {canEdit &&
                          ["draft", "changes_requested"].includes(
                            current.status
                          ) && (
                            <button
                              className="button secondary"
                              onClick={() => {
                                setReview({
                                  observation: current,
                                  status: "submitted",
                                });
                                setReason("");
                                setModalError("");
                              }}
                            >
                              <FileCheck2 size={15} />
                              Ajukan tinjauan
                            </button>
                          )}
                        {canReview && current.status === "submitted" && (
                          <>
                            <button
                              className="button primary"
                              onClick={() => {
                                setReview({
                                  observation: current,
                                  status: "approved",
                                });
                                setReason("");
                                setModalError("");
                              }}
                            >
                              <CheckCheck size={15} />
                              Setujui pengamatan
                            </button>
                            <button
                              className="button secondary"
                              onClick={() => {
                                setReview({
                                  observation: current,
                                  status: "changes_requested",
                                });
                                setReason("");
                                setModalError("");
                              }}
                            >
                              Minta perbaikan
                            </button>
                          </>
                        )}
                      </div>
                    </>
                  ) : (
                    <Empty title="Belum ada pengamatan">
                      Tambahkan pengukuran untuk survei yang dipilih.
                    </Empty>
                  )}
                </>
              )}

              {tab === "history" && (
                <>
                  <div className="panel-section-label">RIWAYAT PENGUKURAN</div>
                  {tree.observations?.length ? (
                    <div className="timeline">
                      {tree.observations.map((o) => (
                        <article key={o.id}>
                          <div className="timeline-dot" />
                          <div className="timeline-heading">
                            <strong>
                              {surveys.find((s) => s.id === o.survey_id)
                                ?.name || formatDate(o.observed_at)}
                            </strong>
                            <Badge value={o.status} />
                          </div>
                          <small>
                            {formatDate(o.observed_at)} · revisi {o.revision}
                          </small>
                          <div className="timeline-values">
                            <span>
                              DBH <b>{formatNumber(o.dbh_cm)} cm</b>
                            </span>
                            <span>
                              Tinggi <b>{formatNumber(o.height_m)} m</b>
                            </span>
                          </div>
                          {o.notes && <p>{o.notes}</p>}
                          {o.supersedes_id && (
                            <small>Revisi dari pengamatan sebelumnya</small>
                          )}
                        </article>
                      ))}
                    </div>
                  ) : (
                    <Empty title="Riwayat masih kosong" />
                  )}
                  <div className="panel-section-label">AKTIVITAS CATATAN</div>
                  {tree.audit?.map((event: any) => (
                    <div className="audit-row" key={event.id}>
                      <History size={14} />
                      <div>
                        <strong>{event.action.replaceAll("_", " ")}</strong>
                        <p>{event.reason || "Perubahan catatan tersimpan"}</p>
                        <small>{formatDate(event.created_at)}</small>
                      </div>
                    </div>
                  ))}
                </>
              )}

              {tab === "photos" && (
                <>
                  {canEdit && (
                    <label className="upload-zone compact">
                      <Camera size={25} />
                      <strong>
                        {busy ? "Mengunggah…" : "Tambahkan foto lapangan"}
                      </strong>
                      <span>JPG, PNG, atau WebP</span>
                      <input
                        disabled={busy}
                        type="file"
                        accept="image/jpeg,image/png,image/webp"
                        onChange={(e) => {
                          const f = e.target.files?.[0];
                          if (f) upload(f);
                          e.target.value = "";
                        }}
                      />
                    </label>
                  )}
                  <div className="photo-grid">
                    {tree.attachments?.map((a: any) => (
                      <a
                        key={a.id}
                        href={`/api/attachments/${a.id}/file`}
                        target="_blank"
                        rel="noreferrer"
                      >
                        <img
                          src={`/api/attachments/${a.id}/file`}
                          alt={
                            a.filename || a.original_name || `Foto ${tree.tag}`
                          }
                          loading="lazy"
                        />
                        <span>
                          {a.filename || a.original_name || "Foto lapangan"}
                        </span>
                      </a>
                    ))}
                  </div>
                  {!tree.attachments?.length && (
                    <Empty title="Belum ada foto" icon={<Camera size={28} />}>
                      Foto akan tersimpan bersama identitas pohon dan surveinya.
                    </Empty>
                  )}
                </>
              )}
            </div>

            {canEdit && (
              <div className="panel-footer">
                <button
                  className="button primary full"
                  disabled={!survey || !!current}
                  onClick={() => setObservation(null)}
                >
                  <Plus size={17} />
                  Tambah pengamatan
                </button>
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
        <Modal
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
            <Field label="Catatan tinjauan">
              <textarea
                required
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                rows={3}
              />
            </Field>
            <ErrorNote message={modalError} />
            <div className="modal-actions">
              <button
                type="button"
                className="button secondary"
                onClick={() => setReview(null)}
              >
                Batal
              </button>
              <button className="button primary" disabled={busy}>
                Simpan keputusan
              </button>
            </div>
          </form>
        </Modal>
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
    <Modal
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
        <Field label="Tanggal pengamatan">
          <input
            type="date"
            required
            value={date}
            onChange={(e) => setDate(e.target.value)}
          />
        </Field>
        <div className="form-grid">
          <Field
            label="Diameter batang / DBH (cm)"
            hint="Kosongkan jika belum diukur"
          >
            <input
              type="number"
              min="0.01"
              step="0.01"
              value={dbh}
              onChange={(e) => setDbh(e.target.value)}
              placeholder="Contoh: 24,5"
            />
          </Field>
          <Field label="Tinggi pohon (m)" hint="Kosongkan jika belum diukur">
            <input
              type="number"
              min="0.01"
              step="0.01"
              value={height}
              onChange={(e) => setHeight(e.target.value)}
              placeholder="Contoh: 8,2"
            />
          </Field>
        </div>
        <Field label="Kondisi pohon">
          <select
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
        </Field>
        <Field label="Metode pengukuran">
          <input
            required
            value={method}
            onChange={(e) => setMethod(e.target.value)}
            placeholder="Contoh: pita diameter dan hypsometer"
          />
        </Field>
        {(dbh === "" || height === "") && (
          <Field label="Alasan pengukuran belum tersedia">
            <textarea
              required={!["dead", "not_observed"].includes(condition)}
              rows={2}
              value={missingReason}
              onChange={(e) => setMissingReason(e.target.value)}
              placeholder="Contoh: puncak tertutup tajuk pohon lain"
            />
          </Field>
        )}
        <Field label="Catatan lapangan">
          <textarea
            rows={3}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="Alat, metode, dan kondisi yang perlu dicatat…"
          />
        </Field>
        {existing && (
          <Field label="Alasan koreksi">
            <textarea
              rows={2}
              required
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          </Field>
        )}
        <ErrorNote message={error} />
        <div className="modal-actions">
          <button type="button" className="button secondary" onClick={onClose}>
            Batal
          </button>
          <button disabled={busy} className="button primary">
            {busy
              ? "Menyimpan…"
              : existing
              ? "Simpan revisi"
              : "Simpan pengamatan"}
          </button>
        </div>
      </form>
    </Modal>
  );
}
