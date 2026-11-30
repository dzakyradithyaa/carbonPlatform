import { useEffect, useMemo, useRef, useState } from "react";
import type { ChangeEvent } from "react";
import {
  Plus,
  Upload,
  Download,
  MapPin,
  Pencil,
  Trash2,
  ClipboardList,
  CheckCircle2,
  FlaskConical,
  Trees,
  Users,
  BookOpen,
  ArrowUpRight,
  LocateFixed,
  TriangleAlert,
  CalendarDays,
  Wrench,
  ShieldCheck,
} from "lucide-react";
import { api, post, patch, ApiError } from "../api";
import type { Site, Survey, User } from "../types";
import { formatDate, formatNumber, conditionLabels } from "../types";
import { Badge, Empty, ErrorNote, Field, Modal, Spinner } from "./UI";
import { SurveyModal } from "./DataPage";
import type { FieldPlot, TreeRow, SampleRow } from "../fieldwork";
import {
  DEFAULT_DESIGN,
  crsOptions,
  csvTemplates,
  heightMethodLabels,
  plotStatusBadge,
  plotStatusLabels,
  protocolIssue,
  resolveDbh,
  socStock,
  soilTypeLabels,
  textureIssue,
  toNumber,
} from "../fieldwork";

type Props = {
  site: Site;
  survey?: Survey;
  user: User;
  onRefresh: () => void;
  onSurveysChanged: () => void;
  onOpenTree: (id: string) => void;
  onOpenCarbon?: () => void;
  notify: (m: string) => void;
};
const UNIDENTIFIED = "Belum teridentifikasi";
const text = (v: number | null | undefined) => (v == null ? "" : String(v));
const sum = (values: number[]) => values.reduce((a, b) => a + b, 0);
const crsLabel = (crs: string) =>
  crs === "EPSG:4326"
    ? "WGS84"
    : crsOptions.find(([k]) => k === crs)?.[1].split(" · ")[0] || crs;

