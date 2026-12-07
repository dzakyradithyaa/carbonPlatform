import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";
import type { CSSProperties, ReactNode } from "react";
import { createPortal } from "react-dom";
import {
  Search,
  X,
  Upload,
  Plus,
  SlidersHorizontal,
  Trees,
  CheckCheck,
  Clock3,
  ScanLine,
  Map as MapIcon,
  Box,
  Columns2,
  ChevronUp,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Download,
  MapPin,
  RotateCcw,
} from "lucide-react";
import { query } from "../api";
import type { Scan, Site, Survey, Tree, User } from "../types";
import { formatNumber, conditionLabels } from "../types";
import { Badge, Empty, ErrorNote, Spinner } from "./UI";
import MapRightPanel, { layerKey } from "./MapRightPanel";
import DataImportModal from "./DataImportModal";
import { t } from "../theme";
import { isLite } from "../utils/netProfile";
import {
  DARK_GREEN,
  DARK_GREEN_HOVER,
  DARK_GREEN_SOFT,
  DARK_GREEN_TINT,
  useIsCompact,
} from "./Navbar";

const TreeMap = lazy(() => import("./TreeMap"));
const PointCloudView = lazy(() => import("./PointCloudView"));

type Setter<T> = (value: T) => void;
type Props = {
  page: string;
  site: Site;
  survey?: Survey;
  surveys: Survey[];
  surveyId: string;
  user: User;
  canEdit: boolean;
  trees: Tree[];
  visible: Tree[];
  scans: Scan[];
  layers: any[];
  carbonValues: Record<string, number>;
  approvedCount: number;
  reviewCount: number;
  observedCount: number;
  error: string;
  refresh: number;
  selectedId: string | null;
  selectedTree?: Tree;
  search: string;
  condition: string;
  plot: string;
  reviewStatus: string;
  areaIds: string[] | null;
  colorMode: string;
  mode: string;
  showFilters: boolean;
  showTable: boolean;
  scanId: string;
  layerId: string;
  setSearch: Setter<string>;
  setCondition: Setter<string>;
  setPlot: Setter<string>;
  setReviewStatus: Setter<string>;
  setAreaIds: Setter<string[] | null>;
  setColorMode: Setter<string>;
  setMode: Setter<string>;
  setShowFilters: Setter<boolean>;
  setShowTable: Setter<boolean>;
  setScanId: Setter<string>;
  setLayerId: Setter<string>;
  setSelectedId: Setter<string | null>;
  setRefresh: Setter<number>;
  setDialog: Setter<any>;
  selectTree: Setter<string>;
  navigate: Setter<string>;
  notify: Setter<string>;
};

const TABLE_PAGE = 200;

const th: CSSProperties = {
  textAlign: "left",
  padding: "12px 15px",
  background: "#f4f5f6",
  color: "#68717a",
  fontSize: 10,
  fontWeight: 700,
  letterSpacing: 0.7,
  textTransform: "uppercase",
  whiteSpace: "nowrap",
  borderBottom: `1px solid ${t.line}`,
};

const td: CSSProperties = {
  padding: "11px 15px",
  fontSize: 12.5,
  color: t.text,
  borderBottom: `1px solid ${t.line}`,
};

function isOrthophotoLayer(layer: any): boolean {
  return /ortho|orthophoto|true.?color|rgb/i.test(
    `${layer?.name || ""} ${layer?.composite || ""} ${layer?.type || ""}`
  );
}

function getAuthHeaders(): Record<string, string> {
  if (typeof window === "undefined") return {};
  for (const key of [
    "token",
    "access_token",
    "auth_token",
    "primestep_token",
  ]) {
    const val = window.localStorage.getItem(key);
    if (val) return { Authorization: `Bearer ${val}` };
  }
  return {};
}

// ⚠️ SESUAIKAN dengan route DELETE di backend Anda.
const DELETE_ENDPOINTS = {
  multispectral: (surveyId: string, layer: any) =>
    layer?.id && !String(layer.id).startsWith("survey-multispectral:")
      ? `/api/layers/${encodeURIComponent(layer.id)}`
      : `/api/surveys/${encodeURIComponent(surveyId)}/multispectral`,
  scan: (scan: any) => `/api/scans/${encodeURIComponent(scan.id)}`,
};

async function apiDelete(url: string) {
  // Ambil CSRF token dari sesi yang sedang aktif. Endpoint GET /auth/me
  // mengembalikan csrf_token dari cookie HttpOnly/non-HttpOnly yang cocok
  // dengan sesi login, jadi kita tidak menebak nama cookie atau menyimpan token lama.
  const authHeaders = getAuthHeaders();
  const sessionResponse = await fetch("/api/auth/me", {
    method: "GET",
    credentials: "include",
    cache: "no-store",
    headers: authHeaders,
  });

  if (!sessionResponse.ok) {
    throw new Error(
      sessionResponse.status === 401
        ? "Sesi login sudah berakhir. Silakan login kembali lalu coba hapus TIFF."
        : `Tidak dapat memvalidasi sesi (HTTP ${sessionResponse.status}). Muat ulang halaman dan coba lagi.`
    );
  }

  const session = await sessionResponse.json();
  const csrfToken =
    typeof session?.csrf_token === "string" ? session.csrf_token : "";

  if (!csrfToken) {
    throw new Error(
      "Token keamanan sesi tidak ditemukan. Silakan logout, login kembali, lalu coba lagi."
    );
  }

  const res = await fetch(url, {
    method: "DELETE",
    credentials: "include",
    headers: {
      ...authHeaders,
      "X-CSRF-Token": csrfToken,
    },
  });

  if (!res.ok) {
    let detail = "";
    try {
      const body = await res.json();
      detail =
        typeof body?.detail === "string"
          ? body.detail
          : body?.detail?.message || "";
    } catch {
      /* respons bukan JSON */
    }

    throw new Error(detail || `Gagal menghapus (HTTP ${res.status})`);
  }
}

function Metric({
  icon,
  label,
  value,
  suffix,
  withDivider,
  hideSuffix,
  compactCard,
}: {
  icon: ReactNode;
  label: string;
  value: number;
  suffix?: string;
  withDivider?: boolean;
  hideSuffix?: boolean;
  compactCard?: boolean;
}) {
  if (compactCard) {
    return (
      <div
        title={label}
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 6,
          padding: "5px 8px",
          borderRadius: 6,
          background: "rgba(255, 255, 255, 0.05)",
          border: "1px solid rgba(255, 255, 255, 0.08)",
          color: "#9ca3af",
          fontSize: 11,
        }}
      >
        <span style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
          {icon}
          <span>{suffix || label}</span>
        </span>
        <strong style={{ color: "#f3f4f6", fontSize: 12, fontWeight: 600 }}>
          {value.toLocaleString("id-ID")}
        </strong>
      </div>
    );
  }

  return (
    <span
      title={label}
      style={{
        display: "inline-flex",
        alignItems: "center",
        gap: 5,
        height: 27,
        padding: "0 8px",
        color: "#9ca3af",
        whiteSpace: "nowrap",
        flex: "none",
        borderLeft: withDivider ? "1px solid rgba(255, 255, 255, 0.1)" : "none",
      }}
    >
      {icon}
      <strong style={{ color: "#f3f4f6", fontSize: 12.5, fontWeight: 600 }}>
        {value.toLocaleString("id-ID")}
      </strong>
      {!hideSuffix && suffix && (
        <small style={{ fontSize: 10.5, color: "#9ca3af" }}>{suffix}</small>
      )}
    </span>
  );
}

