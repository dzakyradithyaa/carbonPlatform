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
  FileSpreadsheet,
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
  Trash2,
  Trees,
  TrendingUp,
  TriangleAlert,
  Upload,
  X,
} from "lucide-react";
import type { Site, Survey, Tree, User } from "../types";
import { conditionLabels, formatDate, formatNumber } from "../types";
import { api, post, query } from "../api";
import { EstimateImportModal, ConditioningModal } from "./ScientificInputs";
import DataImportModal from "./DataImportModal";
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
    tag: "Metode utama",
  },
  {
    id: "dbh-height",
    title: "Kustom: DBH + tinggi",
    family: "power_dbh_height",
    equation: "Biomassa = a × DBHᵇ × Tinggiᶜ",
    inputs: "DBH (cm), tinggi (m), fraksi karbon",
    description:
      "Bentuk persamaan tambahan di luar metode utama. Gunakan hanya bila ada publikasi yang mendukung koefisien dan satuannya.",
    tag: "Kustom",
  },
  {
    id: "dbh-only",
    title: "Kustom: DBH saja",
    family: "power_dbh",
    equation: "Biomassa = a × DBHᵇ",
    inputs: "DBH (cm), fraksi karbon",
    description:
      "Bentuk persamaan tambahan di luar metode utama. Gunakan hanya bila ada publikasi yang mendukung koefisien dan satuannya.",
    tag: "Kustom",
  },
  {
    id: "external",
    title: "Impor hasil eksternal",
    family: "external",
    equation: "Hasil karbon dihitung di luar PRIME SteP",
    inputs: "Nilai karbon, sumber, dan bukti metode",
    description:
      "Untuk mengimpor hasil dari perangkat lunak atau penelitian lain.",
    tag: "Hasil eksternal",
  },
];

const NYAMPLUNG_DEFAULTS = {
  circumference_divisor: 3.14,
  quadratic_a: 0.4172,
  quadratic_b: -1.3433,
  quadratic_c: 2.3498,
};

