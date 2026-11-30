import { useEffect, useMemo, useState } from "react";
import {
  ArrowRight,
  ArrowUpRight,
  Check,
  CheckCheck,
  CheckCircle2,
  ChevronRight,
  ClipboardCheck,
  Clock3,
  Download,
  FileText,
  Fingerprint,
  FlaskConical,
  History,
  Info,
  Leaf,
  LockKeyhole,
  Play,
  Plus,
  RefreshCw,
  ShieldCheck,
  Trees,
  TrendingUp,
  TriangleAlert,
  X,
} from "lucide-react";
import type { Site, Survey, Tree, User } from "../types";
import { conditionLabels, formatDate, formatNumber } from "../types";
import { api, post, query } from "../api";
import { EstimateImportModal, ConditioningModal } from "./ScientificInputs";
import { Badge, Empty, ErrorNote, Field, Modal, Spinner } from "./UI";

type Props = {
  site: Site;
  survey?: Survey;
  surveys: Survey[];
  user: User;
  onSurvey: (id: string) => void;
  onTreeSelect: (id: string) => void;
  notify: (message: string) => void;
  onRefresh?: () => void;
  reportsOnly?: boolean;
  selectedTreeIds?: string[];
};

type Tab =
  | "workflow"
  | "measurements"
  | "estimates"
  | "models"
  | "comparison"
  | "runs";
type ModelFamily =
  | "nyamplung_quadratic"
  | "power_dbh_height"
  | "power_dbh"
  | "external";
type ModelTemplate = {
  id: string;
  title: string;
  family: ModelFamily;
  equation: string;
  inputs: string;
  description: string;
  tag: string;
};

const MODEL_TEMPLATES: ModelTemplate[] = [
  {
    id: "nyamplung-quadratic",
    title: "Alometrik kuadrat Nyamplung",
    family: "nyamplung_quadratic",
    equation: "D = K / 3,14  ·  C = 0,4172D² − 1,3433D + 2,3498",
    inputs: "Keliling batang (cm) → DBH (cm)",
    description:
      "Metode utama penelitian untuk Calophyllum inophyllum. Nilai dihitung per batang, dijumlahkan per pohon unik, lalu dijumlahkan per plot.",
    tag: "Sesuai skripsi",
  },
  {
    id: "dbh-height",
    title: "Kustom: DBH + tinggi",
    family: "power_dbh_height",
    equation: "Biomassa = a × DBHᵇ × Tinggiᶜ",
    inputs: "DBH (cm), tinggi (m), fraksi karbon",
    description:
      "Bentuk persamaan tambahan di luar metode skripsi. Gunakan hanya bila ada publikasi yang mendukung koefisien dan satuannya.",
    tag: "Kustom · bukan metode skripsi",
  },
  {
    id: "dbh-only",
    title: "Kustom: DBH saja",
    family: "power_dbh",
    equation: "Biomassa = a × DBHᵇ",
    inputs: "DBH (cm), fraksi karbon",
    description:
      "Bentuk persamaan tambahan di luar metode skripsi. Gunakan hanya bila ada publikasi yang mendukung koefisien dan satuannya.",
    tag: "Kustom · bukan metode skripsi",
  },
  {
    id: "external",
    title: "Impor hasil eksternal",
    family: "external",
    equation: "Hasil karbon dihitung di luar PRIME SteP",
    inputs: "Nilai karbon, sumber, dan bukti metode",
    description:
      "Untuk mengimpor hasil dari perangkat lunak atau penelitian lain.",
    tag: "Bukan template skripsi",
  },
];

const NYAMPLUNG_DEFAULTS = {
  circumference_divisor: 3.14,
  quadratic_a: 0.4172,
  quadratic_b: -1.3433,
  quadratic_c: 2.3498,
};

const NYAMPLUNG_REFERENCE =
  "Hasnah, T. M., Hanudin, E., Leksono, B., Rahman, S. A., Purwanto, B. H., Windyarini, E., Maulana, A. M., & Baral, H. (2025). Carbon stock in Calophyllum inophyllum provenances from eight islands in Indonesia: associate soil physicochemical properties and litter fiber content. Forest Science and Technology, 21(1), 51–63. https://doi.org/10.1080/21580103.2024.2438605. Persamaan dan konstanta mengikuti skripsi: D = K/3,14 dan C = 0,4172D² − 1,3433D + 2,3498.";

const STATUS_LABELS: Record<string, string> = {
  draft: "Draf",
  submitted: "Menunggu tinjauan",
  approved: "Disetujui",
  changes_requested: "Perlu perbaikan",
  rejected: "Ditolak",
  running: "Sedang diproses",
  completed: "Selesai",
  completed_with_exclusions: "Selesai dengan pengecualian",
  unavailable: "Belum dapat dihitung",
  queued: "Dalam antrean",
};

const statusLabel = (value?: string) =>
  STATUS_LABELS[value || ""] || value || "Belum ada";
const numberOrDash = (value: number | null | undefined, digits = 1) =>
  value == null || !Number.isFinite(Number(value))
    ? "—"
    : formatNumber(Number(value), digits);