function ToolbarStatsDrawer({
  treesCount,
  approvedCount,
  reviewCount,
  scanCount,
  canEdit,
}: {
  treesCount: number;
  approvedCount: number;
  reviewCount: number;
  scanCount: number;
  canEdit: boolean;
}) {
  const wrapperRef = useRef<HTMLDivElement>(null);
  const wasCrampedRef = useRef<boolean | null>(null);
  const [minimized, setMinimized] = useState(false);
  const [hoverToggle, setHoverToggle] = useState(false);

  useEffect(() => {
    const toolbarRow = wrapperRef.current?.parentElement;
    if (!toolbarRow) return;

    const threshold = canEdit ? 1180 : 1020;
    const handleResize = () => {
      const width = toolbarRow.clientWidth;
      if (width <= 0) return;
      const isCramped = width < threshold;
      if (wasCrampedRef.current !== isCramped) {
        wasCrampedRef.current = isCramped;
        setMinimized(isCramped);
      }
    };

    handleResize();
    const observer = new ResizeObserver(handleResize);
    observer.observe(toolbarRow);
    return () => observer.disconnect();
  }, [canEdit]);

  return (
    <div
      ref={wrapperRef}
      style={{
        marginLeft: "auto",
        flex: "none",
        display: "inline-flex",
        alignItems: "center",
        height: 29,
        borderRadius: 6,
        background: "rgba(255, 255, 255, 0.05)",
        border: "1px solid rgba(255, 255, 255, 0.14)",
        overflow: "hidden",
      }}
    >
      <button
        type="button"
        onClick={() => setMinimized((v) => !v)}
        onMouseEnter={() => setHoverToggle(true)}
        onMouseLeave={() => setHoverToggle(false)}
        title={
          minimized ? "Tampilkan statistik" : "Sembunyikan statistik ke kanan"
        }
        aria-label={
          minimized ? "Tampilkan statistik" : "Sembunyikan statistik ke kanan"
        }
        aria-expanded={!minimized}
        style={{
          height: "100%",
          padding: minimized ? "0 8px" : "0 6px",
          display: "inline-flex",
          alignItems: "center",
          justifyContent: "center",
          gap: 5,
          border: 0,
          borderRight: minimized
            ? "none"
            : "1px solid rgba(255, 255, 255, 0.1)",
          background: hoverToggle
            ? "rgba(30, 86, 49, 0.35)"
            : minimized
            ? "rgba(255, 255, 255, 0.04)"
            : "transparent",
          color: hoverToggle || minimized ? "#86efac" : "#9ca3af",
          fontFamily: "inherit",
          fontSize: 11.5,
          fontWeight: 600,
          cursor: "pointer",
          flex: "none",
          transition: "background-color 0.15s ease, color 0.15s ease",
        }}
      >
        {minimized ? (
          <>
            <ChevronLeft size={14} strokeWidth={2.2} />
            <Trees size={13} />
            <span>{treesCount.toLocaleString("id-ID")}</span>
          </>
        ) : (
          <ChevronRight size={14} strokeWidth={2} />
        )}
      </button>

      <div
        style={{
          display: "inline-flex",
          alignItems: "center",
          maxWidth: minimized ? 0 : 480,
          opacity: minimized ? 0 : 1,
          overflow: "hidden",
          whiteSpace: "nowrap",
          pointerEvents: minimized ? "none" : "auto",
          transition:
            "max-width 0.22s cubic-bezier(0.22, 1, 0.36, 1), opacity 0.15s ease",
        }}
      >
        <Metric
          icon={<Trees size={13} />}
          label="Pohon terdaftar"
          value={treesCount}
          suffix="pohon"
        />
        <Metric
          icon={<CheckCheck size={13} />}
          label="Pengamatan disetujui"
          value={approvedCount}
          suffix={`/ ${treesCount} disetujui`}
          withDivider
        />
        <Metric
          icon={<Clock3 size={13} />}
          label="Perlu ditinjau"
          value={reviewCount}
          suffix="ditinjau"
          withDivider
        />
        <Metric
          icon={<ScanLine size={13} />}
          label="Pemindaian LiDAR"
          value={scanCount}
          suffix="scan"
          withDivider
        />
      </div>
    </div>
  );
}

function SearchField({
  value,
  onChange,
  placeholder,
  dark,
  flexGrow,
  style,
}: {
  value: string;
  onChange: Setter<string>;
  placeholder: string;
  dark?: boolean;
  flexGrow?: boolean;
  style?: CSSProperties;
}) {
  const [focused, setFocused] = useState(false);

  const containerStyle: CSSProperties = dark
    ? {
        flex: flexGrow ? "1 1 0%" : "0 1 250px",
        minWidth: flexGrow ? 0 : 110,
        height: 29,
        display: "flex",
        alignItems: "center",
        gap: 6,
        padding: "0 8px",
        boxSizing: "border-box",
        background: "rgba(255, 255, 255, 0.07)",
        border: `1px solid ${
          focused ? "#2e7d32" : "rgba(255, 255, 255, 0.14)"
        }`,
        borderRadius: 6,
        color: "#9ca3af",
        transition: "border-color 0.15s ease",
        ...style,
      }
    : {
        height: 36,
        display: "flex",
        alignItems: "center",
        gap: 8,
        padding: "0 11px",
        background: "#ffffff",
        border: `1px solid ${focused ? DARK_GREEN : "#dce0e3"}`,
        boxShadow: focused ? "0 0 0 3px rgba(30, 86, 49, 0.12)" : "none",
        borderRadius: 7,
        color: "#78818a",
        minWidth: 0,
        width: "100%",
        boxSizing: "border-box",
        transition: "border-color 0.15s ease, box-shadow 0.15s ease",
        ...style,
      };

  return (
    <label style={containerStyle}>
      <Search size={dark ? 13.5 : 15} style={{ flex: "none" }} />
      <input
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        placeholder={placeholder}
        style={{
          flex: 1,
          minWidth: 0,
          border: 0,
          outline: 0,
          boxShadow: "none",
          background: "transparent",
          fontFamily: "inherit",
          fontSize: dark ? 12 : 12.5,
          color: dark ? "#f3f4f6" : "#252b31",
        }}
      />
      {value && (
        <button
          type="button"
          aria-label="Hapus pencarian"
          onClick={() => onChange("")}
          style={{
            display: "grid",
            placeItems: "center",
            border: 0,
            padding: dark ? 2 : 4,
            background: "transparent",
            color: dark ? "#9ca3af" : "#7a838b",
            cursor: "pointer",
          }}
        >
          <X size={13.5} />
        </button>
      )}
    </label>
  );
}

