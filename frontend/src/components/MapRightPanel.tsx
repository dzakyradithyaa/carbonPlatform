import { useEffect, useMemo, useState } from "react";
import type { ReactNode } from "react";
import {
  ChevronDown,
  ChevronUp,
  Crosshair,
  Eye,
  EyeOff,
  Layers,
  Trees,
  X,
} from "lucide-react";
import type { Site, Survey, Tree, User } from "../types";
import TreePanel from "./TreePanel";
import type { PlotSummary } from "./TreePanel";
import { DARK_GREEN, DARK_GREEN_HOVER, DARK_GREEN_TINT } from "./Navbar";
import { t } from "../theme";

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
  String(layer.name || layer.tile_url || layer.id || "");

type Props = {
  site: Site;
  survey?: Survey;
  surveys: Survey[];
  user: User;
  trees: Tree[];
  carbonValues: Record<string, number>;
  selectedTree?: Tree;
  refresh: number;
  isTableExpanded: boolean;
  isSmallMobile: boolean;
  msLayers: MsLayer[];
  activeLayerKey: string;
  showLayer: boolean;
  opacity: number;
  onSelectLayer: (key: string) => void;
  onToggleLayer: (visible: boolean) => void;
  onOpacity: (value: number) => void;
  onClearTree: () => void;
  onEdit: (tree: Tree) => void;
  onSaved: () => void;
  onInspect: () => void;
  notify: (message: string) => void;
};

