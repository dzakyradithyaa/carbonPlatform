import { useEffect, useMemo, useState } from "react";
import type { ReactNode } from "react";
import { api, query } from "../api";
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  ArrowUpRight,
  Crosshair,
  PanelRight,
  Search,
  Trash2,
  X,
} from "lucide-react";
import type { Scan, Site, Survey, Tree, User } from "../types";
import {
  buildPlotInventory,
  groupTreesByIdentity,
  normalizePlotCode,
} from "../utils/plotInventory";
import TreePanel from "./TreePanel";
import type { PlotSummary } from "./TreePanel";
import {
  Btn,
  FONT_STACK,
  IconButton,
  InfoCard,
  P,
  Pill,
  RADIUS,
  Switch,
  card,
  useHover,
} from "./mapPanelUi";
import { useLiteMode } from "../utils/netProfile";

export type MsLayer = {
  id?: string;
  name?: string;
  composite?: string;
  crs?: string;
  bounds?: number[];
  tile_url?: string;
  [key: string]: any;
};

/** Kunci unik layer (dipakai MapPage dan panel ini). */
export const layerKey = (layer: MsLayer): string =>
  String(layer.id || layer.tile_url || layer.name || "");

type Props = {
  site: Site;
  survey?: Survey;
  surveys: Survey[];
  user: User;
  trees: Tree[];
  carbonValues: Record<string, number>;
  selectedTree?: Tree;
  selectedPlotId?: string | null;
  onSelectPlot?: (id: string | null) => void;
  /** Dipanggil saat pengguna memilih plot dari dropdown, untuk zoom peta ke plot. */
  onFocusPlot?: (id: string) => void;
  onAnalyzeCarbon: () => void;
  refresh: number;
  isTableExpanded: boolean;
  isSmallMobile: boolean;
  msLayers: MsLayer[];
  activeLayerKey: string;
  showLayer: boolean;
  opacity: number;
  scans: Scan[];
  activeScanId: string;
  canEdit: boolean;
  onSelectLayer: (key: string) => void;
  onToggleLayer: (visible: boolean) => void;
  onOpacity: (value: number) => void;
  onDeleteLayer: (layer: MsLayer) => Promise<void>;
  onSelectScan: (id: string) => void;
  onDeleteScan: (scan: Scan) => Promise<void>;
  onClearTree: () => void;
  onEdit: (tree: Tree) => void;
  onSaved: () => void;
  onInspect: () => void;
  notify: (message: string) => void;
};

const MINI_KEY = "primestep:right-panel-min";

/** Satu kelompok panel: judul bisa dilipat, isinya kartu putih di atas dasar hijau-abu. */
function Section({
  title,
  subtitle,
  badge,
  open,
  onToggle,
  action,
  children,
}: {
  title: string;
  subtitle: string;
  badge?: number;
  open: boolean;
  onToggle: () => void;
  action?: ReactNode;
  children: ReactNode;
}) {
  const [hover, bind] = useHover();
  return (
    <section style={{ marginTop: 4 }}>
      <div
        {...bind}
        style={{
          display: "flex",
          alignItems: "center",
          minHeight: 36,
          borderRadius: RADIUS.control,
          background: hover ? P.hover : "transparent",
          transition: "background-color 0.15s ease",
        }}
      >
        <button
          type="button"
          onClick={onToggle}
          aria-expanded={open}
          style={{
            flex: 1,
            minWidth: 0,
            minHeight: 36,
            display: "flex",
            alignItems: "center",
            gap: 8,
            padding: "4px 6px 4px 8px",
            border: 0,
            borderRadius: RADIUS.control,
            background: "inherit",
            color: P.text,
            fontFamily: "inherit",
            textAlign: "left",
            cursor: "pointer",
          }}
        >
          <span style={{ flex: 1, minWidth: 0 }}>
            <span
              style={{
                display: "flex",
                alignItems: "center",
                gap: 6,
                fontSize: 12,
                fontWeight: 600,
              }}
            >
              {title}
              {badge != null && badge > 0 && <Pill>{badge}</Pill>}
            </span>
            <span
              style={{
                display: "block",
                marginTop: 1,
                fontSize: 11,
                color: P.text2,
                whiteSpace: "nowrap",
                overflow: "hidden",
                textOverflow: "ellipsis",
              }}
            >
              {subtitle}
            </span>
          </span>
          {open ? (
            <ChevronUp size={12.5} strokeWidth={2} color={P.text2} />
          ) : (
            <ChevronDown size={12.5} strokeWidth={2} color={P.text2} />
          )}
        </button>
        {action && (
          <span style={{ flex: "none", paddingRight: 4 }}>{action}</span>
        )}
      </div>
      {open && <div style={{ paddingTop: 4 }}>{children}</div>}
    </section>
  );
}

