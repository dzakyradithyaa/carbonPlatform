import { useState, useEffect, useCallback, useMemo, lazy, Suspense } from "react";
import { Leaf, Check, X, Trees, ArrowUpRight } from "lucide-react";
import { api, post, query, ApiError } from "./api";
import type { Bootstrap, Tree, Scan } from "./types";
import { ErrorNote, Spinner } from "./components/UI";
import { PopupShell, PP } from "./components/popupUi";
import Login from "./components/Login";
import TreeEditor from "./components/TreeEditor";
import Navbar, {
  Sidebar,
  DARK_GREEN,
  DARK_GREEN_HOVER,
} from "./components/Navbar";
import MapPage, { MapToolbar } from "./components/MapPage";
import DataPage from "./components/DataPage";
import DataImportModal from "./components/DataImportModal";
import CarbonPage from "./components/CarbonPage";
import FieldworkPage from "./components/FieldworkPage";
import SettingsPage from "./components/SettingsPage";
import ForecastPage from "./components/ForecastPage";

const LidarPage = lazy(() => import("./components/LidarPage"));
const initial = new URLSearchParams(window.location.search);

export default function App() {
  const [boot, setBoot] = useState<Bootstrap | null>(null),
    [loading, setLoading] = useState(true),
    [signedOut, setSignedOut] = useState(false),
    [error, setError] = useState(""),
    [siteId, setSiteId] = useState(initial.get("site") || ""),
    [surveyId, setSurveyId] = useState(initial.get("survey") || ""),
    [page, setPage] = useState(initial.get("page") || "map"),
    [selectedId, setSelectedId] = useState<string | null>(initial.get("tree")),
    [trees, setTrees] = useState<Tree[]>([]),
    [scans, setScans] = useState<Scan[]>([]),
    [layers, setLayers] = useState<any[]>([]),
    [estimates, setEstimates] = useState<any[]>([]),
    [refresh, setRefresh] = useState(0),
    [treesLoading, setTreesLoading] = useState(false),
    [search, setSearch] = useState(""),
    [condition, setCondition] = useState(""),
    [reviewStatus, setReviewStatus] = useState(""),
    [plot, setPlot] = useState(""),
    [colorMode, setColorMode] = useState("condition"),
    [mode, setMode] = useState("map"),
    [showFilters, setShowFilters] = useState(false),
    [showTable, setShowTable] = useState(false),
    [areaIds, setAreaIds] = useState<string[] | null>(null),
    [dialog, setDialog] = useState<null | {
      type: string;
      tree?: Tree;
      coordinates?: [number, number];
      geometry?: any;
      ids?: string[];
    }>(null),
    [toast, setToast] = useState(""),
    [sidebarOpen, setSidebarOpen] = useState(true),
    [mobileNav, setMobileNav] = useState(false),
    [scanId, setScanId] = useState(""),
    [layerId, setLayerId] = useState(""),
    [retryHover, setRetryHover] = useState(false),
    [hoveredCandidate, setHoveredCandidate] = useState<string | null>(null);

  const notify = useCallback((message: string) => setToast(message), []);

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(""), 5500);
    return () => clearTimeout(timer);
  }, [toast]);

  const load = useCallback(() => {
    setError("");
    return api<Bootstrap>("/bootstrap")
      .then((b) => {
        setBoot(b);
        setSignedOut(false);
        setSiteId((previous) =>
          b.sites.some((site) => site.id === previous)
            ? previous
            : b.sites[0]?.id || ""
        );
      })
      .catch((e) => {
        if (e instanceof ApiError && e.status === 401) {
          setSignedOut(true);
          setBoot(null);
        } else setError(e.message);
      })
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const site = boot?.sites.find((s) => s.id === siteId),
    surveys = boot?.surveys.filter((s) => s.site_id === siteId) || [],
    survey = surveys.find((s) => s.id === surveyId),
    user = boot?.user,
    canEdit = !!user && user.role !== "viewer",
    isAdmin = user?.role === "admin";

  useEffect(() => {
    if (user && user.role !== "admin" && page === "settings") {
      setPage("map");
    }
  }, [user, page]);

  useEffect(() => {
    if (boot)
      setSurveyId((previous) =>
        boot.surveys.some((s) => s.site_id === siteId && s.id === previous)
          ? previous
          : boot.surveys.filter((s) => s.site_id === siteId).at(-1)?.id || ""
      );
    setSearch("");
    setCondition("");
    setPlot("");
    setAreaIds(null);
    setLayerId("");
  }, [siteId, boot]);

  useEffect(() => {
    if (!site) return;
    let active = true;
    setTreesLoading(true);
    setError("");
    // Avoid showing the previous monitoring snapshot while the new survey
    // request is in flight.
    setTrees([]);
    setEstimates([]);
    setLayers([]);
    setScans([]);
    Promise.all([
      api<Tree[]>(`/trees?${query({ site_id: site.id, survey_id: surveyId })}`),
      api<Scan[]>(`/scans?site_id=${site.id}`),
      api<any[]>(`/layers?${query({ site_id: site.id, survey_id: surveyId })}`),
      api<any[]>(
        `/carbon/estimates?${query({ site_id: site.id, survey_id: surveyId })}`
      ),
    ])
      .then(([t, s, l, e]) => {
        if (!active) return;
        setTrees(t);
        setScans(s);
        setLayers(l);
        setEstimates(e);
        setScanId((previous) =>
          s.some((v) => v.id === previous && v.survey_id === surveyId)
            ? previous
            : s.find((v) => v.survey_id === surveyId)?.id || ""
        );
        if (selectedId && !t.some((x) => x.id === selectedId))
          setSelectedId(null);
      })
      .catch((e) => {
        if (active) setError(e.message);
      })
      .finally(() => {
        if (active) setTreesLoading(false);
      });
    return () => {
      active = false;
    };
  }, [site?.id, surveyId, refresh]);

  useEffect(() => {
    const q = query({ page, site: siteId, survey: surveyId, tree: selectedId });
    window.history.replaceState({}, "", `?${q}`);
  }, [page, siteId, surveyId, selectedId]);

  function navigate(next: string) {
    if (next === "settings" && !isAdmin) return;
    setPage(next);
    setMobileNav(false);
  }

  function refreshAll() {
    load();
    setRefresh((n) => n + 1);
  }

  function selectTree(id: string) {
    setSelectedId(id);
  }

  function openTree(id: string) {
    setSelectedId(id);
    setPage("map");
    setMode("map");
  }

  async function logout() {
    try {
      await post("/auth/logout");
      setSignedOut(true);
      setBoot(null);
      setSelectedId(null);
    } catch (e: any) {
      notify(e.message);
    }
  }

  // Data turunan di-memo supaya referensinya stabil: peta membangun ulang
  // ribuan pohon setiap kali `visible` atau `carbonValues` berganti objek.
  const visible = useMemo(() => {
    const q = search.toLowerCase();
    const areaSet = areaIds ? new Set(areaIds) : null;
    const filtered = trees.filter(
      (t) =>
        (!q || `${t.tag} ${t.species} ${t.id}`.toLowerCase().includes(q)) &&
        (!condition || (t.condition || "unknown") === condition) &&
        (!plot || t.plot === plot) &&
        (!reviewStatus ||
          (t.observation?.status || "missing") === reviewStatus) &&
        (!areaSet || areaSet.has(t.id)) &&
        (page !== "review" ||
          !t.observation ||
          t.observation.status !== "approved")
    );
    return filtered.length === trees.length ? trees : filtered;
  }, [trees, search, condition, plot, reviewStatus, areaIds, page]);

  const selectedTree = useMemo(
    () => trees.find((t) => t.id === selectedId),
    [trees, selectedId]
  );
  const { reviewCount, approvedCount, observedCount } = useMemo(() => {
    let review = 0,
      approved = 0,
      observed = 0;
    for (const t of trees) {
      if (t.observation) observed++;
      if (t.observation?.status === "approved") approved++;
      else review++;
    }
    return {
      reviewCount: review,
      approvedCount: approved,
      observedCount: observed,
    };
  }, [trees]);

  // Karbon per pohon untuk peta, tabel, dan petak plot.
  // Hasil hitung otomatis (belum disetujui) ikut ditampilkan; kalau sebuah pohon
  // punya estimasi yang sudah disetujui, nilai itulah yang dipakai.
  const carbonValues = useMemo(
    () =>
      Object.fromEntries(
        [...estimates]
          .reverse()
          .filter((e) => !e.stale && e.carbon_kg != null)
          .sort(
            (a, b) =>
              Number(a.status === "approved") - Number(b.status === "approved")
          )
          .map((e) => [e.tree_id, e.carbon_kg])
      ) as Record<string, number>,
    [estimates]
  );

  if (loading)
    return (
      <div className="startup">
        <div className="brand-icon">
          <Leaf size={30} />
        </div>
        <Spinner label="Menghubungkan ruang kerja…" />
      </div>
    );

  if (signedOut)
    return (
      <Login
        onLogin={() => {
          setLoading(true);
          load();
        }}
      />
    );

  if (!boot)
    return (
      <div className="startup">
        <ErrorNote message={error} />
        <button
          onMouseEnter={() => setRetryHover(true)}
          onMouseLeave={() => setRetryHover(false)}
          onClick={() => {
            setLoading(true);
            load();
          }}
          style={{
            padding: "9px 16px",
            borderRadius: 6,
            border: `1px solid ${DARK_GREEN}`,
            background: retryHover ? DARK_GREEN_HOVER : DARK_GREEN,
            color: "#ffffff",
            fontWeight: 600,
            cursor: "pointer",
          }}
        >
          Coba hubungkan lagi
        </button>
      </div>
    );

  return (
    <div
      style={{
        height: "100dvh",
        display: "flex",
        flexDirection: "row",
        background: "#f7f8f9",
        overflow: "hidden",
      }}
    >
      <Sidebar
        page={page}
        user={user!}
        isAdmin={isAdmin}
        sidebarOpen={sidebarOpen}
        mobileNav={mobileNav}
        onNavigate={navigate}
        onToggleSidebar={() => setSidebarOpen((open) => !open)}
        onMobileNav={setMobileNav}
        onLogout={logout}
      />

      <div
        style={{
          flex: "1 1 auto",
          minWidth: 0,
          height: "100%",
          display: "flex",
          flexDirection: "column",
          overflow: "hidden",
        }}
      >
        <Navbar
          page={page}
          user={user!}
          isAdmin={isAdmin}
          sites={boot.sites}
          siteId={siteId}
          surveys={surveys}
          surveyId={surveyId}
          loading={treesLoading}
          sidebarOpen={sidebarOpen}
          mobileNav={mobileNav}
          onNavigate={navigate}
          onToggleSidebar={() => setSidebarOpen((open) => !open)}
          onSite={(id) => {
            setSiteId(id);
            setSelectedId(null);
          }}
          onSurvey={setSurveyId}
          onRefresh={() => setRefresh((n) => n + 1)}
          onMobileNav={setMobileNav}
          onLogout={logout}
        >
          {(page === "map" || page === "review") && site && (
            <MapToolbar
              site={site}
              survey={survey}
              surveyId={surveyId}
              canEdit={canEdit}
              trees={trees}
              scans={scans}
              approvedCount={approvedCount}
              reviewCount={reviewCount}
              search={search}
              condition={condition}
              plot={plot}
              reviewStatus={reviewStatus}
              areaIds={areaIds}
              colorMode={colorMode}
              mode={mode}
              layers={layers}
              layerId={layerId}
              showFilters={showFilters}
              setSearch={setSearch}
              setCondition={setCondition}
              setPlot={setPlot}
              setReviewStatus={setReviewStatus}
              setAreaIds={setAreaIds}
              setColorMode={setColorMode}
              setMode={setMode}
              setLayerId={setLayerId}
              setShowFilters={setShowFilters}
              setDialog={setDialog}
            />
          )}
        </Navbar>

        <main
          className="main-shell"
          style={{
            flex: "1 1 auto",
            minHeight: 0,
            minWidth: 0,
            margin: 0,
            width: "100%",
            maxWidth: "none",
            overflow: "auto",
            position: "relative",
          }}
        >
          {!site ? (
            <SettingsPage
              sites={boot.sites}
              user={user!}
              onRefresh={refreshAll}
              notify={notify}
            />
          ) : page === "map" || page === "review" ? (
            <MapPage
              {...{
                page,
                site,
                survey,
                surveys,
                surveyId,
                user: user!,
                canEdit,
                trees,
                visible,
                scans,
                layers,
                carbonValues,
                approvedCount,
                reviewCount,
                observedCount,
                error,
                refresh,
                selectedId,
                selectedTree,
                search,
                condition,
                plot,
                reviewStatus,
                areaIds,
                colorMode,
                mode,
                showFilters,
                showTable,
                scanId,
                layerId,
                setSearch,
                setCondition,
                setPlot,
                setReviewStatus,
                setAreaIds,
                setColorMode,
                setMode,
                setShowFilters,
                setShowTable,
                setScanId,
                setLayerId,
                setSelectedId,
                setRefresh,
                setDialog,
                selectTree,
                navigate,
                notify,
              }}
            />
          ) : page === "fieldwork" ? (
            <FieldworkPage
              site={site}
              survey={survey}
              user={user!}
              onRefresh={() => setRefresh((n) => n + 1)}
              onSurveysChanged={refreshAll}
              onOpenTree={openTree}
              notify={notify}
            />
          ) : page === "data" ? (
            <DataPage
              site={site}
              surveys={surveys}
              survey={survey}
              user={user!}
              onSelect={setSurveyId}
              onRefresh={refreshAll}
              notify={notify}
            />
          ) : page === "lidar" ? (
            <Suspense fallback={<Spinner />}>
              <LidarPage
                site={site}
                survey={survey}
                surveys={surveys}
                scans={scans}
                user={user!}
                selectedTree={selectedTree}
                onTreeSelect={selectTree}
                onSurvey={setSurveyId}
                onRefresh={() => setRefresh((n) => n + 1)}
                notify={notify}
              />
            </Suspense>
          ) : page === "carbon" || page === "reports" ? (
            <CarbonPage
              key={page}
              site={site}
              survey={survey}
              surveys={surveys}
              user={user!}
              onSurvey={setSurveyId}
              selectedTreeIds={areaIds || undefined}
              onTreeSelect={openTree}
              notify={notify}
              reportsOnly={page === "reports"}
            />
          ) : page === "forecast" ? (
            <ForecastPage
              site={site}
              selectedTreeId={selectedId}
              onSelectTree={selectTree}
              onOpenMap={openTree}
            />
          ) : (
            <SettingsPage
              sites={boot.sites}
              user={user!}
              onRefresh={refreshAll}
              notify={notify}
            />
          )}
        </main>
      </div>

      {toast && (
        <div className="toast" role="status">
          <Check size={18} />
          <span>{toast}</span>
          <button aria-label="Tutup notifikasi" onClick={() => setToast("")}>
            <X size={15} />
          </button>
        </div>
      )}

      {dialog?.type === "tree" && site && (
        <TreeEditor
          site={site}
          survey={survey}
          tree={dialog.tree}
          coordinates={dialog.coordinates}
          geometry={dialog.geometry}
          onClose={() => setDialog(null)}
          onSaved={(tree) => {
            setDialog(null);
            setSelectedId(tree.id);
            setRefresh((n) => n + 1);
            notify("Catatan pohon tersimpan.");
          }}
        />
      )}

      {dialog?.type === "import" && site && survey && (
        <DataImportModal
          site={site}
          survey={survey}
          onClose={() => setDialog(null)}
          onSaved={(message) => {
            setDialog(null);
            setRefresh((n) => n + 1);
            notify(message || "Inventaris berhasil disimpan.");
          }}
        />
      )}

      {dialog?.type === "candidates" && (
        <PopupShell
          title="Pilih pohon pada lokasi ini"
          onClose={() => setDialog(null)}
        >
          {dialog.ids?.map((id) => {
            const hovered = hoveredCandidate === id;
            return (
              <button
                key={id}
                type="button"
                onMouseEnter={() => setHoveredCandidate(id)}
                onMouseLeave={() => setHoveredCandidate(null)}
                onClick={() => {
                  setSelectedId(id);
                  setDialog(null);
                }}
                style={{
                  width: "100%",
                  display: "flex",
                  alignItems: "center",
                  gap: 8,
                  marginBottom: 6,
                  padding: "6px 8px",
                  border: `1px solid ${PP.border}`,
                  borderRadius: 6,
                  background: hovered ? PP.soft : PP.surface,
                  color: PP.text,
                  fontFamily: "inherit",
                  fontSize: 12,
                  fontWeight: 600,
                  textAlign: "left",
                  cursor: "pointer",
                }}
              >
                <Trees size={14} style={{ color: PP.accent }} />
                <span style={{ flex: 1 }}>
                  {trees.find((t) => t.id === id)?.tag}
                </span>
                <ArrowUpRight size={14} style={{ color: PP.text2 }} />
              </button>
            );
          })}
        </PopupShell>
      )}
    </div>
  );
}