export function MapToolbar(
  p: Pick<
    Props,
    | "site"
    | "survey"
    | "surveyId"
    | "canEdit"
    | "trees"
    | "scans"
    | "approvedCount"
    | "reviewCount"
    | "search"
    | "condition"
    | "plot"
    | "reviewStatus"
    | "areaIds"
    | "colorMode"
    | "mode"
    | "layers"
    | "layerId"
    | "showFilters"
    | "setSearch"
    | "setCondition"
    | "setPlot"
    | "setReviewStatus"
    | "setAreaIds"
    | "setColorMode"
    | "setMode"
    | "setLayerId"
    | "setShowFilters"
    | "setDialog"
  >
) {
  const isMobile = useIsCompact(900);
  const isNarrowPhone = useIsCompact(430);
  const [hoveredBtn, setHoveredBtn] = useState<string | null>(null);
  const [importModalOpen, setImportModalOpen] = useState(false);

  const isDemoContext = false;
  const trees = isDemoContext ? [] : p.trees;
  const scans = isDemoContext ? [] : p.scans.filter((scan) => !scan.is_demo);
  const approvedCount = isDemoContext ? 0 : p.approvedCount;
  const reviewCount = isDemoContext ? 0 : p.reviewCount;
  const scanCount = scans.filter(
    (scan) => scan.survey_id === p.surveyId
  ).length;

  const hasActiveFilter = Boolean(
    p.condition || p.plot || p.reviewStatus || p.layerId
  );

  const secondaryBtnStyle = (
    id: string,
    active = false,
    disabled = false
  ): CSSProperties => {
    const hovered = hoveredBtn === id && !disabled;
    return {
      height: 29,
      flex: "none",
      display: "inline-flex",
      alignItems: "center",
      justifyContent: "center",
      gap: 5,
      padding: isNarrowPhone ? "0 8px" : "0 10px",
      borderRadius: 6,
      border: `1px solid ${
        active ? "#2e7d32" : hovered ? "#2e7d32" : "rgba(255, 255, 255, 0.15)"
      }`,
      background: active
        ? "rgba(30, 86, 49, 0.4)"
        : hovered
        ? "rgba(30, 86, 49, 0.25)"
        : "rgba(255, 255, 255, 0.04)",
      color: active || hovered ? "#86efac" : "#d1d5db",
      fontFamily: "inherit",
      fontSize: 12,
      whiteSpace: "nowrap",
      cursor: disabled ? "not-allowed" : "pointer",
      opacity: disabled ? 0.45 : 1,
      transition:
        "background-color 0.15s ease, color 0.15s ease, border-color 0.15s ease",
    };
  };

  const ghostBtnStyle = (id: string): CSSProperties => {
    const hovered = hoveredBtn === id;
    return {
      height: 28,
      display: "inline-flex",
      alignItems: "center",
      gap: 6,
      padding: "0 9px",
      borderRadius: 6,
      border: "1px solid transparent",
      background: hovered ? "rgba(30, 86, 49, 0.25)" : "transparent",
      color: hovered ? "#86efac" : "#d1d5db",
      fontFamily: "inherit",
      fontSize: 12,
      whiteSpace: "nowrap",
      cursor: "pointer",
      transition: "background-color 0.15s ease, color 0.15s ease",
    };
  };

  const navSelectBoxStyle: CSSProperties = {
    height: 29,
    minWidth: 0,
    display: "inline-flex",
    alignItems: "center",
    gap: 6,
    padding: "0 8px",
    background: "rgba(255, 255, 255, 0.07)",
    border: "1px solid rgba(255, 255, 255, 0.14)",
    borderRadius: 6,
    fontSize: 11,
    color: "#9ca3af",
    boxSizing: "border-box",
  };

  const navSelectStyle: CSSProperties = {
    border: 0,
    outline: 0,
    background: "transparent",
    color: "#f3f4f6",
    fontFamily: "inherit",
    fontSize: 11.5,
    width: isMobile ? "100%" : "auto",
    maxWidth: isMobile ? "none" : 155,
    minWidth: 0,
    cursor: "pointer",
  };

  const modeSwitcher = (fullWidthMobile = false) => (
    <div
      role="group"
      aria-label="Mode tampilan peta"
      style={{
        height: 29,
        flex: fullWidthMobile ? "1 1 0%" : "none",
        display: "inline-flex",
        alignItems: "center",
        gap: 2,
        padding: 2,
        boxSizing: "border-box",
        background: "rgba(255, 255, 255, 0.06)",
        border: "1px solid rgba(255, 255, 255, 0.14)",
        borderRadius: 6,
      }}
    >
      {(
        [
          ["map", "Peta", MapIcon],
          ["3d", "3D", Box],
          ["split", "Split", Columns2],
        ] as const
      ).map(([key, label, Icon]) => {
        const isActive = p.mode === key;
        const isHovered = hoveredBtn === `mode-${key}`;
        return (
          <button
            key={key}
            type="button"
            aria-pressed={isActive}
            onClick={() => p.setMode(key)}
            onMouseEnter={() => setHoveredBtn(`mode-${key}`)}
            onMouseLeave={() => setHoveredBtn(null)}
            style={{
              height: 23,
              flex: fullWidthMobile ? "1 1 0%" : "none",
              display: "inline-flex",
              alignItems: "center",
              justifyContent: "center",
              gap: 5,
              padding: "0 8px",
              border: 0,
              borderRadius: 4,
              background: isActive
                ? DARK_GREEN
                : isHovered
                ? "rgba(255, 255, 255, 0.08)"
                : "transparent",
              color: isActive ? "#ffffff" : isHovered ? "#86efac" : "#d1d5db",
              fontWeight: isActive ? 600 : 400,
              fontFamily: "inherit",
              fontSize: 11.5,
              cursor: "pointer",
              transition: "color 0.15s ease, background-color 0.15s ease",
            }}
          >
            <Icon size={13} />
            {label}
          </button>
        );
      })}
    </div>
  );

  const colorSelect = (
    <label style={{ ...navSelectBoxStyle, flex: "none" }}>
      {!isNarrowPhone && <span>Warna</span>}
      <select
        aria-label="Mode warna pohon"
        value={p.colorMode}
        onChange={(e) => p.setColorMode(e.target.value)}
        style={{ ...navSelectStyle, width: "auto" }}
      >
        <option
          value="condition"
          style={{ color: "#191919", background: "#ffffff" }}
        >
          Kondisi pohon
        </option>
        <option
          value="review"
          style={{ color: "#191919", background: "#ffffff" }}
        >
          Status tinjauan
        </option>
        <option
          value="carbon"
          style={{ color: "#191919", background: "#ffffff" }}
        >
          Stok karbon
        </option>
        <option
          value="plot_grid"
          style={{ color: "#191919", background: "#ffffff" }}
        >
          Petak karbon 10×10 m
        </option>
      </select>
    </label>
  );

  const filterDrawerContent = (
    <>
      <div
        style={
          isMobile
            ? {
                display: "grid",
                gridTemplateColumns: "1fr 1fr",
                gap: 6,
              }
            : {
                display: "flex",
                alignItems: "center",
                gap: 7,
                flexWrap: "wrap",
                minHeight: 29,
              }
        }
      >
        <label style={navSelectBoxStyle}>
          <select
            aria-label="Filter kondisi"
            value={p.condition}
            onChange={(e) => p.setCondition(e.target.value)}
            style={navSelectStyle}
          >
            <option
              value=""
              style={{ color: "#191919", background: "#ffffff" }}
            >
              Semua kondisi
            </option>
            {Object.entries(conditionLabels)
              .filter(([key]) => key !== "healthy")
              .map(([key, value]) => (
                <option
                  key={key}
                  value={key}
                  style={{ color: "#191919", background: "#ffffff" }}
                >
                  {value}
                </option>
              ))}
          </select>
        </label>

        <label style={navSelectBoxStyle}>
          <select
            aria-label="Filter plot"
            value={p.plot}
            onChange={(e) => p.setPlot(e.target.value)}
            style={navSelectStyle}
          >
            <option
              value=""
              style={{ color: "#191919", background: "#ffffff" }}
            >
              Semua plot
            </option>
            {[...new Set(trees.map((tree) => tree.plot).filter(Boolean))]
              .sort()
              .map((value) => (
                <option
                  key={value}
                  style={{ color: "#191919", background: "#ffffff" }}
                >
                  {value}
                </option>
              ))}
          </select>
        </label>

        <label style={navSelectBoxStyle}>
          <select
            aria-label="Filter status tinjauan"
            value={p.reviewStatus}
            onChange={(e) => p.setReviewStatus(e.target.value)}
            style={navSelectStyle}
          >
            <option
              value=""
              style={{ color: "#191919", background: "#ffffff" }}
            >
              Semua status
            </option>
            <option
              value="approved"
              style={{ color: "#191919", background: "#ffffff" }}
            >
              Disetujui
            </option>
            <option
              value="submitted"
              style={{ color: "#191919", background: "#ffffff" }}
            >
              Menunggu tinjauan
            </option>
            <option
              value="draft"
              style={{ color: "#191919", background: "#ffffff" }}
            >
              Draf
            </option>
            <option
              value="changes_requested"
              style={{ color: "#191919", background: "#ffffff" }}
            >
              Perlu perbaikan
            </option>
            <option
              value="missing"
              style={{ color: "#191919", background: "#ffffff" }}
            >
              Tanpa pengamatan
            </option>
          </select>
        </label>

        {p.layers.length > 0 && (
          <label style={navSelectBoxStyle}>
            <select
              aria-label="Pilih overlay layer"
              value={p.layerId}
              onChange={(e) => p.setLayerId(e.target.value)}
              style={navSelectStyle}
            >
              <option
                value=""
                style={{ color: "#191919", background: "#ffffff" }}
              >
                Tanpa overlay
              </option>
              {p.layers.map((layer) => (
                <option
                  key={layer.id}
                  value={layer.id}
                  style={{ color: "#191919", background: "#ffffff" }}
                >
                  {layer.name}
                </option>
              ))}
            </select>
          </label>
        )}

        {!isMobile && (
          <>
            <button
              type="button"
              onClick={() => {
                p.setCondition("");
                p.setPlot("");
                p.setReviewStatus("");
                p.setLayerId("");
                p.setAreaIds(null);
              }}
              onMouseEnter={() => setHoveredBtn("reset-filter")}
              onMouseLeave={() => setHoveredBtn(null)}
              style={ghostBtnStyle("reset-filter")}
            >
              <RotateCcw size={12} /> Reset filter
            </button>

            <span
              style={{ color: "#9ca3af", fontSize: 11, marginLeft: "auto" }}
            >
              {p.areaIds ? p.areaIds.length : trees.length} pohon
            </span>
          </>
        )}
      </div>

      {isMobile && (
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            gap: 6,
            paddingTop: 4,
          }}
        >
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "1fr 1fr",
              gap: 6,
            }}
          >
            <Metric
              compactCard
              icon={<Trees size={12.5} style={{ color: "#86efac" }} />}
              label="Pohon terdaftar"
              value={trees.length}
              suffix="Total pohon"
            />
            <Metric
              compactCard
              icon={<CheckCheck size={12.5} style={{ color: "#86efac" }} />}
              label="Pengamatan disetujui"
              value={approvedCount}
              suffix="Disetujui"
            />
            <Metric
              compactCard
              icon={<Clock3 size={12.5} style={{ color: "#fbbf24" }} />}
              label="Perlu ditinjau"
              value={reviewCount}
              suffix="Ditinjau"
            />
            <Metric
              compactCard
              icon={<ScanLine size={12.5} style={{ color: "#60a5fa" }} />}
              label="Pemindaian LiDAR"
              value={scanCount}
              suffix="Scan LiDAR"
            />
          </div>

          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
            }}
          >
            <span style={{ color: "#9ca3af", fontSize: 11 }}>
              Menampilkan {p.areaIds ? p.areaIds.length : trees.length} pohon
            </span>
            <button
              type="button"
              onClick={() => {
                p.setCondition("");
                p.setPlot("");
                p.setReviewStatus("");
                p.setLayerId("");
                p.setAreaIds(null);
              }}
              onMouseEnter={() => setHoveredBtn("reset-filter")}
              onMouseLeave={() => setHoveredBtn(null)}
              style={ghostBtnStyle("reset-filter")}
            >
              <RotateCcw size={12} /> Reset filter
            </button>
          </div>
        </div>
      )}
    </>
  );

  return (
    <>
      {isMobile ? (
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            gap: 6,
          }}
        >
          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: 6,
            }}
          >
            <SearchField
              dark
              flexGrow
              value={p.search}
              onChange={p.setSearch}
              placeholder={
                isNarrowPhone
                  ? "Cari tag / spesies..."
                  : "Cari tag, spesies, plot..."
              }
            />

            <button
              type="button"
              aria-label="Filter dan statistik"
              onClick={() => p.setShowFilters(!p.showFilters)}
              onMouseEnter={() => setHoveredBtn("filter")}
              onMouseLeave={() => setHoveredBtn(null)}
              style={{
                ...secondaryBtnStyle(
                  "filter",
                  p.showFilters || hasActiveFilter
                ),
                position: "relative",
              }}
            >
              <SlidersHorizontal size={13} />
              {!isNarrowPhone && <span>Filter</span>}
              {hasActiveFilter && (
                <span
                  style={{
                    width: 6,
                    height: 6,
                    borderRadius: "50%",
                    background: "#86efac",
                  }}
                />
              )}
            </button>

            {p.canEdit && (
              <>
                <button
                  type="button"
                  title="Impor data"
                  aria-label="Impor data"
                  disabled={!p.survey}
                  onClick={() => setImportModalOpen(true)}
                  onMouseEnter={() => setHoveredBtn("import")}
                  onMouseLeave={() => setHoveredBtn(null)}
                  style={secondaryBtnStyle("import", false, !p.survey)}
                >
                  <Upload size={13} />
                  {!isNarrowPhone && <span>Impor</span>}
                </button>

                <button
                  type="button"
                  onClick={() => p.setDialog({ type: "tree" })}
                  onMouseEnter={() => setHoveredBtn("add-tree")}
                  onMouseLeave={() => setHoveredBtn(null)}
                  style={{
                    height: 29,
                    flex: "none",
                    display: "inline-flex",
                    alignItems: "center",
                    gap: 4,
                    padding: "0 10px",
                    borderRadius: 6,
                    border: "1px solid #2a7543",
                    background:
                      hoveredBtn === "add-tree" ? DARK_GREEN_HOVER : DARK_GREEN,
                    color: "#ffffff",
                    fontFamily: "inherit",
                    fontSize: 12,
                    fontWeight: 600,
                    whiteSpace: "nowrap",
                    cursor: "pointer",
                  }}
                >
                  <Plus size={14} />
                  <span>Pohon</span>
                </button>
              </>
            )}
          </div>

          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: 6,
            }}
          >
            {modeSwitcher(true)}
            {colorSelect}
          </div>
        </div>
      ) : (
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 7,
            flexWrap: "nowrap",
            minHeight: 29,
            overflow: "hidden",
          }}
        >
          <SearchField
            dark
            value={p.search}
            onChange={p.setSearch}
            placeholder="Cari tag pohon, spesies, atau plot…"
          />

          <button
            type="button"
            onClick={() => p.setShowFilters(!p.showFilters)}
            onMouseEnter={() => setHoveredBtn("filter")}
            onMouseLeave={() => setHoveredBtn(null)}
            style={secondaryBtnStyle("filter", p.showFilters)}
          >
            <SlidersHorizontal size={13} /> Filter
          </button>

          {colorSelect}
          {modeSwitcher(false)}

          {p.canEdit && (
            <>
              <button
                type="button"
                disabled={!p.survey}
                onClick={() => setImportModalOpen(true)}
                onMouseEnter={() => setHoveredBtn("import")}
                onMouseLeave={() => setHoveredBtn(null)}
                style={secondaryBtnStyle("import", false, !p.survey)}
              >
                <Upload size={13} /> Impor data
              </button>

              <button
                type="button"
                onClick={() => p.setDialog({ type: "tree" })}
                onMouseEnter={() => setHoveredBtn("add-tree")}
                onMouseLeave={() => setHoveredBtn(null)}
                style={{
                  height: 29,
                  flex: "none",
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 6,
                  padding: "0 12px",
                  borderRadius: 6,
                  border: "1px solid #2a7543",
                  background:
                    hoveredBtn === "add-tree" ? DARK_GREEN_HOVER : DARK_GREEN,
                  color: "#ffffff",
                  fontFamily: "inherit",
                  fontSize: 12,
                  fontWeight: 600,
                  whiteSpace: "nowrap",
                  cursor: "pointer",
                  boxShadow: "0 1px 2px rgba(0, 0, 0, 0.25)",
                  transition: "background-color 0.15s ease",
                }}
              >
                <Plus size={14} /> Tambah pohon
              </button>
            </>
          )}

          <ToolbarStatsDrawer
            treesCount={trees.length}
            approvedCount={approvedCount}
            reviewCount={reviewCount}
            scanCount={scanCount}
            canEdit={p.canEdit}
          />
        </div>
      )}

      {p.showFilters && filterDrawerContent}

      {p.areaIds && (
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 6,
            minHeight: 26,
            color: "#d1d5db",
            fontSize: 11.5,
          }}
        >
          <MapPin size={13} style={{ color: "#86efac", flex: "none" }} />
          <span>{p.areaIds.length} pohon dalam area terpilih</span>
          <button
            type="button"
            onClick={() => p.setAreaIds(null)}
            onMouseEnter={() => setHoveredBtn("clear-area")}
            onMouseLeave={() => setHoveredBtn(null)}
            style={{ ...ghostBtnStyle("clear-area"), marginLeft: "auto" }}
          >
            Hapus area <X size={12} />
          </button>
        </div>
      )}

      {importModalOpen &&
        p.survey &&
        createPortal(
          <DataImportModal
            site={p.site}
            survey={p.survey}
            onClose={() => setImportModalOpen(false)}
            onSaved={(message) => {
              setImportModalOpen(false);
              window.dispatchEvent(
                new CustomEvent("primestep:data-imported", { detail: message })
              );
            }}
          />,
          document.body
        )}
    </>
  );
}