export default function FieldworkPage({
  site,
  survey,
  user,
  onRefresh,
  onSurveysChanged,
  onOpenTree,
  onOpenCarbon,
  notify,
}: Props) {
  const canEdit = user.role !== "viewer";
  const [template, setTemplate] = useState<any>(null),
    [data, setData] = useState<{ protocol: any; plots: FieldPlot[] } | null>(
      null
    ),
    [loading, setLoading] = useState(false),
    [error, setError] = useState(""),
    [tab, setTab] = useState("plots"),
    [plotId, setPlotId] = useState(""),
    [dialog, setDialog] = useState(""),
    [refresh, setRefresh] = useState(0),
    [busy, setBusy] = useState(false);
  useEffect(() => {
    api("/fieldwork/template")
      .then(setTemplate)
      .catch((e) => setError(e.message));
  }, []);
  useEffect(() => {
    if (!survey) {
      setData(null);
      setPlotId("");
      return;
    }
    let active = true;
    // Clear the previous survey immediately so its plots never flash while
    // the newly selected survey is loading.
    setData(null);
    setPlotId("");
    setLoading(true);
    setError("");
    api(`/fieldwork/surveys/${survey.id}`)
      .then((d) => {
        if (!active) return;
        setData(d);
        setPlotId((p) =>
          d.plots.some((x: FieldPlot) => x.id === p) ? p : d.plots[0]?.id || ""
        );
      })
      .catch((e) => {
        if (active) setError(e.message);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [survey?.id, refresh]);
  const reload = () => {
    setRefresh((n) => n + 1);
    onRefresh();
  };
  async function applyTemplate() {
    if (!survey) return;
    setBusy(true);
    setError("");
    try {
      const result = await post(
        `/fieldwork/surveys/${survey.id}/apply-template`
      );
      notify(
        result.created_plots.length
          ? `${result.created_plots.length} titik sampel protokol dibuat.`
          : "Semua titik protokol sudah tersedia."
      );
      reload();
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  const plots = data?.plots || [],
    protocol = data?.protocol;
  const equipmentTotal = template
      ? sum(template.equipment.map((g: any) => g.items.length))
      : 0,
    equipmentReady = Object.values(protocol?.equipment || {}).filter(
      Boolean
    ).length;
  const period = protocol?.period_start
    ? `${formatDate(protocol.period_start)} – ${formatDate(
        protocol.period_end
      )}`
    : "periode belum diisi";
  return (
    <div className="page-content fieldwork-page">
      <div className="page-intro">
        <div>
          <span className="eyebrow">PROTOKOL SURVEI LAPANGAN</span>
          <h1>Protokol lapangan</h1>
          <p>
            {protocol
              ? `${protocol.name} · ${period}`
              : "Titik sampel, tally sheet AGB, dan sampel SOC dalam satu alur kerja."}
          </p>
        </div>
        {survey && (
          <div className="button-group">
            {onOpenCarbon && (
              <button
                type="button"
                className="button secondary"
                onClick={onOpenCarbon}
              >
                <ShieldCheck size={15} />
                Periksa data & analisis
              </button>
            )}
            <a
              className="button secondary"
              href={`/api/fieldwork/export?survey_id=${survey.id}&sheet=plots`}
            >
              <Download size={15} />
              Ringkasan titik
            </a>
            {canEdit && (
              <button
                className="button primary"
                onClick={() => setDialog("plot")}
              >
                <Plus size={17} />
                Tambah titik
              </button>
            )}
          </div>
        )}
      </div>
      {survey && (
        <section
          className="fieldwork-purpose"
          aria-label="Tujuan protokol lapangan"
        >
          <div className="fieldwork-purpose-heading">
            <strong>Untuk apa halaman ini?</strong>
            <span>Rencana dan catatan pelaksanaan pengukuran lapangan</span>
          </div>
          <div className="fieldwork-purpose-steps">
            <div>
              <b>01</b>
              <span>
                <strong>Rencanakan titik</strong>
                <small>Lokasi, jadwal, dan desain plot sampel</small>
              </span>
            </div>
            <div>
              <b>02</b>
              <span>
                <strong>Catat pengukuran</strong>
                <small>Inventaris pohon (AGB) dan sampel tanah (SOC)</small>
              </span>
            </div>
            <div>
              <b>03</b>
              <span>
                <strong>Tinjau kelengkapan</strong>
                <small>Status, validasi, dan ekspor data lapangan</small>
              </span>
            </div>
          </div>
          <p>
            Halaman ini mengelola proses pengumpulan data. Perhitungan karbon
            dan hasil analisis dilakukan pada halaman{" "}
            <strong>Analisis Karbon</strong>.
          </p>
        </section>
      )}
      <ErrorNote message={error} />
      {!survey ? (
        <section className="surface">
          <Empty
            title="Pilih atau buat survei terlebih dahulu"
            icon={<ClipboardList size={30} />}
          >
            Protokol lapangan dicatat per kampanye survei agar setiap pengukuran
            pohon dan tanah memiliki tanggal yang jelas.
          </Empty>
          {canEdit && (
            <div className="center-actions">
              <button
                className="button primary"
                onClick={() => setDialog("survey")}
              >
                <Plus size={16} />
                Buat survei
              </button>
            </div>
          )}
        </section>
      ) : loading && !data ? (
        <Spinner />
      ) : !data ? (
        <section className="surface">
          <Empty
            title="Data protokol belum dapat dimuat"
            icon={<TriangleAlert size={30} />}
          >
            Permintaan data survei gagal diproses. Coba muat ulang setelah
            memastikan backend berjalan. Detail kesalahan ditampilkan di atas.
          </Empty>
          <div className="center-actions">
            <button className="button primary" onClick={reload}>
              Coba muat ulang
            </button>
          </div>
        </section>
      ) : (
        data && (
          <>
            {!protocol && !plots.length && canEdit && template && (
              <section className="surface template-callout">
                <div className="soft-icon">
                  <ClipboardList size={24} />
                </div>
                <div className="grow">
                  <h3>Terapkan {template.name}</h3>
                  <p>
                    Membuat 7 titik sampel terjadwal (Hari 2: T1–T2, Hari 3:
                    T3–T5, Hari 4: T6–T7) dengan koordinat UTM 49S, desain plot
                    bersarang 20 × 20 m / 20 × 50 m, susunan tim, jadwal
                    kegiatan, dan daftar peralatan. Semua isian tetap dapat
                    diubah.
                  </p>
                </div>
                <div className="button-group">
                  <button
                    className="button secondary"
                    onClick={() => setDialog("plot")}
                  >
                    Titik manual
                  </button>
                  <button
                    className="button primary"
                    disabled={busy}
                    onClick={applyTemplate}
                  >
                    {busy ? "Menerapkan…" : "Terapkan templat"}
                  </button>
                </div>
              </section>
            )}
            <div className="stats-grid">
              <div className="stat-card">
                <div className="stat-title">
                  <MapPin size={17} />
                  Titik selesai
                </div>
                <strong>
                  {plots.filter((p) => p.status === "completed").length}
                  <small> / {plots.length}</small>
                </strong>
                <div className="stat-progress">
                  <i
                    style={{
                      width: `${
                        plots.length
                          ? (plots.filter((p) => p.status === "completed")
                              .length /
                              plots.length) *
                            100
                          : 0
                      }%`,
                    }}
                  />
                </div>
              </div>
              <div className="stat-card">
                <div className="stat-title">
                  <Trees size={17} />
                  Pohon tercatat
                </div>
                <strong>
                  {sum(plots.map((p) => p.summary.trees))}
                  <small> pohon</small>
                </strong>
                <span>
                  {sum(plots.map((p) => p.summary.review?.approved || 0))}{" "}
                  pengamatan disetujui
                </span>
              </div>
              <div className="stat-card">
                <div className="stat-title">
                  <FlaskConical size={17} />
                  Sampel tanah
                </div>
                <strong>
                  {sum(plots.map((p) => p.summary.soil_samples))}
                  <small> sampel</small>
                </strong>
                <span>
                  {sum(plots.map((p) => p.summary.lab_pending))} menunggu hasil
                  laboratorium
                </span>
              </div>
              <div className="stat-card">
                <div className="stat-title">
                  <Wrench size={17} />
                  Kesiapan alat
                </div>
                <strong>
                  {equipmentReady}
                  <small> / {equipmentTotal}</small>
                </strong>
                <button className="text-button" onClick={() => setTab("prep")}>
                  Buka daftar periksa
                  <ArrowUpRight size={13} />
                </button>
              </div>
            </div>
            <div className="content-tabs">
              {[
                ["plots", "Titik sampel & tally"],
                ["prep", "Persiapan tim & alat"],
                ["guide", "Panduan metode"],
              ].map(([k, v]) => (
                <button
                  key={k}
                  className={tab === k ? "active" : ""}
                  onClick={() => setTab(k)}
                >
                  {v}
                  {k === "plots" && <span>{plots.length}</span>}
                </button>
              ))}
            </div>
            {tab === "plots" ? (
              plots.length ? (
                <div className="fieldwork-layout">
                  <PlotList
                    plots={plots}
                    selectedId={plotId}
                    onSelect={setPlotId}
                  />
                  {plotId && (
                    <PlotWorkspace
                      key={plotId}
                      plotId={plotId}
                      site={site}
                      canEdit={canEdit}
                      onChanged={reload}
                      onOpenTree={onOpenTree}
                      notify={notify}
                    />
                  )}
                </div>
              ) : (
                <section className="surface">
                  <Empty
                    title="Belum ada titik sampel"
                    icon={<MapPin size={30} />}
                  >
                    Terapkan templat protokol atau tambahkan titik secara
                    manual.
                  </Empty>
                </section>
              )
            ) : tab === "prep" ? (
              <PreparationTab
                survey={survey}
                protocol={protocol}
                template={template}
                plots={plots}
                canEdit={canEdit}
                onApplyTemplate={applyTemplate}
                onSaved={() => {
                  reload();
                  notify("Persiapan survei tersimpan.");
                }}
              />
            ) : (
              <MethodGuide />
            )}
          </>
        )
      )}
      {dialog === "plot" && survey && (
        <PlotModal
          survey={survey}
          defaultCrs={template?.coordinate_crs}
          onClose={() => setDialog("")}
          onSaved={(p) => {
            setDialog("");
            setPlotId(p.id);
            setTab("plots");
            reload();
            notify("Titik sampel tersimpan.");
          }}
        />
      )}
      {dialog === "survey" && (
        <SurveyModal
          site={site}
          canReview={["admin", "researcher"].includes(user.role)}
          onClose={() => setDialog("")}
          onSaved={() => {
            setDialog("");
            onSurveysChanged();
            notify("Survei dibuat.");
          }}
        />
      )}
    </div>
  );
}

function PlotList({
  plots,
  selectedId,
  onSelect,
}: {
  plots: FieldPlot[];
  selectedId: string;
  onSelect: (id: string) => void;
}) {
  const days = [...new Set(plots.map((p) => p.planned_day))].sort(
    (a, b) => (a ?? 999) - (b ?? 999)
  );
  return (
    <aside className="surface plot-list">
      {days.map((day) => (
        <div key={String(day)}>
          <div className="panel-section-label">
            {day == null ? "TANPA JADWAL" : `HARI ${day}`}
          </div>
          {plots
            .filter((p) => p.planned_day === day)
            .map((p) => (
              <button
                key={p.id}
                className={`plot-list-item ${
                  p.id === selectedId ? "active" : ""
                }`}
                onClick={() => onSelect(p.id)}
              >
                <div className="grow">
                  <strong>{p.name || p.code}</strong>
                  <small>
                    {p.code} · {p.summary.trees} pohon ·{" "}
                    {p.summary.soil_samples} sampel
                    {p.longitude == null ? " · tanpa GPS" : ""}
                  </small>
                </div>
                <Badge
                  value={plotStatusBadge[p.status] || p.status}
                  label={plotStatusLabels[p.status]}
                />
              </button>
            ))}
        </div>
      ))}
    </aside>
  );
}

function PlotWorkspace({
  plotId,
  site,
  canEdit,
  onChanged,
  onOpenTree,
  notify,
}: {
  plotId: string;
  site: Site;
  canEdit: boolean;
  onChanged: () => void;
  onOpenTree: (id: string) => void;
  notify: (m: string) => void;
}) {
  const [plot, setPlot] = useState<FieldPlot | null>(null),
    [error, setError] = useState(""),
    [refresh, setRefresh] = useState(0),
    [sheet, setSheet] = useState("agb"),
    [editing, setEditing] = useState(false),
    [confirmDelete, setConfirmDelete] = useState(false);
  useEffect(() => {
    let active = true;
    setError("");
    api<FieldPlot>(`/fieldwork/plots/${plotId}`)
      .then((p) => {
        if (active) setPlot(p);
      })
      .catch((e) => {
        if (active) setError(e.message);
      });
    return () => {
      active = false;
    };
  }, [plotId, refresh]);
  const changed = () => {
    setRefresh((n) => n + 1);
    onChanged();
  };
  async function setStatus(status: string) {
    if (!plot) return;
    setError("");
    try {
      setPlot(
        await patch<FieldPlot>(`/fieldwork/plots/${plot.id}`, {
          revision: plot.revision,
          status,
          reason: `Status titik: ${plotStatusLabels[status]}`,
        })
      );
      onChanged();
      notify(`${plot.code}: ${plotStatusLabels[status]}.`);
    } catch (e: any) {
      setError(e.message);
    }
  }
  async function remove() {
    if (!plot) return;
    try {
      await api(`/fieldwork/plots/${plot.id}`, { method: "DELETE" });
      setConfirmDelete(false);
      onChanged();
      notify("Titik sampel dihapus.");
    } catch (e: any) {
      setConfirmDelete(false);
      setError(e.message);
    }
  }
  if (!plot) return error ? <ErrorNote message={error} /> : <Spinner />;
  const trees = (plot.trees || []).filter((r) => !r.removed_at),
    samples = (plot.soil_samples || []).filter((s) => !s.removed_at),
    design = plot.design || DEFAULT_DESIGN;
  return (
    <div className="plot-workspace">
      <section className="surface plot-sheet">
        <div className="section-heading">
          <h2>
            <MapPin size={18} />
            {plot.name || plot.code} <span>{plot.code}</span>
          </h2>
          <div className="button-group">
            {canEdit ? (
              <select
                className="compact-select"
                aria-label="Status titik"
                value={plot.status}
                onChange={(e) => setStatus(e.target.value)}
              >
                {Object.entries(plotStatusLabels).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
            ) : (
              <Badge
                value={plotStatusBadge[plot.status]}
                label={plotStatusLabels[plot.status]}
              />
            )}
            {canEdit && (
              <button
                className="button secondary small"
                onClick={() => setEditing(true)}
              >
                <Pencil size={14} />
                Edit lembar titik
              </button>
            )}
            {canEdit &&
              !trees.length &&
              !samples.length &&
              !(plot.trees || []).length &&
              !(plot.soil_samples || []).length && (
                <button
                  className="icon-button"
                  title="Hapus titik kosong"
                  aria-label="Hapus titik kosong"
                  onClick={() => setConfirmDelete(true)}
                >
                  <Trash2 size={16} />
                </button>
              )}
          </div>
        </div>
        <dl className="sheet-header">
          <div>
            <dt>Nama lokasi</dt>
            <dd>{site.name}</dd>
          </div>
          <div>
            <dt>Tanggal pengukuran</dt>
            <dd>
              {plot.measured_on ? formatDate(plot.measured_on) : "Belum diisi"}
            </dd>
          </div>
          <div>
            <dt>Pengukur AGB</dt>
            <dd>{plot.agb_measurers || "—"}</dd>
          </div>
          <div>
            <dt>Pengukur SOC</dt>
            <dd>{plot.soc_measurers || "—"}</dd>
          </div>
          <div>
            <dt>Lokasi GPS ({crsLabel(plot.coordinate_crs)})</dt>
            <dd className="mono">
              {plot.coordinate_x == null
                ? "Belum diisi"
                : `X ${plot.coordinate_x} · Y ${plot.coordinate_y}`}
            </dd>
          </div>
          <div>
            <dt>WGS84</dt>
            <dd className="mono">
              {plot.latitude == null
                ? "—"
                : `${plot.latitude.toFixed(6)}, ${plot.longitude!.toFixed(6)}`}
              {plot.position_accuracy_m != null &&
                ` (±${plot.position_accuracy_m} m)`}
            </dd>
          </div>
          <div>
            <dt>Arah sumbu x</dt>
            <dd>{plot.bearing_deg}° dari utara</dd>
          </div>
          <div>
            <dt>Jenis tanah</dt>
            <dd>{soilTypeLabels[plot.soil_type] || plot.soil_type}</dd>
          </div>
          <div>
            <dt>Kerapatan vegetasi</dt>
            <dd>{plot.vegetation_class || "—"}</dd>
          </div>
          <div>
            <dt>Desain plot</dt>
            <dd>
              {design.width_m} × {design.small_length_m} m
              {plot.large_plot_enabled
                ? ` + ${design.width_m} × ${design.large_length_m} m`
                : ""}
            </dd>
          </div>
        </dl>
        {plot.notes && <p className="muted plot-notes">{plot.notes}</p>}
        {plot.warnings.map((w) => (
          <div className="warning-note" key={w}>
            <TriangleAlert size={15} />
            <span>{w}</span>
          </div>
        ))}
        <ErrorNote message={error} />
      </section>
      <div className="content-tabs">
        <button
          className={sheet === "agb" ? "active" : ""}
          onClick={() => setSheet("agb")}
        >
          <Trees size={15} />
          Tally AGB<span>{trees.length}</span>
        </button>
        <button
          className={sheet === "soc" ? "active" : ""}
          onClick={() => setSheet("soc")}
        >
          <FlaskConical size={15} />
          Tally SOC<span>{samples.length}</span>
        </button>
      </div>
      {sheet === "agb" ? (
        <TreeTally
          plot={plot}
          rows={trees}
          canEdit={canEdit}
          onChanged={changed}
          onOpenTree={onOpenTree}
          notify={notify}
        />
      ) : (
        <SoilTally
          plot={plot}
          rows={samples}
          canEdit={canEdit}
          onChanged={changed}
          notify={notify}
        />
      )}
      {editing && (
        <PlotModal
          existing={plot}
          onClose={() => setEditing(false)}
          onSaved={() => {
            setEditing(false);
            changed();
            notify("Lembar titik diperbarui.");
          }}
        />
      )}
      {confirmDelete && (
        <Modal
          title={`Hapus ${plot.code}?`}
          onClose={() => setConfirmDelete(false)}
        >
          <p className="muted">
            Titik ini belum memiliki data tally. Titik yang sudah diukur tidak
            dapat dihapus; ubah statusnya menjadi "Dilewati".
          </p>
          <div className="modal-actions">
            <button
              className="button secondary"
              onClick={() => setConfirmDelete(false)}
            >
              Batal
            </button>
            <button className="button primary" onClick={remove}>
              Hapus titik
            </button>
          </div>
        </Modal>
      )}
    </div>
  );
}

export function PlotModal({
  survey,
  existing,
  defaultCrs = "EPSG:4326",
  onClose,
  onSaved,
}: {
  survey?: Survey;
  existing?: FieldPlot;
  defaultCrs?: string;
  onClose: () => void;
  onSaved: (plot: FieldPlot) => void;
}) {
  const [f, setF] = useState(() => ({
    code: existing?.code || "",
    name: existing?.name || "",
    day: text(existing?.planned_day),
    status: existing?.status || "planned",
    crs: existing?.coordinate_crs || defaultCrs,
    x: text(existing?.coordinate_x),
    y: text(existing?.coordinate_y),
    accuracy: text(existing?.position_accuracy_m),
    bearing: text(existing?.bearing_deg ?? 90),
    large: existing?.large_plot_enabled || false,
    soil: existing?.soil_type || "unknown",
    vegetation: existing?.vegetation_class || "",
    date: existing?.measured_on || "",
    agb: existing?.agb_measurers || "",
    soc: existing?.soc_measurers || "",
    notes: existing?.notes || "",
    reason: "",
  }));
  const [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [locating, setLocating] = useState(false);
  const set =
    (key: string) =>
    (
      e: ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>
    ) =>
      setF((v) => ({ ...v, [key]: e.target.value }));
  const geographic = f.crs === "EPSG:4326";
  function locate() {
    if (!navigator.geolocation) {
      setError("Perangkat ini tidak menyediakan GPS untuk browser.");
      return;
    }
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (p) => {
        setF((v) => ({
          ...v,
          crs: "EPSG:4326",
          x: p.coords.longitude.toFixed(7),
          y: p.coords.latitude.toFixed(7),
          accuracy: p.coords.accuracy.toFixed(1),
        }));
        setLocating(false);
      },
      (e) => {
        setError(`GPS perangkat belum tersedia: ${e.message}`);
        setLocating(false);
      },
      { enableHighAccuracy: true, timeout: 20000 }
    );
  }
  async function save() {
    setBusy(true);
    setError("");
    try {
      const body: any = {
        code: f.code,
        name: f.name,
        planned_day: toNumber(f.day),
        status: f.status,
        coordinate_crs: f.crs,
        coordinate_x: toNumber(f.x),
        coordinate_y: toNumber(f.y),
        position_accuracy_m: toNumber(f.accuracy),
        bearing_deg: toNumber(f.bearing) ?? 90,
        large_plot_enabled: f.large,
        soil_type: f.soil,
        vegetation_class: f.vegetation,
        measured_on: f.date || null,
        agb_measurers: f.agb,
        soc_measurers: f.soc,
        notes: f.notes,
      };
      onSaved(
        existing
          ? await patch<FieldPlot>(`/fieldwork/plots/${existing.id}`, {
              ...body,
              revision: existing.revision,
              reason: f.reason,
            })
          : await post<FieldPlot>("/fieldwork/plots", {
              ...body,
              survey_id: survey!.id,
            })
      );
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal
      title={existing ? `Lembar titik ${existing.code}` : "Titik sampel baru"}
      subtitle={
        existing ? "Koreksi tercatat dalam riwayat audit" : survey?.name
      }
      wide
      onClose={onClose}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
      >
        <div className="form-grid three">
          <Field label="Kode titik">
            <input
              required
              value={f.code}
              onChange={set("code")}
              placeholder="T1"
              pattern="[A-Za-z0-9][A-Za-z0-9._\-]*"
            />
          </Field>
          <Field label="Nama titik">
            <input
              value={f.name}
              onChange={set("name")}
              placeholder="Titik 1"
            />
          </Field>
          <Field label="Hari lapangan">
            <input
              type="number"
              min="1"
              max="60"
              value={f.day}
              onChange={set("day")}
              placeholder="2"
            />
          </Field>
        </div>
        <div className="form-grid three">
          <Field
            label="Tanggal pengukuran"
            hint="Dipakai sebagai tanggal pengamatan pohon."
          >
            <input type="date" value={f.date} onChange={set("date")} />
          </Field>
          <Field label="Pengukur AGB">
            <input value={f.agb} onChange={set("agb")} />
          </Field>
          <Field label="Pengukur SOC">
            <input value={f.soc} onChange={set("soc")} />
          </Field>
        </div>
        <div className="panel-section-label">LOKASI GPS · SUDUT (0,0) PLOT</div>
        <div className="form-grid three">
          <Field label="Sistem koordinat">
            <select value={f.crs} onChange={set("crs")}>
              {crsOptions.map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
          </Field>
          <Field label={geographic ? "Bujur (longitude)" : "X · easting (m)"}>
            <input
              type="number"
              step="any"
              value={f.x}
              onChange={set("x")}
              placeholder={geographic ? "111.8" : "589000"}
            />
          </Field>
          <Field label={geographic ? "Lintang (latitude)" : "Y · northing (m)"}>
            <input
              type="number"
              step="any"
              value={f.y}
              onChange={set("y")}
              placeholder={geographic ? "-2.84" : "9686800"}
            />
          </Field>
        </div>
        <div className="form-grid three">
          <Field label="Akurasi posisi (m)">
            <input
              type="number"
              min="0"
              step="any"
              value={f.accuracy}
              onChange={set("accuracy")}
              placeholder="Belum diketahui"
            />
          </Field>
          <Field
            label="Arah sumbu x (° kompas)"
            hint="Sumbu y tegak lurus, 90° berlawanan arah jarum jam."
          >
            <input
              type="number"
              min="0"
              max="359.9"
              step="any"
              required
              value={f.bearing}
              onChange={set("bearing")}
            />
          </Field>
          <div className="field">
            <span>GPS perangkat</span>
            <button
              type="button"
              className="button secondary"
              disabled={locating}
              onClick={locate}
            >
              <LocateFixed size={15} />
              {locating ? "Mencari sinyal…" : "Gunakan lokasi saat ini"}
            </button>
          </div>
        </div>
        <div className="form-grid three">
          <Field label="Jenis tanah">
            <select value={f.soil} onChange={set("soil")}>
              {Object.entries(soilTypeLabels).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Kerapatan vegetasi">
            <input
              value={f.vegetation}
              onChange={set("vegetation")}
              placeholder="Rapat / sedang / jarang"
              list="vegetation-classes"
            />
            <datalist id="vegetation-classes">
              <option value="Rapat" />
              <option value="Sedang" />
              <option value="Jarang" />
            </datalist>
          </Field>
          <Field label="Status">
            <select value={f.status} onChange={set("status")}>
              {Object.entries(plotStatusLabels).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
          </Field>
        </div>
        <label className="checkbox-label">
          <input
            type="checkbox"
            checked={f.large}
            onChange={(e) => setF((v) => ({ ...v, large: e.target.checked }))}
          />
          Ukur juga plot 20 × 50 m untuk pohon DBH ≥ 30 cm (jika diperlukan)
        </label>
        <Field label="Catatan titik">
          <textarea rows={2} value={f.notes} onChange={set("notes")} />
        </Field>
        {existing && (
          <Field label="Alasan perubahan">
            <textarea
              rows={2}
              required
              minLength={3}
              value={f.reason}
              onChange={set("reason")}
              placeholder="Mis. koreksi fix GPS setelah rata-rata 5 menit"
            />
          </Field>
        )}
        <ErrorNote message={error} />
        <div className="modal-actions">
          <button type="button" className="button secondary" onClick={onClose}>
            Batal
          </button>
          <button className="button primary" disabled={busy}>
            {busy
              ? "Menyimpan…"
              : existing
              ? "Simpan lembar titik"
              : "Buat titik"}
          </button>
        </div>
      </form>
    </Modal>
  );
}

function PlotDiagram({
  plot,
  rows = [],
}: {
  plot: Pick<FieldPlot, "design" | "large_plot_enabled" | "bearing_deg">;
  rows?: TreeRow[];
}) {
  const d = plot.design || DEFAULT_DESIGN,
    s = 10,
    pad = 30,
    W = d.large_length_m * s,
    H = d.width_m * s,
    sw = d.small_length_m * s;
  const ticks = Array.from(
    { length: Math.floor(d.large_length_m / 10) + 1 },
    (_, i) => i * 10
  );
  return (
    <svg
      className="plot-diagram"
      viewBox={`0 0 ${W + pad * 2} ${H + pad * 2}`}
      role="img"
      aria-label={`Sketsa plot dengan ${rows.length} pohon`}
    >
      {ticks.map((t) => (
        <line
          key={t}
          x1={pad + t * s}
          x2={pad + t * s}
          y1={pad}
          y2={pad + H}
          className="grid-line"
        />
      ))}
      <line
        x1={pad}
        x2={pad + W}
        y1={pad + H / 2}
        y2={pad + H / 2}
        className="grid-line"
      />
      <rect
        x={pad}
        y={pad}
        width={W}
        height={H}
        className={plot.large_plot_enabled ? "plot-large" : "plot-large off"}
      />
      <rect x={pad} y={pad} width={sw} height={H} className="plot-small" />
      <text x={pad + sw + 8} y={pad + 14} className="plot-label">
        {d.width_m} × {d.large_length_m} m · DBH ≥ {d.large_min_dbh_cm} cm
        {plot.large_plot_enabled ? "" : " (tidak diukur)"}
      </text>
      <text x={pad + 6} y={pad + 14} className="plot-label">
        {d.width_m} × {d.small_length_m} m
      </text>
      <text x={pad + 6} y={pad + 26} className="plot-label muted-label">
        DBH ≥ {d.small_min_dbh_cm} cm
      </text>
      {ticks.map((t) => (
        <text
          key={t}
          x={pad + t * s}
          y={pad + H + 14}
          className="axis-label"
          textAnchor="middle"
        >
          {t}
        </text>
      ))}
      <text x={pad - 6} y={pad + 4} className="axis-label" textAnchor="end">
        {d.width_m}
      </text>
      <text
        x={pad + W}
        y={pad + H + 26}
        className="axis-label"
        textAnchor="end"
      >
        x (m) · {plot.bearing_deg}°
      </text>
      <text x={pad - 6} y={pad - 10} className="axis-label">
        y (m)
      </text>
      <circle cx={pad} cy={pad + H} r={5} className="origin" />
      <text x={pad + 8} y={pad + H - 6} className="axis-label">
        GPS (0,0)
      </text>
      {rows
        .filter((r) => r.x_m != null && r.y_m != null)
        .map((r) => {
          const dbh = r.observation?.dbh_cm;
          return (
            <circle
              key={r.id}
              cx={pad + r.x_m! * s}
              cy={pad + H - r.y_m! * s}
              r={dbh ? Math.max(3, Math.min(12, dbh / 6)) : 3}
              className={
                !dbh
                  ? "tree-dot missing"
                  : dbh >= d.large_min_dbh_cm
                  ? "tree-dot large"
                  : "tree-dot"
              }
            >
              <title>{`${r.tree.tag} · ${r.tree.species} · DBH ${formatNumber(
                dbh
              )} cm · (${r.x_m}, ${r.y_m})`}</title>
            </circle>
          );
        })}
    </svg>
  );
}

function TreeTally({
  plot,
  rows,
  canEdit,
  onChanged,
  onOpenTree,
  notify,
}: {
  plot: FieldPlot;
  rows: TreeRow[];
  canEdit: boolean;
  onChanged: () => void;
  onOpenTree: (id: string) => void;
  notify: (m: string) => void;
}) {
  const [dialog, setDialog] = useState<{ type: string; row?: TreeRow } | null>(
    null
  );
  const species = useMemo(
    () =>
      [
        ...new Set(
          rows.map((r) => r.tree.species).filter((v) => v !== UNIDENTIFIED)
        ),
      ].sort(),
    [rows]
  );
  const s = plot.summary,
    removed = (plot.trees || []).length - rows.length;
  return (
    <>
      <div className="tally-top">
        <section className="surface diagram-card">
          <div className="section-heading">
            <h2>Sketsa plot</h2>
            <span>● 20–30 cm &nbsp; ● ≥ 30 cm</span>
          </div>
          <PlotDiagram plot={plot} rows={rows} />
        </section>
        <section className="surface">
          <div className="section-heading">
            <h2>Ringkasan AGB</h2>
          </div>
          <dl className="detail-list">
            <div>
              <dt>Pohon tercatat</dt>
              <dd>
                {s.trees} ({s.trees_20_30} DBH 20–30 · {s.trees_30_plus} DBH ≥
                30)
              </dd>
            </div>
            <div>
              <dt>Kerapatan</dt>
              <dd>{formatNumber(s.stems_per_ha)} pohon/ha</dd>
            </div>
            <div>
              <dt>Luas bidang dasar</dt>
              <dd>{formatNumber(s.basal_area_m2_ha, 2)} m²/ha</dd>
            </div>
            <div>
              <dt>Tinggi rata-rata</dt>
              <dd>{formatNumber(s.mean_height_m)} m</dd>
            </div>
            <div>
              <dt>Jenis teridentifikasi</dt>
              <dd>{s.species}</dd>
            </div>
            <div>
              <dt>Tanpa DBH</dt>
              <dd>{s.missing_dbh}</dd>
            </div>
            <div>
              <dt>Luas sampel</dt>
              <dd>{s.sampled_area_m2} m²</dd>
            </div>
          </dl>
          <p className="footnote">
            Kerapatan dan luas bidang dasar memakai faktor ekspansi plot
            bersarang. Biomassa dihitung di Analisis karbon setelah pengamatan
            disetujui dan persamaan alometrik didaftarkan.
          </p>
        </section>
      </div>
      {canEdit && (
        <section className="surface">
          <div className="section-heading">
            <h2>
              <Plus size={17} />
              Input manual pohon
            </h2>
            <button
              className="button secondary small"
              onClick={() => setDialog({ type: "import" })}
            >
              <Upload size={14} />
              Impor tally CSV
            </button>
          </div>
          <TreeRowForm
            plot={plot}
            speciesOptions={species}
            onSaved={(row) => {
              notify(
                `Baris ${row.row_no} · ${row.tree.tag} tersimpan sebagai draf.`
              );
              onChanged();
            }}
          />
        </section>
      )}
      <section className="surface">
        <div className="section-heading">
          <h2>
            Tally sheet pohon <span>{rows.length}</span>
          </h2>
          <div className="button-group">
            {removed > 0 && (
              <span className="muted small-text">{removed} baris dihapus</span>
            )}
            <a
              className="text-button"
              href={`/api/fieldwork/export?survey_id=${plot.survey_id}&sheet=agb&plot_id=${plot.id}`}
            >
              <Download size={14} />
              Ekspor CSV
            </a>
          </div>
        </div>
        {rows.length ? (
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>No</th>
                  <th>Tag</th>
                  <th>Nama jenis</th>
                  <th>DBH (cm)</th>
                  <th>K (cm)</th>
                  <th>x (m)</th>
                  <th>y (m)</th>
                  <th>Tinggi (m)</th>
                  <th>Subplot</th>
                  <th>Kondisi</th>
                  <th>Tinjauan</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id}>
                    <td>{r.row_no}</td>
                    <td>
                      <button
                        className="table-link"
                        onClick={() => onOpenTree(r.tree.id)}
                      >
                        <Trees size={14} />
                        {r.tree.tag}
                      </button>
                    </td>
                    <td>
                      <em>{r.tree.species}</em>
                    </td>
                    <td>{formatNumber(r.observation?.dbh_cm, 2)}</td>
                    <td>{formatNumber(r.circumference_cm)}</td>
                    <td>{formatNumber(r.x_m)}</td>
                    <td>{formatNumber(r.y_m)}</td>
                    <td>
                      {formatNumber(r.observation?.height_m)}
                      {r.observation?.height_m != null && (
                        <small className="muted">
                          {" "}
                          · {heightMethodLabels[r.height_method]}
                        </small>
                      )}
                    </td>
                    <td>
                      {r.subplot === "large"
                        ? "20 × 50"
                        : r.subplot === "small"
                        ? "20 × 20"
                        : "Belum ada posisi lokal"}
                    </td>
                    <td>
                      <Badge value={r.observation?.condition || "unknown"} />
                    </td>
                    <td>
                      <Badge
                        value={r.observation?.status || "draft"}
                        label={r.observation ? undefined : "Tidak terlihat"}
                      />
                    </td>
                    <td className="row-actions">
                      {canEdit && (
                        <>
                          <button
                            className="text-button"
                            onClick={() => setDialog({ type: "edit", row: r })}
                          >
                            <Pencil size={13} />
                            Koreksi
                          </button>
                          {r.created_tree && (
                            <button
                              className="text-button muted"
                              onClick={() =>
                                setDialog({ type: "remove", row: r })
                              }
                            >
                              <Trash2 size={13} />
                              Hapus
                            </button>
                          )}
                        </>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <Empty title="Belum ada pohon pada titik ini">
            Catat pohon DBH ≥ 20 cm di plot 20 × 20 m
            {plot.large_plot_enabled
              ? " dan pohon DBH ≥ 30 cm di plot 20 × 50 m"
              : ""}
            .
          </Empty>
        )}
        <p className="footnote">
          Setiap baris menjadi pohon dan pengamatan berstatus draf pada survei
          ini. Ajukan dan setujui pengamatan melalui Tinjauan agar dapat dipakai
          pada analisis karbon.
        </p>
      </section>
      {dialog?.type === "edit" && dialog.row && (
        <Modal
          title={`Koreksi baris ${dialog.row.row_no} · ${dialog.row.tree.tag}`}
          subtitle="Nilai sebelumnya tetap tersimpan sebagai riwayat"
          wide
          onClose={() => setDialog(null)}
        >
          <TreeRowForm
            plot={plot}
            existing={dialog.row}
            speciesOptions={species}
            onCancel={() => setDialog(null)}
            onSaved={() => {
              setDialog(null);
              onChanged();
              notify("Koreksi baris tersimpan.");
            }}
          />
        </Modal>
      )}
      {dialog?.type === "remove" && dialog.row && (
        <RemoveModal
          title={`Hapus baris ${dialog.row.row_no} · ${dialog.row.tree.tag}?`}
          description="Pohon diarsipkan dan tidak lagi dihitung. Catatan dan riwayatnya tetap tersimpan."
          endpoint={`/fieldwork/plot-trees/${dialog.row.id}/remove`}
          revision={dialog.row.revision}
          onClose={() => setDialog(null)}
          onDone={() => {
            setDialog(null);
            onChanged();
            notify("Baris tally dihapus.");
          }}
        />
      )}
      {dialog?.type === "import" && (
        <TallyImportModal
          plot={plot}
          sheet="agb"
          onClose={() => setDialog(null)}
          onSaved={(n) => {
            setDialog(null);
            onChanged();
            notify(`${n} baris tally AGB tersimpan.`);
          }}
        />
      )}
    </>
  );
}

export function TreeRowForm({
  plot,
  existing,
  speciesOptions = [],
  onSaved,
  onCancel,
}: {
  plot: FieldPlot;
  existing?: TreeRow;
  speciesOptions?: string[];
  onSaved: (row: TreeRow) => void;
  onCancel?: () => void;
}) {
  const observation = existing?.observation,
    initialMode = existing?.circumference_cm != null ? "k" : "dbh";
  const blank = {
    tag: "",
    species: "",
    diameter: "",
    x: "",
    y: "",
    height: "",
    missing: "",
    notes: "",
  };
  const importedBranches = Array.isArray(observation?.branches)
    ? observation.branches
    : [];
  const branchMode = Boolean(existing && importedBranches.length);
  const [branchDraft, setBranchDraft] = useState<
    Array<{ label: string; diameter_cm: string }>
  >(() =>
    importedBranches.map((b: any) => ({
      label: b.label || "",
      diameter_cm: text(Number(b.diameter_cm)),
    }))
  );
  const [f, setF] = useState(() =>
    existing
      ? {
          tag: existing.tree.tag,
          species:
            existing.tree.species === UNIDENTIFIED ? "" : existing.tree.species,
          mode: initialMode,
          diameter:
            initialMode === "k"
              ? text(existing.circumference_cm)
              : text(observation?.dbh_cm),
          x: text(existing.x_m),
          y: text(existing.y_m),
          height: text(observation?.height_m),
          heightMethod:
            existing.height_method === "not_measured"
              ? "range_finder"
              : existing.height_method,
          condition: observation?.condition || "alive",
          missing: observation?.missing_reason || "",
          notes: observation?.notes || "",
          reason: "",
        }
      : {
          ...blank,
          mode: "dbh",
          heightMethod: "range_finder",
          condition: "alive",
          reason: "",
        }
  );
  const [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    first = useRef<HTMLInputElement>(null);
  const set =
    (key: string) =>
    (
      e: ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>
    ) =>
      setF((v) => ({ ...v, [key]: e.target.value }));
  const value = toNumber(f.diameter),
    circumference = f.mode === "k" ? value : null,
    dbh = f.mode === "dbh" ? value : null,
    resolved = resolveDbh(dbh, circumference);
  const branchDiameters = branchDraft
    .map((b) => toNumber(b.diameter_cm))
    .filter(
      (value): value is number =>
        value !== null && Number.isFinite(value) && value > 0
    );
  const branchInvalid =
    branchMode &&
    (branchDraft.length === 0 || branchDiameters.length !== branchDraft.length);
  const branchDbh =
    branchMode && !branchInvalid
      ? Math.sqrt(branchDiameters.reduce((sum, value) => sum + value ** 2, 0))
      : null;
  const effectiveDbh = branchMode ? branchDbh : resolved.dbh;
  const touched =
    f.diameter !== "" ||
    f.x !== "" ||
    f.y !== "" ||
    (branchMode && branchDraft.length > 0);
  const localX = toNumber(f.x),
    localY = toNumber(f.y);
  const hasLocalPosition = localX != null && localY != null;
  const issue = touched
    ? branchInvalid
      ? "Isi diameter setiap batang dengan angka lebih dari 0 cm."
      : resolved.error ||
        (existing && localX == null && localY == null
          ? ""
          : protocolIssue(
              plot.design || DEFAULT_DESIGN,
              plot.large_plot_enabled,
              localX,
              localY,
              effectiveDbh,
              f.missing
            ))
    : "";
  async function save() {
    setBusy(true);
    setError("");
    try {
      const x = toNumber(f.x),
        y = toNumber(f.y);
      if ((x == null) !== (y == null))
        throw new Error("Isi posisi x dan y bersamaan.");
      const body: any = {
        species: f.species,
        dbh_cm: branchMode ? null : dbh,
        circumference_cm: branchMode ? null : circumference,
        height_m: toNumber(f.height),
        height_method: f.height.trim() === "" ? "not_measured" : f.heightMethod,
        condition: f.condition,
        missing_reason: f.missing,
        notes: f.notes,
      };
      if (branchMode)
        body.branches = branchDraft.map((b, i) => ({
          label: b.label.trim() || `Batang ${i + 1}`,
          diameter_cm: Number(b.diameter_cm.replace(",", ".")),
        }));
      if (x != null && y != null) {
        body.x_m = x;
        body.y_m = y;
      }
      if (f.tag.trim()) body.tag = f.tag.trim();
      const row = existing
        ? await patch<TreeRow>(`/fieldwork/plot-trees/${existing.id}`, {
            ...body,
            revision: existing.revision,
            reason: f.reason,
          })
        : await post<TreeRow>(`/fieldwork/plots/${plot.id}/trees`, {
            ...body,
            x_m: x,
            y_m: y,
          });
      if (!existing) {
        setF((v) => ({ ...v, ...blank }));
        first.current?.focus();
      }
      onSaved(row);
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <form
      className="tally-form"
      onSubmit={(e) => {
        e.preventDefault();
        save();
      }}
    >
      <div className="tally-grid">
        <Field label="Nama jenis">
          <input
            ref={first}
            value={f.species}
            onChange={set("species")}
            list={`species-${plot.id}`}
            placeholder={UNIDENTIFIED}
          />
          <datalist id={`species-${plot.id}`}>
            {speciesOptions.map((v) => (
              <option key={v} value={v} />
            ))}
          </datalist>
        </Field>
        <Field
          label="Tag pohon"
          hint={
            existing
              ? undefined
              : "Kosongkan untuk tag otomatis; isi tag lama untuk pengukuran ulang."
          }
        >
          <input
            value={f.tag}
            onChange={set("tag")}
            placeholder={existing ? undefined : `${plot.code}-###`}
            autoComplete="off"
          />
        </Field>
        {branchMode ? (
          <div className="field span-2">
            <span>Diameter setiap batang (cm)</span>
            {branchDraft.map((branch, index) => (
              <div className="input-pair" key={index}>
                <input
                  aria-label={`Nama batang ${index + 1}`}
                  value={branch.label}
                  onChange={(e) =>
                    setBranchDraft((list) =>
                      list.map((item, i) =>
                        i === index ? { ...item, label: e.target.value } : item
                      )
                    )
                  }
                  placeholder={`Batang ${index + 1}`}
                />
                <input
                  aria-label={`Diameter batang ${index + 1} (cm)`}
                  type="number"
                  min="0"
                  step="any"
                  value={branch.diameter_cm}
                  onChange={(e) =>
                    setBranchDraft((list) =>
                      list.map((item, i) =>
                        i === index
                          ? { ...item, diameter_cm: e.target.value }
                          : item
                      )
                    )
                  }
                  inputMode="decimal"
                />
                <button
                  type="button"
                  className="icon-button"
                  aria-label={`Hapus batang ${index + 1}`}
                  onClick={() =>
                    setBranchDraft((list) => list.filter((_, i) => i !== index))
                  }
                >
                  <Trash2 size={14} />
                </button>
              </div>
            ))}
            <button
              type="button"
              className="text-button"
              onClick={() =>
                setBranchDraft((list) => [
                  ...list,
                  { label: `Batang ${list.length + 1}`, diameter_cm: "" },
                ])
              }
            >
              <Plus size={13} />
              Tambah batang
            </button>
            {branchDbh != null && (
              <small>
                DBH ekuivalen √Σd² = {formatNumber(branchDbh, 2)} cm
              </small>
            )}
          </div>
        ) : (
          <div className="field span-2">
            <span>Diameter</span>
            <div className="input-pair">
              <select
                aria-label="Jenis ukuran diameter"
                value={f.mode}
                onChange={set("mode")}
              >
                <option value="dbh">DBH (cm)</option>
                <option value="k">Keliling K (cm)</option>
              </select>
              <input
                aria-label={f.mode === "dbh" ? "DBH (cm)" : "Keliling (cm)"}
                type="number"
                step="any"
                min="0"
                value={f.diameter}
                onChange={set("diameter")}
                inputMode="decimal"
              />
            </div>
            {f.mode === "k" && resolved.dbh != null && !resolved.error && (
              <small>DBH = K/π = {formatNumber(resolved.dbh, 2)} cm</small>
            )}
          </div>
        )}
        <Field label="x (m)">
          <input
            type="number"
            step="any"
            min="0"
            required={!existing}
            value={f.x}
            onChange={set("x")}
            inputMode="decimal"
          />
        </Field>
        <Field label="y (m)">
          <input
            type="number"
            step="any"
            min="0"
            required={!existing}
            value={f.y}
            onChange={set("y")}
            inputMode="decimal"
          />
        </Field>
        <Field label="Tinggi (m)">
          <input
            type="number"
            step="any"
            min="0"
            value={f.height}
            onChange={set("height")}
            inputMode="decimal"
          />
        </Field>
        <Field label="Metode tinggi">
          <select
            value={f.heightMethod}
            onChange={set("heightMethod")}
            disabled={f.height.trim() === ""}
          >
            {Object.entries(heightMethodLabels)
              .filter(([k]) => k !== "not_measured")
              .map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
          </select>
        </Field>
        <Field label="Kondisi">
          <select value={f.condition} onChange={set("condition")}>
            {Object.entries(conditionLabels)
              .filter(([k]) => k !== "healthy")
              .map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
          </select>
        </Field>
        {f.diameter.trim() === "" && (
          <Field label="Alasan DBH kosong">
            <input
              value={f.missing}
              onChange={set("missing")}
              placeholder="Mis. batang patah"
            />
          </Field>
        )}
        <Field label="Catatan">
          <input value={f.notes} onChange={set("notes")} />
        </Field>
      </div>
      {existing && (
        <Field label="Alasan koreksi">
          <textarea
            rows={2}
            required
            minLength={3}
            value={f.reason}
            onChange={set("reason")}
            placeholder="Mis. salah baca pita ukur saat pencatatan"
          />
        </Field>
      )}
      {issue ? (
        <div className="warning-note" role="status">
          <TriangleAlert size={15} />
          <span>{issue}</span>
        </div>
      ) : (
        touched &&
        effectiveDbh != null &&
        hasLocalPosition && (
          <div className="info-note tally-info">
            <CheckCircle2 size={14} />
            Sesuai protokol ·{" "}
            {localX! > (plot.design || DEFAULT_DESIGN).small_length_m
              ? "plot 20 × 50 m"
              : "plot 20 × 20 m"}
          </div>
        )
      )}
      <ErrorNote message={error} />
      <div className={existing ? "modal-actions" : "tally-actions"}>
        {onCancel && (
          <button type="button" className="button secondary" onClick={onCancel}>
            Batal
          </button>
        )}
        <button
          className="button primary"
          disabled={busy || (!existing && plot.longitude == null)}
        >
          {busy ? "Menyimpan…" : existing ? "Simpan koreksi" : "Simpan baris"}
        </button>
        {!existing && plot.longitude == null && (
          <small className="muted">
            Isi koordinat GPS titik terlebih dahulu.
          </small>
        )}
      </div>
    </form>
  );
}

function SoilTally({
  plot,
  rows,
  canEdit,
  onChanged,
  notify,
}: {
  plot: FieldPlot;
  rows: SampleRow[];
  canEdit: boolean;
  onChanged: () => void;
  notify: (m: string) => void;
}) {
  const [dialog, setDialog] = useState<{
      type: string;
      row?: SampleRow;
    } | null>(null),
    s = plot.summary;
  return (
    <>
      <section className="surface">
        <div className="section-heading">
          <h2>Ringkasan SOC</h2>
          <span>
            SOC (Mg C/ha) = BD (g/cm³) × tebal lapisan (cm) × C-organik (%)
          </span>
        </div>
        <div className="soc-stats">
          <div>
            <span>Sampel</span>
            <strong>{s.soil_samples}</strong>
          </div>
          <div>
            <span>Menunggu hasil lab</span>
            <strong>{s.lab_pending}</strong>
          </div>
          <div>
            <span>Stok SOC rata-rata per sampel</span>
            <strong>
              {s.mean_soc_stock_mg_ha == null
                ? "—"
                : `${formatNumber(s.mean_soc_stock_mg_ha, 2)} Mg C/ha`}
            </strong>
          </div>
        </div>
        <p className="footnote">
          Stok dihitung per lapisan sampel hanya bila BD, C-organik, dan
          kedalaman atas–bawah tersedia. Nilai tidak dijumlahkan antarlapisan
          secara otomatis.
        </p>
      </section>
      {canEdit && (
        <section className="surface">
          <div className="section-heading">
            <h2>
              <Plus size={17} />
              Input manual sampel tanah
            </h2>
            <button
              className="button secondary small"
              onClick={() => setDialog({ type: "import" })}
            >
              <Upload size={14} />
              Impor tally CSV
            </button>
          </div>
          <SampleForm
            plot={plot}
            onSaved={(row) => {
              notify(`Sampel ${row.sample_code} tersimpan.`);
              onChanged();
            }}
          />
        </section>
      )}
      <section className="surface">
        <div className="section-heading">
          <h2>
            Tally sheet SOC <span>{rows.length}</span>
          </h2>
          <a
            className="text-button"
            href={`/api/fieldwork/export?survey_id=${plot.survey_id}&sheet=soc&plot_id=${plot.id}`}
          >
            <Download size={14} />
            Ekspor CSV
          </a>
        </div>
        {rows.length ? (
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>No</th>
                  <th>Kode sampel</th>
                  <th>Kode foto</th>
                  <th>Jenis tanah</th>
                  <th>Kedalaman (cm)</th>
                  <th>BD (g/cm³)</th>
                  <th>C-org (%)</th>
                  <th>Pasir/Debu/Liat (%)</th>
                  <th>Stok SOC (Mg C/ha)</th>
                  <th>Status</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id}>
                    <td>{r.row_no}</td>
                    <td className="mono">{r.sample_code}</td>
                    <td>{r.photo_code || "—"}</td>
                    <td>{soilTypeLabels[r.soil_type]}</td>
                    <td>
                      {r.depth_top_cm == null
                        ? "—"
                        : `${r.depth_top_cm}–${r.depth_bottom_cm ?? "?"}`}
                    </td>
                    <td>{formatNumber(r.bulk_density_g_cm3, 3)}</td>
                    <td>{formatNumber(r.organic_carbon_pct, 2)}</td>
                    <td>
                      {[r.sand_pct, r.silt_pct, r.clay_pct].some(
                        (v) => v != null
                      )
                        ? [r.sand_pct, r.silt_pct, r.clay_pct]
                            .map((v) => formatNumber(v))
                            .join(" / ")
                        : "—"}
                    </td>
                    <td>{formatNumber(r.soc_stock_mg_ha, 2)}</td>
                    <td>
                      <Badge
                        value={r.lab_complete ? "approved" : "queued"}
                        label={
                          r.lab_complete ? "Hasil lab lengkap" : "Menunggu lab"
                        }
                      />
                    </td>
                    <td className="row-actions">
                      {canEdit && (
                        <>
                          <button
                            className="text-button"
                            onClick={() => setDialog({ type: "edit", row: r })}
                          >
                            <Pencil size={13} />
                            {r.lab_complete ? "Koreksi" : "Isi hasil lab"}
                          </button>
                          <button
                            className="text-button muted"
                            onClick={() =>
                              setDialog({ type: "remove", row: r })
                            }
                          >
                            <Trash2 size={13} />
                            Hapus
                          </button>
                        </>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <Empty
            title="Belum ada sampel tanah"
            icon={<FlaskConical size={30} />}
          >
            Catat kode sampel dan foto di lapangan; nilai BD, C-organik, dan
            tekstur dapat diisi setelah hasil laboratorium tersedia.
          </Empty>
        )}
      </section>
      {dialog?.type === "edit" && dialog.row && (
        <Modal
          title={`Sampel ${dialog.row.sample_code}`}
          subtitle="Nilai sebelumnya tetap tersimpan dalam riwayat audit"
          wide
          onClose={() => setDialog(null)}
        >
          <SampleForm
            plot={plot}
            existing={dialog.row}
            onCancel={() => setDialog(null)}
            onSaved={() => {
              setDialog(null);
              onChanged();
              notify("Data sampel tanah diperbarui.");
            }}
          />
        </Modal>
      )}
      {dialog?.type === "remove" && dialog.row && (
        <RemoveModal
          title={`Hapus sampel ${dialog.row.sample_code}?`}
          description="Sampel tidak lagi dihitung, tetapi catatannya tetap tersimpan dalam riwayat audit."
          endpoint={`/fieldwork/soil-samples/${dialog.row.id}/remove`}
          revision={dialog.row.revision}
          onClose={() => setDialog(null)}
          onDone={() => {
            setDialog(null);
            onChanged();
            notify("Sampel tanah dihapus.");
          }}
        />
      )}
      {dialog?.type === "import" && (
        <TallyImportModal
          plot={plot}
          sheet="soc"
          onClose={() => setDialog(null)}
          onSaved={(n) => {
            setDialog(null);
            onChanged();
            notify(`${n} baris tally SOC tersimpan.`);
          }}
        />
      )}
    </>
  );
}

export function SampleForm({
  plot,
  existing,
  onSaved,
  onCancel,
}: {
  plot: FieldPlot;
  existing?: SampleRow;
  onSaved: (row: SampleRow) => void;
  onCancel?: () => void;
}) {
  const blank = {
    code: "",
    photo: "",
    top: "",
    bottom: "",
    bd: "",
    oc: "",
    sand: "",
    silt: "",
    clay: "",
    ash: "",
    notes: "",
  };
  const [f, setF] = useState(() =>
    existing
      ? {
          code: existing.sample_code,
          photo: existing.photo_code,
          soil: existing.soil_type,
          top: text(existing.depth_top_cm),
          bottom: text(existing.depth_bottom_cm),
          bd: text(existing.bulk_density_g_cm3),
          oc: text(existing.organic_carbon_pct),
          sand: text(existing.sand_pct),
          silt: text(existing.silt_pct),
          clay: text(existing.clay_pct),
          ash: text(existing.ash_content_pct),
          notes: existing.notes,
          reason: "",
        }
      : { ...blank, soil: plot.soil_type, reason: "" }
  );
  const [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    first = useRef<HTMLInputElement>(null);
  const set =
    (key: string) =>
    (
      e: ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>
    ) =>
      setF((v) => ({ ...v, [key]: e.target.value }));
  const n = (key: keyof typeof blank) => toNumber(f[key]);
  const stock = socStock(n("bd"), n("top"), n("bottom"), n("oc")),
    issue =
      textureIssue(n("sand"), n("silt"), n("clay")) ||
      (n("top") != null && n("bottom") != null && n("bottom")! <= n("top")!
        ? "Kedalaman bawah harus lebih dalam dari kedalaman atas."
        : "");
  async function save() {
    setBusy(true);
    setError("");
    try {
      const body: any = {
        photo_code: f.photo,
        soil_type: f.soil,
        depth_top_cm: n("top"),
        depth_bottom_cm: n("bottom"),
        bulk_density_g_cm3: n("bd"),
        organic_carbon_pct: n("oc"),
        sand_pct: n("sand"),
        silt_pct: n("silt"),
        clay_pct: n("clay"),
        ash_content_pct: n("ash"),
        notes: f.notes,
      };
      if (f.code.trim()) body.sample_code = f.code.trim();
      const row = existing
        ? await patch<SampleRow>(`/fieldwork/soil-samples/${existing.id}`, {
            ...body,
            revision: existing.revision,
            reason: f.reason,
          })
        : await post<SampleRow>(
            `/fieldwork/plots/${plot.id}/soil-samples`,
            body
          );
      if (!existing) {
        setF((v) => ({ ...v, ...blank }));
        first.current?.focus();
      }
      onSaved(row);
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <form
      className="tally-form"
      onSubmit={(e) => {
        e.preventDefault();
        save();
      }}
    >
      <div className="panel-section-label">LAPANGAN</div>
      <div className="tally-grid">
        <Field
          label="Kode sampel"
          hint={existing ? undefined : "Kosongkan untuk kode otomatis."}
        >
          <input
            ref={first}
            value={f.code}
            onChange={set("code")}
            placeholder={`${plot.code}-S##`}
          />
        </Field>
        <Field label="Kode foto">
          <input
            value={f.photo}
            onChange={set("photo")}
            placeholder="IMG_0001"
          />
        </Field>
        <Field label="Jenis tanah">
          <select value={f.soil} onChange={set("soil")}>
            {Object.entries(soilTypeLabels).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Kedalaman atas (cm)">
          <input
            type="number"
            step="any"
            min="0"
            value={f.top}
            onChange={set("top")}
          />
        </Field>
        <Field label="Kedalaman bawah (cm)">
          <input
            type="number"
            step="any"
            min="0"
            value={f.bottom}
            onChange={set("bottom")}
          />
        </Field>
        <Field label="Catatan">
          <input value={f.notes} onChange={set("notes")} />
        </Field>
      </div>
      <div className="panel-section-label">HASIL LABORATORIUM (OPSIONAL)</div>
      <div className="tally-grid">
        <Field label="Nilai BD (g/cm³)">
          <input
            type="number"
            step="any"
            min="0"
            max="2.65"
            value={f.bd}
            onChange={set("bd")}
          />
        </Field>
        <Field label="Nilai OC / C-organik (%)">
          <input
            type="number"
            step="any"
            min="0"
            max="100"
            value={f.oc}
            onChange={set("oc")}
          />
        </Field>
        <Field label="Pasir (%)">
          <input
            type="number"
            step="any"
            min="0"
            max="100"
            value={f.sand}
            onChange={set("sand")}
          />
        </Field>
        <Field label="Debu (%)">
          <input
            type="number"
            step="any"
            min="0"
            max="100"
            value={f.silt}
            onChange={set("silt")}
          />
        </Field>
        <Field label="Liat (%)">
          <input
            type="number"
            step="any"
            min="0"
            max="100"
            value={f.clay}
            onChange={set("clay")}
          />
        </Field>
        <Field label="Kadar abu (%)">
          <input
            type="number"
            step="any"
            min="0"
            max="100"
            value={f.ash}
            onChange={set("ash")}
          />
        </Field>
      </div>
      {existing && (
        <Field label="Alasan perubahan">
          <textarea
            rows={2}
            required
            minLength={3}
            value={f.reason}
            onChange={set("reason")}
            placeholder="Mis. hasil laboratorium diterima"
          />
        </Field>
      )}
      {issue ? (
        <div className="warning-note" role="status">
          <TriangleAlert size={15} />
          <span>{issue}</span>
        </div>
      ) : (
        stock != null && (
          <div className="info-note tally-info">
            <CheckCircle2 size={14} />
            Stok SOC lapisan ini: {formatNumber(stock, 2)} Mg C/ha
          </div>
        )
      )}
      <ErrorNote message={error} />
      <div className={existing ? "modal-actions" : "tally-actions"}>
        {onCancel && (
          <button type="button" className="button secondary" onClick={onCancel}>
            Batal
          </button>
        )}
        <button className="button primary" disabled={busy}>
          {busy ? "Menyimpan…" : existing ? "Simpan sampel" : "Simpan sampel"}
        </button>
      </div>
    </form>
  );
}

function RemoveModal({
  title,
  description,
  endpoint,
  revision,
  onClose,
  onDone,
}: {
  title: string;
  description: string;
  endpoint: string;
  revision: number;
  onClose: () => void;
  onDone: () => void;
}) {
  const [reason, setReason] = useState(""),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  async function confirm() {
    setBusy(true);
    setError("");
    try {
      await post(endpoint, { revision, reason });
      onDone();
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal title={title} onClose={onClose}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          confirm();
        }}
      >
        <p className="muted">{description}</p>
        <Field label="Alasan penghapusan">
          <textarea
            rows={2}
            required
            minLength={3}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="Mis. entri ganda"
          />
        </Field>
        <ErrorNote message={error} />
        <div className="modal-actions">
          <button type="button" className="button secondary" onClick={onClose}>
            Batal
          </button>
          <button className="button primary" disabled={busy}>
            Hapus baris
          </button>
        </div>
      </form>
    </Modal>
  );
}

export function TallyImportModal({
  plot,
  sheet,
  onClose,
  onSaved,
}: {
  plot: FieldPlot;
  sheet: "agb" | "soc";
  onClose: () => void;
  onSaved: (rows: number) => void;
}) {
  const [file, setFile] = useState<File | null>(null),
    [preview, setPreview] = useState<any>(null),
    [errors, setErrors] = useState<any[]>([]),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  const path = `/fieldwork/plots/${plot.id}/${
    sheet === "agb" ? "trees" : "soil-samples"
  }/import`;
  async function send(dryRun: boolean) {
    if (!file) return;
    setBusy(true);
    setError("");
    try {
      const form = new FormData();
      form.append("file", file);
      const result = await post(`${path}?dry_run=${dryRun}`, form);
      if (dryRun) {
        setPreview(result);
        setErrors(result.errors);
      } else onSaved(result.valid_rows);
    } catch (e: any) {
      if (e instanceof ApiError && e.detail?.errors) {
        setErrors(e.detail.errors);
        setError(e.detail.message);
      } else setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  const columns =
    sheet === "agb"
      ? "No, Tag (opsional), Nama Jenis, DBH (cm) atau Keliling (cm), x, y, Tinggi, Metode Tinggi, Kondisi, Catatan"
      : "No, Kode Sampel, Kode Foto, Jenis Tanah, Kedalaman Atas (cm), Kedalaman Bawah (cm), Nilai BD, Nilai OC, Pasir, Debu, Liat, Kadar Abu, Catatan";
  return (
    <Modal
      title={`Impor tally ${sheet === "agb" ? "AGB" : "SOC"} · ${plot.code}`}
      subtitle="Semua baris diperiksa terhadap protokol sebelum disimpan"
      wide
      onClose={onClose}
    >
      <div className="info-note">
        <strong>Kolom:</strong> {columns}. Pemisah koma atau titik koma dan
        desimal koma (24,5) diterima.
        <br />
        <a
          className="text-button"
          download={`templat-tally-${sheet}.csv`}
          href={`data:text/csv;charset=utf-8,${encodeURIComponent(
            csvTemplates[sheet]
          )}`}
        >
          <Download size={13} />
          Unduh templat CSV
        </a>
      </div>
      <label className="upload-zone">
        <Upload size={26} />
        <strong>{file?.name || "Pilih berkas CSV tally sheet"}</strong>
        <span>Satu berkas untuk satu titik sampel</span>
        <input
          type="file"
          accept=".csv,text/csv"
          onChange={(e) => {
            setFile(e.target.files?.[0] || null);
            setPreview(null);
            setErrors([]);
            setError("");
          }}
        />
      </label>
      <ErrorNote message={error} />
      {errors.map((r: any, i: number) => (
        <div className="error-note" key={i}>
          Baris {r.row}: {r.message}
        </div>
      ))}
      {preview && (
        <div className="import-preview">
          <div className="section-heading">
            <h3>{preview.valid_rows} baris valid</h3>
            <Badge
              value={errors.length ? "changes_requested" : "approved"}
              label={
                errors.length ? `${errors.length} kesalahan` : "Siap disimpan"
              }
            />
          </div>
          <div className="table-scroll">
            <table>
              <thead>
                {sheet === "agb" ? (
                  <tr>
                    <th>Tag</th>
                    <th>Nama jenis</th>
                    <th>DBH</th>
                    <th>x</th>
                    <th>y</th>
                    <th>Tinggi</th>
                    <th />
                  </tr>
                ) : (
                  <tr>
                    <th>Kode sampel</th>
                    <th>Jenis tanah</th>
                    <th>Kedalaman</th>
                    <th>BD</th>
                    <th>OC</th>
                  </tr>
                )}
              </thead>
              <tbody>
                {preview.preview.slice(0, 20).map((r: any, i: number) =>
                  sheet === "agb" ? (
                    <tr key={i}>
                      <td>{r.tag}</td>
                      <td>{r.species}</td>
                      <td>{formatNumber(r.dbh_cm, 2)}</td>
                      <td>{formatNumber(r.x_m)}</td>
                      <td>{formatNumber(r.y_m)}</td>
                      <td>{formatNumber(r.height_m)}</td>
                      <td>
                        {r.remeasured && (
                          <Badge value="running" label="Ukur ulang" />
                        )}
                      </td>
                    </tr>
                  ) : (
                    <tr key={i}>
                      <td>{r.sample_code}</td>
                      <td>{soilTypeLabels[r.soil_type]}</td>
                      <td>
                        {r.depth_top_cm ?? "—"}–{r.depth_bottom_cm ?? "—"}
                      </td>
                      <td>{formatNumber(r.bulk_density_g_cm3, 3)}</td>
                      <td>{formatNumber(r.organic_carbon_pct, 2)}</td>
                    </tr>
                  )
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}
      <div className="modal-actions">
        <button className="button secondary" onClick={onClose}>
          Batal
        </button>
        {preview && !errors.length ? (
          <button
            className="button primary"
            disabled={busy || !preview.valid_rows}
            onClick={() => send(false)}
          >
            {busy ? "Menyimpan…" : `Simpan ${preview.valid_rows} baris`}
          </button>
        ) : (
          <button
            className="button primary"
            disabled={!file || busy}
            onClick={() => send(true)}
          >
            {busy ? "Memeriksa…" : "Periksa & pratinjau"}
          </button>
        )}
      </div>
    </Modal>
  );
}

function PreparationTab({
  survey,
  protocol,
  template,
  plots,
  canEdit,
  onApplyTemplate,
  onSaved,
}: {
  survey: Survey;
  protocol: any;
  template: any;
  plots: FieldPlot[];
  canEdit: boolean;
  onApplyTemplate: () => void;
  onSaved: () => void;
}) {
  const initial = () => ({
    name: protocol?.name || template?.name || survey.name,
    period_start: protocol?.period_start || "",
    period_end: protocol?.period_end || "",
    team: protocol?.team || [],
    schedule: protocol?.schedule || [],
    equipment: protocol?.equipment || {},
  });
  const [form, setForm] = useState(initial),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  useEffect(() => setForm(initial()), [protocol?.revision, template]);
  const dirty = JSON.stringify(form) !== JSON.stringify(initial());
  const update = (key: string, value: any) =>
    setForm((v) => ({ ...v, [key]: value }));
  const editRow = (
    key: "team" | "schedule",
    index: number,
    field: string,
    value: any
  ) =>
    update(
      key,
      form[key].map((row: any, i: number) =>
        i === index ? { ...row, [field]: value } : row
      )
    );
  async function save() {
    setBusy(true);
    setError("");
    try {
      await api(`/fieldwork/surveys/${survey.id}/protocol`, {
        method: "PUT",
        body: JSON.stringify({
          ...form,
          period_start: form.period_start || null,
          period_end: form.period_end || null,
          schedule: form.schedule.map((r: any) => ({
            ...r,
            day: Number(r.day) || 1,
          })),
          ...(protocol ? { revision: protocol.revision } : {}),
        }),
      });
      onSaved();
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  if (!template) return <Spinner />;
  const days = [
    ...new Set([
      ...form.schedule.map((r: any) => Number(r.day)),
      ...plots.map((p) => p.planned_day).filter((d): d is number => d != null),
    ]),
  ].sort((a, b) => a - b);
  return (
    <form
      className="prep-grid"
      onSubmit={(e) => {
        e.preventDefault();
        save();
      }}
    >
      <fieldset disabled={!canEdit} className="prep-fieldset">
        {!protocol && canEdit && (
          <div className="info-note">
            Belum ada protokol untuk survei ini.{" "}
            <button
              type="button"
              className="text-button"
              onClick={onApplyTemplate}
            >
              Gunakan templat {template.name}
            </button>{" "}
            atau isi manual di bawah.
          </div>
        )}
        <section className="surface">
          <div className="section-heading">
            <h2>
              <CalendarDays size={18} />
              Pelaksanaan
            </h2>
          </div>
          <div className="form-grid three">
            <Field label="Nama protokol">
              <input
                required
                value={form.name}
                onChange={(e) => update("name", e.target.value)}
              />
            </Field>
            <Field label="Mulai">
              <input
                type="date"
                value={form.period_start}
                onChange={(e) => update("period_start", e.target.value)}
              />
            </Field>
            <Field label="Selesai">
              <input
                type="date"
                value={form.period_end}
                onChange={(e) => update("period_end", e.target.value)}
              />
            </Field>
          </div>
        </section>
        <section className="surface">
          <div className="section-heading">
            <h2>
              <Users size={18} />
              Tim survei <span>{form.team.length}</span>
            </h2>
            {canEdit && (
              <button
                type="button"
                className="text-button"
                onClick={() =>
                  update("team", [
                    ...form.team,
                    { role: "", names: "", tasks: "" },
                  ])
                }
              >
                <Plus size={14} />
                Tambah posisi
              </button>
            )}
          </div>
          {form.team.map((row: any, i: number) => (
            <div className="editable-row team-row" key={i}>
              <Field label="Posisi">
                <input
                  required
                  value={row.role}
                  onChange={(e) => editRow("team", i, "role", e.target.value)}
                />
              </Field>
              <Field label="Nama">
                <input
                  value={row.names}
                  onChange={(e) => editRow("team", i, "names", e.target.value)}
                />
              </Field>
              <Field label="Tugas">
                <textarea
                  rows={2}
                  value={row.tasks}
                  onChange={(e) => editRow("team", i, "tasks", e.target.value)}
                />
              </Field>
              {canEdit && (
                <button
                  type="button"
                  className="icon-button"
                  aria-label="Hapus posisi"
                  onClick={() =>
                    update(
                      "team",
                      form.team.filter((_: any, j: number) => j !== i)
                    )
                  }
                >
                  <Trash2 size={15} />
                </button>
              )}
            </div>
          ))}
          {!form.team.length && <p className="muted">Belum ada anggota tim.</p>}
        </section>
        <section className="surface">
          <div className="section-heading">
            <h2>
              <CalendarDays size={18} />
              Jadwal kegiatan
            </h2>
            {canEdit && (
              <button
                type="button"
                className="text-button"
                onClick={() =>
                  update("schedule", [
                    ...form.schedule,
                    { day: (days.at(-1) || 0) + 1, activity: "", location: "" },
                  ])
                }
              >
                <Plus size={14} />
                Tambah kegiatan
              </button>
            )}
          </div>
          {days.map((day) => (
            <div className="schedule-day" key={day}>
              <div className="panel-section-label">HARI {day}</div>
              {form.schedule.map((row: any, i: number) =>
                Number(row.day) !== day ? null : (
                  <div className="editable-row schedule-row" key={i}>
                    <Field label="Hari">
                      <input
                        type="number"
                        min="1"
                        max="60"
                        value={row.day}
                        onChange={(e) =>
                          editRow("schedule", i, "day", e.target.value)
                        }
                      />
                    </Field>
                    <Field label="Kegiatan">
                      <input
                        required
                        value={row.activity}
                        onChange={(e) =>
                          editRow("schedule", i, "activity", e.target.value)
                        }
                      />
                    </Field>
                    <Field label="Lokasi">
                      <input
                        value={row.location}
                        onChange={(e) =>
                          editRow("schedule", i, "location", e.target.value)
                        }
                      />
                    </Field>
                    {canEdit && (
                      <button
                        type="button"
                        className="icon-button"
                        aria-label="Hapus kegiatan"
                        onClick={() =>
                          update(
                            "schedule",
                            form.schedule.filter((_: any, j: number) => j !== i)
                          )
                        }
                      >
                        <Trash2 size={15} />
                      </button>
                    )}
                  </div>
                )
              )}
              {plots.some((p) => p.planned_day === day) && (
                <div className="plot-chips">
                  {plots
                    .filter((p) => p.planned_day === day)
                    .map((p) => (
                      <span key={p.id} className={`plot-chip ${p.status}`}>
                        {p.code} · {plotStatusLabels[p.status]}
                      </span>
                    ))}
                </div>
              )}
            </div>
          ))}
          {!days.length && <p className="muted">Belum ada jadwal.</p>}
        </section>
        <section className="surface">
          <div className="section-heading">
            <h2>
              <Wrench size={18} />
              Daftar periksa peralatan
            </h2>
            <span>
              {Object.values(form.equipment).filter(Boolean).length} /{" "}
              {sum(template.equipment.map((g: any) => g.items.length))} siap
            </span>
          </div>
          <div className="equipment-grid">
            {template.equipment.map((group: any) => (
              <div key={group.group}>
                <div className="panel-section-label">
                  {group.label.toUpperCase()}{" "}
                  <span>
                    {group.items.filter(([k]: any) => form.equipment[k]).length}
                    /{group.items.length}
                  </span>
                </div>
                {group.items.map(([key, label]: [string, string]) => (
                  <label className="checkbox-label" key={key}>
                    <input
                      type="checkbox"
                      checked={!!form.equipment[key]}
                      onChange={(e) =>
                        update("equipment", {
                          ...form.equipment,
                          [key]: e.target.checked,
                        })
                      }
                    />
                    {label}
                  </label>
                ))}
              </div>
            ))}
          </div>
        </section>
        <ErrorNote message={error} />
        {canEdit && (
          <div className="prep-save">
            <span className="muted">
              {dirty
                ? "Ada perubahan yang belum disimpan."
                : "Semua perubahan tersimpan."}
            </span>
            <button className="button primary" disabled={busy || !dirty}>
              {busy ? "Menyimpan…" : "Simpan persiapan"}
            </button>
          </div>
        )}
      </fieldset>
    </form>
  );
}

function MethodGuide() {
  return (
    <div className="guide-grid">
      <section className="surface">
        <div className="section-heading">
          <h2>
            <BookOpen size={18} />
            Desain plot AGB
          </h2>
        </div>
        <PlotDiagram
          plot={{
            design: DEFAULT_DESIGN,
            large_plot_enabled: true,
            bearing_deg: 90,
          }}
        />
        <ul className="method-list">
          <li>
            Plot 20 m × 20 m untuk pohon berdiameter ≥ 20 cm – &lt; 30 cm
            (keliling 63–94 cm).
          </li>
          <li>
            Plot 20 m × 50 m untuk pohon besar berdiameter ≥ 30 cm (keliling ≥
            94 cm), bila diperlukan.
          </li>
          <li>
            Koordinat GPS dicatat pada sudut (0,0). Sumbu x mengikuti arah
            kompas yang dicatat; sumbu y tegak lurus 90° berlawanan arah jarum
            jam (x ke timur → y ke utara).
          </li>
        </ul>
        <p className="footnote">
          Sumber desain: Irawan, U.S. dan Purwanto, E., 2020. Pengukuran dan
          Pendugaan Cadangan Karbon pada Ekosistem Hutan Gambut dan Mineral.
          Yayasan Tropenbos Indonesia, Bogor.
        </p>
      </section>
      <section className="surface">
        <div className="section-heading">
          <h2>
            <Trees size={18} />
            Metode pengukuran AGB
          </h2>
        </div>
        <ol className="method-list">
          <li>
            <strong>Pembuatan plot.</strong> Buat plot ukur 20 m × 20 m
            menggunakan tali dan kompas dari titik GPS.
          </li>
          <li>
            <strong>Pengukuran DBH.</strong> Ukur diameter setinggi dada (± 1,3
            m) dengan <em>diameter tape</em>. Bila yang diukur keliling (K),
            aplikasi menghitung DBH = K / π.
          </li>
          <li>
            <strong>Pengukuran tinggi.</strong> Gunakan range finder secara
            otomatis, atau hitung manual dengan clinometer dan pita ukur.
          </li>
          <li>
            <strong>Pencatatan.</strong> Tally sheet berisi No, Nama jenis, DBH
            (cm), posisi x dan y, serta Tinggi. Tandai pohon dengan pita
            penanda.
          </li>
        </ol>
      </section>
      <section className="surface">
        <div className="section-heading">
          <h2>
            <FlaskConical size={18} />
            Metode pengambilan SOC
          </h2>
        </div>
        <ol className="method-list">
          <li>Persiapkan bor tanah pada lokasi titik yang sudah ditentukan.</li>
          <li>
            Bor tanah pada kedalaman tertentu untuk mengambil sampel parameter
            C-organik dan tekstur tanah.
          </li>
          <li>
            Lakukan pencampuran (komposit) tanah dari beberapa bagian, lalu
            masukkan ke plastik untuk uji C-organik dan tekstur.
          </li>
          <li>
            Pilih bagian tanah yang dapat dimasukkan ke ring sampel untuk uji{" "}
            <em>bulk density</em> (BD).
          </li>
          <li>
            Preparasi ring sampel dan kemas dengan aman, lalu simpan di box
            sampel.
          </li>
          <li>
            Untuk tanah gambut, gunakan bor gambut dengan pengemasan yang sama
            (BD, kadar abu, C-organik).
          </li>
        </ol>
        <p className="footnote">
          Header tally SOC: nama lokasi, nama pengukur, tanggal, nomor plot, dan
          lokasi GPS (X, Y). Setiap baris: kode sampel, kode foto, nilai BD,
          nilai OC, dan tekstur (pasir, liat, debu).
        </p>
      </section>
      <section className="surface">
        <div className="section-heading">
          <h2>
            <CheckCircle2 size={18} />
            Pemeriksaan otomatis
          </h2>
        </div>
        <ul className="method-list">
          <li>
            Pohon DBH &lt; 20 cm, pohon di luar plot, dan pohon 20–30 cm di luar
            plot 20 × 20 m ditolak.
          </li>
          <li>
            DBH dan keliling yang diisi bersamaan harus konsisten (selisih ≤ 1
            cm).
          </li>
          <li>
            Tekstur pasir + debu + liat harus 100% (±2); kedalaman bawah harus
            lebih dalam dari kedalaman atas.
          </li>
          <li>
            Koreksi selalu membutuhkan alasan dan menyimpan nilai sebelumnya.
            Pohon hasil tally masuk ke inventaris sebagai pengamatan draf untuk
            ditinjau.
          </li>
        </ul>
      </section>
    </div>
  );
}