/** Tombol hapus dengan konfirmasi inline (Hapus / Batal) agar tidak terhapus tak sengaja. */
function RowDelete({
  label,
  onConfirm,
}: {
  label: string;
  onConfirm: () => Promise<void>;
}) {
  const [step, setStep] = useState<"idle" | "ask" | "busy">("idle");
  const [hover, bind] = useHover();

  if (step === "busy") {
    return (
      <span
        style={{
          flex: "none",
          fontSize: 11,
          color: P.text2,
          padding: "0 10px",
        }}
      >
        Menghapus…
      </span>
    );
  }
  if (step === "ask") {
    return (
      <span
        style={{
          flex: "none",
          display: "inline-flex",
          alignItems: "center",
          gap: 4,
          paddingRight: 6,
        }}
      >
        <Btn
          size="sm"
          variant="danger"
          onClick={async () => {
            setStep("busy");
            try {
              await onConfirm();
            } catch {
              /* notifikasi error ditangani pemanggil */
            } finally {
              setStep("idle");
            }
          }}
        >
          Hapus
        </Btn>
        <Btn size="sm" variant="secondary" onClick={() => setStep("idle")}>
          Batal
        </Btn>
      </span>
    );
  }
  return (
    <button
      type="button"
      title={`Hapus ${label}`}
      aria-label={`Hapus ${label}`}
      onClick={() => setStep("ask")}
      {...bind}
      style={{
        width: 26,
        height: 26,
        marginRight: 6,
        flex: "none",
        display: "grid",
        placeItems: "center",
        padding: 0,
        border: 0,
        borderRadius: RADIUS.control,
        background: hover ? P.dangerSoft : "transparent",
        color: hover ? P.danger : P.text2,
        cursor: "pointer",
        transition: "background-color 0.15s ease, color 0.15s ease",
      }}
    >
      <Trash2 size={13.5} strokeWidth={1.85} />
    </button>
  );
}

/** Baris daftar (layer atau scan). Baris aktif diberi latar hijau muda dan label "Aktif". */
function ListRow({
  active,
  divider,
  title,
  meta,
  hint,
  onSelect,
  trailing,
}: {
  active: boolean;
  divider: boolean;
  title: string;
  meta?: string;
  hint: string;
  onSelect: () => void;
  trailing?: ReactNode;
}) {
  const [hover, bind] = useHover();
  return (
    <div
      {...bind}
      style={{
        display: "flex",
        alignItems: "center",
        borderTop: divider ? `1px solid ${P.hairline}` : "none",
        background: active ? P.accentSoft : hover ? P.hover : P.surface,
        transition: "background-color 0.15s ease",
      }}
    >
      <button
        type="button"
        onClick={onSelect}
        title={hint}
        style={{
          flex: 1,
          minWidth: 0,
          minHeight: 34,
          display: "flex",
          alignItems: "center",
          gap: 8,
          padding: "5px 6px 5px 10px",
          border: 0,
          background: "inherit",
          color: "inherit",
          fontFamily: "inherit",
          textAlign: "left",
          cursor: "pointer",
        }}
      >
        <span style={{ flex: 1, minWidth: 0 }}>
          <span
            style={{
              display: "block",
              fontSize: 12,
              fontWeight: active ? 600 : 500,
              color: P.text,
              whiteSpace: "nowrap",
              overflow: "hidden",
              textOverflow: "ellipsis",
            }}
          >
            {title}
          </span>
          {meta && (
            <span
              style={{
                display: "block",
                marginTop: 1,
                fontSize: 11,
                color: P.text2,
              }}
            >
              {meta}
            </span>
          )}
        </span>
        {active && <Pill tone="green">Aktif</Pill>}
      </button>
      {trailing}
    </div>
  );
}

function ControlRow({
  label,
  value,
  children,
}: {
  label: string;
  value?: string;
  children?: ReactNode;
}) {
  return (
    <div
      style={{
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        gap: 12,
        fontSize: 12,
        color: P.text,
      }}
    >
      <span>{label}</span>
      {value != null && (
        <span style={{ color: P.text2, fontVariantNumeric: "tabular-nums" }}>
          {value}
        </span>
      )}
      {children}
    </div>
  );
}