export default function MapPage(p: Props) {
  const isTablet = useIsCompact(900);
  const [selectedPlotId, setSelectedPlotId] = useState<string | null>(null);
  // Permintaan zoom ke plot dari Panel data; seq naik setiap kali dipilih agar
  // memilih ulang plot yang sama tetap mengarahkan kamera.
  const [plotFocus, setPlotFocus] = useState<{
    id: string;
    seq: number;
  } | null>(null);
  useEffect(() => {
    setSelectedPlotId(null);
  }, [p.surveyId]);
  const selectPlot = (id: string | null, fromTree = false) => {
    setSelectedPlotId(id);
    // Klik area plot memilih plot secara mandiri. Klik pohon boleh sekaligus
    // menandai plot induknya tanpa menutup detail pohon yang baru dipilih.
    if (id && !fromTree) p.setSelectedId(null);
  };

  // Ukuran area peta (bukan layar): panel kanan dan laci inventaris menyesuaikan
  // lebar area peta, jadi saat split dengan LiDAR keduanya hanya ada di sisi peta.
  const [paneEl, setPaneEl] = useState<HTMLDivElement | null>(null);
  const [paneW, setPaneW] = useState(1000);
  useEffect(() => {
    if (!paneEl) return;
    const update = () => setPaneW(paneEl.clientWidth || 1000);
    update();
    const ro = new ResizeObserver(update);
    ro.observe(paneEl);
    return () => ro.disconnect();
  }, [paneEl]);
  const paneNarrow = paneW < 760;
  const paneSmall = paneW < 520;

  const review = p.page === "review";
  const isDemoContext = false;
  const trees = isDemoContext ? [] : p.trees;
  const visibleTrees = isDemoContext ? [] : p.visible;
  const scans = isDemoContext ? [] : p.scans.filter((scan) => !scan.is_demo);
  const selectedId = isDemoContext ? null : p.selectedId;
  const observedCount = isDemoContext ? 0 : p.observedCount;

  const [drawerOpen, setDrawerOpen] = useState(false);
  const drawerDragStart = useRef<number | null>(null);
  const suppressDrawerClick = useRef(false);
  const [drawerSearch, setDrawerSearch] = useState("");

  const [hoveredRowId, setHoveredRowId] = useState<string | null>(null);
  const [hoveredLinkId, setHoveredLinkId] = useState<string | null>(null);
  const [exportHovered, setExportHovered] = useState(false);
  const [drawerHandleHover, setDrawerHandleHover] = useState(false);

  // Sinkronisasi & tampilan layer GeoTIFF (.tiff)
  const [multispectral, setMultispectral] = useState<any | null>(null);
  const [showMultispectral, setShowMultispectral] = useState(true);
  const [multispectralOpacity, setMultispectralOpacity] = useState(0.85);
  const [multispectralFocusSeq, setMultispectralFocusSeq] = useState(0);
  const [msLayerKey, setMsLayerKey] = useState("");
  const justImportedTiffRef = useRef(false);
  const msInitRef = useRef("");
  const msSurveyRef = useRef("");
  const refreshRef = useRef(p.refresh);
  refreshRef.current = p.refresh;

  const layersRef = useRef(p.layers);
  layersRef.current = p.layers;

  useEffect(() => {
    const handleImported = (event: Event) => {
      const msg = (event as CustomEvent<string>).detail;
      if (msg && /geotiff|tiff/i.test(msg)) {
        justImportedTiffRef.current = true;
      }
      p.setRefresh(refreshRef.current + 1);
      if (msg) p.notify(msg);
    };
    window.addEventListener("primestep:data-imported", handleImported);
    return () =>
      window.removeEventListener("primestep:data-imported", handleImported);
  }, [p.setRefresh, p.notify]);

  useEffect(() => {
    const controller = new AbortController();

    // Bersihkan raster hanya ketika survei benar-benar berganti. Refresh data
    // pada survei yang sama tidak boleh mematikan overlay yang sedang aktif.
    const surveyChanged = msSurveyRef.current !== p.surveyId;
    if (surveyChanged) {
      msSurveyRef.current = p.surveyId;
      setMultispectral(null);
      setMsLayerKey("");
      setShowMultispectral(false);
    }

    if (!p.surveyId) return () => controller.abort();

    fetch(`/api/surveys/${encodeURIComponent(p.surveyId)}/multispectral`, {
      credentials: "include",
      headers: getAuthHeaders(),
      signal: controller.signal,
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((res) => {
        if (controller.signal.aborted) return;
        const tileUrl = res?.tile_url || res?.url || res?.tiles?.[0];
        if (res && (res.available || tileUrl)) {
          setMultispectral({
            ...res,
            id: `survey-multispectral:${p.surveyId}`,
            survey_id: p.surveyId,
            tile_url:
              tileUrl ||
              `/api/surveys/${encodeURIComponent(
                p.surveyId
              )}/multispectral/tiles/{z}/{x}/{y}.png`,
          });
          // Tampilkan otomatis hanya saat layer pertama kali muncul (bukan tiap refresh),
          // dan jangan auto-muat di mode hemat data kecuali baru saja diunggah.
          const initKey = `${p.surveyId}|${tileUrl || ""}`;
          if (msInitRef.current !== initKey) {
            msInitRef.current = initKey;
            setShowMultispectral(!isLite() || justImportedTiffRef.current);
          }
          if (justImportedTiffRef.current) {
            justImportedTiffRef.current = false;
            setMultispectralFocusSeq((n) => n + 1);
          }
        } else {
          // Fallback jika backend menyimpan GeoTIFF sebagai layer umum.
          // Prioritaskan orthophoto/RGB agar foto udara tetap menjadi dasar peta.
          const rasterLayers = layersRef.current.filter(
            (l) => l.survey_id === p.surveyId && Boolean(l.tile_url)
          );
          const fallbackLayer =
            rasterLayers.find(isOrthophotoLayer) || rasterLayers[0];
          setMultispectral(fallbackLayer || null);
          if (fallbackLayer) {
            setShowMultispectral(true);
            if (justImportedTiffRef.current) {
              justImportedTiffRef.current = false;
              setMultispectralFocusSeq((n) => n + 1);
            }
          }
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) setMultispectral(null);
      });

    return () => controller.abort();
  }, [p.surveyId, p.refresh]);

  const activeScanId = scans.some((scan) => scan.id === p.scanId)
    ? p.scanId
    : "";

  // Daftar layer multispektral untuk dropdown di panel kanan
  const msLayers = useMemo(() => {
    const list: any[] = [];
    const seen = new Set<string>();
    const add = (layer: any) => {
      if (!layer?.tile_url || layer.survey_id !== p.surveyId) return;
      const key = layerKey(layer);
      if (!key || seen.has(key)) return;
      seen.add(key);
      list.push(layer);
    };
    add(multispectral);
    p.layers.forEach(add);
    return list;
  }, [multispectral, p.layers, p.surveyId]);

  const activeMs =
    msLayers.find((layer) => layerKey(layer) === msLayerKey) ||
    msLayers.find(isOrthophotoLayer) ||
    msLayers[0] ||
    null;

  // Jika tersedia, orthophoto menjadi raster dasar secara otomatis.
  useEffect(() => {
    if (msLayers.some(isOrthophotoLayer)) setShowMultispectral(true);
  }, [msLayers]);

  // Klik layer di panel: tampilkan layernya lalu arahkan kamera peta ke datanya
  const selectMsLayer = (key: string) => {
    setMsLayerKey(key);
    setShowMultispectral(true);
    setMultispectralFocusSeq((n) => n + 1);
  };

  const deleteMsLayer = async (layer: any) => {
    try {
      await apiDelete(DELETE_ENDPOINTS.multispectral(p.surveyId, layer));
      if (layerKey(layer) === layerKey(multispectral || {}))
        setMultispectral(null);
      if (layerKey(layer) === msLayerKey) setMsLayerKey("");
      p.notify("Layer GeoTIFF dihapus");
      p.setRefresh(p.refresh + 1);
    } catch (err: any) {
      p.notify(err?.message || "Gagal menghapus layer");
      throw err;
    }
  };

  const deleteScan = async (scan: any) => {
    try {
      await apiDelete(DELETE_ENDPOINTS.scan(scan));
      if (scan.id === p.scanId) p.setScanId("");
      p.notify("Scan LiDAR dihapus");
      p.setRefresh(p.refresh + 1);
    } catch (err: any) {
      p.notify(err?.message || "Gagal menghapus scan");
      throw err;
    }
  };

  // Tabel dirender bertahap: ribuan baris sekaligus membuat panel macet.
  const [tableLimit, setTableLimit] = useState(TABLE_PAGE);
  useEffect(() => setTableLimit(TABLE_PAGE), [visibleTrees, drawerSearch]);
  const inventory = useMemo(
    () =>
      visibleTrees.filter((tree) => {
        const q = drawerSearch.trim().toLowerCase();
        return (
          !q ||
          [tree.tag, tree.species, tree.plot].some((v) =>
            String(v || "")
              .toLowerCase()
              .includes(q)
          )
        );
      }),
    [visibleTrees, drawerSearch]
  );

  const split = p.mode === "split";
  const isTableExpanded = drawerOpen || p.showTable;
  const activeLayer = p.layers.find((layer) => layer.id === p.layerId);

  const toggleDrawer = () => {
    const next = !isTableExpanded;
    setDrawerOpen(next);
    p.setShowTable(next);
  };

  return (
    <div
      style={{
        position: "relative",
        width: "100%",
        height: "100%",
        minWidth: 0,
        minHeight: 0,
        flex: 1,
        display: "flex",
        flexDirection: "column",
        overflow: "hidden",
        color: "#3e454c",
        background: "#f7f8f9",
        fontFamily: t.font,
      }}
    >
      <ErrorNote message={p.error} />

      <section
        style={{
          position: "relative",
          isolation: "isolate",
          flex: "1 1 auto",
          minHeight: 360,
          overflow: "hidden",
          background: "#e7e9e9",
        }}
      >
        {/* Kanvas Peta 2D / 3D LiDAR */}
        <div
          style={{
            position: "absolute",
            inset: 0,
            display: "flex",
            flexDirection: isTablet && split ? "column" : "row",
            minWidth: 0,
            minHeight: 0,
          }}
        >
          <Suspense
            fallback={
              <div
                style={{
                  width: "100%",
                  height: "100%",
                  display: "grid",
                  placeItems: "center",
                  background: "#eef0f1",
                }}
              >
                <Spinner label="Menyiapkan peta…" />
              </div>
            }
          >
            {p.mode !== "3d" && (
              <TreeMap
                site={p.site}
                surveyId={p.surveyId}
                refresh={p.refresh}
                trees={visibleTrees}
                allTrees={trees}
                selectedId={selectedId}
                selectedPlotId={selectedPlotId}
                plotFocus={plotFocus}
                onSelect={p.selectTree}
                onSelectPlot={selectPlot}
                // Bila beberapa fitur bertumpuk, pilih fitur paling atas; tidak membuka popup kandidat.
                onCandidates={(ids) => {
                  if (ids[0]) p.selectTree(ids[0]);
                }}
                onAdd={(coordinates) =>
                  p.setDialog({ type: "tree", coordinates })
                }
                onGeometry={(id, geometry) =>
                  p.setDialog({
                    type: "tree",
                    tree: trees.find((tree) => tree.id === id),
                    geometry,
                  })
                }
                onMove={(id, coordinates) =>
                  p.setDialog({
                    type: "move",
                    tree: trees.find((tree) => tree.id === id),
                    coordinates,
                  })
                }
                onArea={(ids) => p.setAreaIds(ids)}
                canEdit={p.canEdit}
                colorMode={p.colorMode}
                carbonValues={p.carbonValues}
                layer={activeLayer}
                multispectral={
                  showMultispectral && activeMs
                    ? {
                        ...activeMs,
                        opacity: multispectralOpacity,
                        focusSeq: multispectralFocusSeq,
                      }
                    : null
                }
                style={
                  split
                    ? {
                        flex: "1 1 50%",
                        minWidth: 0,
                        minHeight: 0,
                        borderRight: isTablet ? "none" : `1px solid ${t.line}`,
                        borderBottom: isTablet ? `1px solid ${t.line}` : "none",
                      }
                    : { width: "100%", height: "100%" }
                }
              />
            )}

            {(p.mode === "3d" || split) && (
              <div
                style={{
                  flex: split ? "1 1 50%" : "1 1 100%",
                  minWidth: 0,
                  minHeight: 0,
                  position: "relative",
                }}
              >
                <PointCloudView
                  surveyId={p.surveyId}
                  scans={scans}
                  scanId={activeScanId}
                  onScanChange={p.setScanId}
                  trees={visibleTrees}
                  selectedId={selectedId}
                  onTreeSelect={p.selectTree}
                  canEdit={p.canEdit}
                  onRefresh={() => p.setRefresh(p.refresh + 1)}
                  notify={p.notify}
                />
              </div>
            )}
          </Suspense>
        </div>

        {/*
          Overlay yang ukurannya sama dengan area peta. Panel kanan dan laci inventaris
          berada di dalamnya, sehingga saat mode split keduanya hanya menutupi sisi peta
          (tidak menutupi tampilan LiDAR). Pada mode 3D penuh tidak ada area peta,
          jadi overlay tidak dirender.
        */}
        {p.mode !== "3d" && (
          <div
            style={{
              position: "absolute",
              inset: 0,
              display: "flex",
              flexDirection: isTablet && split ? "column" : "row",
              pointerEvents: "none",
              zIndex: 11,
            }}
          >
            <div
              ref={setPaneEl}
              style={{
                position: "relative",
                // Saat split: tepat 50% (tanpa flex-grow) supaya hanya menutupi sisi peta.
                // Dengan flex-grow, satu-satunya anak overlay ini melebar penuh.
                flex: split ? "0 0 50%" : "1 1 100%",
                minWidth: 0,
                minHeight: 0,
                pointerEvents: "none",
              }}
            >
              <div style={{ display: "contents", pointerEvents: "auto" }}>
                {/* Panel kanan: Detail pohon + Data layer multispektral */}
                {!isDemoContext && (
                  <MapRightPanel
                    site={p.site}
                    survey={p.survey}
                    surveys={p.surveys}
                    user={p.user}
                    trees={trees}
                    carbonValues={p.carbonValues}
                    selectedTree={p.selectedTree}
                    selectedPlotId={selectedPlotId}
                    onSelectPlot={(id) => selectPlot(id, false)}
                    onFocusPlot={(id) =>
                      setPlotFocus((prev) => ({
                        id,
                        seq: (prev?.seq ?? 0) + 1,
                      }))
                    }
                    onAnalyzeCarbon={() => p.navigate("carbon")}
                    refresh={p.refresh}
                    isTableExpanded={isTableExpanded}
                    isSmallMobile={paneSmall}
                    msLayers={msLayers}
                    activeLayerKey={activeMs ? layerKey(activeMs) : ""}
                    showLayer={showMultispectral}
                    opacity={multispectralOpacity}
                    scans={scans.filter(
                      (scan) => scan.survey_id === p.surveyId
                    )}
                    activeScanId={activeScanId}
                    canEdit={p.canEdit}
                    onSelectScan={p.setScanId}
                    onDeleteLayer={deleteMsLayer}
                    onDeleteScan={deleteScan}
                    onSelectLayer={selectMsLayer}
                    onToggleLayer={setShowMultispectral}
                    onOpacity={setMultispectralOpacity}
                    onClearTree={() => p.setSelectedId(null)}
                    onEdit={(tree) => p.setDialog({ type: "tree", tree })}
                    onSaved={() => p.setRefresh(p.refresh + 1)}
                    onInspect={() => p.setMode("3d")}
                    notify={p.notify}
                  />
                )}

                {/* Laci Tabel Inventaris Bawah (terpusat di area peta) */}
                <div
                  style={{
                    position: "absolute",
                    left: "50%",
                    transform: "translateX(-50%)",
                    bottom: 0,
                    width: isTableExpanded
                      ? paneNarrow
                        ? "calc(100% - 24px)"
                        : "min(760px, calc(100% - 460px))"
                      : "auto",
                    minWidth: isTableExpanded
                      ? paneNarrow
                        ? undefined
                        : 460
                      : paneSmall
                      ? 200
                      : 270,
                    maxWidth: "calc(100% - 24px)",
                    height: isTableExpanded ? (paneSmall ? "60%" : "46%") : 36,
                    background: "#ffffff",
                    border: "1px solid #dfe3e7",
                    borderBottom: 0,
                    borderRadius: "9px 9px 0 0",
                    boxShadow: "0 -4px 18px rgba(25, 25, 25, 0.1)",
                    display: "flex",
                    flexDirection: "column",
                    zIndex: 11,
                    transition: "height 0.22s ease, width 0.22s ease",
                  }}
                >
                  <div
                    role="button"
                    tabIndex={0}
                    aria-expanded={isTableExpanded}
                    onPointerDown={(e) => {
                      drawerDragStart.current = e.clientY;
                      suppressDrawerClick.current = false;
                    }}
                    onPointerMove={(e) => {
                      if (drawerDragStart.current === null) return;
                      const delta = drawerDragStart.current - e.clientY;
                      if (Math.abs(delta) > 16) {
                        suppressDrawerClick.current = true;
                        const next = delta > 0;
                        setDrawerOpen(next);
                        p.setShowTable(next);
                        drawerDragStart.current = null;
                      }
                    }}
                    onPointerUp={() => {
                      drawerDragStart.current = null;
                    }}
                    onClick={() => {
                      if (suppressDrawerClick.current) {
                        suppressDrawerClick.current = false;
                        return;
                      }
                      toggleDrawer();
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        toggleDrawer();
                      }
                    }}
                    onMouseEnter={() => setDrawerHandleHover(true)}
                    onMouseLeave={() => setDrawerHandleHover(false)}
                    style={{
                      height: 36,
                      flex: "none",
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      gap: 12,
                      padding: "0 12px",
                      background: drawerHandleHover ? "#f4f6f5" : "#ffffff",
                      borderBottom: isTableExpanded
                        ? "1px solid #eceff2"
                        : "none",
                      borderRadius: "9px 9px 0 0",
                      cursor: "pointer",
                      userSelect: "none",
                      whiteSpace: "nowrap",
                    }}
                  >
                    <div
                      style={{
                        display: "inline-flex",
                        alignItems: "center",
                        gap: 8,
                      }}
                    >
                      <span
                        style={{
                          fontSize: 12,
                          fontWeight: 700,
                          color: "#191919",
                        }}
                      >
                        {review ? "Antrean tinjauan" : "Inventaris pohon"}
                      </span>
                      <span
                        style={{
                          padding: "1px 8px",
                          borderRadius: 99,
                          background: DARK_GREEN_SOFT,
                          color: DARK_GREEN,
                          fontSize: 11,
                          fontWeight: 700,
                        }}
                      >
                        {inventory.length}
                      </span>
                      {isTableExpanded && !paneSmall && (
                        <span style={{ fontSize: 11.5, color: "#68717a" }}>
                          · {observedCount.toLocaleString("id-ID")} teramati
                        </span>
                      )}
                    </div>

                    <span
                      style={{
                        display: "inline-flex",
                        alignItems: "center",
                        gap: 4,
                        fontSize: 11.5,
                        fontWeight: 600,
                        color: "#525b64",
                      }}
                    >
                      {isTableExpanded && !paneSmall && <span>Tutup</span>}
                      {isTableExpanded ? (
                        <ChevronDown size={15} />
                      ) : (
                        <ChevronUp size={15} />
                      )}
                    </span>
                  </div>

                  {isTableExpanded && (
                    <div
                      style={{
                        flex: 1,
                        minHeight: 0,
                        display: "flex",
                        flexDirection: "column",
                      }}
                    >
                      <div
                        style={{
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "space-between",
                          gap: 10,
                          padding: "8px 12px",
                          borderBottom: "1px solid #eceff2",
                          background: "#fafbfb",
                          flex: "none",
                        }}
                      >
                        <div style={{ flex: "0 1 260px", minWidth: 0 }}>
                          <SearchField
                            value={drawerSearch}
                            onChange={setDrawerSearch}
                            placeholder="Filter tag, spesies, atau plot…"
                          />
                        </div>

                        {p.survey && (
                          <a
                            href={`/api/exports/trees?${query({
                              site_id: p.site.id,
                              survey_id: p.surveyId,
                              format: "csv",
                            })}`}
                            onMouseEnter={() => setExportHovered(true)}
                            onMouseLeave={() => setExportHovered(false)}
                            style={{
                              height: 34,
                              display: "inline-flex",
                              alignItems: "center",
                              gap: 6,
                              padding: "0 12px",
                              borderRadius: 7,
                              border: `1px solid ${
                                exportHovered ? DARK_GREEN : "#d5dbe0"
                              }`,
                              background: exportHovered
                                ? DARK_GREEN_TINT
                                : "#ffffff",
                              color: exportHovered ? DARK_GREEN : "#252b31",
                              textDecoration: "none",
                              fontSize: 12,
                              fontWeight: 600,
                              whiteSpace: "nowrap",
                            }}
                          >
                            <Download size={14} />
                            <span>Ekspor CSV</span>
                          </a>
                        )}
                      </div>

                      <div style={{ flex: 1, overflow: "auto", minHeight: 0 }}>
                        {inventory.length > 0 ? (
                          <table
                            style={{
                              width: "100%",
                              borderCollapse: "collapse",
                            }}
                          >
                            <thead>
                              <tr>
                                <th style={th}>Tag</th>
                                <th style={th}>Spesies</th>
                                <th style={th}>Plot</th>
                                <th style={th}>Kondisi</th>
                                <th style={th}>DBH (cm)</th>
                                <th style={th}>Tinggi (m)</th>
                                <th style={th}>Karbon (kg)</th>
                                <th style={th}>Status</th>
                                <th style={th} />
                              </tr>
                            </thead>
                            <tbody>
                              {inventory.slice(0, tableLimit).map((tree) => {
                                const isSelected = tree.id === selectedId;
                                const isRowHovered = hoveredRowId === tree.id;
                                const cond =
                                  tree.condition ||
                                  tree.observation?.condition ||
                                  "unknown";
                                const carbon = p.carbonValues[tree.id];

                                return (
                                  <tr
                                    key={tree.id}
                                    onClick={() => p.selectTree(tree.id)}
                                    onMouseEnter={() =>
                                      setHoveredRowId(tree.id)
                                    }
                                    onMouseLeave={() => setHoveredRowId(null)}
                                    style={{
                                      background: isSelected
                                        ? DARK_GREEN_TINT
                                        : isRowHovered
                                        ? "#f8faf9"
                                        : "#ffffff",
                                      cursor: "pointer",
                                    }}
                                  >
                                    <td style={{ ...td, fontWeight: 700 }}>
                                      {tree.tag}
                                    </td>
                                    <td style={{ ...td, fontStyle: "italic" }}>
                                      {tree.species || "—"}
                                    </td>
                                    <td style={td}>{tree.plot || "—"}</td>
                                    <td style={td}>
                                      {conditionLabels[cond] || cond}
                                    </td>
                                    <td style={td}>
                                      {tree.observation?.dbh_cm != null
                                        ? formatNumber(
                                            tree.observation.dbh_cm,
                                            1
                                          )
                                        : "—"}
                                    </td>
                                    <td style={td}>
                                      {tree.observation?.height_m != null
                                        ? formatNumber(
                                            tree.observation.height_m,
                                            1
                                          )
                                        : "—"}
                                    </td>
                                    <td style={td}>
                                      {carbon != null
                                        ? formatNumber(carbon, 1)
                                        : "—"}
                                    </td>
                                    <td style={td}>
                                      <Badge
                                        value={
                                          tree.observation?.status || "draft"
                                        }
                                      />
                                    </td>
                                    <td style={{ ...td, textAlign: "right" }}>
                                      <button
                                        type="button"
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          p.selectTree(tree.id);
                                        }}
                                        onMouseEnter={() =>
                                          setHoveredLinkId(tree.id)
                                        }
                                        onMouseLeave={() =>
                                          setHoveredLinkId(null)
                                        }
                                        style={{
                                          border: 0,
                                          background: "transparent",
                                          color:
                                            hoveredLinkId === tree.id
                                              ? DARK_GREEN_HOVER
                                              : DARK_GREEN,
                                          fontFamily: "inherit",
                                          fontSize: 12,
                                          fontWeight: 600,
                                          cursor: "pointer",
                                        }}
                                      >
                                        {isSelected ? "Terpilih" : "Lihat"}
                                      </button>
                                    </td>
                                  </tr>
                                );
                              })}
                              {inventory.length > tableLimit && (
                                <tr>
                                  <td
                                    colSpan={9}
                                    style={{
                                      padding: "10px 12px",
                                      textAlign: "center",
                                      fontSize: 12,
                                      color: "#5b6670",
                                    }}
                                  >
                                    Menampilkan {tableLimit.toLocaleString("id-ID")} dari{" "}
                                    {inventory.length.toLocaleString("id-ID")} pohon.{" "}
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setTableLimit((n) => n + TABLE_PAGE)
                                      }
                                      style={{
                                        border: "1px solid #dfe3e7",
                                        background: "#ffffff",
                                        borderRadius: 6,
                                        padding: "4px 10px",
                                        fontSize: 12,
                                        fontWeight: 600,
                                        cursor: "pointer",
                                        marginLeft: 6,
                                      }}
                                    >
                                      Tampilkan {TABLE_PAGE} lagi
                                    </button>
                                  </td>
                                </tr>
                              )}
                            </tbody>
                          </table>
                        ) : (
                          <div style={{ padding: 20 }}>
                            <Empty title="Tidak ada pohon yang sesuai">
                              Ubah kata kunci pencarian atau reset filter untuk
                              melihat seluruh inventaris kawasan.
                            </Empty>
                          </div>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