function Section({
  icon,
  title,
  subtitle,
  open,
  onToggle,
  action,
  children,
}: {
  icon: ReactNode;
  title: string;
  subtitle: string;
  open: boolean;
  onToggle: () => void;
  action?: ReactNode;
  children: ReactNode;
}) {
  const [hover, setHover] = useState(false);
  return (
    <section style={{ borderBottom: "1px solid #eceff2" }}>
      <div
        onMouseEnter={() => setHover(true)}
        onMouseLeave={() => setHover(false)}
        style={{
          display: "flex",
          alignItems: "center",
          background: hover ? "#f4f6f5" : "#fafbfb",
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
            display: "flex",
            alignItems: "center",
            gap: 9,
            padding: "10px 12px",
            border: 0,
            background: "transparent",
            color: "#191919",
            fontFamily: "inherit",
            textAlign: "left",
            cursor: "pointer",
          }}
        >
          <span style={{ display: "inline-flex", color: DARK_GREEN }}>
            {icon}
          </span>
          <span style={{ flex: 1, minWidth: 0 }}>
            <span style={{ display: "block", fontSize: 12.5, fontWeight: 700 }}>
              {title}
            </span>
            <span
              style={{
                display: "block",
                fontSize: 11,
                color: "#68717a",
                whiteSpace: "nowrap",
                overflow: "hidden",
                textOverflow: "ellipsis",
              }}
            >
              {subtitle}
            </span>
          </span>
          {open ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
        </button>
        {action}
      </div>
      {open && <div>{children}</div>}
    </section>
  );
}

export default function MapRightPanel(p: Props) {
  const [openDetail, setOpenDetail] = useState(true);
  const [openLayers, setOpenLayers] = useState(false);
  const [hoverKey, setHoverKey] = useState<string | null>(null);
  const [flyHover, setFlyHover] = useState(false);

  // Pohon baru dipilih -> buka dropdown "Detail pohon"
  useEffect(() => {
    if (p.selectedTree?.id) setOpenDetail(true);
  }, [p.selectedTree?.id]);

  // Ada layer multispektral -> buka dropdown layer sekali saja saat layer pertama muncul
  useEffect(() => {
    if (p.msLayers.length > 0) setOpenLayers(true);
  }, [p.msLayers.length > 0]);

  const plotSummary = useMemo<PlotSummary | undefined>(() => {
    const plot = p.selectedTree?.plot;
    if (!plot) return undefined;
    const same = p.trees.filter((tree) => tree.plot === plot);
    const values = same
      .map((tree) => p.carbonValues[tree.id])
      .filter((v): v is number => v != null && Number.isFinite(v));
    return {
      name: plot,
      count: same.length,
      avgCarbon: values.length
        ? values.reduce((a, b) => a + b, 0) / values.length
        : null,
    };
  }, [p.selectedTree?.id, p.selectedTree?.plot, p.trees, p.carbonValues]);

  const activeLayer = p.msLayers.find((l) => layerKey(l) === p.activeLayerKey);

  return (
    <aside
      aria-label="Panel detail pohon dan layer multispektral"
      style={{
        position: "absolute",
        top: 14,
        right: 14,
        width: p.isSmallMobile ? "calc(100% - 28px)" : 350,
        maxHeight: p.isTableExpanded
          ? "calc(100% - 260px)"
          : "calc(100% - 66px)",
        background: "#ffffff",
        border: "1px solid #dfe3e7",
        borderRadius: 9,
        boxShadow: "0 8px 24px rgba(25, 25, 25, 0.14)",
        display: "flex",
        flexDirection: "column",
        overflow: "hidden",
        zIndex: 12,
        fontFamily: t.font,
      }}
    >
      <div
        style={{
          flex: "none",
          padding: "8px 12px",
          background: "#191919",
          color: "#ffffff",
          fontSize: 11.5,
          fontWeight: 700,
          letterSpacing: "0.03em",
        }}
      >
        PANEL DATA
      </div>

      <div style={{ flex: 1, minHeight: 0, overflowY: "auto" }}>
        {/* Dropdown 1: Detail pohon */}
        <Section
          icon={<Trees size={16} />}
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
              <button
                type="button"
                onClick={p.onClearTree}
                title="Tutup detail pohon"
                aria-label="Tutup detail pohon"
                style={{
                  width: 28,
                  height: 28,
                  marginRight: 8,
                  display: "grid",
                  placeItems: "center",
                  border: 0,
                  borderRadius: 6,
                  background: "transparent",
                  color: "#68717a",
                  cursor: "pointer",
                }}
              >
                <X size={14} />
              </button>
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
              notify={p.notify}
            />
          ) : (
            <div
              style={{ padding: "16px 14px", fontSize: 12, color: "#68717a" }}
            >
              Klik satu pohon pada peta atau tabel inventaris untuk melihat
              jenis, koordinat, profil, pengukuran karbon, riwayat, dan foto.
            </div>
          )}
        </Section>

        {/* Dropdown 2: Data layer multispektral */}
        <Section
          icon={<Layers size={16} />}
          title="Data layer multispektral"
          subtitle={
            p.msLayers.length
              ? `${p.msLayers.length} layer GeoTIFF`
              : "Belum ada layer"
          }
          open={openLayers}
          onToggle={() => setOpenLayers((v) => !v)}
        >
          {p.msLayers.length === 0 ? (
            <div
              style={{ padding: "16px 14px", fontSize: 12, color: "#68717a" }}
            >
              Belum ada layer multispektral. Unggah lewat{" "}
              <strong>Impor data → GeoTIFF</strong>.
            </div>
          ) : (
            <div style={{ display: "flex", flexDirection: "column" }}>
              {p.msLayers.map((layer) => {
                const key = layerKey(layer);
                const active = key === p.activeLayerKey;
                const hovered = hoverKey === key;
                return (
                  <button
                    key={key}
                    type="button"
                    onClick={() => p.onSelectLayer(key)}
                    onMouseEnter={() => setHoverKey(key)}
                    onMouseLeave={() => setHoverKey(null)}
                    title="Klik untuk menampilkan dan mengarahkan peta ke layer ini"
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: 9,
                      padding: "9px 14px",
                      border: 0,
                      borderBottom: "1px solid #f0f2f4",
                      borderLeft: `3px solid ${
                        active ? DARK_GREEN : "transparent"
                      }`,
                      background: active
                        ? DARK_GREEN_TINT
                        : hovered
                        ? "#f8faf9"
                        : "#ffffff",
                      fontFamily: "inherit",
                      textAlign: "left",
                      cursor: "pointer",
                    }}
                  >
                    <Layers
                      size={14}
                      style={{
                        flex: "none",
                        color: active ? DARK_GREEN : "#78818a",
                      }}
                    />
                    <span style={{ flex: 1, minWidth: 0 }}>
                      <span
                        style={{
                          display: "block",
                          fontSize: 12,
                          fontWeight: active ? 700 : 600,
                          color: "#191919",
                          whiteSpace: "nowrap",
                          overflow: "hidden",
                          textOverflow: "ellipsis",
                        }}
                      >
                        {layer.name || "Layer GeoTIFF"}
                      </span>
                      <span
                        style={{
                          display: "block",
                          fontSize: 10.5,
                          color: "#68717a",
                        }}
                      >
                        {String(layer.composite || "rgb").toUpperCase()}
                        {layer.crs ? ` · ${layer.crs}` : ""}
                      </span>
                    </span>
                    {Array.isArray(layer.bounds) && (
                      <Crosshair
                        size={13}
                        style={{ flex: "none", color: "#78818a" }}
                      />
                    )}
                  </button>
                );
              })}

              {activeLayer && (
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: 8,
                    padding: "10px 14px",
                    background: "#fafbfb",
                  }}
                >
                  <button
                    type="button"
                    onClick={() => p.onToggleLayer(!p.showLayer)}
                    title={
                      p.showLayer ? "Sembunyikan layer" : "Tampilkan layer"
                    }
                    aria-label={
                      p.showLayer ? "Sembunyikan layer" : "Tampilkan layer"
                    }
                    style={{
                      width: 26,
                      height: 26,
                      flex: "none",
                      display: "grid",
                      placeItems: "center",
                      borderRadius: 6,
                      border: `1px solid ${
                        p.showLayer ? "#cce3d4" : "#dce0e3"
                      }`,
                      background: p.showLayer ? DARK_GREEN_TINT : "#ffffff",
                      color: p.showLayer ? DARK_GREEN : "#68717a",
                      cursor: "pointer",
                    }}
                  >
                    {p.showLayer ? <Eye size={14} /> : <EyeOff size={14} />}
                  </button>

                  <input
                    type="range"
                    min={0.15}
                    max={1}
                    step={0.05}
                    value={p.opacity}
                    disabled={!p.showLayer}
                    onChange={(e) => p.onOpacity(Number(e.target.value))}
                    title="Transparansi layer"
                    style={{
                      flex: 1,
                      minWidth: 60,
                      accentColor: DARK_GREEN,
                      cursor: "pointer",
                    }}
                  />

                  {Array.isArray(activeLayer.bounds) && (
                    <button
                      type="button"
                      onClick={() => p.onSelectLayer(p.activeLayerKey)}
                      onMouseEnter={() => setFlyHover(true)}
                      onMouseLeave={() => setFlyHover(false)}
                      style={{
                        height: 26,
                        flex: "none",
                        display: "inline-flex",
                        alignItems: "center",
                        gap: 4,
                        padding: "0 9px",
                        borderRadius: 6,
                        border: "1px solid #2a7543",
                        background: flyHover ? DARK_GREEN_HOVER : DARK_GREEN,
                        color: "#ffffff",
                        fontFamily: "inherit",
                        fontSize: 11,
                        fontWeight: 600,
                        cursor: "pointer",
                      }}
                    >
                      <Crosshair size={12} />
                      Arahkan
                    </button>
                  )}
                </div>
              )}
            </div>
          )}
        </Section>
      </div>
    </aside>
  );
}