const NYAMPLUNG_REFERENCE =
  "Hasnah, T. M., Hanudin, E., Leksono, B., Rahman, S. A., Purwanto, B. H., Windyarini, E., Maulana, A. M., & Baral, H. (2025). Carbon stock in Calophyllum inophyllum provenances from eight islands in Indonesia: associate soil physicochemical properties and litter fiber content. Forest Science and Technology, 21(1), 51–63. https://doi.org/10.1080/21580103.2024.2438605. Persamaan dan konstanta: D = K/3,14 dan C = 0,4172D² − 1,3433D + 2,3498.";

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
  const [importBatches, setImportBatches] = useState<any[]>([]);
  const [selectedImportId, setSelectedImportId] = useState("");
  const [inventoryImportOpen, setInventoryImportOpen] = useState(false);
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
  const [deleteTargets, setDeleteTargets] = useState<any[]>([]);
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
    if (!survey) {
      setImportBatches([]);
      setSelectedImportId("");
      return () => {
        active = false;
      };
    }
    api<any[]>(`/imports?site_id=${site.id}`)
      .then((rows) => {
        if (!active) return;
        const committed = (Array.isArray(rows) ? rows : [])
          .filter(
            (item) =>
              item.survey_id === survey.id && item.status === "committed"
          )
          .sort(
            (a, b) =>
              new Date(b.created_at || 0).getTime() -
              new Date(a.created_at || 0).getTime()
          );
        setImportBatches(committed);
        setSelectedImportId((current) =>
          committed.some((item) => item.id === current)
            ? current
            : committed[0]?.id || ""
        );
      })
      .catch(() => {
        if (active) setImportBatches([]);
      });
    return () => {
      active = false;
    };
  }, [site.id, survey?.id, refresh]);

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
  // Results are duplicates when they repeat the same tree, observation revision,
  // model and pool. Keep the best one per group (approved, current, newest).
  const duplicateEstimateIds = useMemo(() => {
    const groups = new Map<string, any[]>();
    for (const estimate of estimates) {
      const key = [
        estimate.tree_id,
        estimate.observation_id,
        estimate.observation_revision,
        estimate.model_id,
        estimate.pool,
        estimate.provenance?.historical_conditioning
          ? "conditioned"
          : "measured",
      ].join("|");
      groups.set(key, [...(groups.get(key) || []), estimate]);
    }
    const rank = (estimate: any) =>
      (estimate.status === "approved" ? 2 : 0) + (estimate.stale ? 0 : 1);
    const duplicates = new Set<string>();
    for (const group of groups.values()) {
      if (group.length < 2) continue;
      const [, ...rest] = [...group].sort(
        (a, b) =>
          rank(b) - rank(a) ||
          new Date(b.created_at || 0).getTime() -
            new Date(a.created_at || 0).getTime()
      );
      rest.forEach((estimate) => duplicates.add(estimate.id));
    }
    return duplicates;
  }, [estimates]);
  const duplicateEstimateCount = duplicateEstimateIds.size;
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

  async function deleteEstimates() {
    if (!survey || !canReview || !deleteTargets.length) return;
    setBusy(true);
    setActionError("");
    try {
      const result = await post<any>("/carbon/estimates/delete-batch", {
        site_id: site.id,
        survey_id: survey.id,
        estimate_ids: deleteTargets.map((estimate) => estimate.id),
        reason:
          reason.trim() ||
          (deleteTargets.length > 1
            ? "Menghapus hasil perhitungan karbon duplikat."
            : "Menghapus hasil perhitungan karbon."),
      });
      setModal("");
      setDeleteTargets([]);
      refreshAll();
      notify(`${result.deleted_count || 0} hasil karbon berhasil dihapus.`);
    } catch (deleteError: any) {
      setActionError(deleteError.message || "Hasil karbon gagal dihapus.");
    } finally {
      setBusy(false);
    }
  }

  const openDelete = (targets: any[]) => {
    setDeleteTargets(targets);
    open("delete-estimates");
  };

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

  // Syarat tahap 05 dan laporan satu survei (tanpa pembanding).
  const baselineDate = String(
    baselines.find((item) => item.id === baselineId)?.snapshot?.survey
      ?.acquired_at || ""
  ).slice(0, 10);
  const surveyDate = String(survey?.acquired_at || "").slice(0, 10);
  const comparisonChecks = [
    {
      ok: Boolean(baselineId),
      text: "Baseline sudah dibuat dari survei pertama (periode awal) dan dipilih.",
    },
    {
      ok: Boolean(baselineDate && surveyDate && surveyDate > baselineDate),
      text: `Survei pembanding bertanggal setelah baseline (baseline: ${
        baselineDate || "belum ada"
      }, terpilih: ${surveyDate || "belum diisi"}).`,
    },
    {
      ok: approvedEstimateCount > 0,
      text: "Survei pembanding punya hasil karbon yang sudah disetujui.",
    },
    {
      ok: Boolean(comparison?.summary?.eligible_trees),
      text: "Ada pohon dengan ID yang sama dan metode yang sama di kedua periode.",
    },
  ];

  // Ringkasan alasan khusus pohon yang ada di baseline (bukan pohon tambahan).
  const baselineReasonCounts = new Map<string, number>();
  for (const item of comparison?.excluded || []) {
    if (!item.baseline_estimate_id) continue;
    for (const why of item.reasons || [])
      baselineReasonCounts.set(why, (baselineReasonCounts.get(why) || 0) + 1);
  }

  const downloadSurveyReport = () => {
    const latest = new Map<string, any>();
    for (const item of [...estimates].sort((a, b) =>
      String(a.created_at).localeCompare(String(b.created_at))
    )) {
      if (item.status !== "approved" || item.stale || item.carbon_kg == null)
        continue;
      if (useSelection && !selectedTreeIds?.includes(item.tree_id)) continue;
      latest.set(`${item.tree_id}|${item.model_id}|${item.pool}`, item);
    }
    const rows = [...latest.values()];
    if (!rows.length) {
      setError("Belum ada hasil karbon yang disetujui untuk diunduh.");
      return;
    }
    const treeById = new Map(trees.map((tree) => [tree.id, tree]));
    const cell = (value: unknown) => {
      let text = String(value ?? "");
      if (/^[=+@]/.test(text)) text = `'${text}`;
      return `"${text.replace(/"/g, '""')}"`;
    };
    const header = [
      "survei",
      "tanggal_survei",
      "tree_id",
      "plot",
      "spesies",
      "longitude",
      "latitude",
      "dbh_cm",
      "karbon_kg_c",
      "model_id",
      "pool",
    ];
    const lines = rows.map((item) => {
      const tree: any = treeById.get(item.tree_id);
      return [
        survey?.name,
        surveyDate,
        tree?.tag || item.tree_id,
        tree?.plot,
        tree?.species,
        tree?.longitude,
        tree?.latitude,
        tree?.observation?.dbh_cm,
        item.carbon_kg,
        item.model_id,
        item.pool,
      ]
        .map(cell)
        .join(",");
    });
    const url = URL.createObjectURL(
      new Blob(["\ufeff" + [header.join(","), ...lines].join("\n")], {
        type: "text/csv;charset=utf-8",
      })
    );
    const link = document.createElement("a");
    link.href = url;
    link.download = `laporan-karbon-${surveyDate || "survei"}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  };

  // Stepper utama dibuat tetap terlihat agar pengguna selalu tahu posisi
  // prosesnya, termasuk ketika berpindah ke tab detail.
  const journeySteps: {
    id: Tab;
    number: string;
    title: string;
    detail: string;
    state: "done" | "current" | "waiting";
    available: boolean;
  }[] = [
    {
      id: "workflow",
      number: "01",
      title: "Siapkan data",
      detail: trees.length
        ? `${trees.length} catatan inventaris`
        : "Belum ada inventaris",
      state: trees.length ? "done" : "current",
      available: true,
    },
    {
      id: "measurements",
      number: "02",
      title: "Validasi pengukuran",
      detail: `${approvedObservations.length}/${observations.length} disetujui`,
      state:
        approvedObservations.length === observations.length &&
        observations.length > 0
          ? "done"
          : tab === "measurements" || approvedObservations.length === 0
          ? "current"
          : "waiting",
      available: true,
    },
    {
      id: "models",
      number: "03",
      title: "Tentukan metode",
      detail: automaticModels.length
        ? `${automaticModels.length} metode siap`
        : "Menunggu metode disetujui",
      state: automaticModels.length
        ? "done"
        : tab === "models" ||
          (observations.length > 0 &&
            approvedObservations.length === observations.length)
        ? "current"
        : "waiting",
      available: canReview,
    },
    {
      id: "estimates",
      number: "04",
      title: "Hitung & tinjau",
      detail: approvedEstimateCount
        ? `${approvedEstimateCount} hasil disetujui`
        : currentEstimateCount
        ? `${draftEstimateCount} hasil menunggu tinjauan`
        : "Belum dihitung",
      state: approvedEstimateCount
        ? "done"
        : tab === "estimates" ||
          (approvedObservations.length > 0 &&
            automaticModels.length > 0 &&
            !currentEstimateCount)
        ? "current"
        : "waiting",
      available: true,
    },
    {
      id: "comparison",
      number: "05",
      title: "Bandingkan & laporkan",
      detail: comparison
        ? "Perbandingan tersedia"
        : "Tahap lanjutan / opsional",
      state: comparison ? "done" : tab === "comparison" ? "current" : "waiting",
      available: true,
    },
  ];

  return (
    <div className="page-content carbon-page">
      <style>{`
        .carbon-page {
          --carbon-primary:#1e5631;
          --carbon-primary-hover:#164225;
          --carbon-primary-soft:#eaf2ec;
          --carbon-secondary:#49677f;
          --carbon-secondary-soft:#edf2f6;
          --carbon-tertiary:#7962a4;
          --carbon-tertiary-soft:#f2eff7;
          --carbon-accent:#a87524;
          --carbon-accent-soft:#fbf4e8;
          --carbon-ink:#20252b;
          --carbon-muted:#69737d;
          --carbon-subtle:#8a939c;
          --carbon-line:#e3e7ea;
          --carbon-panel:#fff;
          --carbon-canvas:#f6f7f8;
          color:var(--carbon-ink);
          font-family:"Ubuntu","Segoe UI",system-ui,sans-serif;
          width:100%; min-width:0;
        }
        .carbon-page *, .carbon-page *::before, .carbon-page *::after { box-sizing:border-box; }
        .carbon-page .carbon-page-intro {
          display:flex; align-items:center; justify-content:space-between; gap:24px;
          margin:0 0 20px; padding:22px 24px; background:#fff;
          border:1px solid var(--carbon-line); border-radius:12px;
          box-shadow:0 2px 8px rgba(20,32,25,.025);
        }
        .carbon-page .carbon-page-intro > div:first-child { min-width:0; }
        .carbon-page .carbon-page-intro .eyebrow { display:inline-flex; margin-bottom:8px; color:var(--carbon-primary); font-size:10px; font-weight:750; letter-spacing:.1em; }
        .carbon-page .carbon-page-intro h1 { margin:0; color:var(--carbon-ink); font-size:clamp(23px,2.5vw,30px); font-weight:700; letter-spacing:-.035em; line-height:1.2; }
        .carbon-page .carbon-page-intro p { margin:8px 0 0; max-width:680px; color:var(--carbon-muted); font-size:13px; line-height:1.65; }
        .carbon-page .carbon-survey-context { flex:0 1 270px; min-width:190px; padding:12px 14px; border:1px solid var(--carbon-line); border-left:3px solid var(--carbon-primary); border-radius:8px; background:#fafbfa; }
        .carbon-page .carbon-survey-context > span { display:block; margin-bottom:5px; color:var(--carbon-subtle); font-size:9px; font-weight:750; letter-spacing:.09em; text-transform:uppercase; }
        .carbon-page .carbon-survey-context strong { display:block; color:var(--carbon-ink); font-size:13px; font-weight:650; line-height:1.4; overflow-wrap:anywhere; }
        .carbon-page .carbon-survey-context small { display:block; margin-top:4px; color:var(--carbon-muted); font-size:11px; }

        /* Workflow navigation */
        .carbon-page .carbon-sticky-navigation { position:sticky; top:8px; z-index:25; margin:0 0 18px; padding:15px; background:rgba(255,255,255,.97); border:1px solid var(--carbon-line); border-radius:12px; box-shadow:0 4px 16px rgba(24,32,28,.055); backdrop-filter:blur(10px); }
        .carbon-page .carbon-journey-heading { display:flex; align-items:center; justify-content:space-between; gap:14px; margin:0 0 12px; }
        .carbon-page .carbon-journey-heading > div { display:flex; flex-direction:column; gap:4px; min-width:0; }
        .carbon-page .carbon-journey-heading .eyebrow { color:var(--carbon-subtle); font-size:9px; font-weight:750; letter-spacing:.1em; }
        .carbon-page .carbon-journey-heading strong { color:var(--carbon-ink); font-size:13px; line-height:1.4; font-weight:700; }
        .carbon-page .carbon-journey-heading > div:last-child { flex-direction:row; align-items:center; justify-content:flex-end; gap:10px; flex-wrap:wrap; }
        .carbon-page .carbon-journey-context { color:var(--carbon-muted); font-size:11px; line-height:1.4; }
        .carbon-page .carbon-history-link { display:inline-flex; align-items:center; justify-content:center; gap:7px; min-height:32px; padding:6px 10px; border:1px solid var(--carbon-line); border-radius:7px; background:#fff; color:var(--carbon-secondary); font:inherit; font-size:11px; font-weight:650; cursor:pointer; transition:all .16s ease; }
        .carbon-page .carbon-history-link:hover { border-color:#c7d2dc; background:var(--carbon-secondary-soft); }
        .carbon-page .carbon-journey { display:grid; grid-template-columns:repeat(5,minmax(0,1fr)); gap:8px; }
        .carbon-page .carbon-journey-step { position:relative; display:flex; align-items:center; gap:9px; min-width:0; min-height:62px; padding:10px; border:1px solid var(--carbon-line); border-radius:9px; background:#fff; color:inherit; text-align:left; cursor:pointer; transition:border-color .16s,background .16s,box-shadow .16s; }
        .carbon-page .carbon-journey-step:hover:not(:disabled) { border-color:#b9c9be; background:#fbfcfb; }
        .carbon-page .carbon-journey-step.is-active { border-color:var(--carbon-primary); background:var(--carbon-primary-soft); box-shadow:inset 0 0 0 1px var(--carbon-primary); }
        .carbon-page .carbon-journey-step.is-done .carbon-journey-marker { border-color:#c9d9cd; background:#f0f5f1; color:var(--carbon-primary); }
        .carbon-page .carbon-journey-step.is-current .carbon-journey-marker { border-color:var(--carbon-primary); background:var(--carbon-primary); color:#fff; }
        .carbon-page .carbon-journey-step.is-waiting .carbon-journey-marker { border-color:#ead9bb; background:var(--carbon-accent-soft); color:var(--carbon-accent); }
        .carbon-page .carbon-journey-step.is-locked { opacity:.48; cursor:not-allowed; }
        .carbon-page .carbon-journey-marker { display:grid; place-items:center; flex:0 0 30px; width:30px; height:30px; border:1px solid var(--carbon-line); border-radius:8px; background:#f3f5f6; color:#69737d; font-size:10px; font-weight:750; }
        .carbon-page .carbon-journey-copy { display:flex; flex-direction:column; gap:4px; min-width:0; }
        .carbon-page .carbon-journey-copy strong { overflow:hidden; color:var(--carbon-ink); font-size:11px; font-weight:700; line-height:1.3; text-overflow:ellipsis; white-space:nowrap; }
        .carbon-page .carbon-journey-copy small { overflow:hidden; color:var(--carbon-muted); font-size:10px; line-height:1.3; text-overflow:ellipsis; white-space:nowrap; }
        .carbon-page .carbon-journey-connector { display:none; }
        .carbon-page .carbon-next-action { display:flex; align-items:flex-start; gap:11px; margin:0 0 16px; padding:12px 15px; border:1px solid #dce4eb; border-radius:9px; background:#f3f6f9; }
        .carbon-page .carbon-next-action-icon { display:grid; place-items:center; flex:0 0 30px; width:30px; height:30px; border-radius:8px; background:#e3ebf2; color:var(--carbon-secondary); }
        .carbon-page .carbon-next-action strong { display:block; margin:1px 0 4px; color:#314c63; font-size:12px; line-height:1.4; font-weight:700; }
        .carbon-page .carbon-next-action p { margin:0; max-width:900px; color:#5c6e7d; font-size:11.5px; line-height:1.6; }
        .carbon-page .carbon-selection-note { display:flex; align-items:center; gap:8px; margin:0 0 14px; padding:10px 12px; border:1px solid var(--carbon-line); border-radius:8px; background:#fff; color:var(--carbon-muted); font-size:11px; line-height:1.5; }

        /* Consistent surfaces, section headings and data cards */
        .carbon-page .surface { min-width:0; padding:20px; border:1px solid var(--carbon-line); border-radius:11px; background:var(--carbon-panel); box-shadow:0 2px 8px rgba(25,35,29,.025); }
        .carbon-page .carbon-inventory-panel { padding:22px; scroll-margin-top:155px; }
        .carbon-page .carbon-data-surface, .carbon-page .carbon-flow-surface { scroll-margin-top:155px; }
        .carbon-page .section-heading, .carbon-page .carbon-section-heading { display:flex; align-items:flex-start; justify-content:space-between; gap:18px; margin:0 0 18px; padding:0 0 15px; border-bottom:1px solid var(--carbon-line); }
        .carbon-page .section-heading > div, .carbon-page .carbon-section-heading > div { min-width:0; }
        .carbon-page .section-heading .eyebrow { color:var(--carbon-primary); font-size:9px; font-weight:750; letter-spacing:.1em; }
        .carbon-page .section-heading h2, .carbon-page .carbon-section-heading h2 { margin:5px 0 5px; color:var(--carbon-ink); font-size:18px; line-height:1.3; font-weight:700; letter-spacing:-.02em; }
        .carbon-page .section-heading p, .carbon-page .carbon-section-heading p { margin:0; color:var(--carbon-muted); font-size:12px; line-height:1.6; }
        .carbon-page .eyebrow { color:var(--carbon-subtle); font-size:9px; font-weight:750; letter-spacing:.09em; }
        .carbon-page .muted, .carbon-page .footnote { color:var(--carbon-muted); font-size:11px; line-height:1.6; }
        .carbon-page .stats-grid, .carbon-page .carbon-stats { display:grid; grid-template-columns:repeat(4,minmax(0,1fr)); gap:10px; margin:0 0 16px; }
        .carbon-page .stat-card { position:relative; min-width:0; padding:14px 15px; border:1px solid var(--carbon-line); border-radius:9px; background:#fff; }
        .carbon-page .stat-card::before { content:""; position:absolute; inset:0 auto 0 0; width:3px; border-radius:9px 0 0 9px; background:var(--carbon-primary); }
        .carbon-page .stat-card.accent::before { background:var(--carbon-tertiary); }
        .carbon-page .stat-title { color:var(--carbon-muted); font-size:10px; line-height:1.45; }
        .carbon-page .stat-card strong, .carbon-page .stat-card b { display:block; margin-top:7px; color:var(--carbon-ink); font-size:clamp(19px,2vw,25px); line-height:1.1; font-weight:750; font-variant-numeric:tabular-nums; }
        .carbon-page .carbon-review-summary { display:grid; grid-template-columns:repeat(3,minmax(0,1fr)); gap:10px; margin:0 0 16px; }
        .carbon-page .carbon-review-summary > div { display:flex; flex-direction:column; justify-content:center; gap:6px; min-width:0; min-height:78px; padding:12px 14px; border:1px solid var(--carbon-line); border-radius:9px; background:#fafbfb; }
        .carbon-page .carbon-review-summary > div:nth-child(2) { background:var(--carbon-secondary-soft); border-color:#dfe7ed; }
        .carbon-page .carbon-review-summary > div:nth-child(3) { background:var(--carbon-tertiary-soft); border-color:#e7e0ef; }
        .carbon-page .carbon-review-summary span { color:var(--carbon-muted); font-size:10px; line-height:1.4; }
        .carbon-page .carbon-review-summary strong { color:var(--carbon-ink); font-size:21px; line-height:1; font-variant-numeric:tabular-nums; }
        .carbon-page .carbon-help-note, .carbon-page .carbon-permission-note { display:flex; gap:9px; align-items:flex-start; margin:12px 0; padding:11px 13px; border:1px solid #dce4eb; border-radius:8px; background:#f4f7f9; color:#526777; font-size:11px; line-height:1.6; }
        .carbon-page .carbon-help-note svg, .carbon-page .carbon-permission-note svg { flex:none; margin-top:1px; }

        /* Inventory preparation */
        .carbon-page .carbon-inventory-heading { display:flex; align-items:flex-start; gap:13px; padding:0 0 17px; border-bottom:1px solid var(--carbon-line); }
        .carbon-page .carbon-inventory-icon { display:grid; place-items:center; flex:0 0 42px; width:42px; height:42px; border:1px solid #d4e1d7; border-radius:9px; background:var(--carbon-primary-soft); color:var(--carbon-primary); }
        .carbon-page .carbon-inventory-heading .eyebrow { color:var(--carbon-primary); }
        .carbon-page .carbon-inventory-heading h2 { margin:4px 0 5px; color:var(--carbon-ink); font-size:19px; line-height:1.3; font-weight:700; letter-spacing:-.025em; }
        .carbon-page .carbon-inventory-heading p { margin:0; max-width:650px; color:var(--carbon-muted); font-size:12px; line-height:1.6; }
        .carbon-page .carbon-inventory-summary { display:grid; grid-template-columns:repeat(3,minmax(0,1fr)); gap:10px; padding:16px 0; }
        .carbon-page .carbon-inventory-summary > div { position:relative; display:flex; flex-direction:column; justify-content:center; gap:7px; min-width:0; min-height:78px; padding:12px 14px; overflow:hidden; border:1px solid var(--carbon-line); border-radius:9px; background:#fafbfb; }
        .carbon-page .carbon-inventory-summary > div::before { content:""; position:absolute; inset:0 auto 0 0; width:3px; background:var(--carbon-primary); }
        .carbon-page .carbon-inventory-summary > div:nth-child(2)::before { background:var(--carbon-secondary); }
        .carbon-page .carbon-inventory-summary > div:nth-child(3)::before { background:var(--carbon-tertiary); }
        .carbon-page .carbon-inventory-summary span { color:var(--carbon-muted); font-size:10px; line-height:1.4; }
        .carbon-page .carbon-inventory-summary strong { color:var(--carbon-ink); font-size:23px; line-height:1; font-weight:750; font-variant-numeric:tabular-nums; }
        .carbon-page .carbon-import-list { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:9px; align-items:stretch; }
        .carbon-page .carbon-import-list-heading { grid-column:1/-1; display:flex; align-items:center; justify-content:space-between; gap:12px; margin:0 0 3px; }
        .carbon-page .carbon-import-list-heading > div { display:flex; flex-direction:column; gap:4px; min-width:0; }
        .carbon-page .carbon-import-list-heading strong { color:var(--carbon-ink); font-size:13px; line-height:1.35; }
        .carbon-page .carbon-import-list-heading span { color:var(--carbon-muted); font-size:11px; line-height:1.5; }
        .carbon-page .carbon-import-option { display:flex; align-items:center; gap:10px; width:100%; min-width:0; min-height:68px; padding:10px 11px; border:1px solid var(--carbon-line); border-radius:9px; background:#fff; color:inherit; text-align:left; cursor:pointer; transition:border-color .16s,background .16s,box-shadow .16s; }
        .carbon-page .carbon-import-option:hover { border-color:#bdcfc2; background:#fbfcfb; }
        .carbon-page .carbon-import-option.is-selected { border-color:var(--carbon-primary); background:var(--carbon-primary-soft); box-shadow:inset 0 0 0 1px var(--carbon-primary); }
        .carbon-page .carbon-import-file-icon { display:grid; place-items:center; flex:0 0 36px; width:36px; height:36px; border-radius:8px; background:var(--carbon-secondary-soft); color:var(--carbon-secondary); }
        .carbon-page .carbon-import-file-copy { display:flex; flex:1; flex-direction:column; gap:4px; min-width:0; }
        .carbon-page .carbon-import-file-copy strong { overflow:hidden; color:var(--carbon-ink); font-size:11px; line-height:1.35; font-weight:700; text-overflow:ellipsis; white-space:nowrap; }
        .carbon-page .carbon-import-file-copy small { color:var(--carbon-muted); font-size:10px; line-height:1.4; }
        .carbon-page .carbon-import-status { color:var(--carbon-primary); font-size:9px; font-weight:750; white-space:nowrap; }
        .carbon-page .carbon-import-select-mark { display:grid; place-items:center; flex:0 0 18px; color:var(--carbon-primary); }
        .carbon-page .carbon-inventory-empty { display:flex; align-items:center; flex-wrap:wrap; gap:12px; padding:16px; border:1px dashed #cbd4ce; border-radius:9px; background:#fafbfa; }
        .carbon-page .carbon-inventory-empty > svg { flex:none; color:var(--carbon-secondary); }
        .carbon-page .carbon-inventory-empty > div { flex:1 1 220px; min-width:0; }
        .carbon-page .carbon-inventory-empty strong { display:block; color:var(--carbon-ink); font-size:12px; line-height:1.45; }
        .carbon-page .carbon-inventory-empty p { margin:4px 0 0; color:var(--carbon-muted); font-size:11px; line-height:1.6; }
        .carbon-page .carbon-inventory-confirmation { display:flex; align-items:flex-start; gap:8px; grid-column:1/-1; margin-top:2px; padding:10px 12px; border:1px solid #d5e3d8; border-radius:8px; background:#f2f7f3; color:#526a58; font-size:10.5px; line-height:1.6; }
        .carbon-page .carbon-inventory-confirmation svg { flex:none; color:var(--carbon-primary); }
        .carbon-page .carbon-inventory-footer { display:flex; align-items:center; justify-content:space-between; flex-wrap:wrap; gap:12px; margin-top:16px; padding-top:15px; border-top:1px solid var(--carbon-line); }
        .carbon-page .carbon-inventory-footer > span { display:flex; align-items:center; gap:7px; color:var(--carbon-primary); font-size:11px; font-weight:650; }

        /* Model, reports, comparison and run history */
        .carbon-page .report-grid { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:12px; }
        .carbon-page .carbon-template-grid { display:grid; grid-template-columns:repeat(4,minmax(0,1fr)); gap:10px; align-items:stretch; }
        .carbon-page .carbon-template-card { min-width:0; }
        .carbon-page .report-card, .carbon-page .carbon-template-card, .carbon-page .carbon-model-row, .carbon-page .run-item { min-width:0; border:1px solid var(--carbon-line); border-radius:9px; background:#fff; }
        .carbon-page .report-card { padding:16px; }
        .carbon-page .card-top { display:flex; align-items:center; gap:10px; min-width:0; }
        .carbon-page .soft-icon, .carbon-page .carbon-model-icon { display:grid; place-items:center; flex:none; width:38px; height:38px; border-radius:9px; background:var(--carbon-primary-soft); color:var(--carbon-primary); }
        .carbon-page .carbon-template-card { padding:15px; text-align:left; cursor:pointer; transition:border-color .16s,background .16s; }
        .carbon-page .carbon-template-card:hover, .carbon-page .carbon-template-card.is-selected { border-color:var(--carbon-primary); background:#fbfdfb; }
        .carbon-page .carbon-template-equation { margin:12px 0; padding:10px; border-radius:7px; background:var(--carbon-canvas); color:#34434d; font-size:12px; line-height:1.5; overflow-wrap:anywhere; }
        .carbon-page .carbon-model-list, .carbon-page .carbon-run-list, .carbon-page .carbon-plot-review-list { display:flex; flex-direction:column; gap:9px; min-width:0; }
        .carbon-page .carbon-model-row { display:flex; align-items:flex-start; gap:12px; padding:14px; }
        .carbon-page .carbon-model-main { flex:1; min-width:0; }
        .carbon-page .carbon-model-title { display:flex; align-items:center; flex-wrap:wrap; gap:7px; color:var(--carbon-ink); font-size:13px; font-weight:700; }
        .carbon-page .carbon-model-reference { margin:7px 0 0; color:var(--carbon-muted); font-size:11px; line-height:1.6; overflow-wrap:anywhere; }
        .carbon-page .carbon-model-actions { display:flex; flex-wrap:wrap; gap:7px; }
        .carbon-page .carbon-plot-review-group { min-width:0; border:1px solid var(--carbon-line); border-radius:9px; overflow:hidden; background:#fff; }
        .carbon-page .carbon-plot-review-heading { display:flex; align-items:center; justify-content:space-between; flex-wrap:wrap; gap:10px; padding:12px 14px; background:#f8f9f9; border-bottom:1px solid var(--carbon-line); }
        .carbon-page .carbon-plot-review-heading strong { font-size:12px; }
        .carbon-page .carbon-run-list .run-item { padding:0; overflow:hidden; }
        .carbon-page .run-item summary { display:flex; align-items:center; gap:12px; padding:13px 15px; cursor:pointer; list-style:none; }
        .carbon-page .run-item summary::-webkit-details-marker { display:none; }
        .carbon-page .run-item summary > span:first-child { display:flex; align-items:center; gap:8px; flex:1; min-width:0; font-size:12px; font-weight:650; }
        .carbon-page .run-item summary small { color:var(--carbon-muted); font-size:10px; white-space:nowrap; }
        .carbon-page .run-item > p { margin:0; padding:0 15px 12px; color:var(--carbon-muted); font-size:11px; }
        .carbon-page .carbon-last-run-stats { display:flex; flex-wrap:wrap; gap:9px; padding:0 15px 13px; }
        .carbon-page .carbon-last-run-stats span { padding:7px 9px; border-radius:7px; background:var(--carbon-canvas); color:var(--carbon-muted); font-size:10px; }
        .carbon-page .carbon-diagnostics { padding:0 15px 14px; }
        .carbon-page .carbon-diagnostic-row { display:grid; grid-template-columns:minmax(100px,.35fr) 1fr; gap:10px; padding:8px 0; border-top:1px solid var(--carbon-line); font-size:10px; line-height:1.5; }
        .carbon-page .carbon-diagnostic-row span { color:var(--carbon-muted); }
        .carbon-page .carbon-unmeasured-list { display:flex; flex-direction:column; gap:7px; }
        .carbon-page .carbon-unmeasured-row { display:flex; align-items:flex-start; justify-content:space-between; gap:12px; padding:10px 12px; border:1px solid var(--carbon-line); border-radius:8px; background:#fff; }
        .carbon-page .carbon-unmeasured-row strong { font-size:11px; }
        .carbon-page .carbon-unmeasured-row span { color:var(--carbon-muted); font-size:10px; line-height:1.5; }

        /* Tables and form controls */
        .carbon-page .table-scroll { width:100%; max-width:100%; overflow-x:auto; border:1px solid var(--carbon-line); border-radius:8px; }
        .carbon-page .carbon-review-table { width:100%; min-width:760px; border-collapse:separate; border-spacing:0; background:#fff; font-size:11px; }
        .carbon-page .carbon-review-table th { padding:10px 11px; background:#f5f7f6; color:#59636c; border-bottom:1px solid var(--carbon-line); font-size:9px; font-weight:750; letter-spacing:.045em; text-align:left; white-space:nowrap; }
        .carbon-page .carbon-review-table td { padding:10px 11px; border-bottom:1px solid #edf0f1; color:var(--carbon-ink); vertical-align:middle; }
        .carbon-page .carbon-review-table tr:last-child td { border-bottom:0; }
        .carbon-page .carbon-row-actions { display:flex; align-items:center; flex-wrap:wrap; gap:5px; }
        .carbon-page .carbon-row-hint { display:block; margin-top:4px; color:var(--carbon-muted); font-size:9px; line-height:1.4; }
        .carbon-page .carbon-approved-label { display:inline-flex; align-items:center; gap:5px; padding:4px 7px; border-radius:5px; background:var(--carbon-primary-soft); color:var(--carbon-primary); font-size:9px; font-weight:700; white-space:nowrap; }
        .carbon-page .button { display:inline-flex; align-items:center; justify-content:center; gap:7px; min-height:36px; padding:8px 12px; border-radius:7px; font-family:inherit; font-size:11px; font-weight:650; line-height:1.2; transition:background .16s,border-color .16s,color .16s; }
        .carbon-page .button.primary { border:1px solid var(--carbon-primary); background:var(--carbon-primary); color:#fff; }
        .carbon-page .button.primary:hover:not(:disabled) { border-color:var(--carbon-primary-hover); background:var(--carbon-primary-hover); }
        .carbon-page .button.secondary { border:1px solid #d8dee2; background:#fff; color:#46535d; }
        .carbon-page .button.secondary:hover:not(:disabled) { border-color:#c3ccd2; background:#f6f8f8; }
        .carbon-page .button:disabled { opacity:.5; cursor:not-allowed; }
        .carbon-page .button.small { min-height:30px; padding:6px 9px; font-size:10px; }
        .carbon-page .button-group { display:flex; flex-wrap:wrap; gap:7px; }
        .carbon-page .form-grid { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:13px; }
        .carbon-page input:not([type=checkbox]), .carbon-page select, .carbon-page textarea { width:100%; max-width:100%; min-width:0; border:1px solid #d8dee2; border-radius:7px; background:#fff; color:var(--carbon-ink); font:inherit; font-size:12px; }
        .carbon-page input:not([type=checkbox]), .carbon-page select { min-height:38px; padding:8px 10px; }
        .carbon-page textarea { padding:10px; line-height:1.55; }
        .carbon-page input:focus, .carbon-page select:focus, .carbon-page textarea:focus { outline:2px solid rgba(30,86,49,.14); border-color:var(--carbon-primary); }
        .carbon-page .comparison-controls { display:grid; grid-template-columns:minmax(0,1fr) 32px minmax(0,1fr); align-items:end; gap:12px; }
        .carbon-page .comparison-controls > svg { justify-self:center; align-self:center; margin-bottom:7px; color:var(--carbon-muted); }
        .carbon-page .carbon-compare-controls > .section-heading { display:flex; align-items:center; justify-content:space-between; gap:16px; }
        .carbon-page .carbon-compare-controls > .section-heading > div:first-child { min-width:0; }
        .carbon-page .two-column { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:14px; }
        .carbon-page .stock-bars { display:flex; flex-direction:column; gap:10px; }
        .carbon-page .stock-bar-row { display:grid; grid-template-columns:minmax(100px,.35fr) 1fr auto; align-items:center; gap:10px; font-size:11px; }
        .carbon-page .stock-bar-track { height:8px; overflow:hidden; border-radius:99px; background:#edf0f1; }
        .carbon-page .stock-bar-track > span { display:block; height:100%; border-radius:inherit; background:var(--carbon-primary); }
        .carbon-page .detail-list, .carbon-page .list-row { min-width:0; }
        .carbon-page .carbon-science-note, .carbon-page .carbon-model-source-lock { display:flex; align-items:flex-start; gap:10px; margin:14px 0; padding:12px 14px; border:1px solid #e4dced; border-radius:8px; background:var(--carbon-tertiary-soft); color:#5e5273; font-size:11px; line-height:1.6; }
        .carbon-page .carbon-science-note svg, .carbon-page .carbon-model-source-lock svg { flex:none; color:var(--carbon-tertiary); }
        .carbon-page .carbon-science-note p { margin:4px 0 0; }
        .carbon-page .carbon-action-footer { display:flex; align-items:center; justify-content:space-between; flex-wrap:wrap; gap:12px; margin-top:16px; padding-top:15px; border-top:1px solid var(--carbon-line); }
        .carbon-page .carbon-loading { display:grid; place-items:center; min-height:180px; padding:30px; border:1px solid var(--carbon-line); border-radius:10px; background:#fff; }
        .carbon-page .carbon-modal-intro { display:flex; align-items:flex-start; gap:10px; margin-bottom:16px; padding:12px; border:1px solid var(--carbon-line); border-radius:8px; background:#f8f9f9; }
        .carbon-page .carbon-modal-icon { display:grid; place-items:center; flex:none; width:34px; height:34px; border-radius:8px; background:var(--carbon-primary-soft); color:var(--carbon-primary); }
        .carbon-page .carbon-modal-intro p { margin:0; color:var(--carbon-muted); font-size:11px; line-height:1.6; }
        .carbon-page .carbon-modal-checks { display:flex; flex-wrap:wrap; gap:8px; margin:12px 0; }
        .carbon-page .carbon-modal-checks span { display:inline-flex; align-items:center; gap:6px; padding:7px 9px; border:1px solid var(--carbon-line); border-radius:6px; color:var(--carbon-muted); font-size:10px; }
        .carbon-page .modal-actions { display:flex; justify-content:flex-end; flex-wrap:wrap; gap:8px; margin-top:16px; }
        .carbon-page .carbon-model-form-section { margin-bottom:18px; padding-bottom:17px; border-bottom:1px solid var(--carbon-line); }
        .carbon-page .carbon-model-form-section > p { color:var(--carbon-muted); font-size:11px; line-height:1.6; }
        .carbon-page .carbon-model-form-section .eyebrow { display:block; margin-bottom:9px; color:var(--carbon-primary); }

        @media (max-width:1100px) {
          .carbon-page .carbon-journey { grid-template-columns:repeat(3,minmax(0,1fr)); }
          .carbon-page .stats-grid, .carbon-page .carbon-stats { grid-template-columns:repeat(2,minmax(0,1fr)); }
        }
        @media (max-width:760px) {
          .carbon-page .carbon-page-intro { align-items:stretch; flex-direction:column; gap:14px; padding:18px; }
          .carbon-page .carbon-survey-context { flex:1 1 auto; width:100%; max-width:none; }
          .carbon-page .carbon-sticky-navigation { top:4px; padding:12px; }
          .carbon-page .carbon-journey { grid-template-columns:repeat(2,minmax(0,1fr)); gap:7px; }
          .carbon-page .carbon-import-list, .carbon-page .report-grid { grid-template-columns:minmax(0,1fr); }
          .carbon-page .carbon-template-grid { grid-template-columns:repeat(2,minmax(0,1fr)); gap:8px; }
          .carbon-page .carbon-inventory-panel, .carbon-page .surface { padding:16px; }
          .carbon-page .two-column, .carbon-page .comparison-controls { grid-template-columns:minmax(0,1fr); }
          .carbon-page .comparison-controls > svg { transform:rotate(90deg); justify-self:center; margin:0; }
          .carbon-page .carbon-compare-controls > .section-heading { align-items:flex-start; flex-direction:column; }
          .carbon-page .section-heading, .carbon-page .carbon-section-heading { align-items:flex-start; flex-direction:column; gap:10px; }
          .carbon-page .section-heading > button { align-self:flex-start; }
          .carbon-page .carbon-model-row { flex-wrap:wrap; }
          .carbon-page .carbon-model-actions { width:100%; padding-left:50px; }
          .carbon-page .carbon-plot-review-heading { align-items:flex-start; }
        }
        @media (max-width:520px) {
          .carbon-page .carbon-page-intro { margin-bottom:13px; padding:15px; border-radius:9px; }
          .carbon-page .carbon-page-intro h1 { font-size:23px; }
          .carbon-page .carbon-page-intro p { font-size:11px; }
          .carbon-page .carbon-journey-heading { align-items:flex-start; flex-direction:column; gap:8px; }
          .carbon-page .carbon-journey-heading > div:last-child { width:100%; justify-content:space-between; }
          .carbon-page .carbon-journey-step { min-height:57px; gap:7px; padding:8px; }
          .carbon-page .carbon-journey-marker { flex-basis:27px; width:27px; height:27px; }
          .carbon-page .carbon-journey-copy strong { font-size:10px; }
          .carbon-page .carbon-journey-copy small { font-size:9px; }
          .carbon-page .carbon-next-action { gap:8px; padding:10px; }
          .carbon-page .carbon-next-action p { font-size:10.5px; }
          .carbon-page .carbon-inventory-heading { gap:10px; }
          .carbon-page .carbon-inventory-icon { flex-basis:36px; width:36px; height:36px; }
          .carbon-page .carbon-inventory-heading h2 { font-size:17px; }
          .carbon-page .carbon-inventory-summary { grid-template-columns:repeat(3,minmax(0,1fr)); gap:6px; padding:12px 0; }
          .carbon-page .carbon-inventory-summary > div { min-height:68px; padding:9px 7px 9px 10px; gap:5px; }
          .carbon-page .carbon-inventory-summary span { font-size:9px; }
          .carbon-page .carbon-inventory-summary strong { font-size:19px; }
          .carbon-page .carbon-import-list-heading { align-items:flex-start; flex-direction:column; }
          .carbon-page .carbon-import-list-heading .button { width:100%; }
          .carbon-page .carbon-import-option { gap:8px; padding:9px; }
          .carbon-page .carbon-import-status { display:none; }
          .carbon-page .carbon-inventory-empty { align-items:flex-start; padding:12px; }
          .carbon-page .carbon-inventory-empty .button { width:100%; }
          .carbon-page .carbon-inventory-footer { align-items:stretch; flex-direction:column; }
          .carbon-page .carbon-inventory-footer .button { width:100%; }
          .carbon-page .carbon-review-summary { grid-template-columns:1fr; }
          .carbon-page .stats-grid, .carbon-page .carbon-stats { grid-template-columns:repeat(2,minmax(0,1fr)); gap:7px; }
          .carbon-page .stat-card { padding:11px; }
          .carbon-page .stat-title { font-size:9px; }
          .carbon-page .stat-card strong, .carbon-page .stat-card b { font-size:19px; }
          .carbon-page .form-grid { grid-template-columns:1fr; }
          .carbon-page .carbon-diagnostic-row { grid-template-columns:1fr; gap:3px; }
          .carbon-page .run-item summary { align-items:flex-start; flex-wrap:wrap; gap:7px; }
          .carbon-page .run-item summary > span:first-child { flex-basis:100%; }
          .carbon-page .modal-actions { flex-direction:column-reverse; }
          .carbon-page .modal-actions .button { width:100%; }
        }

        /* Visual refinement: editorial, compact and intentionally asymmetric */
        .carbon-page .carbon-survey-context { border-left:1px solid var(--carbon-line); }
        .carbon-page .stat-card::before,
        .carbon-page .carbon-inventory-summary > div::before { display:none; content:none; }
        .carbon-page .carbon-journey-step.is-active {
          border-color:#263d30; background:#263d30; box-shadow:0 5px 14px rgba(27,48,36,.13); color:#fff;
        }
        .carbon-page .carbon-journey-step.is-active .carbon-journey-copy strong,
        .carbon-page .carbon-journey-step.is-active .carbon-journey-copy small { color:#fff; }
        .carbon-page .carbon-journey-step.is-active .carbon-journey-marker { border-color:rgba(255,255,255,.35); background:#fff; color:#263d30; }
        .carbon-page .carbon-import-option.is-selected {
          border-color:#52675a; background:#f5f6f4; box-shadow:none;
        }
        .carbon-page .carbon-import-option.is-selected .carbon-import-file-icon { background:#e6eae6; color:#334b3a; }
        .carbon-page .carbon-template-card.is-selected { border-color:#52675a; background:#f4f5f3; box-shadow:none; }
        .carbon-page .carbon-template-card.is-selected strong { color:#263d30; }
        .carbon-page .carbon-page-intro { padding:18px 22px; border-radius:15px 5px 15px 5px; }
        .carbon-page .carbon-page-intro h1 { font-size:clamp(27px,3vw,36px); letter-spacing:-.045em; }
        .carbon-page .carbon-page-intro p { font-size:14px; }
        .carbon-page .carbon-sticky-navigation { padding:12px; border-radius:6px 14px 6px 14px; }
        .carbon-page .carbon-journey { gap:6px; }
        .carbon-page .carbon-journey-step { min-height:54px; padding:8px 10px; border-radius:7px 12px 7px 12px; }
        .carbon-page .carbon-journey-copy strong { font-size:12px; }
        .carbon-page .carbon-journey-copy small { font-size:11px; }
        .carbon-page .carbon-next-action { margin-bottom:12px; padding:10px 13px; border-radius:5px 12px 5px 12px; }
        .carbon-page .surface { padding:17px; border-radius:7px 15px 7px 15px; box-shadow:0 3px 12px rgba(25,35,29,.035); }
        .carbon-page .carbon-inventory-panel { padding:18px; }
        .carbon-page .section-heading, .carbon-page .carbon-section-heading { margin-bottom:14px; padding-bottom:11px; }
        .carbon-page .section-heading h2, .carbon-page .carbon-section-heading h2 { font-size:21px; }
        .carbon-page .section-heading p, .carbon-page .carbon-section-heading p { font-size:13px; }
        .carbon-page .eyebrow, .carbon-page .section-heading .eyebrow { font-size:10px; }
        .carbon-page .stats-grid, .carbon-page .carbon-stats { gap:8px; margin-bottom:12px; }
        .carbon-page .stat-card { padding:12px 14px; border-radius:5px 13px 5px 13px; }
        .carbon-page .stat-card:nth-child(2n) { border-radius:13px 5px 13px 5px; }
        .carbon-page .stat-title { font-size:12px; }
        .carbon-page .stat-card strong, .carbon-page .stat-card b { margin-top:5px; font-size:clamp(22px,2.2vw,28px); }
        .carbon-page .carbon-review-summary { gap:8px; margin-bottom:12px; }
        .carbon-page .carbon-review-summary > div { min-height:68px; padding:10px 13px; border-radius:5px 13px 5px 13px; }
        .carbon-page .carbon-review-summary > div:nth-child(2) { background:#f3f5f6; border-color:var(--carbon-line); }
        .carbon-page .carbon-review-summary > div:nth-child(3) { background:#f6f4f8; border-color:var(--carbon-line); }
        .carbon-page .carbon-review-summary span { font-size:11px; }
        .carbon-page .carbon-review-summary strong { font-size:24px; }
        .carbon-page .carbon-inventory-heading { gap:11px; padding-bottom:12px; }
        .carbon-page .carbon-inventory-heading h2 { font-size:21px; }
        .carbon-page .carbon-inventory-heading p { font-size:13px; }
        .carbon-page .carbon-inventory-summary { gap:8px; padding:12px 0; }
        .carbon-page .carbon-inventory-summary > div { min-height:68px; padding:10px 13px; border-radius:5px 13px 5px 13px; }
        .carbon-page .carbon-inventory-summary > div:nth-child(2) { border-radius:13px 5px 13px 5px; background:#f1f4f5; }
        .carbon-page .carbon-inventory-summary > div:nth-child(3) { background:#f5f2f8; }
        .carbon-page .carbon-inventory-summary span { font-size:11px; }
        .carbon-page .carbon-inventory-summary strong { font-size:25px; }
        .carbon-page .carbon-import-list { gap:7px; }
        .carbon-page .carbon-import-list-heading strong { font-size:15px; }
        .carbon-page .carbon-import-list-heading span { font-size:12px; }
        .carbon-page .carbon-import-option { min-height:60px; padding:8px 10px; border-radius:6px 12px 6px 12px; }
        .carbon-page .carbon-import-file-copy strong { font-size:12px; }
        .carbon-page .carbon-import-file-copy small { font-size:11px; }
        .carbon-page .report-grid, .carbon-page .carbon-template-grid { gap:9px; }
        .carbon-page .report-card, .carbon-page .carbon-template-card { border-radius:6px 14px 6px 14px; }
        .carbon-page .report-card:nth-child(3n+2), .carbon-page .carbon-template-card:nth-child(3n+2) { border-radius:14px 6px 14px 6px; }
        .carbon-page .carbon-template-card { padding:13px; }
        .carbon-page .carbon-template-card h3 { font-size:15px; line-height:1.3; }
        .carbon-page .carbon-template-card p { font-size:12px; line-height:1.5; }
        .carbon-page .carbon-template-card small { font-size:10px; line-height:1.45; }
        .carbon-page .carbon-template-equation { font-size:11px; padding:8px; }
        .carbon-page .carbon-model-row { padding:11px 13px; border-radius:6px 13px 6px 13px; }
        .carbon-page .carbon-model-title { font-size:14px; }
        .carbon-page .carbon-model-reference { font-size:12px; }
        .carbon-page .carbon-plot-review-group { border-radius:6px 13px 6px 13px; }
        .carbon-page .carbon-plot-review-heading { padding:10px 13px; }
        .carbon-page .muted, .carbon-page .footnote { font-size:12px; }
        .carbon-page .button { min-height:35px; padding:7px 11px; font-size:12px; }
        .carbon-page .button.small { min-height:29px; font-size:11px; }
        .carbon-page input:not([type=checkbox]), .carbon-page select, .carbon-page textarea { font-size:13px; }
        .carbon-page .carbon-science-note, .carbon-page .carbon-model-source-lock { padding:10px 12px; font-size:12px; }
        .carbon-page .carbon-modal-intro p, .carbon-page .carbon-model-form-section > p { font-size:12px; }
        @media (min-width:1101px) {
          .carbon-page .carbon-inventory-summary { grid-template-columns:1.15fr .9fr 1fr; }
          .carbon-page .report-grid { grid-template-columns:1.12fr .88fr; }
          .carbon-page .report-card:first-child { grid-row:span 2; }
        }
        @media (max-width:760px) {
          .carbon-page .section-heading h2, .carbon-page .carbon-section-heading h2 { font-size:19px; }
          .carbon-page .carbon-journey-copy strong { font-size:11px; }
          .carbon-page .carbon-journey-copy small { font-size:10px; }
          .carbon-page .carbon-inventory-panel, .carbon-page .surface { padding:14px; }
        }
        @media (max-width:520px) {
          .carbon-page .carbon-page-intro h1 { font-size:25px; }
          .carbon-page .carbon-page-intro p { font-size:12px; }
          .carbon-page .carbon-journey-step.is-active { box-shadow:0 3px 9px rgba(27,48,36,.12); }
          .carbon-page .stat-title, .carbon-page .carbon-inventory-summary span { font-size:10px; }
          .carbon-page .carbon-inventory-summary strong { font-size:21px; }
          .carbon-page .carbon-review-summary span { font-size:11px; }
        }

        /* Hover workflow dibuat stabil: tidak mengubah warna atau kontras teks. */
        .carbon-page .carbon-journey-step:hover:not(:disabled) {
          border-color:var(--carbon-line);
          background:#fff;
          color:var(--carbon-ink);
          box-shadow:none;
        }
        .carbon-page .carbon-journey-step.is-active:hover:not(:disabled) {
          border-color:#263d30;
          background:#263d30;
          color:#fff;
          box-shadow:0 5px 14px rgba(27,48,36,.13);
        }
        .carbon-page .carbon-journey-step.is-active:hover .carbon-journey-copy strong,
        .carbon-page .carbon-journey-step.is-active:hover .carbon-journey-copy small { color:#fff; }
        .carbon-page .carbon-journey-step.is-active:hover .carbon-journey-marker {
          border-color:rgba(255,255,255,.35); background:#fff; color:#263d30;
        }

        /* Editorial nature visual: foto menjadi aksen, bukan mengganggu konten. */
        .carbon-page .carbon-page-intro {
          position:relative;
          isolation:isolate;
          overflow:hidden;
          background:#fff;
        }
        .carbon-page .carbon-page-intro::after {
          content:"";
          position:absolute;
          z-index:-1;
          top:0; right:0; bottom:0;
          width:min(42%,520px);
          background-image:
            linear-gradient(90deg,#fff 0%,rgba(255,255,255,.82) 20%,rgba(255,255,255,.12) 100%),
            linear-gradient(0deg,rgba(255,255,255,.12),rgba(255,255,255,.12)),
            url("https://images.unsplash.com/photo-1441974231531-c6227db76b6e?auto=format&fit=crop&w=1100&q=85");
          background-size:cover;
          background-position:center 48%;
          opacity:.72;
          pointer-events:none;
        }
        .carbon-page .carbon-page-intro > * { position:relative; z-index:1; }
        @media (max-width:760px) {
          .carbon-page .carbon-page-intro::after {
            width:48%; opacity:.34;
            background-image:linear-gradient(90deg,#fff 0%,rgba(255,255,255,.55) 48%,rgba(255,255,255,.16) 100%),url("https://images.unsplash.com/photo-1441974231531-c6227db76b6e?auto=format&fit=crop&w=800&q=80");
          }
        }
        @media (max-width:520px) {
          .carbon-page .carbon-page-intro::after { width:55%; opacity:.22; }
        }
      `}</style>
      <header className="page-intro carbon-page-intro">
        <div>
          <span className="eyebrow">PENGOLAHAN DATA KARBON</span>
          <h1>{reportsOnly ? "Laporan kawasan" : "Analisis karbon"}</h1>
          <p>
            {reportsOnly
              ? "Laporan menyimpan hasil, metode, dan sumber data sebagai snapshot yang dapat ditelusuri."
              : "Ikuti tahapan yang tersedia. Kelola inventaris, validasi pengukuran, lalu jalankan perhitungan karbon."}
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
          <div className="carbon-sticky-navigation">
            <div className="carbon-journey-heading">
              <div>
                <span className="eyebrow">ALUR PENGERJAAN</span>
                <strong>Tahapan pengolahan data karbon</strong>
              </div>
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 10,
                  flexWrap: "wrap",
                  justifyContent: "flex-end",
                }}
              >
                <span className="carbon-journey-context">
                  Survei: {survey?.name || "Belum dipilih"}
                </span>
                {canReview && (
                  <button
                    type="button"
                    className="carbon-history-link"
                    onClick={() => setTab("runs")}
                  >
                    <History size={13} /> Riwayat proses
                  </button>
                )}
              </div>
            </div>
            <nav
              className="carbon-journey"
              aria-label="Tahapan analisis karbon"
            >
              {journeySteps.map((step, index) => (
                <button
                  key={`${step.number}-${step.title}`}
                  type="button"
                  className={`carbon-journey-step is-${step.state} ${
                    tab === step.id ? "is-active" : ""
                  } ${!step.available ? "is-locked" : ""}`}
                  onClick={() => step.available && setTab(step.id)}
                  disabled={!step.available}
                  aria-current={tab === step.id ? "step" : undefined}
                  title={
                    !step.available
                      ? "Tahap ini dikelola oleh peneliti atau administrator"
                      : `Buka tahap ${step.number}: ${step.title}`
                  }
                >
                  <span className="carbon-journey-marker">
                    {step.state === "done" ? <Check size={14} /> : step.number}
                  </span>
                  <span className="carbon-journey-copy">
                    <strong>{step.title}</strong>
                    <small>{step.detail}</small>
                  </span>
                  {index < journeySteps.length - 1 && (
                    <span
                      className="carbon-journey-connector"
                      aria-hidden="true"
                    />
                  )}
                </button>
              ))}
            </nav>
          </div>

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
            <section className="surface carbon-inventory-panel">
              <div className="carbon-inventory-heading">
                <div className="carbon-inventory-icon">
                  <Trees size={20} />
                </div>
                <div>
                  <span className="eyebrow">TAHAP 01 · INVENTARIS</span>
                  <h2>Siapkan data inventaris</h2>
                  <p>
                    Gunakan inventaris yang sudah tersimpan atau unggah berkas
                    baru untuk memulai.
                  </p>
                </div>
              </div>

              <div className="carbon-inventory-summary">
                <div>
                  <span>Data pohon pada survei</span>
                  <strong>{trees.length.toLocaleString("id-ID")}</strong>
                </div>
                <div>
                  <span>Impor tersimpan</span>
                  <strong>
                    {importBatches.length.toLocaleString("id-ID")}
                  </strong>
                </div>
                <div>
                  <span>Pengukuran tercatat</span>
                  <strong>{observations.length.toLocaleString("id-ID")}</strong>
                </div>
              </div>

              {!survey ? (
                <div className="carbon-inventory-empty">
                  <Info size={18} />
                  <div>
                    <strong>Survei belum dipilih</strong>
                    <p>
                      Pilih survei aktif untuk melihat inventaris dan riwayat
                      impornya.
                    </p>
                  </div>
                </div>
              ) : importBatches.length > 0 ? (
                <div className="carbon-import-list">
                  <div className="carbon-import-list-heading">
                    <div>
                      <strong>Berkas inventaris tersedia</strong>
                      <span>Berkas yang pernah diimpor pada survei ini.</span>
                    </div>
                    {canEdit && (
                      <button
                        className="button secondary small"
                        onClick={() => setInventoryImportOpen(true)}
                      >
                        <Upload size={14} /> Unggah berkas
                      </button>
                    )}
                  </div>
                  {importBatches.map((batch) => {
                    const active = selectedImportId === batch.id;
                    return (
                      <button
                        type="button"
                        key={batch.id}
                        className={`carbon-import-option ${
                          active ? "is-selected" : ""
                        }`}
                        onClick={() => setSelectedImportId(batch.id)}
                        aria-pressed={active}
                      >
                        <span className="carbon-import-file-icon">
                          <FileSpreadsheet size={18} />
                        </span>
                        <span className="carbon-import-file-copy">
                          <strong>
                            {batch.filename || "Berkas tanpa nama"}
                          </strong>
                          <small>
                            {formatDate(batch.created_at)} ·{" "}
                            {batch.valid_rows ?? 0} baris valid
                          </small>
                        </span>
                        <span className="carbon-import-status">Tersimpan</span>
                        <span className="carbon-import-select-mark">
                          {active ? <CheckCircle2 size={18} /> : null}
                        </span>
                      </button>
                    );
                  })}
                  <div className="carbon-inventory-confirmation">
                    <CheckCircle2 size={17} />
                    <span>
                      {trees.length} catatan inventaris dari survei aktif sudah
                      tersedia untuk tahap validasi. Memilih berkas di atas
                      hanya menetapkan sumber impor yang ditampilkan; data pohon
                      yang dianalisis tetap mengikuti survei aktif.
                    </span>
                  </div>
                </div>
              ) : (
                <div className="carbon-inventory-empty">
                  <FileSpreadsheet size={22} />
                  <div>
                    <strong>
                      {trees.length > 0
                        ? "Inventaris sudah tersedia, tetapi riwayat berkas impor tidak ditemukan"
                        : "Belum ada berkas CSV/Excel tersimpan untuk survei ini"}
                    </strong>
                    <p>
                      {trees.length > 0
                        ? `${trees.length} catatan pohon sudah terhubung ke survei aktif. Anda tetap dapat melanjutkan validasi atau mengunggah berkas baru jika diperlukan.`
                        : "Unggah inventaris pohon melalui formulir impor yang sama dengan halaman Data. Sistem akan memvalidasi berkas sebelum menyimpan data ke peta."}
                    </p>
                  </div>
                  {canEdit && (
                    <button
                      className="button secondary small"
                      onClick={() => setInventoryImportOpen(true)}
                    >
                      <Upload size={14} /> Unggah berkas
                    </button>
                  )}
                </div>
              )}

              {trees.length > 0 && (
                <div className="carbon-inventory-footer">
                  <span>
                    <CheckCircle2 size={16} /> Data inventaris tersedia
                  </span>
                  <button
                    className="button primary"
                    onClick={() => setTab("measurements")}
                  >
                    Lanjutkan <ArrowRight size={15} />
                  </button>
                </div>
              )}
            </section>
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
                      disabled={!duplicateEstimateCount || busy}
                      title="Hapus hasil yang mengulang pohon, pengukuran, dan model yang sama"
                      onClick={() =>
                        openDelete(
                          estimates.filter((estimate) =>
                            duplicateEstimateIds.has(estimate.id)
                          )
                        )
                      }
                    >
                      <Trash2 size={14} />
                      Hapus duplikat ({duplicateEstimateCount})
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
                            {duplicateEstimateIds.has(estimate.id) && (
                              <span className="carbon-duplicate-tag">
                                Duplikat
                              </span>
                            )}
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
                              {canReview && survey && (
                                <button
                                  className="text-button muted carbon-delete-button"
                                  title="Hapus hasil ini"
                                  onClick={() => openDelete([estimate])}
                                >
                                  <Trash2 size={13} />
                                  Hapus
                                </button>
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
              {!comparison?.summary?.eligible_trees && (
                <section className="surface carbon-compare-controls">
                  <div className="section-heading">
                    <div>
                      <h2>Mengapa perbandingan belum bisa?</h2>
                      <p>
                        Data satu kali pengambilan belum bisa dibandingkan.
                        Laporan survei ini tetap bisa diunduh.
                      </p>
                    </div>
                    <div className="button-group">
                      <button
                        type="button"
                        className="button primary small"
                        disabled={!approvedEstimateCount}
                        onClick={downloadSurveyReport}
                      >
                        <Download size={14} />
                        Unduh laporan survei ini (CSV)
                      </button>
                    </div>
                  </div>
                  <ul style={{ listStyle: "none", padding: 0, margin: 0 }}>
                    {comparisonChecks.map((check) => (
                      <li
                        key={check.text}
                        style={{ display: "flex", gap: 8, padding: "6px 0" }}
                      >
                        {check.ok ? <Check size={16} /> : <X size={16} />}
                        <span>{check.text}</span>
                      </li>
                    ))}
                  </ul>
                  {baselineReasonCounts.size > 0 && (
                    <div role="status" style={{ marginTop: 12 }}>
                      <strong>Alasan pada pohon baseline:</strong>
                      {[...baselineReasonCounts].map(([why, count]) => (
                        <p key={why}>
                          {count} pohon: {why}
                        </p>
                      ))}
                    </div>
                  )}
                </section>
              )}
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

      {modal === "delete-estimates" && (
        <Modal
          title={
            deleteTargets.length > 1
              ? "Hapus hasil karbon duplikat"
              : "Hapus hasil karbon"
          }
          subtitle={survey?.name}
          onClose={() => setModal("")}
        >
          <div className="carbon-modal-intro">
            <div className="carbon-modal-icon carbon-modal-icon-danger">
              <Trash2 size={18} />
            </div>
            <p>
              Anda akan menghapus{" "}
              <strong>{deleteTargets.length} hasil karbon</strong>
              {deleteTargets.length > 1
                ? " yang mengulang pohon, pengukuran, dan model yang sama. Satu hasil terbaik per pohon tetap disimpan."
                : ` untuk pohon ${deleteTargets[0]?.tree_tag || ""}.`}{" "}
              Tindakan ini tidak dapat dibatalkan, tetapi isi hasil tetap
              tercatat di log audit. Hasil yang dipakai baseline tidak dapat
              dihapus.
            </p>
          </div>
          {deleteTargets.some((estimate) => estimate.status === "approved") && (
            <p className="carbon-row-hint">
              {
                deleteTargets.filter(
                  (estimate) => estimate.status === "approved"
                ).length
              }{" "}
              hasil yang akan dihapus sudah berstatus disetujui.
            </p>
          )}
          <Field label="Alasan (opsional)">
            <input
              value={reason}
              onChange={(event) => setReason(event.target.value)}
              placeholder="Mis. analisis dijalankan dua kali"
            />
          </Field>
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
              className="button primary carbon-danger-button"
              disabled={busy || !deleteTargets.length}
              onClick={deleteEstimates}
            >
              {busy ? "Menghapus…" : `Hapus ${deleteTargets.length} hasil`}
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

      {inventoryImportOpen && survey && (
        <DataImportModal
          site={site}
          survey={survey}
          onClose={() => setInventoryImportOpen(false)}
          onSaved={(message) => {
            setInventoryImportOpen(false);
            refreshAll();
            notify(message || "Inventaris berhasil disimpan.");
          }}
        />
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
            Template Nyamplung sudah dipilih otomatis. Template lain tersedia
            untuk metode berbeda dan perlu disesuaikan dengan sumber ilmiahnya.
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
                  Nilai awal terisi dari metode acuan Hasnah et al. (2025).
                  Peneliti dapat mengubahnya bila ada revisi sumber atau versi
                  metode yang berbeda.
                </p>
                <div className="form-grid carbon-parameter-grid">
                  <Field
                    label="Konstanta konversi keliling ke DBH"
                    hint="Dikunci: K / 3,14."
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
                    Nilai awal: K/3,14; a = 0,4172; b = −1,3433; c = 2,3498.
                    Tinggi pohon tidak digunakan dalam persamaan ini.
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
              metode acuan; hasil persamaan diterapkan per batang, dijumlahkan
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
