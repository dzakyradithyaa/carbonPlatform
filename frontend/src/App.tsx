import { useState, useEffect, useCallback, lazy, Suspense } from "react";
import {
  Leaf,
  Map,
  CalendarDays,
  ClipboardList,
  ScanLine,
  ChartNoAxesCombined,
  FileText,
  LogOut,
  ChevronDown,
  Search,
  Plus,
  Upload,
  SlidersHorizontal,
  Trees,
  CheckCheck,
  Clock3,
  Table2,
  MapPin,
  X,
  Menu,
  ArrowUpRight,
  Columns2,
  Box,
  Check,
  RefreshCw,
  ClipboardCheck,
  Download,
  PanelLeftClose,
  PanelLeftOpen,
  ShieldCheck,
} from "lucide-react";
import { api, post, query, ApiError } from "./api";
import type { Bootstrap, Site, Survey, Tree, Scan, User } from "./types";
import { formatDate, formatNumber, conditionLabels, roleLabels } from "./types";
import { Badge, Empty, ErrorNote, Modal, Spinner } from "./components/UI";
import Login from "./components/Login";
import TreeEditor from "./components/TreeEditor";
import TreePanel from "./components/TreePanel";
import DataPage, { ImportModal } from "./components/DataPage";
import CarbonPage from "./components/CarbonPage";
import FieldworkPage from "./components/FieldworkPage";
import SettingsPage from "./components/SettingsPage";
const TreeMap = lazy(() => import("./components/TreeMap"));
const PointCloudView = lazy(() => import("./components/PointCloudView"));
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
    [mobileNav, setMobileNav] = useState(false),
    [sidebarCollapsed, setSidebarCollapsed] = useState(false),
    [scanId, setScanId] = useState(""),
    [layerId, setLayerId] = useState("");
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
          b.sites.some((s) => s.id === previous)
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
  const visible = trees.filter(
    (t) =>
      (!search ||
        `${t.tag} ${t.species} ${t.id}`
          .toLowerCase()
          .includes(search.toLowerCase())) &&
      (!condition || (t.condition || "unknown") === condition) &&
      (!plot || t.plot === plot) &&
      (!reviewStatus ||
        (t.observation?.status || "missing") === reviewStatus) &&
      (!areaIds || areaIds.includes(t.id)) &&
      (page !== "review" ||
        !t.observation ||
        t.observation.status !== "approved")
  );
  const selectedTree = trees.find((t) => t.id === selectedId),
    reviewCount = trees.filter(
      (t) => !t.observation || t.observation.status !== "approved"
    ).length,
    approvedCount = trees.filter(
      (t) => t.observation?.status === "approved"
    ).length,
    observedCount = trees.filter((t) => t.observation).length;
  const carbonValues = Object.fromEntries(
    [...estimates]
      .reverse()
      .filter((e) => e.status === "approved" && !e.stale && e.carbon_kg != null)
      .map((e) => [e.tree_id, e.carbon_kg])
  );
  const navigationGroups = [
    {
      label: "Eksplorasi",
      items: [
        ["map", "Peta pohon", Map],
        ["lidar", "LiDAR 3D", ScanLine],
      ],
    },
    {
      label: "Operasional",
      items: [
        ["data", "Survei & data", CalendarDays],
        ["fieldwork", "Protokol lapangan", ClipboardList],
      ],
    },
    {
      label: "Analisis & keluaran",
      items: [
        ["carbon", "Analisis karbon", ChartNoAxesCombined],
        ["reports", "Laporan", FileText],
        ["review", "Tinjauan", ClipboardCheck],
      ],
    },
  ] as const;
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
          className="button primary"
          onClick={() => {
            setLoading(true);
            load();
          }}
        >
          Coba hubungkan lagi
        </button>
      </div>
    );
  return (
    <div
      className={`app-shell ${mobileNav ? "nav-open" : ""} ${
        sidebarCollapsed ? "sidebar-is-collapsed" : ""
      }`}
    >
      <aside
        className={`sidebar ${sidebarCollapsed ? "sidebar-collapsed" : ""}`}
        aria-label="Sidebar utama"
      >
        <div className="sidebar-header" style={{ padding: "0 2px 14px" }}>
          <a
            className="brand"
            style={{ padding: 0 }}
            href="/"
            onClick={(e) => {
              e.preventDefault();
              navigate("map");
            }}
            aria-label="PRIME SteP — Peta pohon"
          >
            <span className="brand-copy">
              PRIME <b>SteP</b>
              <small>TREE INTELLIGENCE</small>
            </span>
          </a>
          <button
            className="sidebar-collapse-toggle"
            style={{ padding: 0 }}
            type="button"
            onClick={() => setSidebarCollapsed((value) => !value)}
            title={sidebarCollapsed ? "Perluas sidebar" : "Ciutkan sidebar"}
            aria-label={
              sidebarCollapsed ? "Perluas sidebar" : "Ciutkan sidebar"
            }
            aria-expanded={!sidebarCollapsed}
          >
            {sidebarCollapsed ? (
              <PanelLeftOpen size={18} strokeWidth={1.8} />
            ) : (
              <PanelLeftClose size={18} strokeWidth={1.8} />
            )}
          </button>
        </div>

        <div
          className="sidebar-scroll"
          style={{ paddingTop: sidebarCollapsed ? 17 : 0 }}
        >
          <div
            className="workspace-label"
            style={{ margin: "22px 10px 16px", padding: 0 }}
          >
            RUANG KERJA PENELITIAN
          </div>
          <nav className="sidebar-nav" aria-label="Navigasi utama">
            {navigationGroups.map((group) => (
              <section className="sidebar-group" key={group.label}>
                <div
                  className="sidebar-group-label"
                  style={{ padding: "0 10px" }}
                >
                  {group.label}
                </div>
                <div className="sidebar-group-items">
                  {group.items.map(([id, label, Icon]) => (
                    <button
                      key={id}
                      type="button"
                      className={`sidebar-nav-item ${
                        page === id ? "active" : ""
                      }`}
                      onClick={() => navigate(id)}
                      title={sidebarCollapsed ? label : undefined}
                      aria-current={page === id ? "page" : undefined}
                    >
                      <Icon size={19} strokeWidth={1.8} />
                      <span className="sidebar-item-label">{label}</span>
                      {id === "lidar" && (
                        <small className="sidebar-item-tag">3D</small>
                      )}
                    </button>
                  ))}
                </div>
              </section>
            ))}

            {isAdmin && (
              <section className="sidebar-group sidebar-admin-group">
                <div
                  className="sidebar-group-label"
                  style={{ padding: "0 10px" }}
                >
                  Administrasi
                </div>
                <div className="sidebar-group-items">
                  <button
                    type="button"
                    className={`sidebar-nav-item ${
                      page === "settings" ? "active" : ""
                    }`}
                    onClick={() => navigate("settings")}
                    title={sidebarCollapsed ? "Kawasan & tim" : undefined}
                    aria-current={page === "settings" ? "page" : undefined}
                  >
                    <ShieldCheck size={19} strokeWidth={1.8} />
                    <span className="sidebar-item-label">Kawasan & tim</span>
                    <small className="sidebar-admin-tag">ADMIN</small>
                  </button>
                </div>
              </section>
            )}
          </nav>
        </div>

        <div className="sidebar-bottom" style={{ paddingTop: 12 }}>
          <div className="sidebar-user" style={{ padding: "12px 0 14px" }}>
            <div className="avatar">
              {user!.name
                .split(" ")
                .slice(0, 2)
                .map((s) => s[0])
                .join("")}
            </div>
            <div className="sidebar-user-copy">
              <strong>{user!.name}</strong>
              <span>{roleLabels[user!.role]}</span>
            </div>
            <button
              className="sidebar-logout"
              style={{ padding: 0 }}
              title="Keluar"
              aria-label="Keluar dari akun"
              onClick={logout}
            >
              <LogOut size={16} />
              <span className="sidebar-logout-label">Keluar</span>
            </button>
          </div>
        </div>
      </aside>
      <div className="nav-scrim" onClick={() => setMobileNav(false)} />
      <main className="main-shell">
        <header className="topbar">
          <button
            className="mobile-menu icon-button"
            aria-label="Buka navigasi"
            onClick={() => setMobileNav(!mobileNav)}
          >
            <Menu size={21} />
          </button>
          <div className="site-selector">
            <MapPin size={17} />
            <select
              aria-label="Pilih kawasan"
              value={siteId}
              onChange={(e) => {
                setSiteId(e.target.value);
                setSelectedId(null);
              }}
            >
              {boot.sites.map((s) => (
                <option value={s.id} key={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
            <ChevronDown size={14} />
          </div>
          <div className="topbar-right">
            {site?.is_demo && (
              <span className="demo-pill">
                <span />
                DATA DEMO
              </span>
            )}
            <div className="topbar-divider" />
            <CalendarDays size={16} />
            <select
              aria-label="Pilih survei"
              value={surveyId}
              onChange={(e) => setSurveyId(e.target.value)}
            >
              {surveys.length ? (
                surveys.map((s) => (
                  <option value={s.id} key={s.id}>
                    {s.name}
                  </option>
                ))
              ) : (
                <option value="">Belum ada survei</option>
              )}
            </select>
            <button
              className="icon-button"
              aria-label="Muat ulang data"
              onClick={() => setRefresh((n) => n + 1)}
            >
              <RefreshCw size={16} className={treesLoading ? "spin" : ""} />
            </button>
          </div>
        </header>
        {site?.is_demo && (
          <div className="demo-banner">
            <span>Ruang demonstrasi</span> Pohon, pengamatan, scan, dan model di
            kawasan ini menggunakan data sintetis.
          </div>
        )}
        {!site ? (
          <SettingsPage
            sites={boot.sites}
            user={user!}
            onRefresh={refreshAll}
            notify={notify}
          />
        ) : page === "map" || page === "review" ? (
          <div className="workspace-page">
            <div className="page-intro">
              <div>
                <div className="eyebrow">
                  {page === "review"
                    ? "KUALITAS DATA, KEPUTUSAN YANG LEBIH BAIK"
                    : "PANTAU. PAHAMI. LESTARIKAN."}
                </div>
                <h1>
                  {page === "review" ? "Tinjauan pengamatan" : "Peta pohon"}
                </h1>
                <p>
                  {page === "review"
                    ? "Periksa pengamatan yang belum disetujui dan lengkapi bukti lapangan."
                    : "Satu kawasan. Setiap pohon. Seluruh riwayatnya."}
                </p>
              </div>
              {canEdit && (
                <div className="button-group">
                  <button
                    className="button secondary"
                    disabled={!survey}
                    onClick={() => setDialog({ type: "import" })}
                  >
                    <Upload size={15} />
                    Impor data
                  </button>
                  <button
                    className="button primary"
                    onClick={() => setDialog({ type: "tree" })}
                  >
                    <Plus size={17} />
                    Tambah pohon
                  </button>
                </div>
              )}
            </div>
            <div className="stats-grid">
              <div className="stat-card">
                <div className="stat-title">
                  <Trees size={17} />
                  Pohon terdaftar
                </div>
                <strong>
                  {trees.length}
                  <small> pohon</small>
                </strong>
                <span>
                  {new Set(trees.map((t) => t.plot).filter(Boolean)).size} plot
                  pemantauan
                </span>
              </div>
              <div className="stat-card">
                <div className="stat-title">
                  <CheckCheck size={17} />
                  Pengamatan disetujui
                </div>
                <strong>
                  {approvedCount}
                  <small> / {trees.length}</small>
                </strong>
                <div className="stat-progress">
                  <i
                    style={{
                      width: `${
                        trees.length ? (approvedCount / trees.length) * 100 : 0
                      }%`,
                    }}
                  />
                </div>
              </div>
              <div className="stat-card">
                <div className="stat-title">
                  <Clock3 size={17} />
                  Perlu ditinjau
                </div>
                <strong>
                  {reviewCount}
                  <small> pohon</small>
                </strong>
                <button
                  className="text-button"
                  onClick={() => navigate("review")}
                >
                  Buka tinjauan
                  <ArrowUpRight size={13} />
                </button>
              </div>
              <div className="stat-card">
                <div className="stat-title">
                  <ScanLine size={17} />
                  Pemindaian LiDAR
                </div>
                <strong>
                  {scans.filter((s) => s.survey_id === surveyId).length}
                  <small> scan</small>
                </strong>
                <button
                  className="text-button"
                  onClick={() => navigate("lidar")}
                >
                  Jelajahi struktur 3D
                  <ArrowUpRight size={13} />
                </button>
              </div>
            </div>
            <ErrorNote message={error} />
            <div className="workspace-toolbar">
              <div className="search-input">
                <Search size={17} />
                <input
                  aria-label="Cari pohon"
                  placeholder="Cari tag atau spesies pohon…"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                />
                {search && (
                  <button
                    aria-label="Hapus pencarian"
                    onClick={() => setSearch("")}
                  >
                    <X size={14} />
                  </button>
                )}
              </div>
              <button
                className={`button filter-button ${
                  showFilters ? "selected" : ""
                }`}
                onClick={() => setShowFilters(!showFilters)}
              >
                <SlidersHorizontal size={16} />
                Filter
                {(condition || plot || reviewStatus) && (
                  <span className="small-dot" />
                )}
              </button>
              <span className="result-count">{visible.length} pohon</span>
              <div
                className="view-switch"
                role="group"
                aria-label="Mode tampilan"
              >
                {[
                  ["map", "Peta", Map],
                  ["3d", "3D", Box],
                  ["split", "Split", Columns2],
                ].map(([key, label, Icon]: any) => (
                  <button
                    key={key}
                    aria-pressed={mode === key}
                    className={mode === key ? "active" : ""}
                    onClick={() => setMode(key)}
                  >
                    <Icon size={15} />
                    {label}
                  </button>
                ))}
              </div>
              <button
                className={`icon-button table-toggle ${
                  showTable ? "active" : ""
                }`}
                title="Tabel pohon"
                aria-label="Tampilkan tabel pohon"
                onClick={() => setShowTable(!showTable)}
              >
                <Table2 size={19} />
              </button>
            </div>
            {showFilters && (
              <div className="filter-bar">
                <select
                  aria-label="Filter kondisi"
                  value={condition}
                  onChange={(e) => setCondition(e.target.value)}
                >
                  <option value="">Semua kondisi</option>
                  {Object.entries(conditionLabels)
                    .filter(([k]) => k !== "healthy")
                    .map(([k, v]) => (
                      <option value={k} key={k}>
                        {v}
                      </option>
                    ))}
                </select>
                <select
                  aria-label="Filter plot"
                  value={plot}
                  onChange={(e) => setPlot(e.target.value)}
                >
                  <option value="">Semua plot</option>
                  {[...new Set(trees.map((t) => t.plot).filter(Boolean))]
                    .sort()
                    .map((v) => (
                      <option key={v}>{v}</option>
                    ))}
                </select>
                <select
                  aria-label="Filter status tinjauan"
                  value={reviewStatus}
                  onChange={(e) => setReviewStatus(e.target.value)}
                >
                  <option value="">Semua status</option>
                  <option value="approved">Disetujui</option>
                  <option value="submitted">Menunggu tinjauan</option>
                  <option value="draft">Draf</option>
                  <option value="changes_requested">Perlu perbaikan</option>
                  <option value="missing">Tanpa pengamatan</option>
                </select>
                <span className="grow" />
                <button
                  className="text-button"
                  onClick={() => {
                    setCondition("");
                    setPlot("");
                    setReviewStatus("");
                    setAreaIds(null);
                  }}
                >
                  Reset filter
                </button>
              </div>
            )}
            {areaIds && (
              <div className="area-summary">
                <MapPin size={15} />
                {areaIds.length} pohon dalam area terpilih
                <button
                  className="text-button"
                  onClick={() => setAreaIds(null)}
                >
                  Hapus area
                  <X size={13} />
                </button>
              </div>
            )}
            <div className="map-shell">
              <div className="map-section">
                <div className="map-header">
                  <span className="map-title">
                    <span className="live-dot" />
                    {site.name}
                  </span>
                  <div className="map-display-select">
                    <label htmlFor="color-mode">Warna</label>
                    <select
                      id="color-mode"
                      value={colorMode}
                      onChange={(e) => setColorMode(e.target.value)}
                    >
                      <option value="condition">Kondisi pohon</option>
                      <option value="review">Status tinjauan</option>
                      <option value="carbon">Stok karbon</option>
                    </select>
                    {layers.length > 0 && (
                      <select
                        aria-label="Lapisan peta"
                        value={layerId}
                        onChange={(e) => setLayerId(e.target.value)}
                      >
                        <option value="">Tanpa overlay</option>
                        {layers.map((l) => (
                          <option key={l.id} value={l.id}>
                            {l.name}
                          </option>
                        ))}
                      </select>
                    )}
                  </div>
                </div>
                {mode !== "map" && (
                  <div className="scan-selector-row">
                    <ScanLine size={15} />
                    <select
                      aria-label="Pemindaian pada peta"
                      value={scanId}
                      onChange={(e) => setScanId(e.target.value)}
                    >
                      <option value="">Pilih pemindaian</option>
                      {scans
                        .filter((s) => s.survey_id === surveyId)
                        .map((s) => (
                          <option key={s.id} value={s.id}>
                            {s.name}
                          </option>
                        ))}
                    </select>
                    {selectedTree && <span>{selectedTree.tag}</span>}
                  </div>
                )}
                <div
                  className={`map-view-area ${mode === "split" ? "split" : ""}`}
                >
                  <Suspense fallback={<Spinner label="Menyiapkan tampilan…" />}>
                    {mode !== "3d" && (
                      <TreeMap
                        site={site}
                        trees={visible}
                        selectedId={selectedId}
                        onSelect={selectTree}
                        onCandidates={(ids) =>
                          setDialog({ type: "candidates", ids })
                        }
                        onAdd={(coordinates) =>
                          setDialog({ type: "tree", coordinates })
                        }
                        onGeometry={(id, geometry) =>
                          setDialog({
                            type: "tree",
                            tree: trees.find((t) => t.id === id),
                            geometry,
                          })
                        }
                        onMove={(id, coordinates) =>
                          setDialog({
                            type: "tree",
                            tree: trees.find((t) => t.id === id),
                            coordinates,
                          })
                        }
                        onArea={setAreaIds}
                        canEdit={canEdit}
                        colorMode={colorMode}
                        carbonValues={carbonValues}
                        layer={layers.find((l) => l.id === layerId)}
                      />
                    )}{" "}
                    {mode !== "map" &&
                      (scanId ? (
                        <PointCloudView
                          key={`${scanId}-${
                            scans.find((s) => s.id === scanId)
                              ?.registration_version
                          }`}
                          scanId={scanId}
                          tree={selectedTree}
                          onTreeSelect={selectTree}
                          onNotice={notify}
                        />
                      ) : (
                        <Empty
                          title="Belum ada pemindaian pada survei ini"
                          icon={<ScanLine size={34} />}
                        >
                          Tambahkan scan melalui ruang LiDAR atau pilih survei
                          lain.
                        </Empty>
                      ))}
                  </Suspense>
                </div>
                <div className="map-bottom-bar">
                  <span>
                    {formatDate(survey?.acquired_at)} · {observedCount}{" "}
                    pengamatan tercatat
                  </span>
                  <span>
                    <span className="small-dot" />
                    Tersimpan di ruang kerja
                  </span>
                </div>
              </div>
              {selectedId && mode !== "split" && (
                <TreePanel
                  treeId={selectedId}
                  siteId={site.id}
                  survey={survey}
                  surveys={surveys}
                  user={user!}
                  refreshKey={refresh}
                  onClose={() => setSelectedId(null)}
                  onEdit={(tree) => setDialog({ type: "tree", tree })}
                  onSaved={() => setRefresh((n) => n + 1)}
                  onInspect={() => setMode("3d")}
                  notify={notify}
                />
              )}
            </div>
            {(showTable || page === "review") && (
              <section className="surface tree-table">
                <div className="section-heading">
                  <h2>
                    {page === "review"
                      ? "Antrean tinjauan"
                      : "Inventaris pohon"}{" "}
                    <span>{visible.length}</span>
                  </h2>
                  <a
                    className="text-button"
                    href={`/api/exports/trees?${query({
                      site_id: site.id,
                      survey_id: surveyId,
                      format: "csv",
                    })}`}
                  >
                    <Download size={14} />
                    Ekspor inventaris survei
                  </a>
                </div>
                <div className="table-scroll">
                  <table>
                    <thead>
                      <tr>
                        <th>Tag pohon</th>
                        <th>Plot</th>
                        <th>Spesies</th>
                        <th>DBH (cm)</th>
                        <th>Tinggi (m)</th>
                        <th>Kondisi</th>
                        <th>Tinjauan</th>
                      </tr>
                    </thead>
                    <tbody>
                      {visible.map((t) => (
                        <tr
                          className={t.id === selectedId ? "selected" : ""}
                          key={t.id}
                        >
                          <td>
                            <button
                              className="table-link"
                              onClick={() => setSelectedId(t.id)}
                            >
                              <Trees size={15} />
                              {t.tag}
                            </button>
                          </td>
                          <td>{t.plot || "—"}</td>
                          <td>
                            <em>{t.species}</em>
                          </td>
                          <td>{formatNumber(t.observation?.dbh_cm)}</td>
                          <td>{formatNumber(t.observation?.height_m)}</td>
                          <td>
                            <Badge value={t.condition || "unknown"} />
                          </td>
                          <td>
                            <Badge
                              value={t.observation?.status || "draft"}
                              label={
                                !t.observation ? "Belum diukur" : undefined
                              }
                            />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {!visible.length && (
                  <Empty title="Tidak ada pohon yang cocok">
                    Ubah filter atau tambahkan pengamatan baru.
                  </Empty>
                )}
              </section>
            )}
            <footer className="workspace-footer">
              <Leaf size={13} />
              PRIME SteP
              <span>Pengamatan yang terhubung. Riwayat yang terjaga.</span>
            </footer>
          </div>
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
        ) : (
          <SettingsPage
            sites={boot.sites}
            user={user!}
            onRefresh={refreshAll}
            notify={notify}
          />
        )}
      </main>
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
        <ImportModal
          site={site}
          survey={survey}
          onClose={() => setDialog(null)}
          onSaved={() => {
            setDialog(null);
            setRefresh((n) => n + 1);
            notify("Inventaris berhasil diimpor.");
          }}
        />
      )}
      {dialog?.type === "candidates" && (
        <Modal
          title="Pilih pohon pada lokasi ini"
          onClose={() => setDialog(null)}
        >
          {dialog.ids?.map((id) => (
            <button
              key={id}
              className="candidate-option"
              onClick={() => {
                setSelectedId(id);
                setDialog(null);
              }}
            >
              <Trees size={20} />
              <span>{trees.find((t) => t.id === id)?.tag}</span>
              <ArrowUpRight size={17} />
            </button>
          ))}
        </Modal>
      )}
    </div>
  );
}