export default function CarbonPage({
  site,
  survey,
  surveys,
  user,
  onSurvey,
  onTreeSelect,
  notify,
  onRefresh,
  reportsOnly = false,
  selectedTreeIds,
}: Props) {
  const [models, setModels] = useState<any[]>([]);
  const [baselines, setBaselines] = useState<any[]>([]);
  const [estimates, setEstimates] = useState<any[]>([]);
  const [runs, setRuns] = useState<any[]>([]);
  const [reports, setReports] = useState<any[]>([]);
  const [trees, setTrees] = useState<Tree[]>([]);
  const [baselineId, setBaselineId] = useState("");
  const [modelId, setModelId] = useState("");
  const [comparison, setComparison] = useState<any>(null);
  const [tab, setTab] = useState<Tab>("workflow");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [refresh, setRefresh] = useState(0);
  const [modal, setModal] = useState("");
  const [detail, setDetail] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState("");
  const [name, setName] = useState("");
  const [reason, setReason] = useState("");
  const [correlation, setCorrelation] = useState("");
  const [independent, setIndependent] = useState(false);
  const [useSelection, setUseSelection] = useState(
    Boolean(selectedTreeIds?.length)
  );
  const [observationTarget, setObservationTarget] = useState<Tree | null>(null);
  const [observationAction, setObservationAction] = useState<
    "approved" | "changes_requested" | null
  >(null);
  const [modelTemplate, setModelTemplate] = useState<ModelTemplate>(
    MODEL_TEMPLATES[0]
  );

  const canReview = ["researcher", "admin"].includes(user.role);
  const canEdit = user.role !== "viewer";

  useEffect(() => {
    let active = true;
    setError("");
    setLoading(true);
    Promise.all([
      api<any[]>(`/carbon/models?site_id=${site.id}`),
      api<any[]>(`/carbon/baselines?site_id=${site.id}`),
      api<any[]>(
        `/carbon/estimates?${query({
          site_id: site.id,
          survey_id: survey?.id,
        })}`
      ),
      api<any[]>(`/reports?site_id=${site.id}`),
      canReview
        ? api<any[]>(`/carbon/runs?site_id=${site.id}`)
        : Promise.resolve([]),
      survey
        ? api<Tree[]>(
            `/trees?${query({ site_id: site.id, survey_id: survey.id })}`
          )
        : Promise.resolve([]),
    ])
      .then(
        ([
          modelRows,
          baselineRows,
          estimateRows,
          reportRows,
          runRows,
          treeRows,
        ]) => {
          if (!active) return;
          setModels(modelRows);
          setBaselines(baselineRows);
          setEstimates(estimateRows);
          setReports(reportRows);
          setRuns(runRows);
          setTrees(treeRows);
          setBaselineId((current) =>
            baselineRows.some((item) => item.id === current)
              ? current
              : baselineRows[0]?.id || ""
          );
          const automaticModels = modelRows.filter(
            (item) => item.status === "approved" && item.family !== "external"
          );
          setModelId((current) =>
            automaticModels.some((item) => item.id === current)
              ? current
              : automaticModels[0]?.id || ""
          );
        }
      )
      .catch((loadError) => {
        if (active)
          setError(loadError.message || "Data analisis gagal dimuat.");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [site.id, survey?.id, refresh, canReview]);

  useEffect(() => {
    let active = true;
    setComparison(null);
    if (!baselineId || !survey) return;
    post("/carbon/compare", {
      site_id: site.id,
      baseline_id: baselineId,
      survey_id: survey.id,
      temporal_correlation: correlation === "" ? null : Number(correlation),
      assume_tree_independence: independent,
      selected_tree_ids: useSelection ? selectedTreeIds : undefined,
    })
      .then((result) => {
        if (active) {
          setComparison(result);
          setError("");
        }
      })
      .catch((compareError) => {
        if (active)
          setError(compareError.message || "Perbandingan belum dapat dibuat.");
      });
    return () => {
      active = false;
    };
  }, [
    site.id,
    survey?.id,
    baselineId,
    refresh,
    correlation,
    independent,
    useSelection,
    selectedTreeIds,
  ]);

  const refreshAll = () => {
    setRefresh((value) => value + 1);
    onRefresh?.();
  };

  const resetModal = () => {
    setModal("");
    setDetail(null);
    setActionError("");
    refreshAll();
  };

  const open = (type: string, item?: any) => {
    setModal(type);
    setActionError("");
    setDetail(item || null);
    setReason("");
    setName(
      type === "baseline"
        ? `Baseline · ${survey?.name || ""}`
        : type === "report"
        ? `Laporan · ${survey?.name || ""}`
        : ""
    );
  };

  const observations = useMemo(
    () => trees.filter((tree) => Boolean(tree.observation)),
    [trees]
  );
  const approvedObservations = observations.filter(
    (tree) => tree.observation?.status === "approved"
  );
  const pendingObservations = observations.filter(
    (tree) => tree.observation?.status !== "approved"
  );
  const observationsByPlot = useMemo(() => {
    const groups = new Map<string, Tree[]>();
    for (const tree of observations) {
      const key = tree.plot?.trim() || "__NO_PLOT__";
      const group = groups.get(key) || [];
      group.push(tree);
      groups.set(key, group);
    }
    return [...groups.entries()].sort(([a], [b]) =>
      a.localeCompare(b, "id", { numeric: true })
    );
  }, [observations]);
  const canApproveMeasurement = (tree: Tree) => {
    const observation = tree.observation;
    if (!observation || !["draft", "submitted"].includes(observation.status))
      return false;
    return (
      (observation.dbh_cm != null &&
        Number.isFinite(Number(observation.dbh_cm)) &&
        Number(observation.dbh_cm) > 0) ||
      Boolean(observation.missing_reason?.trim()) ||
      ["dead", "not_observed"].includes(observation.condition)
    );
  };
  const readyObservationCount = observations.filter(
    canApproveMeasurement
  ).length;
  const approvedModels = models.filter((model) => model.status === "approved");
  const automaticModels = approvedModels.filter(
    (model) => model.family !== "external"
  );
  const currentEstimateCount = estimates.filter(
    (estimate) => estimate.carbon_kg != null && !estimate.stale
  ).length;
  const approvedEstimateCount = estimates.filter(
    (estimate) =>
      estimate.carbon_kg != null &&
      estimate.status === "approved" &&
      !estimate.stale
  ).length;
  const draftEstimateCount = estimates.filter(
    (estimate) =>
      estimate.carbon_kg != null &&
      estimate.status !== "approved" &&
      !estimate.stale
  ).length;
  const canApproveEstimate = (estimate: any) =>
    estimate.carbon_kg != null &&
    ["draft", "submitted"].includes(estimate.status) &&
    !estimate.stale;
  const readyEstimateCount = survey
    ? estimates.filter(canApproveEstimate).length
    : 0;
  const hasBiomassOutputs = estimates.some(
    (estimate) => estimate.biomass_kg != null
  );
  const latestRun = runs[0];
  const selectedModel = automaticModels.find((model) => model.id === modelId);
  const canStartRun = Boolean(
    canReview && survey && selectedModel && approvedObservations.length
  );
  const comparisonSummary = comparison?.summary;
  const speciesOptions = [
    ...new Set(trees.map((tree) => tree.species).filter(Boolean)),
  ];
  const unmeasuredTrees = trees.filter((tree) => !tree.observation);

  async function submitRunOrReport() {
    setBusy(true);
    setActionError("");
    try {
      if (modal === "run") {
        const result = await post<any>("/carbon/runs", {
          site_id: site.id,
          survey_id: survey?.id,
          model_id: modelId,
          idempotency_key: crypto.randomUUID(),
        });
        const made = result.estimate_ids?.length ?? 0;
        const excluded = result.diagnostics?.length ?? 0;
        setModal("");
        refreshAll();
        setTab("estimates");
        notify(
          `Proses selesai: ${made} hasil dibuat${
            excluded ? `, ${excluded} data belum dapat dihitung` : ""
          }. Hasil baru berstatus draf dan perlu ditinjau.`
        );
        return;
      }
      if (modal === "baseline") {
        await post("/carbon/baselines", {
          site_id: site.id,
          survey_id: survey?.id,
          name,
          model_id: modelId || undefined,
        });
        setModal("");
        refreshAll();
        notify("Baseline referensi berhasil disimpan.");
        return;
      }
      if (modal === "report") {
        await post("/reports", {
          site_id: site.id,
          baseline_id: baselineId,
          survey_id: survey?.id,
          name,
          temporal_correlation: correlation === "" ? null : Number(correlation),
          assume_tree_independence: independent,
          selected_tree_ids: useSelection ? selectedTreeIds : undefined,
        });
        setModal("");
        refreshAll();
        notify("Laporan tersimpan sebagai snapshot.");
      }
    } catch (actionFailure: any) {
      setActionError(actionFailure.message || "Tindakan gagal diproses.");
    } finally {
      setBusy(false);
    }
  }

  async function reviewEstimatesBatch() {
    if (!survey || !canReview) return;
    const targets = estimates.filter(canApproveEstimate);
    if (!targets.length) {
      setError("Tidak ada hasil draf yang siap disetujui.");
      return;
    }

    setBusy(true);
    setActionError("");
    try {
      const result = await post<any>("/carbon/estimates/review-batch", {
        site_id: site.id,
        survey_id: survey.id,
        estimate_ids: targets.map((estimate) => estimate.id),
        reason: "Hasil perhitungan ditinjau dan disetujui secara massal.",
      });
      setModal("");
      refreshAll();
      notify(
        `${result.approved_count || 0} hasil karbon berhasil disetujui` +
          (result.skipped_count
            ? `; ${result.skipped_count} hasil dilewati karena tidak memenuhi syarat.`
            : ".")
      );
    } catch (reviewError: any) {
      setActionError(
        reviewError.message || "Persetujuan massal gagal disimpan."
      );
    } finally {
      setBusy(false);
    }
  }

  async function reviewModelOrEstimate() {
    if (!detail) return;
    setBusy(true);
    setActionError("");
    try {
      const family = detail.family ? "models" : "estimates";
      await post(`/carbon/${family}/${detail.id}/review`, {
        status: "approved",
        reason: reason.trim() || "Ditinjau dan disetujui.",
      });
      setModal("");
      setDetail(null);
      refreshAll();
      notify(
        family === "models"
          ? "Model disetujui dan siap dipilih."
          : "Hasil karbon disetujui."
      );
    } catch (reviewError: any) {
      setActionError(reviewError.message || "Persetujuan gagal disimpan.");
    } finally {
      setBusy(false);
    }
  }

  async function reviewObservation(
    tree: Tree,
    status: "submitted" | "approved" | "changes_requested",
    reviewReason?: string
  ) {
    const observation = tree.observation;
    if (!observation) return;
    if (status === "changes_requested") {
      setObservationTarget(tree);
      setObservationAction(status);
      setReason("");
      return;
    }
    setBusy(true);
    setActionError("");
    try {
      await post(`/observations/${observation.id}/review`, {
        status,
        revision: observation.revision,
        reason:
          reviewReason ||
          (status === "submitted"
            ? "Diajukan untuk ditinjau."
            : "Pengukuran telah diperiksa dan disetujui."),
      });
      refreshAll();
      notify(
        status === "submitted"
          ? "Pengukuran dikirim ke peneliti untuk ditinjau."
          : "Pengukuran disetujui."
      );
    } catch (reviewError: any) {
      setError(reviewError.message || "Status pengukuran gagal diperbarui.");
    } finally {
      setBusy(false);
    }
  }

  async function reviewObservationsBatch(plotKey?: string) {
    if (!survey || !canReview) return;
    const scope =
      plotKey === undefined
        ? observations
        : observations.filter(
            (tree) => (tree.plot?.trim() || "__NO_PLOT__") === plotKey
          );
    const targets = scope.filter(canApproveMeasurement);
    const skipped = scope.length - targets.length;
    if (!targets.length) {
      setError(
        plotKey === undefined
          ? "Belum ada pengukuran yang siap disetujui. Periksa DBH atau alasan data yang tidak tersedia."
          : "Plot ini belum memiliki pengukuran yang siap disetujui."
      );
      return;
    }
    setBusy(true);
    setError("");
    try {
      const result = await post<any>("/observations/review-batch", {
        site_id: site.id,
        survey_id: survey.id,
        observation_ids: targets.map((tree) => tree.observation!.id),
        ...(plotKey && plotKey !== "__NO_PLOT__" ? { plot_code: plotKey } : {}),
        reason:
          plotKey === undefined
            ? "Validasi seluruh pengukuran survei disetujui secara kelompok."
            : `Validasi pengukuran Plot ${
                plotKey === "__NO_PLOT__" ? "tanpa kode" : plotKey
              } disetujui secara kelompok.`,
      });
      refreshAll();
      notify(
        `${result.approved_count} pengukuran berhasil disetujui${
          skipped
            ? `; ${skipped} catatan dilewati karena belum siap atau masih perlu perbaikan`
            : ""
        }.`
      );
    } catch (reviewError: any) {
      setError(reviewError.message || "Persetujuan kelompok gagal disimpan.");
    } finally {
      setBusy(false);
    }
  }

  async function submitObservationCorrectionRequest() {
    if (!observationTarget?.observation || !reason.trim()) return;
    setBusy(true);
    setActionError("");
    try {
      const observation = observationTarget.observation;
      await post(`/observations/${observation.id}/review`, {
        status: "changes_requested",
        revision: observation.revision,
        reason: reason.trim(),
      });
      setObservationTarget(null);
      setObservationAction(null);
      setReason("");
      refreshAll();
      notify("Permintaan perbaikan pengukuran berhasil dikirim.");
    } catch (reviewError: any) {
      setActionError(
        reviewError.message || "Permintaan perbaikan gagal dikirim."
      );
    } finally {
      setBusy(false);
    }
  }

  const templateLabel = (family: string) =>
    MODEL_TEMPLATES.find((template) => template.family === family)?.title ||
    family;

  const tonnes = (value: number | null | undefined) =>
    value == null ? null : value / 1000;

  const tabs: { id: Tab; label: string; count?: number }[] = [
    { id: "workflow", label: "Ringkasan alur" },
    {
      id: "measurements",
      label: "Periksa pengukuran",
      count: pendingObservations.length,
    },
    { id: "estimates", label: "Hasil karbon", count: estimates.length },
    ...(canReview
      ? [{ id: "models" as const, label: "Metode perhitungan" }]
      : []),
    { id: "comparison", label: "Perbandingan" },
    ...(canReview ? [{ id: "runs" as const, label: "Riwayat proses" }] : []),
  ];

  return (
    <div className="page-content carbon-page">
      <header className="page-intro carbon-page-intro">
        <div>
          <span className="eyebrow">PENGOLAHAN DATA KARBON</span>
          <h1>{reportsOnly ? "Laporan kawasan" : "Analisis karbon"}</h1>
          <p>
            {reportsOnly
              ? "Laporan menyimpan hasil, metode, dan sumber data sebagai snapshot yang dapat ditelusuri."
              : "Ikuti tahapan yang tersedia. Data karbon baru muncul setelah perhitungan dijalankan."}
          </p>
        </div>
        <div className="carbon-survey-context">
          <span>Survei aktif</span>
          <strong>{survey?.name || "Belum memilih survei"}</strong>
          {survey && <small>{formatDate(survey.acquired_at)}</small>}
        </div>
      </header>

      {reportsOnly ? (
        <>
          <ErrorNote message={error} />
          {loading ? (
            <Spinner />
          ) : reports.length ? (
            <div className="report-grid">
              {reports.map((report) => (
                <article className="surface report-card" key={report.id}>
                  <div className="card-top">
                    <div className="soft-icon">
                      <FileText size={25} />
                    </div>
                    <Badge
                      value="approved"
                      label={
                        report.is_demo
                          ? "DEMO · Snapshot"
                          : "Snapshot tersimpan"
                      }
                    />
                  </div>
                  <h3>{report.name}</h3>
                  <p>{formatDate(report.created_at)}</p>
                  <div className="report-reference">
                    <Fingerprint size={15} />
                    <span>Versi tetap · sumber dapat ditelusuri</span>
                  </div>
                  <div className="button-group">
                    {["pdf", "csv", "geojson"].map((format) => (
                      <a
                        key={format}
                        href={`/api/reports/${report.id}/download?format=${format}`}
                        className={`button small ${
                          format === "pdf" ? "primary" : "secondary"
                        }`}
                      >
                        <Download size={13} />
                        {format.toUpperCase()}
                      </a>
                    ))}
                  </div>
                </article>
              ))}
            </div>
          ) : (
            <Empty
              title="Belum ada laporan tersimpan"
              icon={<FileText size={32} />}
            >
              Selesaikan analisis dan tetapkan baseline terlebih dahulu. Setelah
              itu, laporan dapat dibuat dari hasil yang tersedia.
            </Empty>
          )}
        </>
      ) : (
        <>
          <nav
            className="content-tabs carbon-tabs"
            aria-label="Bagian analisis karbon"
          >
            {tabs.map((item) => (
              <button
                key={item.id}
                className={tab === item.id ? "active" : ""}
                onClick={() => setTab(item.id)}
              >
                {item.label}
                {item.count != null && <span>{item.count}</span>}
              </button>
            ))}
          </nav>

          <ErrorNote message={error} />
          {selectedTreeIds && (
            <label className="checkbox-label carbon-selection-note">
              <input
                type="checkbox"
                checked={useSelection}
                onChange={(event) => setUseSelection(event.target.checked)}
              />
              Batasi perbandingan dan laporan pada {selectedTreeIds.length}{" "}
              pohon yang dipilih di peta
            </label>
          )}

          {loading ? (
            <div className="carbon-loading">
              <Spinner label="Memuat data survei dan hasil analisis…" />
            </div>
          ) : tab === "workflow" ? (
            <>
              <section className="surface carbon-flow-surface">
                <div className="carbon-flow-heading">
                  <div>
                    <span className="eyebrow">PANDUAN LANGKAH</span>
                    <h2>Bagaimana data menjadi hasil karbon?</h2>
                    <p>
                      CSV hanya menyimpan inventaris dan pengukuran. Perhitungan
                      dilakukan setelah data diperiksa dan model dipilih.
                    </p>
                  </div>
                  <div
                    className={`carbon-overall-state ${
                      approvedEstimateCount
                        ? "is-ready"
                        : currentEstimateCount
                        ? "is-pending"
                        : ""
                    }`}
                  >
                    <span>
                      {approvedEstimateCount
                        ? "Hasil disetujui"
                        : currentEstimateCount
                        ? "Hasil menunggu tinjauan"
                        : "Belum dihitung"}
                    </span>
                    <strong>
                      {approvedEstimateCount
                        ? `${approvedEstimateCount} pohon`
                        : currentEstimateCount
                        ? `${draftEstimateCount} hasil draf`
                        : "—"}
                    </strong>
                  </div>
                </div>

                <div className="carbon-step-grid">
                  <article className="carbon-step is-complete">
                    <div className="carbon-step-top">
                      <span className="carbon-step-number">01</span>
                      <Badge value="approved" label="Tersimpan" />
                    </div>
                    <div className="carbon-step-icon">
                      <Trees size={20} />
                    </div>
                    <h3>Inventaris diunggah</h3>
                    <strong className="carbon-step-value">
                      {trees.length} <small>catatan batang</small>
                    </strong>
                    <p>
                      CSV berisi identitas pohon dan batang, kode plot,
                      keliling, serta data lapangan.
                    </p>
                    <span className="carbon-step-foot">
                      Data dasar tersedia di halaman Data
                    </span>
                  </article>

                  <article
                    className={`carbon-step ${
                      approvedObservations.length ? "is-complete" : "is-current"
                    }`}
                  >
                    <div className="carbon-step-top">
                      <span className="carbon-step-number">02</span>
                      <Badge
                        value={
                          approvedObservations.length ? "approved" : "draft"
                        }
                        label={
                          approvedObservations.length
                            ? `${approvedObservations.length} disetujui`
                            : `${pendingObservations.length} perlu ditinjau`
                        }
                      />
                    </div>
                    <div className="carbon-step-icon">
                      <ClipboardCheck size={20} />
                    </div>
                    <h3>Periksa pengukuran</h3>
                    <strong className="carbon-step-value">
                      {approvedObservations.length}
                      <small> / {observations.length} pengukuran</small>
                    </strong>
                    <p>
                      Pastikan keliling/DBH, identitas plot, kondisi, dan
                      catatan pengukuran sudah benar.
                    </p>
                    <button
                      className="carbon-step-link"
                      onClick={() => setTab("measurements")}
                    >
                      Periksa data <ChevronRight size={15} />
                    </button>
                  </article>

                  <article
                    className={`carbon-step ${
                      automaticModels.length ? "is-complete" : "is-current"
                    }`}
                  >
                    <div className="carbon-step-top">
                      <span className="carbon-step-number">03</span>
                      <Badge
                        value={automaticModels.length ? "approved" : "draft"}
                        label={
                          automaticModels.length
                            ? `${automaticModels.length} metode siap`
                            : "Metode belum siap"
                        }
                      />
                    </div>
                    <div className="carbon-step-icon">
                      <Leaf size={20} />
                    </div>
                    <h3>Metode perhitungan</h3>
                    <strong className="carbon-step-value">
                      {automaticModels.length}
                      <small> model otomatis siap</small>
                    </strong>
                    <p>
                      Peneliti memilih template rumus dan mengisi parameter
                      berdasarkan referensi ilmiah.
                    </p>
                    {canReview ? (
                      <button
                        className="carbon-step-link"
                        onClick={() => setTab("models")}
                      >
                        Atur metode <ChevronRight size={15} />
                      </button>
                    ) : (
                      <span className="carbon-step-foot">
                        Diatur oleh peneliti atau administrator
                      </span>
                    )}
                  </article>

                  <article
                    className={`carbon-step ${
                      currentEstimateCount ? "is-complete" : "is-current"
                    }`}
                  >
                    <div className="carbon-step-top">
                      <span className="carbon-step-number">04</span>
                      <Badge
                        value={
                          approvedEstimateCount
                            ? "approved"
                            : currentEstimateCount
                            ? "draft"
                            : "neutral"
                        }
                        label={
                          approvedEstimateCount
                            ? "Final"
                            : currentEstimateCount
                            ? "Perlu tinjauan"
                            : "Belum berjalan"
                        }
                      />
                    </div>
                    <div className="carbon-step-icon">
                      <TrendingUp size={20} />
                    </div>
                    <h3>Hitung dan tinjau</h3>
                    <strong className="carbon-step-value">
                      {currentEstimateCount}
                      <small> hasil tersedia</small>
                    </strong>
                    <p>
                      Jalankan analisis. Hasil baru akan masuk sebagai draf
                      untuk ditinjau.
                    </p>
                    {canReview ? (
                      <button
                        className="carbon-step-link"
                        disabled={!canStartRun || busy}
                        onClick={() => open("run")}
                      >
                        Jalankan analisis <ChevronRight size={15} />
                      </button>
                    ) : (
                      <span className="carbon-step-foot">
                        Menunggu peneliti atau administrator
                      </span>
                    )}
                  </article>
                </div>

                <div className="carbon-workflow-note">
                  <Info size={18} />
                  <div>
                    <strong>Di mana data diperiksa?</strong>
                    <p>
                      Buka tab <b>Periksa pengukuran</b>. Petugas lapangan
                      mengirim catatan yang sudah lengkap. Peneliti atau
                      administrator memeriksa lalu menyetujuinya. Jika diminta
                      perbaikan, klik nama pohon untuk membuka detail, masuk ke
                      tab <b>Pengukuran</b>, pilih <b>Koreksi catatan</b>, lalu
                      kirim ulang.
                    </p>
                  </div>
                </div>

                <section
                  className="carbon-role-guide"
                  aria-label="Pembagian tugas pengguna"
                >
                  <div className="carbon-role-guide-heading">
                    <span className="eyebrow">PEMBAGIAN TUGAS</span>
                    <h3>Siapa melakukan apa?</h3>
                    <p>
                      Setiap pengguna hanya perlu mengerjakan bagian sesuai
                      perannya.
                    </p>
                  </div>
                  <div className="carbon-role-grid">
                    <article className="carbon-role-card">
                      <span className="carbon-role-number">01</span>
                      <strong>Petugas lapangan</strong>
                      <p>
                        Unggah data, periksa kembali angka pengukuran, lalu
                        kirim catatan agar diperiksa.
                      </p>
                    </article>
                    <article className="carbon-role-card">
                      <span className="carbon-role-number">02</span>
                      <strong>Peneliti / administrator</strong>
                      <p>
                        Periksa dan setujui pengukuran, pilih metode yang
                        memiliki referensi, lalu tinjau hasil karbon.
                      </p>
                    </article>
                    <article className="carbon-role-card">
                      <span className="carbon-role-number">03</span>
                      <strong>Sistem</strong>
                      <p>
                        Hitung nilai karbon, simpan sumber perhitungan, dan
                        tandai data yang belum memenuhi syarat.
                      </p>
                    </article>
                  </div>
                </section>

                {canReview && !automaticModels.length && (
                  <div className="carbon-readiness-callout">
                    <div className="carbon-callout-icon">
                      <LockKeyhole size={18} />
                    </div>
                    <div className="carbon-callout-copy">
                      <strong>Belum ada model yang siap digunakan</strong>
                      <p>
                        Pilih salah satu template rumus, masukkan parameter
                        berdasarkan publikasi, lalu setujui metode tersebut.
                      </p>
                    </div>
                    <button
                      className="button secondary small"
                      onClick={() => setTab("models")}
                    >
                      Buka model
                    </button>
                  </div>
                )}

                {canReview &&
                  approvedObservations.length > 0 &&
                  !selectedModel && (
                    <div className="carbon-readiness-callout">
                      <div className="carbon-callout-icon">
                        <TriangleAlert size={18} />
                      </div>
                      <div className="carbon-callout-copy">
                        <strong>
                          Pengukuran sudah disetujui, tetapi model otomatis
                          belum tersedia
                        </strong>
                        <p>
                          Model dengan metode impor eksternal tidak dapat
                          menjalankan perhitungan otomatis.
                        </p>
                      </div>
                      <button
                        className="button secondary small"
                        onClick={() => setTab("models")}
                      >
                        Pilih model
                      </button>
                    </div>
                  )}

                {latestRun && (
                  <div className="carbon-last-run">
                    <div className="section-heading">
                      <div>
                        <h2>Proses terakhir</h2>
                        <span>{formatDate(latestRun.created_at)}</span>
                      </div>
                      <Badge
                        value={latestRun.status}
                        label={statusLabel(latestRun.status)}
                      />
                    </div>
                    <div className="carbon-last-run-stats">
                      <span>
                        <b>{latestRun.estimate_ids?.length || 0}</b> hasil
                        dibuat
                      </span>
                      <span>
                        <b>{latestRun.diagnostics?.length || 0}</b> data perlu
                        diperiksa
                      </span>
                    </div>
                    {(latestRun.diagnostics?.length || 0) > 0 && (
                      <details className="carbon-diagnostics">
                        <summary>
                          Lihat alasan data yang belum dapat dihitung
                        </summary>
                        {latestRun.diagnostics.map((item: any) => (
                          <div
                            className="carbon-diagnostic-row"
                            key={item.tree_id}
                          >
                            <strong>{item.tree_tag || item.tree_id}</strong>
                            <span>{(item.reasons || []).join(" ")}</span>
                          </div>
                        ))}
                      </details>
                    )}
                  </div>
                )}
              </section>

              <section className="surface carbon-latest-results">
                <div className="section-heading">
                  <div>
                    <h2>Ringkasan hasil terbaru</h2>
                    <span>
                      Nilai dari analisis yang sudah dijalankan untuk survei
                      ini.
                    </span>
                  </div>
                  <button
                    className="button secondary small"
                    onClick={() => setTab("estimates")}
                  >
                    Semua hasil <ArrowUpRight size={14} />
                  </button>
                </div>
                {estimates.length ? (
                  <div className="table-scroll">
                    <table>
                      <thead>
                        <tr>
                          <th>Identitas</th>
                          <th>Karbon</th>
                          <th>Model</th>
                          <th>Status</th>
                        </tr>
                      </thead>
                      <tbody>
                        {estimates.slice(0, 8).map((estimate) => (
                          <tr key={estimate.id}>
                            <td>
                              <button
                                className="table-link"
                                onClick={() => onTreeSelect(estimate.tree_id)}
                              >
                                {estimate.tree_tag}
                              </button>
                            </td>
                            <td>{numberOrDash(estimate.carbon_kg)} kg C</td>
                            <td>{estimate.provenance?.model?.name || "—"}</td>
                            <td>
                              <Badge
                                value={
                                  estimate.stale
                                    ? "changes_requested"
                                    : estimate.status
                                }
                                label={
                                  estimate.stale
                                    ? "Perlu hitung ulang"
                                    : statusLabel(estimate.status)
                                }
                              />
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <Empty
                    title="Belum ada hasil karbon"
                    icon={<Leaf size={28} />}
                  >
                    Setelah validasi pengukuran dan model disetujui, jalankan
                    analisis untuk menghasilkan nilai karbon.
                  </Empty>
                )}
              </section>
            </>
          ) : tab === "measurements" ? (
            <section className="surface carbon-data-surface">
              <div className="section-heading carbon-section-heading">
                <div>
                  <span className="eyebrow">LANGKAH 02</span>
                  <h2>Validasi pengukuran lapangan</h2>
                  <p>
                    Periksa setiap catatan pengukuran sebelum digunakan dalam
                    perhitungan karbon.
                  </p>
                </div>
                <button className="button secondary small" onClick={refreshAll}>
                  <RefreshCw size={14} />
                  Muat ulang
                </button>
              </div>
              <div className="carbon-review-summary">
                <div>
                  <span>Pengukuran disetujui</span>
                  <strong>{approvedObservations.length}</strong>
                </div>
                <div>
                  <span>Belum disetujui</span>
                  <strong>{pendingObservations.length}</strong>
                </div>
                <div>
                  <span>Siap disetujui</span>
                  <strong>{readyObservationCount}</strong>
                </div>
              </div>
              <div className="carbon-help-note">
                <Info size={16} />
                <p>
                  Periksa keliling/DBH, identitas pohon, dan identitas plot.
                  Tinggi tetap disimpan sebagai informasi lapangan, tetapi tidak
                  menjadi masukan persamaan Nyamplung pada penelitian ini.
                  Catatan tanpa DBH hanya dapat disetujui bila alasan data
                  kosong atau kondisi pohon dicatat.
                </p>
              </div>
              {observations.length ? (
                <>
                  {canReview && (
                    <div className="carbon-batch-review-toolbar">
                      <div>
                        <strong>Persetujuan kelompok</strong>
                        <span>
                          Setujui per plot atau seluruh pengukuran yang sudah
                          memenuhi syarat.
                        </span>
                      </div>
                      <button
                        className="button primary"
                        disabled={busy || readyObservationCount === 0}
                        onClick={() => reviewObservationsBatch()}
                      >
                        <CheckCheck size={15} />
                        {busy
                          ? "Menyetujui…"
                          : `Setujui semua (${readyObservationCount})`}
                      </button>
                    </div>
                  )}
                  <div className="carbon-plot-review-list">
                    {observationsByPlot.map(([plotKey, plotObservations]) => {
                      const plotReady = plotObservations.filter(
                        canApproveMeasurement
                      ).length;
                      const plotApproved = plotObservations.filter(
                        (tree) => tree.observation?.status === "approved"
                      ).length;
                      const plotTitle =
                        plotKey === "__NO_PLOT__"
                          ? "Tanpa kode plot"
                          : `Plot ${plotKey}`;
                      return (
                        <section
                          className="carbon-plot-review-group"
                          key={plotKey}
                        >
                          <div className="carbon-plot-review-heading">
                            <div>
                              <strong>{plotTitle}</strong>
                              <span>
                                {plotApproved} disetujui · {plotReady} siap
                                disetujui · {plotObservations.length} pengukuran
                              </span>
                            </div>
                            {canReview && (
                              <button
                                className="button secondary small"
                                disabled={busy || plotReady === 0}
                                onClick={() => reviewObservationsBatch(plotKey)}
                              >
                                <Check size={13} />
                                Setujui plot
                              </button>
                            )}
                          </div>
                          <div className="table-scroll carbon-review-table-wrap">
                            <table className="carbon-review-table">
                              <thead>
                                <tr>
                                  <th>Pohon / batang</th>
                                  <th>Tanggal</th>
                                  <th>DBH</th>
                                  <th>Tinggi</th>
                                  <th>Kondisi</th>
                                  <th>Status</th>
                                  <th>Tindakan</th>
                                </tr>
                              </thead>
                              <tbody>
                                {plotObservations.map((tree) => {
                                  const observation = tree.observation!;
                                  const rowReady = canApproveMeasurement(tree);
                                  const isOwn =
                                    observation.observer_id === user.id;
                                  return (
                                    <tr key={tree.id}>
                                      <td>
                                        <button
                                          className="table-link"
                                          onClick={() => onTreeSelect(tree.id)}
                                        >
                                          {tree.tag}
                                        </button>
                                      </td>
                                      <td>
                                        {formatDate(observation.observed_at)}
                                      </td>
                                      <td>
                                        {numberOrDash(observation.dbh_cm, 2)} cm
                                      </td>
                                      <td>
                                        {numberOrDash(observation.height_m, 2)}{" "}
                                        m
                                      </td>
                                      <td>
                                        {(
                                          conditionLabels as Record<
                                            string,
                                            string
                                          >
                                        )[observation.condition] ||
                                          observation.condition ||
                                          "—"}
                                      </td>
                                      <td>
                                        <Badge
                                          value={observation.status}
                                          label={statusLabel(
                                            observation.status
                                          )}
                                        />
                                      </td>
                                      <td>
                                        {canReview &&
                                        ["draft", "submitted"].includes(
                                          observation.status
                                        ) ? (
                                          <div className="carbon-row-actions">
                                            <button
                                              className="button small primary"
                                              disabled={busy || !rowReady}
                                              title={
                                                !rowReady
                                                  ? "DBH diperlukan, atau isi alasan jika data tidak tersedia."
                                                  : "Setujui pengukuran"
                                              }
                                              onClick={() =>
                                                reviewObservation(
                                                  tree,
                                                  "approved"
                                                )
                                              }
                                            >
                                              <Check size={13} />
                                              Setujui
                                            </button>
                                            <button
                                              className="button small secondary"
                                              disabled={busy}
                                              onClick={() =>
                                                reviewObservation(
                                                  tree,
                                                  "changes_requested"
                                                )
                                              }
                                            >
                                              <TriangleAlert size={13} />
                                              Perbaiki
                                            </button>
                                            {!rowReady && (
                                              <small className="carbon-row-hint">
                                                Perlu DBH / alasan
                                              </small>
                                            )}
                                          </div>
                                        ) : user.role === "surveyor" &&
                                          [
                                            "draft",
                                            "changes_requested",
                                          ].includes(observation.status) ? (
                                          <div className="carbon-row-actions">
                                            <button
                                              className="button small secondary"
                                              disabled={busy || !isOwn}
                                              title={
                                                !isOwn
                                                  ? "Hanya pembuat catatan yang dapat mengirimkannya."
                                                  : "Kirim untuk diperiksa"
                                              }
                                              onClick={() =>
                                                reviewObservation(
                                                  tree,
                                                  "submitted"
                                                )
                                              }
                                            >
                                              <ArrowUpRight size={13} />
                                              Kirim untuk diperiksa
                                            </button>
                                          </div>
                                        ) : observation.status ===
                                          "approved" ? (
                                          <span className="carbon-approved-label">
                                            <CheckCircle2 size={14} />
                                            Valid
                                          </span>
                                        ) : observation.status ===
                                          "changes_requested" ? (
                                          <button
                                            className="text-button"
                                            onClick={() =>
                                              onTreeSelect(tree.id)
                                            }
                                          >
                                            Menunggu koreksi
                                          </button>
                                        ) : observation.status ===
                                          "submitted" ? (
                                          <small className="carbon-row-hint">
                                            Menunggu pemeriksaan
                                          </small>
                                        ) : (
                                          <button
                                            className="text-button"
                                            onClick={() =>
                                              onTreeSelect(tree.id)
                                            }
                                          >
                                            Buka detail
                                          </button>
                                        )}
                                      </td>
                                    </tr>
                                  );
                                })}
                              </tbody>
                            </table>
                          </div>
                        </section>
                      );
                    })}
                  </div>
                </>
              ) : (
                <Empty
                  title="Belum ada pengukuran untuk survei ini"
                  icon={<ClipboardCheck size={28} />}
                >
                  Unggah data pengukuran melalui halaman Survei & data atau
                  tambahkan dari detail pohon di peta.
                </Empty>
              )}
              {unmeasuredTrees.length > 0 && (
                <div className="carbon-unmeasured-list">
                  <div className="section-heading">
                    <div>
                      <h3>Belum ada pengukuran</h3>
                      <span>
                        {unmeasuredTrees.length} pohon belum memiliki catatan
                        untuk survei ini.
                      </span>
                    </div>
                  </div>
                  {unmeasuredTrees.slice(0, 12).map((tree) => (
                    <div className="carbon-unmeasured-row" key={tree.id}>
                      <div>
                        <strong>{tree.tag}</strong>
                        <small>{tree.plot || "Tanpa plot"}</small>
                      </div>
                      <button
                        className="text-button"
                        onClick={() => onTreeSelect(tree.id)}
                      >
                        Buka detail <ArrowUpRight size={13} />
                      </button>
                    </div>
                  ))}
                  {unmeasuredTrees.length > 12 && (
                    <p className="footnote">
                      Menampilkan 12 dari {unmeasuredTrees.length} pohon.
                    </p>
                  )}
                </div>
              )}
              {!canReview && user.role !== "surveyor" && (
                <p className="carbon-permission-note">
                  <LockKeyhole size={14} />
                  Akun pengamat dapat melihat status, tetapi tidak dapat
                  mengirim atau menyetujui pengukuran.
                </p>
              )}
            </section>
          ) : tab === "models" ? (
            <>
              <section className="surface carbon-model-intro">
                <div>
                  <span className="eyebrow">LANGKAH 03</span>
                  <h2>Metode perhitungan</h2>
                  <p>
                    Gunakan metode yang sudah disetujui. Peneliti dapat membuat
                    metode baru dari template lalu menyesuaikannya dengan
                    referensi penelitian.
                  </p>
                </div>
                {canReview && (
                  <button
                    className="button primary"
                    onClick={() => {
                      setModelTemplate(MODEL_TEMPLATES[0]);
                      setModal("model");
                    }}
                  >
                    <Plus size={15} />
                    Buat model dari template
                  </button>
                )}
              </section>
              <div className="carbon-template-grid">
                {MODEL_TEMPLATES.map((template) => (
                  <article
                    className="surface carbon-template-card"
                    key={template.id}
                  >
                    <div className="carbon-template-card-top">
                      <span>{template.tag}</span>
                      <div className="soft-icon">
                        {template.family === "external" ? (
                          <FileText size={20} />
                        ) : (
                          <Leaf size={20} />
                        )}
                      </div>
                    </div>
                    <h3>{template.title}</h3>
                    <div className="carbon-template-equation">
                      {template.equation}
                    </div>
                    <p>{template.description}</p>
                    <small>Data yang diperlukan: {template.inputs}</small>
                    {canReview && (
                      <button
                        className="button secondary full"
                        onClick={() => {
                          setModelTemplate(template);
                          setModal("model");
                        }}
                      >
                        Gunakan template <ArrowUpRight size={14} />
                      </button>
                    )}
                  </article>
                ))}
              </div>
              <div className="carbon-science-note">
                <Info size={17} />
                <div>
                  <strong>
                    Template membantu menyiapkan rumus, bukan menentukan angka
                    penelitian
                  </strong>
                  <p>
                    Template menyediakan bentuk persamaan dan kolom parameter.
                    Koefisien, eksponen, fraksi karbon, dan spesies tetap harus
                    diambil dari publikasi atau metode yang telah divalidasi.
                    Jangan menebak angka untuk mengejar proses yang lebih cepat.
                  </p>
                </div>
              </div>
              <section className="surface carbon-registered-models">
                <div className="section-heading">
                  <div>
                    <h2>Model terdaftar</h2>
                    <span>{models.length} konfigurasi pada kawasan ini</span>
                  </div>
                </div>
                {models.length ? (
                  <div className="carbon-model-list">
                    {models.map((model) => (
                      <article className="carbon-model-row" key={model.id}>
                        <div className="carbon-model-icon">
                          <Leaf size={19} />
                        </div>
                        <div className="carbon-model-main">
                          <div className="carbon-model-title">
                            <strong>{model.name}</strong>
                            <Badge
                              value={model.status}
                              label={statusLabel(model.status)}
                            />
                            {model.is_demo && (
                              <span className="demo-inline">DEMO</span>
                            )}
                          </div>
                          <p>
                            {templateLabel(model.family)} · v{model.version}
                          </p>
                          <small>
                            {model.species?.join(", ") ||
                              "Spesies belum ditentukan"}
                          </small>
                          <p className="carbon-model-reference">
                            {model.reference}
                          </p>
                        </div>
                        <div className="carbon-model-actions">
                          {model.status === "approved" &&
                            model.family !== "external" && (
                              <span className="carbon-approved-label">
                                <CheckCircle2 size={14} />
                                Siap dipakai
                              </span>
                            )}
                          {canReview && model.status !== "approved" && (
                            <button
                              className="button small secondary"
                              onClick={() => open("review", model)}
                            >
                              Tinjau model
                            </button>
                          )}
                        </div>
                      </article>
                    ))}
                  </div>
                ) : (
                  <Empty title="Belum ada model terdaftar">
                    Gunakan salah satu template di atas untuk membuat
                    konfigurasi pertama.
                  </Empty>
                )}
              </section>
            </>
          ) : tab === "estimates" ? (
            <section className="surface carbon-data-surface">
              <div className="section-heading">
                <div>
                  <span className="eyebrow">LANGKAH 04</span>
                  <h2>Hasil perhitungan karbon</h2>
                  <p>
                    Hasil yang baru dijalankan tersimpan sebagai draf sampai
                    ditinjau.
                  </p>
                </div>
                <div className="button-group">
                  <button
                    className="button secondary small"
                    onClick={refreshAll}
                  >
                    <RefreshCw size={14} />
                    Muat ulang
                  </button>
                  {canReview && (
                    <button
                      className="button secondary small"
                      disabled={!readyEstimateCount || busy}
                      onClick={() => open("review-batch")}
                    >
                      <CheckCheck size={14} />
                      Setujui semua ({readyEstimateCount})
                    </button>
                  )}
                  {canReview && survey && (
                    <button
                      className="button secondary small"
                      onClick={() => open("import")}
                    >
                      <Plus size={14} />
                      Impor hasil eksternal
                    </button>
                  )}
                </div>
              </div>
              <div className="carbon-review-summary carbon-estimate-summary">
                <div>
                  <span>Hasil tersedia</span>
                  <strong>{currentEstimateCount}</strong>
                </div>
                <div>
                  <span>Menunggu tinjauan</span>
                  <strong>{draftEstimateCount}</strong>
                </div>
                <div>
                  <span>Disetujui</span>
                  <strong>{approvedEstimateCount}</strong>
                </div>
              </div>
              {estimates.length ? (
                <div className="table-scroll">
                  <table>
                    <thead>
                      <tr>
                        <th>Pohon / batang</th>
                        <th>Karbon</th>
                        {hasBiomassOutputs && <th>Biomassa</th>}
                        <th>Model</th>
                        <th>Status</th>
                        <th>Sumber</th>
                        <th>Tindakan</th>
                      </tr>
                    </thead>
                    <tbody>
                      {estimates.map((estimate) => (
                        <tr key={estimate.id}>
                          <td>
                            <button
                              className="table-link"
                              onClick={() => onTreeSelect(estimate.tree_id)}
                            >
                              {estimate.tree_tag}
                            </button>
                          </td>
                          <td>{numberOrDash(estimate.carbon_kg)} kg C</td>
                          {hasBiomassOutputs && (
                            <td>{numberOrDash(estimate.biomass_kg)} kg</td>
                          )}
                          <td>{estimate.provenance?.model?.name || "—"}</td>
                          <td>
                            <Badge
                              value={
                                estimate.stale
                                  ? "changes_requested"
                                  : estimate.status
                              }
                              label={
                                estimate.stale
                                  ? "Perlu hitung ulang"
                                  : statusLabel(estimate.status)
                              }
                            />
                          </td>
                          <td>
                            <button
                              className="text-button"
                              onClick={() => open("detail", estimate)}
                            >
                              <Fingerprint size={14} />
                              Telusuri
                            </button>
                          </td>
                          <td>
                            <div className="carbon-row-actions">
                              {canReview &&
                                estimate.status !== "approved" &&
                                !estimate.stale && (
                                  <button
                                    className="button small secondary"
                                    onClick={() => open("review", estimate)}
                                  >
                                    <CheckCheck size={13} />
                                    Setujui
                                  </button>
                                )}
                              {canReview &&
                                estimate.stddev_kg > 0 &&
                                !estimate.stale &&
                                !estimate.provenance
                                  ?.historical_conditioning && (
                                  <button
                                    className="text-button"
                                    onClick={() => open("condition", estimate)}
                                  >
                                    <History size={13} />
                                    Prior historis
                                  </button>
                                )}
                              {estimate.status === "approved" &&
                                !estimate.stale && (
                                  <span className="carbon-approved-label">
                                    <CheckCircle2 size={13} />
                                    Final
                                  </span>
                                )}
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <Empty
                  title="Belum ada hasil perhitungan"
                  icon={<Leaf size={28} />}
                >
                  Pastikan pengukuran sudah disetujui dan pilih model yang
                  sesuai, lalu jalankan analisis dari Ringkasan alur.
                </Empty>
              )}
              {canReview && (
                <div className="carbon-action-footer">
                  <button
                    className="button primary"
                    disabled={!canStartRun}
                    onClick={() => open("run")}
                  >
                    <Play size={15} />
                    Jalankan analisis baru
                  </button>
                </div>
              )}
            </section>
          ) : tab === "comparison" ? (
            <>
              <section className="surface carbon-compare-controls">
                <div className="section-heading">
                  <div>
                    <h2>Perbandingan antar survei</h2>
                    <p>
                      Bandingkan pohon yang sama pada dua periode survei yang
                      berbeda.
                    </p>
                  </div>
                  <div className="button-group">
                    {canReview && (
                      <button
                        className="button secondary small"
                        disabled={!survey || !approvedEstimateCount}
                        onClick={() => open("baseline")}
                      >
                        <Plus size={14} />
                        Tetapkan baseline
                      </button>
                    )}
                    <button
                      className="button primary small"
                      disabled={!comparison}
                      onClick={() => open("report")}
                    >
                      <FileText size={14} />
                      Buat laporan
                    </button>
                  </div>
                </div>
                <div className="comparison-controls">
                  <Field label="Baseline referensi">
                    <select
                      value={baselineId}
                      onChange={(event) => setBaselineId(event.target.value)}
                    >
                      <option value="">Pilih baseline</option>
                      {baselines.map((baseline) => (
                        <option value={baseline.id} key={baseline.id}>
                          {baseline.name} · v{baseline.version}
                        </option>
                      ))}
                    </select>
                  </Field>
                  <ArrowRight size={20} />
                  <Field label="Survei pembanding">
                    <select
                      value={survey?.id || ""}
                      onChange={(event) => onSurvey(event.target.value)}
                    >
                      {surveys.map((item) => (
                        <option value={item.id} key={item.id}>
                          {item.name}
                        </option>
                      ))}
                    </select>
                  </Field>
                </div>
              </section>
              {comparison ? (
                <>
                  <div className="stats-grid carbon-stats">
                    <div className="stat-card">
                      <div className="stat-title">
                        <Leaf size={17} />
                        Stok baseline
                      </div>
                      <strong>
                        {numberOrDash(
                          tonnes(comparisonSummary?.baseline_carbon_kg),
                          2
                        )}{" "}
                        <small>t C</small>
                      </strong>
                      <span>
                        {comparison.scope.eligible_tree_count} pohon dapat
                        dibandingkan
                      </span>
                    </div>
                    <div className="stat-card">
                      <div className="stat-title">
                        <Leaf size={17} />
                        Stok survei terpilih
                      </div>
                      <strong>
                        {numberOrDash(
                          tonnes(comparisonSummary?.current_carbon_kg),
                          2
                        )}{" "}
                        <small>t C</small>
                      </strong>
                      <span>
                        {formatDate(comparison.current_survey?.acquired_at)}
                      </span>
                    </div>
                    <div className="stat-card accent">
                      <div className="stat-title">
                        <TrendingUp size={17} />
                        Perubahan stok
                      </div>
                      <strong>
                        {comparisonSummary?.delta_kg > 0 ? "+" : ""}
                        {numberOrDash(
                          tonnes(comparisonSummary?.delta_kg),
                          2
                        )}{" "}
                        <small>t C</small>
                      </strong>
                      <span>Selama {comparison.interval_days} hari</span>
                    </div>
                    <div className="stat-card">
                      <div className="stat-title">
                        <Trees size={17} />
                        Cakupan analisis
                      </div>
                      <strong>
                        {comparisonSummary?.eligible_trees ?? 0}
                        <small>
                          {" "}
                          / {comparison.scope.baseline_tree_count} pohon
                        </small>
                      </strong>
                      <span>
                        {comparisonSummary?.excluded_trees ?? 0} pohon
                        dikecualikan
                      </span>
                    </div>
                  </div>
                  <div className="two-column">
                    <section className="surface">
                      <div className="section-heading">
                        <h2>Perbandingan stok</h2>
                        <span>Biomassa hidup di atas tanah</span>
                      </div>
                      <div className="stock-bars">
                        {[
                          [
                            comparison.baseline_survey.name,
                            comparisonSummary.baseline_carbon_kg,
                            "baseline",
                          ],
                          [
                            comparison.current_survey.name,
                            comparisonSummary.current_carbon_kg,
                            "current",
                          ],
                        ].map(([label, value, kind]) => (
                          <div className="stock-bar-row" key={String(kind)}>
                            <div>
                              <span>{String(label)}</span>
                              <strong>
                                {numberOrDash(Number(value), 1)} kg C
                              </strong>
                            </div>
                            <div className="stock-bar-track">
                              <div
                                className={String(kind)}
                                style={{
                                  width: `${
                                    (Number(value) /
                                      Math.max(
                                        comparisonSummary.baseline_carbon_kg,
                                        comparisonSummary.current_carbon_kg,
                                        1
                                      )) *
                                    100
                                  }%`,
                                }}
                              />
                            </div>
                          </div>
                        ))}
                      </div>
                      <p className="footnote">
                        Total untuk pohon yang memenuhi syarat perbandingan.
                        Nilai ini bukan total karbon seluruh ekosistem.
                      </p>
                    </section>
                    <section className="surface">
                      <div className="section-heading">
                        <h2>
                          <ShieldCheck size={18} />
                          Ketidakpastian
                        </h2>
                        <Badge
                          value={
                            comparisonSummary.delta_interval_95_kg
                              ? "approved"
                              : "draft"
                          }
                          label={
                            comparisonSummary.delta_interval_95_kg
                              ? "Asumsi tercatat"
                              : "Belum lengkap"
                          }
                        />
                      </div>
                      {comparisonSummary.delta_interval_95_kg ? (
                        <p className="interval-value">
                          {numberOrDash(
                            comparisonSummary.delta_interval_95_kg[0]
                          )}{" "}
                          –{" "}
                          {numberOrDash(
                            comparisonSummary.delta_interval_95_kg[1]
                          )}{" "}
                          <small>kg C · interval 95%</small>
                        </p>
                      ) : (
                        <p className="muted">
                          Interval perubahan belum dihitung karena asumsi
                          hubungan kesalahan belum lengkap.
                        </p>
                      )}
                      <details className="uncertainty-options">
                        <summary>Atur asumsi ketidakpastian</summary>
                        <Field label="Korelasi kesalahan antarwaktu (-1 sampai 1)">
                          <input
                            type="number"
                            min="-1"
                            max="1"
                            step="0.1"
                            placeholder="Belum ditentukan"
                            value={correlation}
                            onChange={(event) =>
                              setCorrelation(event.target.value)
                            }
                          />
                        </Field>
                        <label className="checkbox-label">
                          <input
                            type="checkbox"
                            checked={independent}
                            onChange={(event) =>
                              setIndependent(event.target.checked)
                            }
                          />
                          Asumsikan kesalahan antarpohon independen
                        </label>
                        <p className="footnote">
                          Isi hanya bila asumsi ini didukung metode penelitian.
                        </p>
                      </details>
                    </section>
                  </div>
                  <section className="surface">
                    <div className="section-heading">
                      <h2>Perubahan per pohon</h2>
                      <span>
                        Laju tahunan adalah annualisasi interval{" "}
                        {comparison.interval_days} hari
                      </span>
                    </div>
                    <div className="table-scroll">
                      <table>
                        <thead>
                          <tr>
                            <th>Pohon</th>
                            <th>Baseline</th>
                            <th>Survei ini</th>
                            <th>Perubahan</th>
                            <th>Laju / tahun</th>
                            <th>Ketidakpastian</th>
                          </tr>
                        </thead>
                        <tbody>
                          {comparison.rows.map((row: any) => (
                            <tr key={row.tree_id}>
                              <td>
                                <button
                                  className="table-link"
                                  onClick={() => onTreeSelect(row.tree_id)}
                                >
                                  {row.tree_tag}
                                </button>
                              </td>
                              <td>
                                {numberOrDash(row.baseline_carbon_kg)} kg C
                              </td>
                              <td>
                                {numberOrDash(row.current_carbon_kg)} kg C
                              </td>
                              <td>
                                {row.delta_kg > 0 ? "+" : ""}
                                {numberOrDash(row.delta_kg)} kg C
                              </td>
                              <td>
                                {numberOrDash(row.annualized_kg_per_year)}
                              </td>
                              <td>
                                {row.change_distinguishable == null
                                  ? "Belum dinilai"
                                  : row.change_distinguishable
                                  ? "Terbedakan"
                                  : "Belum terbedakan"}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </section>
                  {comparison.excluded?.length > 0 && (
                    <details className="surface exclusion-details">
                      <summary>
                        {comparison.excluded.length} pohon dikecualikan — lihat
                        alasan
                      </summary>
                      {comparison.excluded.map((row: any) => (
                        <div className="list-row" key={row.tree_id}>
                          <button
                            className="table-link"
                            onClick={() => onTreeSelect(row.tree_id)}
                          >
                            {row.tree_tag}
                          </button>
                          <span>{row.reasons.join(" ")}</span>
                        </div>
                      ))}
                    </details>
                  )}
                </>
              ) : (
                <Empty title="Pilih baseline untuk melihat perbandingan">
                  Perbandingan memerlukan baseline yang disimpan dari estimasi
                  yang telah disetujui dan survei pembanding dengan tanggal
                  lebih baru.
                </Empty>
              )}
            </>
          ) : (
            <section className="surface carbon-data-surface">
              <div className="section-heading">
                <div>
                  <h2>Riwayat pemrosesan</h2>
                  <p>
                    Catatan proses perhitungan, model yang dipakai, dan data
                    yang dikecualikan.
                  </p>
                </div>
                <button className="button secondary small" onClick={refreshAll}>
                  <RefreshCw size={14} />
                  Muat ulang
                </button>
              </div>
              {runs.length ? (
                <div className="carbon-run-list">
                  {runs.map((run) => (
                    <details className="run-item" key={run.id}>
                      <summary>
                        <span>
                          <History size={16} />
                          {models.find((model) => model.id === run.model_id)
                            ?.name ||
                            run.kind ||
                            "Perhitungan karbon"}
                        </span>
                        <Badge
                          value={run.status}
                          label={statusLabel(run.status)}
                        />
                        <small>{formatDate(run.created_at)}</small>
                      </summary>
                      <p>
                        {
                          surveys.find((item) => item.id === run.survey_id)
                            ?.name
                        }
                      </p>
                      <div className="carbon-last-run-stats">
                        <span>
                          <b>{run.estimate_ids?.length || 0}</b> hasil dibuat
                        </span>
                        <span>
                          <b>{run.diagnostics?.length || 0}</b> data
                          dikecualikan
                        </span>
                      </div>
                      {run.diagnostics?.length > 0 && (
                        <div className="carbon-diagnostics">
                          {run.diagnostics.map((item: any) => (
                            <div
                              className="carbon-diagnostic-row"
                              key={item.tree_id}
                            >
                              <strong>{item.tree_tag || item.tree_id}</strong>
                              <span>{(item.reasons || []).join(" ")}</span>
                            </div>
                          ))}
                        </div>
                      )}
                    </details>
                  ))}
                </div>
              ) : (
                <Empty
                  title="Belum ada riwayat proses"
                  icon={<History size={28} />}
                >
                  Riwayat akan muncul setelah analisis karbon dijalankan.
                </Empty>
              )}
            </section>
          )}
        </>
      )}

      {modal === "run" && (
        <Modal
          title="Jalankan analisis karbon"
          subtitle={survey?.name}
          onClose={() => setModal("")}
        >
          <div className="carbon-modal-intro">
            <div className="carbon-modal-icon">
              <Play size={18} />
            </div>
            <p>
              Sistem menghitung pohon yang pengukurannya sudah disetujui dan
              sesuai dengan metode. Data yang belum memenuhi syarat akan dicatat
              beserta alasannya, bukan dianggap bernilai nol.
            </p>
          </div>
          <form
            onSubmit={(event) => {
              event.preventDefault();
              submitRunOrReport();
            }}
          >
            <Field label="Metode perhitungan yang digunakan">
              <select
                required
                value={modelId}
                onChange={(event) => setModelId(event.target.value)}
              >
                <option value="">Pilih metode yang disetujui</option>
                {automaticModels.map((model) => (
                  <option value={model.id} key={model.id}>
                    {model.name} · v{model.version}
                  </option>
                ))}
              </select>
            </Field>
            <div className="carbon-modal-checks">
              <span>
                <CheckCircle2 size={15} />
                {approvedObservations.length} pengukuran disetujui
              </span>
              <span>
                <CheckCircle2 size={15} />
                {automaticModels.length} model otomatis siap
              </span>
              <span>
                <Info size={15} />
                Hasil baru berstatus draf
              </span>
            </div>
            <ErrorNote message={actionError} />
            <div className="modal-actions">
              <button
                type="button"
                className="button secondary"
                onClick={() => setModal("")}
              >
                Batal
              </button>
              <button
                className="button primary"
                disabled={busy || !canStartRun}
              >
                {busy ? "Menghitung…" : "Mulai perhitungan"}
              </button>
            </div>
          </form>
        </Modal>
      )}

      {(modal === "baseline" || modal === "report") && (
        <Modal
          title={
            modal === "baseline" ? "Tetapkan baseline" : "Buat laporan tetap"
          }
          subtitle={survey?.name}
          onClose={() => setModal("")}
        >
          <form
            onSubmit={(event) => {
              event.preventDefault();
              submitRunOrReport();
            }}
          >
            <Field label="Nama">
              <input
                required
                minLength={3}
                value={name}
                onChange={(event) => setName(event.target.value)}
              />
            </Field>
            {modal === "baseline" && (
              <Field label="Model yang disetujui">
                <select
                  required
                  value={modelId}
                  onChange={(event) => setModelId(event.target.value)}
                >
                  <option value="">Pilih model</option>
                  {automaticModels.map((model) => (
                    <option value={model.id} key={model.id}>
                      {model.name} · v{model.version}
                    </option>
                  ))}
                </select>
              </Field>
            )}
            {modal === "report" && (
              <>
                <Field label="Baseline referensi">
                  <select
                    required
                    value={baselineId}
                    onChange={(event) => setBaselineId(event.target.value)}
                  >
                    {baselines.map((baseline) => (
                      <option key={baseline.id} value={baseline.id}>
                        {baseline.name} · v{baseline.version}
                      </option>
                    ))}
                  </select>
                </Field>
                <p className="footnote">
                  {useSelection && selectedTreeIds
                    ? `${selectedTreeIds.length} pohon dari seleksi peta`
                    : "Seluruh pohon yang memenuhi syarat perbandingan"}
                </p>
              </>
            )}
            <ErrorNote message={actionError} />
            <div className="modal-actions">
              <button
                type="button"
                className="button secondary"
                onClick={() => setModal("")}
              >
                Batal
              </button>
              <button className="button primary" disabled={busy}>
                {busy
                  ? "Menyimpan…"
                  : modal === "baseline"
                  ? "Simpan baseline"
                  : "Buat laporan"}
              </button>
            </div>
          </form>
        </Modal>
      )}

      {modal === "review-batch" && (
        <Modal
          title="Setujui semua hasil karbon"
          subtitle={survey?.name}
          onClose={() => setModal("")}
        >
          <div className="carbon-modal-intro">
            <div className="carbon-modal-icon">
              <CheckCheck size={18} />
            </div>
            <p>
              Anda akan menyetujui{" "}
              <strong>{readyEstimateCount} hasil karbon</strong> yang berstatus
              draf/menunggu tinjauan dan masih menggunakan data yang valid.
              Hasil yang sudah disetujui atau perlu dihitung ulang tidak akan
              diubah.
            </p>
          </div>
          <ErrorNote message={actionError} />
          <div className="modal-actions">
            <button
              className="button secondary"
              disabled={busy}
              onClick={() => setModal("")}
            >
              Batal
            </button>
            <button
              className="button primary"
              disabled={busy || readyEstimateCount === 0}
              onClick={reviewEstimatesBatch}
            >
              {busy ? "Menyetujui…" : `Setujui ${readyEstimateCount} hasil`}
            </button>
          </div>
        </Modal>
      )}

      {modal === "review" && detail && (
        <Modal
          title={
            detail.family ? "Tinjau model biologis" : "Tinjau hasil karbon"
          }
          subtitle={detail.family ? detail.name : detail.tree_tag}
          onClose={() => setModal("")}
        >
          <div className="carbon-modal-intro">
            <div className="carbon-modal-icon">
              <ShieldCheck size={18} />
            </div>
            <p>
              {detail.family
                ? "Persetujuan menandai konfigurasi model siap digunakan dalam analisis."
                : "Pastikan nilai, sumber, dan pengukuran yang menjadi dasar hasil sudah sesuai."}
            </p>
          </div>
          <Field label="Alasan / catatan tinjauan">
            <textarea
              rows={3}
              value={reason}
              onChange={(event) => setReason(event.target.value)}
              placeholder="Tuliskan dasar pemeriksaan…"
            />
          </Field>
          <ErrorNote message={actionError} />
          <div className="modal-actions">
            <button className="button secondary" onClick={() => setModal("")}>
              Batal
            </button>
            <button
              className="button primary"
              disabled={busy}
              onClick={reviewModelOrEstimate}
            >
              {busy ? "Menyimpan…" : "Setujui"}
            </button>
          </div>
        </Modal>
      )}

      {modal === "detail" && detail && (
        <Modal
          title={`Jejak estimasi · ${detail.tree_tag}`}
          subtitle={`${numberOrDash(detail.carbon_kg)} kg C · ${detail.pool}`}
          wide
          onClose={() => setModal("")}
        >
          <dl className="detail-list">
            <div>
              <dt>Pengamatan</dt>
              <dd>
                {formatDate(detail.provenance?.observation?.observed_at)} ·
                revisi {detail.observation_revision}
              </dd>
            </div>
            <div>
              <dt>Model</dt>
              <dd>
                {detail.provenance?.model?.name} ·{" "}
                {detail.provenance?.model?.version}
              </dd>
            </div>
            <div>
              <dt>Metode</dt>
              <dd>{detail.provenance?.observation?.measurement_method}</dd>
            </div>
            <div>
              <dt>Status validitas</dt>
              <dd>
                {detail.stale
                  ? "Perlu dihitung ulang"
                  : statusLabel(detail.status)}
              </dd>
            </div>
          </dl>
          <details>
            <summary>Metadata sumber lengkap</summary>
            <pre className="json-preview">
              {JSON.stringify(detail, null, 2)}
            </pre>
          </details>
        </Modal>
      )}

      {observationTarget && observationAction === "changes_requested" && (
        <Modal
          title="Minta perbaikan pengukuran"
          subtitle={observationTarget.tag}
          onClose={() => {
            setObservationTarget(null);
            setObservationAction(null);
          }}
        >
          <p className="muted">
            Jelaskan bagian pengukuran yang perlu diperiksa kembali. Catatan ini
            akan terlihat oleh petugas lapangan.
          </p>
          <Field label="Catatan perbaikan">
            <textarea
              required
              minLength={3}
              rows={3}
              value={reason}
              onChange={(event) => setReason(event.target.value)}
              placeholder="Contoh: periksa kembali nilai DBH dan satuannya…"
            />
          </Field>
          <ErrorNote message={actionError} />
          <div className="modal-actions">
            <button
              className="button secondary"
              onClick={() => {
                setObservationTarget(null);
                setObservationAction(null);
              }}
            >
              Batal
            </button>
            <button
              className="button primary"
              disabled={busy || reason.trim().length < 3}
              onClick={submitObservationCorrectionRequest}
            >
              {busy ? "Mengirim…" : "Kirim perbaikan"}
            </button>
          </div>
        </Modal>
      )}

      {modal === "import" && survey && (
        <EstimateImportModal
          site={site}
          survey={survey}
          models={models}
          onClose={() => setModal("")}
          onSaved={() => {
            setModal("");
            refreshAll();
            notify("Hasil penelitian diimpor sebagai draf.");
          }}
        />
      )}
      {modal === "condition" && detail && (
        <ConditioningModal
          estimate={detail}
          surveys={surveys}
          onClose={() => setModal("")}
          onSaved={() => {
            setModal("");
            refreshAll();
            notify("Estimasi historis tersimpan sebagai draf baru.");
          }}
        />
      )}
      {modal === "model" && (
        <ModelModal
          key={`${modelTemplate.id}:${refresh}`}
          site={site}
          speciesOptions={speciesOptions}
          initialTemplate={modelTemplate}
          onClose={() => setModal("")}
          onSaved={() => {
            setModal("");
            refreshAll();
            notify(
              "Model disimpan sebagai draf. Minta peneliti/administrator menyetujui model sebelum analisis."
            );
          }}
        />
      )}
    </div>
  );
}

function ModelModal({
  site,
  speciesOptions,
  initialTemplate,
  onClose,
  onSaved,
}: {
  site: Site;
  speciesOptions: string[];
  initialTemplate: ModelTemplate;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [templateId, setTemplateId] = useState(initialTemplate.id);
  const [family, setFamily] = useState<ModelFamily>(initialTemplate.family);
  const [name, setName] = useState(initialTemplate.title.replace(" pohon", ""));
  const [version, setVersion] = useState("1.0");
  const [circumferenceDivisor, setCircumferenceDivisor] = useState(
    initialTemplate.family === "nyamplung_quadratic"
      ? String(NYAMPLUNG_DEFAULTS.circumference_divisor)
      : "3.14"
  );
  const [quadraticA, setQuadraticA] = useState(
    initialTemplate.family === "nyamplung_quadratic"
      ? String(NYAMPLUNG_DEFAULTS.quadratic_a)
      : ""
  );
  const [quadraticB, setQuadraticB] = useState(
    initialTemplate.family === "nyamplung_quadratic"
      ? String(NYAMPLUNG_DEFAULTS.quadratic_b)
      : ""
  );
  const [quadraticC, setQuadraticC] = useState(
    initialTemplate.family === "nyamplung_quadratic"
      ? String(NYAMPLUNG_DEFAULTS.quadratic_c)
      : ""
  );
  const [coefficient, setCoefficient] = useState("");
  const [dbhExponent, setDbhExponent] = useState("");
  const [heightExponent, setHeightExponent] = useState("");
  const [fraction, setFraction] = useState("");
  const [sd, setSd] = useState("");
  const [species, setSpecies] = useState(
    initialTemplate.family === "nyamplung_quadratic"
      ? "Calophyllum inophyllum"
      : speciesOptions.length === 1
      ? speciesOptions[0]
      : ""
  );
  const [reference, setReference] = useState(
    initialTemplate.family === "nyamplung_quadratic" ? NYAMPLUNG_REFERENCE : ""
  );
  const [minDbh, setMinDbh] = useState("");
  const [maxDbh, setMaxDbh] = useState("");
  const [minHeight, setMinHeight] = useState("");
  const [maxHeight, setMaxHeight] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  function selectTemplate(template: ModelTemplate) {
    setTemplateId(template.id);
    setFamily(template.family);
    setName(template.title.replace(" pohon", ""));
    if (template.family === "nyamplung_quadratic") {
      setCircumferenceDivisor(String(NYAMPLUNG_DEFAULTS.circumference_divisor));
      setQuadraticA(String(NYAMPLUNG_DEFAULTS.quadratic_a));
      setQuadraticB(String(NYAMPLUNG_DEFAULTS.quadratic_b));
      setQuadraticC(String(NYAMPLUNG_DEFAULTS.quadratic_c));
      setMinHeight("");
      setMaxHeight("");
      setSpecies("Calophyllum inophyllum");
      setReference(NYAMPLUNG_REFERENCE);
    } else {
      setCoefficient("");
      setDbhExponent("");
      setHeightExponent("");
      setFraction("");
      setSd("");
      setSpecies(speciesOptions.length === 1 ? speciesOptions[0] : "");
      setReference("");
    }
  }

  async function save() {
    setError("");
    if (!species.trim()) {
      setError(
        "Masukkan minimal satu spesies yang sesuai dengan referensi model."
      );
      return;
    }
    if (!reference.trim() || reference.trim().length < 10) {
      setError(
        "Cantumkan sumber ilmiah atau metode perhitungan yang menjadi dasar model."
      );
      return;
    }
    const missingEquationValues =
      family === "nyamplung_quadratic"
        ? [circumferenceDivisor, quadraticA, quadraticB, quadraticC]
        : [
            coefficient,
            dbhExponent,
            fraction,
            ...(family === "power_dbh_height" ? [heightExponent] : []),
          ];
    if (
      family !== "external" &&
      missingEquationValues.some(
        (value) => value.trim() === "" || !Number.isFinite(Number(value))
      )
    ) {
      setError(
        "Lengkapi seluruh parameter persamaan berdasarkan referensi ilmiah."
      );
      return;
    }
    setBusy(true);
    try {
      const parameters: Record<string, number> = {};
      if (family === "nyamplung_quadratic") {
        parameters.circumference_divisor = Number(circumferenceDivisor);
        parameters.quadratic_a = Number(quadraticA);
        parameters.quadratic_b = Number(quadraticB);
        parameters.quadratic_c = Number(quadraticC);
      } else if (family !== "external") {
        parameters.coefficient = Number(coefficient);
        parameters.dbh_exponent = Number(dbhExponent);
        parameters.carbon_fraction = Number(fraction);
        if (family === "power_dbh_height")
          parameters.height_exponent = Number(heightExponent);
        if (sd.trim() !== "") parameters.relative_sd = Number(sd);
      }
      const applicability: Record<string, number> = {};
      if (minDbh !== "") applicability.min_dbh_cm = Number(minDbh);
      if (maxDbh !== "") applicability.max_dbh_cm = Number(maxDbh);
      if (minHeight !== "") applicability.min_height_m = Number(minHeight);
      if (maxHeight !== "") applicability.max_height_m = Number(maxHeight);
      await post("/carbon/models", {
        site_id: site.id,
        name,
        version,
        family,
        parameters,
        species: species
          .split(",")
          .map((value) => value.trim())
          .filter(Boolean),
        applicability,
        reference,
        is_demo: false,
      });
      onSaved();
    } catch (saveError: any) {
      setError(saveError.message || "Model gagal disimpan.");
    } finally {
      setBusy(false);
    }
  }

  const currentTemplate =
    MODEL_TEMPLATES.find((template) => template.id === templateId) ||
    MODEL_TEMPLATES[0];

  return (
    <Modal
      title="Buat metode perhitungan"
      subtitle="Pilih template rumus, lalu sesuaikan parameternya"
      wide
      onClose={onClose}
    >
      <form
        className="carbon-model-form"
        onSubmit={(event) => {
          event.preventDefault();
          save();
        }}
      >
        <div className="carbon-model-form-section">
          <span className="eyebrow">01 · PILIH STRUKTUR</span>
          <h3>Bagaimana karbon dihitung?</h3>
          <p>
            Template Nyamplung dari skripsi sudah dipilih otomatis. Template
            lain tersedia untuk metode berbeda dan perlu disesuaikan dengan
            sumber ilmiahnya.
          </p>
          <div className="carbon-template-picker">
            {MODEL_TEMPLATES.map((template) => (
              <button
                type="button"
                key={template.id}
                className={`carbon-template-choice ${
                  templateId === template.id ? "active" : ""
                }`}
                onClick={() => selectTemplate(template)}
              >
                <span className="carbon-template-choice-check">
                  {templateId === template.id ? (
                    <CheckCircle2 size={16} />
                  ) : (
                    <span />
                  )}
                </span>
                <strong>{template.title}</strong>
                <small>{template.equation}</small>
              </button>
            ))}
          </div>
          <div className="carbon-formula-preview">
            <strong>{currentTemplate.equation}</strong>
            <span>{currentTemplate.inputs}</span>
          </div>
        </div>

        <div className="carbon-model-form-section">
          <span className="eyebrow">02 · IDENTITAS MODEL</span>
          <div className="form-grid">
            <Field label="Nama model">
              <input
                required
                minLength={3}
                value={name}
                onChange={(event) => setName(event.target.value)}
                placeholder="Contoh: Persamaan AGB Nyamplung"
              />
            </Field>
            <Field label="Versi">
              <input
                required
                value={version}
                onChange={(event) => setVersion(event.target.value)}
                placeholder="1.0"
              />
            </Field>
          </div>
          <Field
            label="Spesies yang berlaku"
            hint="Pisahkan beberapa nama spesies dengan koma. Pilih hanya spesies yang didukung referensi."
          >
            <input
              required
              value={species}
              onChange={(event) => setSpecies(event.target.value)}
              placeholder={
                speciesOptions.length
                  ? speciesOptions.join(", ")
                  : "Contoh: Calophyllum inophyllum"
              }
              list="carbon-model-species"
            />
          </Field>
          <datalist id="carbon-model-species">
            {speciesOptions.map((item) => (
              <option key={item} value={item} />
            ))}
          </datalist>
        </div>

        {family !== "external" && (
          <div className="carbon-model-form-section">
            <span className="eyebrow">03 · PARAMETER PERSAMAAN</span>
            {family === "nyamplung_quadratic" ? (
              <>
                <p>
                  Nilai awal terisi dari metode yang dijelaskan dalam skripsi.
                  Peneliti dapat mengubahnya bila ada revisi sumber atau versi
                  metode yang berbeda.
                </p>
                <div className="form-grid carbon-parameter-grid">
                  <Field
                    label="Konstanta konversi keliling ke DBH"
                    hint="Dikunci sesuai skripsi: K / 3,14."
                  >
                    <input
                      type="number"
                      required
                      readOnly
                      value={circumferenceDivisor}
                      aria-readonly="true"
                    />
                  </Field>
                  <Field label="Koefisien kuadrat (a)">
                    <input
                      type="number"
                      required
                      step="any"
                      value={quadraticA}
                      onChange={(event) => setQuadraticA(event.target.value)}
                    />
                  </Field>
                  <Field label="Koefisien linear (b)">
                    <input
                      type="number"
                      required
                      step="any"
                      value={quadraticB}
                      onChange={(event) => setQuadraticB(event.target.value)}
                    />
                  </Field>
                  <Field label="Konstanta (c)">
                    <input
                      type="number"
                      required
                      step="any"
                      value={quadraticC}
                      onChange={(event) => setQuadraticC(event.target.value)}
                    />
                  </Field>
                </div>
                <div className="carbon-model-source-lock">
                  <CheckCircle2 size={16} />
                  <span>
                    Nilai awal skripsi: K/3,14; a = 0,4172; b = −1,3433; c =
                    2,3498. Tinggi pohon tidak digunakan dalam persamaan ini.
                  </span>
                </div>
              </>
            ) : (
              <>
                <p>
                  Isi sesuai angka pada publikasi atau metode yang digunakan.
                  Jangan gunakan koefisien perkiraan.
                </p>
                <div className="form-grid carbon-parameter-grid">
                  <Field label="Koefisien (a)">
                    <input
                      type="number"
                      required
                      step="any"
                      value={coefficient}
                      onChange={(event) => setCoefficient(event.target.value)}
                      placeholder="Ambil dari referensi"
                    />
                  </Field>
                  <Field label="Eksponen DBH (b)">
                    <input
                      type="number"
                      required
                      step="any"
                      value={dbhExponent}
                      onChange={(event) => setDbhExponent(event.target.value)}
                      placeholder="Ambil dari referensi"
                    />
                  </Field>
                  {family === "power_dbh_height" && (
                    <Field label="Eksponen tinggi (c)">
                      <input
                        type="number"
                        required
                        step="any"
                        value={heightExponent}
                        onChange={(event) =>
                          setHeightExponent(event.target.value)
                        }
                        placeholder="Ambil dari referensi"
                      />
                    </Field>
                  )}
                  <Field label="Fraksi karbon">
                    <input
                      type="number"
                      required
                      min="0.0001"
                      max="1"
                      step="any"
                      value={fraction}
                      onChange={(event) => setFraction(event.target.value)}
                      placeholder="Proporsi 0–1 dari referensi"
                    />
                  </Field>
                  <Field
                    label="SD relatif (opsional)"
                    hint="Isi bila ketidakpastian relatif tersedia dalam metode."
                  >
                    <input
                      type="number"
                      min="0"
                      step="any"
                      value={sd}
                      onChange={(event) => setSd(event.target.value)}
                      placeholder="Opsional"
                    />
                  </Field>
                </div>
              </>
            )}
            <div className="carbon-applicability">
              <strong>Batas penggunaan (opsional)</strong>
              <div className="form-grid">
                <Field label="DBH minimum (cm)">
                  <input
                    type="number"
                    min="0"
                    step="any"
                    value={minDbh}
                    onChange={(event) => setMinDbh(event.target.value)}
                  />
                </Field>
                <Field label="DBH maksimum (cm)">
                  <input
                    type="number"
                    min="0"
                    step="any"
                    value={maxDbh}
                    onChange={(event) => setMaxDbh(event.target.value)}
                  />
                </Field>
                {family === "power_dbh_height" && (
                  <>
                    <Field label="Tinggi minimum (m)">
                      <input
                        type="number"
                        min="0"
                        step="any"
                        value={minHeight}
                        onChange={(event) => setMinHeight(event.target.value)}
                      />
                    </Field>
                    <Field label="Tinggi maksimum (m)">
                      <input
                        type="number"
                        min="0"
                        step="any"
                        value={maxHeight}
                        onChange={(event) => setMaxHeight(event.target.value)}
                      />
                    </Field>
                  </>
                )}
              </div>
            </div>
          </div>
        )}

        <div className="carbon-model-form-section">
          <span className="eyebrow">
            {family === "external" ? "03" : "04"} · SUMBER METODE
          </span>
          <Field
            label="Referensi ilmiah dan metode"
            hint="Referensi Hasnah dkk. (2025) telah diisikan otomatis untuk template Nyamplung."
          >
            <textarea
              required
              minLength={10}
              rows={4}
              value={reference}
              onChange={(event) => setReference(event.target.value)}
              placeholder="Penulis, tahun, judul publikasi, DOI/URL, dan catatan penerapan model…"
            />
          </Field>
        </div>

        <div className="carbon-science-note">
          <Info size={17} />
          <div>
            <strong>Model baru akan berstatus draf</strong>
            <p>
              Peneliti atau administrator harus meninjau dan menyetujui model
              sebelum digunakan. Template Nyamplung menggunakan angka dari
              skripsi Anda; hasil persamaan diterapkan per batang, dijumlahkan
              per pohon unik, lalu per plot. Persetujuan metode mencatat
              penerimaan konfigurasi, bukan validasi biologis independen.
            </p>
          </div>
        </div>
        <ErrorNote message={error} />
        <div className="modal-actions">
          <button type="button" className="button secondary" onClick={onClose}>
            Batal
          </button>
          <button className="button primary" disabled={busy}>
            {busy ? "Menyimpan…" : "Simpan model draf"}
          </button>
        </div>
      </form>
    </Modal>
  );
}