export default function MapRightPanel(p: Props) {
  const [fieldworkPlots, setFieldworkPlots] = useState<any[]>([]);
  const [localSelectedPlotId, setLocalSelectedPlotId] = useState<string | null>(
    null
  );
  const [openPlots, setOpenPlots] = useState(true);
  // Endpoint fieldwork menyediakan plot protokol. CSV umum sering hanya membuat
  // record pohon, jadi kelompok kolom PLOT juga harus masuk ke inventaris panel.
  const plotInventory = useMemo(
    () => buildPlotInventory(fieldworkPlots, p.trees),
    [fieldworkPlots, p.trees]
  );
  useEffect(() => {
    let active = true;
    if (!p.survey?.id) {
      setFieldworkPlots([]);
      return;
    }
    api<any>(`/fieldwork/surveys/${encodeURIComponent(p.survey.id)}`)
      .then((result) => {
        if (!active) return;
        setFieldworkPlots(Array.isArray(result?.plots) ? result.plots : []);
      })
      .catch(() => {
        if (active) setFieldworkPlots([]);
      });
    return () => {
      active = false;
    };
  }, [p.survey?.id, p.refresh]);
  useEffect(() => {
    if (!plotInventory.length) {
      setLocalSelectedPlotId(null);
      return;
    }
    if (p.selectedPlotId !== undefined) {
      const exists = plotInventory.some((plot) => plot.id === p.selectedPlotId);
      if (!exists) {
        const firstId = plotInventory[0]?.id ?? null;
        setLocalSelectedPlotId(firstId);
        p.onSelectPlot?.(firstId);
        return;
      }
      setLocalSelectedPlotId(p.selectedPlotId);
      return;
    }
    if (
      !localSelectedPlotId ||
      !plotInventory.some((plot) => plot.id === localSelectedPlotId)
    ) {
      setLocalSelectedPlotId(plotInventory[0].id);
      p.onSelectPlot?.(plotInventory[0].id);
    }
  }, [p.selectedPlotId, plotInventory, localSelectedPlotId]);
  const selectedPlotId =
    p.selectedPlotId !== undefined ? p.selectedPlotId : localSelectedPlotId;
  const selectPlot = (id: string | null) => {
    setLocalSelectedPlotId(id);
    p.onSelectPlot?.(id);
  };
  const selectedPlot = plotInventory.find((plot) => plot.id === selectedPlotId);
  const selectedPlotGroups = useMemo(() => {
    if (!selectedPlot) return [];
    const rows = p.trees.filter(
      (tree) =>
        normalizePlotCode(tree.plot) === normalizePlotCode(selectedPlot.code)
    );
    return groupTreesByIdentity(rows);
  }, [selectedPlot?.code, p.trees]);
  const selectedPlotTrees = selectedPlotGroups.flatMap((group) => group.trees);
  const selectedPlotTreeIdsKey = selectedPlotTrees
    .map((tree) => tree.id)
    .sort()
    .join("|");
  const [resolvedCarbonValues, setResolvedCarbonValues] = useState<
    Record<string, number | null>
  >({});

  // Samakan sumber estimasi dengan detail pohon. Detail pohon memilih estimasi
  // approved yang tidak stale, atau estimasi pertama sebagai fallback. Ringkasan
  // plot mengambil nilai yang sama untuk setiap record batang di dalam plot.
  useEffect(() => {
    let active = true;
    const missing = selectedPlotTrees.filter((tree) => {
      const direct = p.carbonValues?.[tree.id];
      const cacheKey = `${p.site.id}:${p.survey?.id || "no-survey"}:${
        p.refresh
      }:${tree.id}`;
      return (
        !(direct != null && Number.isFinite(Number(direct))) &&
        !Object.prototype.hasOwnProperty.call(resolvedCarbonValues, cacheKey)
      );
    });
    if (!missing.length)
      return () => {
        active = false;
      };

    Promise.all(
      missing.map(async (tree) => {
        const cacheKey = `${p.site.id}:${p.survey?.id || "no-survey"}:${
          p.refresh
        }:${tree.id}`;
        try {
          const estimates = await api<any[]>(
            `/carbon/estimates?${query({
              site_id: p.site.id,
              tree_id: tree.id,
              survey_id: p.survey?.id,
            })}`
          );
          const estimate =
            estimates.find(
              (item) =>
                item.status === "approved" &&
                !item.stale &&
                item.carbon_kg != null
            ) || estimates.find((item) => item.carbon_kg != null);
          const parsed =
            estimate?.carbon_kg == null ? null : Number(estimate.carbon_kg);
          return [
            cacheKey,
            parsed != null && Number.isFinite(parsed) ? parsed : null,
          ] as const;
        } catch {
          return [cacheKey, null] as const;
        }
      })
    ).then((entries) => {
      if (!active) return;
      setResolvedCarbonValues((previous) => {
        const next = { ...previous };
        for (const [key, value] of entries) next[key] = value;
        return next;
      });
    });

    return () => {
      active = false;
    };
  }, [
    selectedPlotTreeIdsKey,
    p.site.id,
    p.survey?.id,
    p.refresh,
    p.carbonValues,
    resolvedCarbonValues,
  ]);

  const carbonForTree = (tree: Tree): number | null => {
    const direct = p.carbonValues?.[tree.id];
    if (direct != null && Number.isFinite(Number(direct)))
      return Number(direct);
    const cacheKey = `${p.site.id}:${p.survey?.id || "no-survey"}:${
      p.refresh
    }:${tree.id}`;
    const fallback = resolvedCarbonValues[cacheKey];
    return fallback != null && Number.isFinite(Number(fallback))
      ? Number(fallback)
      : null;
  };

  const selectedPlotGroupCarbon = selectedPlotGroups.map((group) => {
    const values = group.trees.map(carbonForTree);
    const complete =
      values.length > 0 && values.every((value) => value != null);
    return {
      group,
      complete,
      carbon: complete
        ? values.reduce<number>((sum, value) => sum + Number(value), 0)
        : null,
    };
  });
  const measuredPlotGroups = selectedPlotGroupCarbon.filter(
    (item) => item.complete && item.carbon != null
  );
  const selectedPlotCarbonAverage = measuredPlotGroups.length
    ? measuredPlotGroups.reduce((sum, item) => sum + Number(item.carbon), 0) /
      measuredPlotGroups.length
    : null;
  const [minimized, setMinimized] = useState<boolean>(() => {
    try {
      const saved = window.localStorage.getItem(MINI_KEY);
      if (saved != null) return saved === "1";
    } catch {
      /* abaikan */
    }
    return p.isSmallMobile; // di HP kecil mulai dalam keadaan ringkas
  });
  const [openDetail, setOpenDetail] = useState(true);
  const [openLayers, setOpenLayers] = useState(false);
  const [layerSearch, setLayerSearch] = useState("");
  const [openScans, setOpenScans] = useState(false);
  useEffect(() => {
    setLayerSearch("");
  }, [p.survey?.id]);
  const [headHover, headBind] = useHover();
  const { lite, override, setOverride } = useLiteMode();

  const setMin = (v: boolean) => {
    setMinimized(v);
    try {
      window.localStorage.setItem(MINI_KEY, v ? "1" : "0");
    } catch {
      /* abaikan */
    }
  };

  // Pohon baru dipilih -> panel terbuka & dropdown "Detail pohon" terbuka
  useEffect(() => {
    if (p.selectedTree?.id) {
      setOpenDetail(true);
      setMinimized(false);
    }
  }, [p.selectedTree?.id]);

  const hasLayers = p.msLayers.length > 0;
  useEffect(() => {
    if (hasLayers) setOpenLayers(true);
  }, [hasLayers]);

  const hasScans = p.scans.length > 0;
  useEffect(() => {
    if (hasScans) setOpenScans(true);
  }, [hasScans]);

  const plotSummary = useMemo<PlotSummary | undefined>(() => {
    const plot = p.selectedTree?.plot;
    if (!plot) return undefined;
    const same = p.trees.filter(
      (tree) => normalizePlotCode(tree.plot) === normalizePlotCode(plot)
    );
    const groups = groupTreesByIdentity(same);
    const values = groups
      .map((group) => {
        const stems = group.trees.map((tree) => {
          const direct = p.carbonValues?.[tree.id];
          if (direct != null && Number.isFinite(Number(direct)))
            return Number(direct);
          const fallback =
            resolvedCarbonValues[
              `${p.site.id}:${p.survey?.id || "no-survey"}:${p.refresh}:${
                tree.id
              }`
            ];
          return fallback != null && Number.isFinite(Number(fallback))
            ? Number(fallback)
            : null;
        });
        return stems.length && stems.every((value) => value != null)
          ? stems.reduce<number>((sum, value) => sum + Number(value), 0)
          : null;
      })
      .filter(
        (value): value is number => value != null && Number.isFinite(value)
      );
    return {
      name: plot,
      count: groups.length,
      avgCarbon: values.length
        ? values.reduce((a, b) => a + b, 0) / values.length
        : null,
    };
  }, [
    p.selectedTree?.id,
    p.selectedTree?.plot,
    p.trees,
    p.carbonValues,
    p.survey?.id,
    resolvedCarbonValues,
  ]);

  const activeLayer = p.msLayers.find((l) => layerKey(l) === p.activeLayerKey);
  const filteredMsLayers = useMemo(() => {
    const term = layerSearch.trim().toLocaleLowerCase("id-ID");
    if (!term) return p.msLayers;
    return p.msLayers.filter((layer) =>
      [layer.name, layer.composite, layer.kind, layer.crs, layer.notes]
        .filter(Boolean)
        .join(" ")
        .toLocaleLowerCase("id-ID")
        .includes(term)
    );
  }, [p.msLayers, layerSearch]);
  const dataCount = p.msLayers.length + p.scans.length;

  return (
    <aside
      className="map-inspector"
      aria-label="Panel detail pohon dan data survei"
      style={{
        position: "absolute",
        top: 14,
        right: 14,
        boxSizing: "border-box",
        width: minimized
          ? p.isSmallMobile
            ? 150
            : 168
          : p.isSmallMobile
          ? "calc(100% - 28px)"
          : 340,
        maxWidth: "calc(100% - 28px)",
        maxHeight: p.isTableExpanded
          ? "calc(100% - 260px)"
          : "calc(100% - 66px)",
        // Permukaan, border, radius, dan bayangan sama dengan panel toolbar di TreeMap
        background: P.surface,
        border: `1px solid ${P.border}`,
        borderRadius: RADIUS.panel,
        boxShadow: "0 3px 12px rgba(25, 25, 25, 0.08)",
        display: "flex",
        flexDirection: "column",
        overflow: "hidden",
        zIndex: 12,
        fontFamily: FONT_STACK,
        transition: "width 0.18s ease",
      }}
    >
      {/* Header 32 px (setinggi tombol toolbar): klik untuk meringkas / membuka */}
      <button
        type="button"
        aria-expanded={!minimized}
        aria-label={minimized ? "Buka panel data" : "Ringkas panel data"}
        title={minimized ? "Buka panel data" : "Ringkas panel data"}
        onClick={() => setMin(!minimized)}
        {...headBind}
        style={{
          width: "100%",
          height: 32,
          flex: "none",
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 8,
          padding: "0 9px 0 10px",
          border: 0,
          borderBottom: minimized ? "none" : `1px solid ${P.hairline}`,
          background: headHover ? P.hover : P.surface,
          color: P.text,
          fontFamily: "inherit",
          cursor: "pointer",
          whiteSpace: "nowrap",
          transition: "background-color 0.15s ease",
        }}
      >
        <span style={{ display: "inline-flex", alignItems: "center", gap: 7 }}>
          <PanelRight size={14} strokeWidth={1.85} color={P.accent} />
          <span style={{ fontSize: 12, fontWeight: 600 }}>Panel data</span>
          {dataCount > 0 && <Pill>{dataCount}</Pill>}
        </span>
        {minimized ? (
          <ChevronLeft size={12.5} strokeWidth={2} color={P.text2} />
        ) : (
          <ChevronRight size={12.5} strokeWidth={2} color={P.text2} />
        )}
      </button>

      {!minimized && (
        <div
          style={{
            flex: 1,
            minHeight: 0,
            overflowY: "auto",
            padding: "2px 8px 8px",
            background: P.canvas,
            scrollbarWidth: "thin",
            scrollbarColor: "#c9d2cb transparent",
          }}
        >
          {/* Inventaris plot berasal dari endpoint plot protokol atau kelompok kolom PLOT pada CSV. */}
          <Section
            title="Inventaris plot"
            subtitle={
              plotInventory.length
                ? `${plotInventory.length} plot · ${plotInventory.reduce(
                    (sum, plot) => sum + (plot.summary?.trees || 0),
                    0
                  )} pohon`
                : "Belum ada data plot"
            }
            badge={plotInventory.length}
            open={openPlots}
            onToggle={() => setOpenPlots((value) => !value)}
          >
            {plotInventory.length ? (
              <div style={{ display: "grid", gap: 7 }}>
                <select
                  value={selectedPlotId || ""}
                  onChange={(event) => {
                    const id = event.target.value || null;
                    selectPlot(id);
                    // Hanya pilihan pengguna yang menggerakkan kamera; pemilihan
                    // otomatis plot pertama saat data dimuat tidak memicu zoom.
                    if (id) p.onFocusPlot?.(id);
                  }}
                  style={{
                    width: "100%",
                    minHeight: 34,
                    border: `1px solid ${P.hairline}`,
                    borderRadius: 8,
                    padding: "0 9px",
                    background: P.surface,
                    color: P.text,
                    font: "inherit",
                    fontSize: 12,
                  }}
                >
                  {plotInventory.map((plot) => (
                    <option key={plot.id} value={plot.id}>
                      Plot {plot.code}
                    </option>
                  ))}
                </select>
                {selectedPlot && (
                  <div
                    style={{
                      ...card,
                      padding: 10,
                      display: "grid",
                      gridTemplateColumns: "repeat(2,minmax(0,1fr))",
                      gap: 8,
                    }}
                  >
                    <div>
                      <div style={{ fontSize: 10, color: P.text2 }}>
                        Jumlah pohon
                      </div>
                      <strong style={{ fontSize: 19 }}>
                        {selectedPlotGroups.length ||
                          selectedPlot.summary?.trees ||
                          0}
                      </strong>
                    </div>
                    <div>
                      <div style={{ fontSize: 10, color: P.text2 }}>
                        Rata-rata karbon / pohon
                      </div>
                      <strong style={{ fontSize: 15 }}>
                        {selectedPlotCarbonAverage == null
                          ? "—"
                          : `${selectedPlotCarbonAverage.toLocaleString(
                              "id-ID",
                              { maximumFractionDigits: 2 }
                            )} kg C`}
                      </strong>
                      {selectedPlotCarbonAverage != null &&
                        measuredPlotGroups.length !==
                          selectedPlotGroups.length && (
                          <div
                            style={{
                              marginTop: 2,
                              fontSize: 9.5,
                              color: P.text2,
                            }}
                          >
                            {measuredPlotGroups.length} dari{" "}
                            {selectedPlotGroups.length} pohon lengkap
                          </div>
                        )}
                    </div>
                    <div
                      style={{
                        gridColumn: "1 / -1",
                        fontSize: 11,
                        color: P.text2,
                      }}
                    >
                      {selectedPlot.longitude != null &&
                      selectedPlot.latitude != null
                        ? `${
                            selectedPlot.coordinate_kind === "origin"
                              ? "Titik awal plot"
                              : "Titik pusat plot"
                          }: ${Number(selectedPlot.longitude).toFixed(
                            6
                          )}, ${Number(selectedPlot.latitude).toFixed(
                            6
                          )} · area visual 10 × 10 m`
                        : "Koordinat plot belum tersedia"}
                    </div>
                    {selectedPlotGroups.length > 0 && (
                      <div
                        style={{
                          gridColumn: "1 / -1",
                          borderTop: `1px solid ${P.hairline}`,
                          paddingTop: 7,
                          display: "grid",
                          gap: 5,
                        }}
                      >
                        <strong style={{ fontSize: 11 }}>Daftar pohon</strong>
                        {selectedPlotGroupCarbon.map(({ group, carbon }) => (
                          <div
                            key={group.key}
                            style={{
                              display: "flex",
                              justifyContent: "space-between",
                              alignItems: "center",
                              gap: 10,
                              fontSize: 11,
                            }}
                          >
                            <span>{group.tag}</span>
                            <span
                              style={{ color: P.text2, textAlign: "right" }}
                            >
                              {group.stems} batang
                              {carbon != null
                                ? ` · ${carbon.toLocaleString("id-ID", {
                                    maximumFractionDigits: 2,
                                  })} kg C`
                                : " · karbon —"}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                    {selectedPlotGroups.length > 0 && (
                      <div
                        style={{
                          gridColumn: "1 / -1",
                          borderTop: `1px solid ${P.hairline}`,
                          paddingTop: 9,
                          display: "flex",
                          flexWrap: "wrap",
                          alignItems: "center",
                          justifyContent: "space-between",
                          gap: 8,
                        }}
                      >
                        <div style={{ minWidth: 0, flex: "1 1 130px" }}>
                          <strong style={{ fontSize: 11, display: "block" }}>
                            {selectedPlotCarbonAverage == null
                              ? "Karbon belum dihitung"
                              : "Hasil analisis tersedia"}
                          </strong>
                          <span style={{ fontSize: 10, color: P.text2 }}>
                            {selectedPlotCarbonAverage == null
                              ? "Lanjutkan ke tahap analisis untuk menghitung karbon pohon pada survei ini."
                              : "Buka halaman analisis untuk melihat hasil dan status tinjauannya."}
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={p.onAnalyzeCarbon}
                          style={{
                            display: "inline-flex",
                            alignItems: "center",
                            justifyContent: "center",
                            gap: 6,
                            minHeight: 32,
                            padding: "0 10px",
                            border: `1px solid ${P.accent}`,
                            borderRadius: 7,
                            background: P.accent,
                            color: "#fff",
                            font: "inherit",
                            fontSize: 11,
                            fontWeight: 650,
                            cursor: "pointer",
                            whiteSpace: "nowrap",
                          }}
                        >
                          {selectedPlotCarbonAverage == null
                            ? "Mulai analisis"
                            : "Lihat analisis"}
                          <ArrowUpRight size={13} />
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </div>
            ) : (
              <InfoCard>
                Belum ada kolom PLOT pada inventaris pohon untuk dikelompokkan.
                Unggah CSV yang memiliki kode plot dan koordinat plot agar petak
                dapat ditampilkan di peta.
              </InfoCard>
            )}
          </Section>

          {/* Kelompok 1: Detail pohon */}
          <Section
            title="Detail pohon"
            subtitle={
              p.selectedTree
                ? `${p.selectedTree.tag}${
                    p.selectedTree.species ? ` · ${p.selectedTree.species}` : ""
                  }`
                : "Pilih pohon di peta atau tabel"
            }
            open={openDetail}
            onToggle={() => setOpenDetail((v) => !v)}
            action={
              p.selectedTree ? (
                <IconButton title="Tutup detail pohon" onClick={p.onClearTree}>
                  <X size={13.5} strokeWidth={1.85} />
                </IconButton>
              ) : undefined
            }
          >
            {p.selectedTree ? (
              <TreePanel
                treeId={p.selectedTree.id}
                siteId={p.site.id}
                survey={p.survey}
                surveys={p.surveys}
                user={p.user}
                refreshKey={p.refresh}
                plotSummary={plotSummary}
                onEdit={p.onEdit}
                onSaved={p.onSaved}
                onInspect={p.onInspect}
                onAnalyzeCarbon={p.onAnalyzeCarbon}
                notify={p.notify}
              />
            ) : (
              <InfoCard>
                Klik satu objek pada peta atau tabel inventaris untuk melihat
                jenis, profil, pengukuran karbon, riwayat, dan foto.
              </InfoCard>
            )}
          </Section>

          {/* Kelompok 2: Layer multispektral (GeoTIFF) */}
          <Section
            title="Layer multispektral"
            subtitle={
              hasLayers
                ? `${p.msLayers.length} layer GeoTIFF`
                : "Belum ada layer"
            }
            badge={p.msLayers.length}
            open={openLayers}
            onToggle={() => setOpenLayers((v) => !v)}
          >
            {!hasLayers ? (
              <InfoCard>
                Belum ada layer multispektral untuk pemantauan ini. Unggah lewat{" "}
                <strong style={{ color: P.text }}>Impor data → GeoTIFF</strong>.
              </InfoCard>
            ) : (
              <div style={{ display: "flex", flexDirection: "column", gap: 7 }}>
                <label
                  style={{
                    height: 32,
                    display: "flex",
                    alignItems: "center",
                    gap: 7,
                    padding: "0 9px",
                    border: `1px solid ${P.border}`,
                    borderRadius: RADIUS.control,
                    background: P.surface,
                    color: P.text2,
                  }}
                >
                  <Search size={13.5} />
                  <input
                    value={layerSearch}
                    onChange={(event) => setLayerSearch(event.target.value)}
                    placeholder="Cari layer berdasarkan nama atau jenis..."
                    aria-label="Cari layer multispektral"
                    style={{
                      flex: 1,
                      minWidth: 0,
                      border: 0,
                      outline: 0,
                      background: "transparent",
                      color: P.text,
                      font: "inherit",
                      fontSize: 11.5,
                    }}
                  />
                  {layerSearch && (
                    <button
                      type="button"
                      onClick={() => setLayerSearch("")}
                      aria-label="Hapus pencarian layer"
                      style={{
                        border: 0,
                        background: "transparent",
                        color: P.text2,
                        cursor: "pointer",
                        padding: 2,
                      }}
                    >
                      <X size={13} />
                    </button>
                  )}
                </label>
                <div style={card}>
                  {filteredMsLayers.length ? (
                    filteredMsLayers.map((layer, i) => {
                      const key = layerKey(layer);
                      return (
                        <ListRow
                          key={key}
                          divider={i > 0}
                          active={key === p.activeLayerKey}
                          title={layer.name || "Layer GeoTIFF"}
                          meta={`${String(
                            layer.composite || "rgb"
                          ).toUpperCase()}${
                            layer.crs ? ` · ${layer.crs}` : ""
                          }`}
                          hint="Klik untuk menampilkan dan mengarahkan peta ke layer ini"
                          onSelect={() => p.onSelectLayer(key)}
                          trailing={
                            p.canEdit ? (
                              <RowDelete
                                label={layer.name || "layer"}
                                onConfirm={() => p.onDeleteLayer(layer)}
                              />
                            ) : undefined
                          }
                        />
                      );
                    })
                  ) : (
                    <InfoCard>
                      Tidak ada layer yang cocok dengan pencarian.
                    </InfoCard>
                  )}

                  {activeLayer && (
                    <div
                      style={{
                        display: "flex",
                        flexDirection: "column",
                        gap: 10,
                        padding: 10,
                        background: P.canvas,
                        borderTop: `1px solid ${P.hairline}`,
                      }}
                    >
                      <ControlRow label="Tampilkan layer">
                        <Switch
                          checked={p.showLayer}
                          onChange={p.onToggleLayer}
                          label="Tampilkan layer"
                        />
                      </ControlRow>

                      <div>
                        <ControlRow
                          label="Opasitas"
                          value={`${Math.round(p.opacity * 100)}%`}
                        />
                        <input
                          type="range"
                          min={0.15}
                          max={1}
                          step={0.05}
                          value={p.opacity}
                          disabled={!p.showLayer}
                          onChange={(e) => p.onOpacity(Number(e.target.value))}
                          title="Opasitas layer"
                          aria-label="Opasitas layer"
                          style={{
                            width: "100%",
                            height: 14,
                            margin: "6px 0 0",
                            accentColor: P.accent,
                            cursor: p.showLayer ? "pointer" : "not-allowed",
                          }}
                        />
                      </div>

                      {Array.isArray(activeLayer.bounds) && (
                        <Btn
                          variant="secondary"
                          full
                          onClick={() => p.onSelectLayer(p.activeLayerKey)}
                        >
                          <Crosshair size={13} strokeWidth={1.85} />
                          Arahkan peta ke layer
                        </Btn>
                      )}
                    </div>
                  )}

                  {/* Mode hemat data */}
                  <div
                    style={{
                      display: "flex",
                      alignItems: "flex-start",
                      gap: 12,
                      padding: 10,
                      borderTop: `1px solid ${P.hairline}`,
                    }}
                  >
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div
                        style={{ fontSize: 12, fontWeight: 600, color: P.text }}
                      >
                        Mode hemat data
                      </div>
                      <div
                        style={{
                          marginTop: 2,
                          fontSize: 11,
                          lineHeight: 1.45,
                          color: P.text2,
                        }}
                      >
                        Layer tidak dimuat otomatis dan resolusi dibatasi.{" "}
                        {override === "auto" ? (
                          "Aktif otomatis saat sinyal lemah."
                        ) : (
                          <button
                            type="button"
                            onClick={() => setOverride("auto")}
                            style={{
                              padding: 0,
                              border: 0,
                              background: "transparent",
                              color: P.accent,
                              fontFamily: "inherit",
                              fontSize: "inherit",
                              fontWeight: 600,
                              textDecoration: "underline",
                              cursor: "pointer",
                            }}
                          >
                            Kembali otomatis
                          </button>
                        )}
                      </div>
                    </div>
                    <Switch
                      checked={lite}
                      onChange={(next) => setOverride(next ? "on" : "off")}
                      label="Mode hemat data"
                    />
                  </div>
                </div>
              </div>
            )}
          </Section>

          {/* Kelompok 3: Scan LiDAR */}
          <Section
            title="Scan LiDAR"
            subtitle={
              hasScans
                ? `${p.scans.length} scan pada survei ini`
                : "Belum ada scan"
            }
            badge={p.scans.length}
            open={openScans}
            onToggle={() => setOpenScans((v) => !v)}
          >
            {!hasScans ? (
              <InfoCard>
                Belum ada scan LiDAR. Unggah lewat{" "}
                <strong style={{ color: P.text }}>Impor data</strong>.
              </InfoCard>
            ) : (
              <div style={card}>
                {p.scans.map((scan: any, i: number) => {
                  const label =
                    scan.name || scan.filename || scan.label || scan.id;
                  const pts = scan.point_count ?? scan.points;
                  return (
                    <ListRow
                      key={scan.id}
                      divider={i > 0}
                      active={scan.id === p.activeScanId}
                      title={String(label)}
                      meta={
                        pts != null
                          ? `${Number(pts).toLocaleString("id-ID")} titik`
                          : undefined
                      }
                      hint="Pilih scan ini di tampilan 3D"
                      onSelect={() => p.onSelectScan(scan.id)}
                      trailing={
                        p.canEdit ? (
                          <RowDelete
                            label={String(label)}
                            onConfirm={() => p.onDeleteScan(scan)}
                          />
                        ) : undefined
                      }
                    />
                  );
                })}
              </div>
            )}
          </Section>
        </div>
      )}
    </aside>
  );
}
