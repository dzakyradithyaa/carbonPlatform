import { useEffect, useMemo, useRef, useState } from "react";
import type { CSSProperties, ReactNode } from "react";
import * as maplibregl from "maplibre-gl";
import mapWorkerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url";
import "maplibre-gl/dist/maplibre-gl.css";
import {
  Crosshair,
  Layers,
  Pentagon,
  TreePine,
  LocateFixed,
  Check,
  X,
  Undo2,
  MapPin,
  Scan,
  ChevronRight,
  ChevronLeft,
} from "lucide-react";
import type { Site, Tree } from "../types";
import { api } from "../api";
import { useWidth } from "../theme";
import { useLiteMode } from "../utils/netProfile";
import { GRID_LEGEND } from "../utils/branchCarbon";
import {
  buildPlotInventory,
  groupTreesByIdentity,
  normalizePlotCode,
  plotMapCenter,
  treeCoordinatesAreSharedPlotPoint,
} from "../utils/plotInventory";

// MapLibre 6 needs an explicit bundled worker, including its shared module.
maplibregl.setWorkerUrl(mapWorkerUrl);

const CARBON_BLACK = "#191919";
const LIGHT_GRAY_HOVER = "#f3f4f6";
const LIGHT_GRAY_DIVIDER = "#eceff2";

const BORDER_GRAY = "#dfe3e7";
const ACCENT_GREEN = "#1e5631";
const ACCENT_GREEN_HOVER = "#164225";
const ACCENT_GREEN_INDICATOR = "#2d7a47";
const FONT_STACK = '"Ubuntu", "Segoe UI", system-ui, sans-serif';

export type MultispectralOverlay = {
  available?: boolean;
  name?: string;
  composite?: string;
  crs?: string;
  bounds?: [number, number, number, number];
  tile_url: string;
  opacity?: number;
  focusSeq?: number;
  maxzoom?: number;
};

type Mode = "browse" | "add" | "move" | "crown" | "area";
type Props = {
  site: Site;
  surveyId?: string;
  refresh?: number;
  trees: Tree[];
  /** Unfiltered inventory is used for plot statistics and stable visual placement. */
  allTrees?: Tree[];
  selectedId: string | null;
  selectedPlotId?: string | null;
  /** Zoom ke plot ini setiap kali seq berubah (dipicu dari Panel data). */
  plotFocus?: { id: string; seq: number } | null;
  onSelect: (id: string) => void;
  onSelectPlot?: (id: string | null, fromTree?: boolean) => void;
  onCandidates: (ids: string[]) => void;
  onAdd: (coordinates: [number, number]) => void;
  onGeometry: (id: string, geometry: any) => void;
  onMove: (id: string, coordinates: [number, number]) => void;
  onArea: (ids: string[]) => void;
  canEdit: boolean;
  colorMode: string;
  carbonValues?: Record<string, number>;
  layer?: any;
  multispectral?: MultispectralOverlay | null;
  style?: CSSProperties;
};

const empty = { type: "FeatureCollection", features: [] } as any;
const colors: Record<string, string> = {
  alive: "#398268",
  healthy: "#398268",
  damaged: "#df9b47",
  dead: "#b1635d",
  not_observed: "#939ca2",
  unknown: "#939ca2",
  approved: "#398268",
  submitted: "#daa04c",
  draft: "#889fa9",
  changes_requested: "#b1635d",
};

function resolveTileUrl(rawUrl: string): string {
  if (!rawUrl) return rawUrl;
  if (rawUrl.startsWith("http://") || rawUrl.startsWith("https://")) {
    return rawUrl;
  }
  const origin = typeof window !== "undefined" ? window.location.origin : "";
  return rawUrl.startsWith("/") ? `${origin}${rawUrl}` : `${origin}/${rawUrl}`;
}

function sanitizeBounds(
  raw?: number[]
): [number, number, number, number] | undefined {
  if (!Array.isArray(raw) || raw.length < 4) return undefined;
  const nums = raw.slice(0, 4).map(Number);
  if (nums.some((n) => !Number.isFinite(n))) return undefined;
  const minLon = Math.max(-180, Math.min(180, nums[0]));
  const minLat = Math.max(-85.051129, Math.min(85.051129, nums[1]));
  const maxLon = Math.max(-180, Math.min(180, nums[2]));
  const maxLat = Math.max(-85.051129, Math.min(85.051129, nums[3]));
  if (maxLon <= minLon || maxLat <= minLat) return undefined;
  return [minLon, minLat, maxLon, maxLat];
}

function inside(point: number[], polygon: number[][]) {
  let found = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const [x, y] = point;
    const [xi, yi] = polygon[i];
    const [xj, yj] = polygon[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi)
      found = !found;
  }
  return found;
}

// Plot koordinat pada impor CSV merupakan pusat plot. Geometri dibuat 10 x 10 m
// di sekitar koordinat itu; geometri ini hanya visualisasi, bukan batas hasil ukur.
const PLOT_SIDE_M = 10;

function metersToLngLat(
  center: [number, number],
  eastM: number,
  northM: number
): [number, number] {
  const latRad = (center[1] * Math.PI) / 180;
  const lon = center[0] + eastM / (111320 * Math.max(0.15, Math.cos(latRad)));
  const lat = center[1] + northM / 110574;
  return [lon, lat];
}

function plotSquare(center: [number, number], sideM = PLOT_SIDE_M): number[][] {
  const half = sideM / 2;
  return [
    metersToLngLat(center, -half, -half),
    metersToLngLat(center, half, -half),
    metersToLngLat(center, half, half),
    metersToLngLat(center, -half, half),
    metersToLngLat(center, -half, -half),
  ];
}

function plotPolygon(plot: any, sideM = PLOT_SIDE_M): number[][] | null {
  const center = plotMapCenter(plot);
  if (!center) return null;
  if (plot.coordinate_kind !== "origin") return plotSquare(center, sideM);

  const origin: [number, number] = [
    Number(plot.longitude),
    Number(plot.latitude),
  ];
  const bearing = (Number(plot.bearing_deg ?? 90) * Math.PI) / 180;
  const local = (x: number, y: number): [number, number] => {
    const east = x * Math.sin(bearing) + y * Math.sin(bearing - Math.PI / 2);
    const north = x * Math.cos(bearing) + y * Math.cos(bearing - Math.PI / 2);
    return metersToLngLat(origin, east, north);
  };
  return [
    local(0, 0),
    local(sideM, 0),
    local(sideM, sideM),
    local(0, sideM),
    local(0, 0),
  ];
}

function boundsPolygon(bounds: [number, number, number, number]): number[][] {
  const [west, south, east, north] = bounds;
  return [
    [west, south],
    [east, south],
    [east, north],
    [west, north],
    [west, south],
  ];
}

function geometryBounds(
  features: any[]
): [number, number, number, number] | null {
  const points = features.flatMap(
    (feature) => feature.geometry?.coordinates?.[0] || []
  );
  if (!points.length) return null;
  const xs = points
    .map((point: number[]) => Number(point[0]))
    .filter(Number.isFinite);
  const ys = points
    .map((point: number[]) => Number(point[1]))
    .filter(Number.isFinite);
  if (!xs.length || !ys.length) return null;
  let west = Math.min(...xs),
    east = Math.max(...xs);
  let south = Math.min(...ys),
    north = Math.max(...ys);
  if (west === east || south === north) {
    const center: [number, number] = [(west + east) / 2, (south + north) / 2];
    const expanded = plotSquare(center, 10);
    west = Math.min(...expanded.map((point) => point[0]));
    east = Math.max(...expanded.map((point) => point[0]));
    south = Math.min(...expanded.map((point) => point[1]));
    north = Math.max(...expanded.map((point) => point[1]));
  }
  return [west, south, east, north];
}

function hashUnit(value: string): number {
  let hash = 2166136261;
  for (let i = 0; i < value.length; i++) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0) / 4294967295;
}

function circlePolygon(
  center: [number, number],
  radiusM: number,
  seed: string,
  irregular = false
): number[][] {
  const points: number[][] = [];
  const count = 10;
  const phase = hashUnit(`${seed}:phase`) * Math.PI * 2;
  for (let i = 0; i < count; i++) {
    const angle = phase + (i / count) * Math.PI * 2;
    const variation = irregular ? 0.88 + hashUnit(`${seed}:${i}`) * 0.24 : 1;
    points.push(
      metersToLngLat(
        center,
        Math.cos(angle) * radiusM * variation,
        Math.sin(angle) * radiusM * variation
      )
    );
  }
  points.push(points[0]);
  return points;
}

function visualTreePosition(
  center: [number, number],
  index: number,
  count: number,
  key: string
): [number, number] {
  // Distribusi stabil seperti kisi di dalam plot. Tidak berubah saat peta di-refresh,
  // tetapi tidak pernah disimpan sebagai koordinat GPS di database.
  const columns = Math.max(1, Math.ceil(Math.sqrt(count)));
  const rows = Math.max(1, Math.ceil(count / columns));
  const column = index % columns;
  const row = Math.floor(index / columns);
  const usable = PLOT_SIDE_M * 0.76;
  const stepX = usable / columns;
  const stepY = usable / rows;
  const jitterX = (hashUnit(`${key}:x`) - 0.5) * Math.min(0.36, stepX * 0.18);
  const jitterY = (hashUnit(`${key}:y`) - 0.5) * Math.min(0.36, stepY * 0.18);
  const east = -usable / 2 + stepX * (column + 0.5) + jitterX;
  const north = usable / 2 - stepY * (row + 0.5) + jitterY;
  return metersToLngLat(center, east, north);
}

function carbonColor(avg: number | null, maxAvg: number): string {
  if (avg == null || !Number.isFinite(avg)) return "#9aa3a0";
  const ratio = maxAvg > 0 ? avg / maxAvg : 0;
  return ratio > 0.66 ? "#2f8a57" : ratio > 0.33 ? "#e39a3b" : "#c8504a";
}

function ToolbarButton({
  title,
  ariaLabel,
  active = false,
  hasDivider = false,
  onClick,
  children,
}: {
  title: string;
  ariaLabel: string;
  active?: boolean;
  hasDivider?: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  const [hovered, setHovered] = useState(false);

  return (
    <button
      type="button"
      title={title}
      aria-label={ariaLabel}
      aria-pressed={active}
      onClick={onClick}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      style={{
        position: "relative",
        width: 32,
        height: 32,
        display: "grid",
        placeItems: "center",
        padding: 0,
        border: 0,
        borderBottom: hasDivider ? `1px solid ${LIGHT_GRAY_DIVIDER}` : "none",
        background: active
          ? CARBON_BLACK
          : hovered
          ? LIGHT_GRAY_HOVER
          : "#ffffff",
        color: active ? "#ffffff" : hovered ? CARBON_BLACK : "#374151",
        cursor: "pointer",
        transition: "background-color 0.15s ease, color 0.15s ease",
      }}
    >
      {active && (
        <span
          aria-hidden="true"
          style={{
            position: "absolute",
            left: 0,
            top: 6,
            bottom: 6,
            width: 2.5,
            borderRadius: "0 2px 2px 0",
            background: ACCENT_GREEN_INDICATOR,
          }}
        />
      )}
      {children}
    </button>
  );
}

function InlineToolButton({
  title,
  ariaLabel,
  active = false,
  onClick,
  children,
}: {
  title: string;
  ariaLabel: string;
  active?: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  const [hovered, setHovered] = useState(false);

  return (
    <button
      type="button"
      title={title}
      aria-label={ariaLabel}
      aria-pressed={active}
      onClick={onClick}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      style={{
        width: 26,
        height: 26,
        display: "grid",
        placeItems: "center",
        padding: 0,
        border: 0,
        borderRadius: 5,
        background: active
          ? CARBON_BLACK
          : hovered
          ? LIGHT_GRAY_HOVER
          : "transparent",
        color: active ? "#ffffff" : hovered ? CARBON_BLACK : "#374151",
        cursor: "pointer",
        transition: "background-color 0.15s ease, color 0.15s ease",
      }}
    >
      {children}
    </button>
  );
}

export default function TreeMap(props: Props) {
  const [fieldworkPlots, setFieldworkPlots] = useState<any[]>([]);
  const plotInventory = useMemo(
    () => buildPlotInventory(fieldworkPlots, props.allTrees || props.trees),
    [fieldworkPlots, props.allTrees, props.trees]
  );
  const container = useRef<HTMLDivElement>(null),
    mapRef = useRef<maplibregl.Map | null>(null),
    latest = useRef(props),
    lastPlotFitKey = useRef("");
  const modeRef = useRef<Mode>("browse"),
    vertices = useRef<number[][]>([]);
  const [ready, setReady] = useState(false),
    [mode, setMode] = useState<Mode>("browse"),
    [count, setCount] = useState(0),
    [basemap, setBasemap] = useState<"street" | "satellite">("street"),
    [tilesError, setTilesError] = useState(false),
    [mapError, setMapError] = useState(""),
    [finishHover, setFinishHover] = useState(false),
    [legendExpanded, setLegendExpanded] = useState(false),
    [hoveredLegend, setHoveredLegend] = useState<string | null>(null);

  latest.current = props;

  useEffect(() => {
    let active = true;
    if (!props.surveyId) {
      setFieldworkPlots([]);
      return;
    }
    api<any>(`/fieldwork/surveys/${encodeURIComponent(props.surveyId)}`)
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
  }, [props.surveyId, props.refresh]);

  function changeMode(next: Mode) {
    modeRef.current = next;
    setMode(next);
    vertices.current = [];
    setCount(0);
    (mapRef.current?.getSource("drawing") as maplibregl.GeoJSONSource)?.setData(
      empty
    );
    if (mapRef.current)
      mapRef.current.getCanvas().style.cursor =
        next === "browse" ? "" : "crosshair";
  }

  function draw() {
    const pts = vertices.current;
    const feats: any[] = [];
    pts.forEach((p, i) =>
      feats.push({
        type: "Feature",
        geometry: { type: "Point", coordinates: p },
        properties: { index: i },
      })
    );
    if (pts.length > 1)
      feats.push({
        type: "Feature",
        geometry: { type: "LineString", coordinates: pts },
        properties: {},
      });
    if (pts.length > 2)
      feats.push({
        type: "Feature",
        geometry: { type: "Polygon", coordinates: [[...pts, pts[0]]] },
        properties: {},
      });
    (mapRef.current?.getSource("drawing") as maplibregl.GeoJSONSource)?.setData(
      { type: "FeatureCollection", features: feats }
    );
    setCount(pts.length);
  }

  function finish() {
    const p = latest.current;
    if (vertices.current.length < 3) return;
    const polygon = [...vertices.current, vertices.current[0]];
    if (modeRef.current === "crown" && p.selectedId)
      p.onGeometry(p.selectedId, { type: "Polygon", coordinates: [polygon] });
    else if (modeRef.current === "area")
      p.onArea(
        p.trees
          .filter(
            (t) =>
              t.longitude != null &&
              t.latitude != null &&
              inside([t.longitude, t.latitude], polygon)
          )
          .map((t) => t.id)
      );
    changeMode("browse");
  }

  useEffect(() => {
    if (!container.current) return;
    let map: maplibregl.Map;
    try {
      map = new maplibregl.Map({
        container: container.current,
        center: [props.site.longitude, props.site.latitude],
        zoom: 17.7,
        pitch: 52,
        bearing: -10,
        maxPitch: 65,
        maxZoom: 22,
        attributionControl: false,
        style: {
          version: 8,
          glyphs: "https://fonts.openmaptiles.org/{fontstack}/{range}.pbf",
          sources: {
            osm: {
              type: "raster",
              tiles: ["https://tile.openstreetmap.org/{z}/{x}/{y}.png"],
              tileSize: 256,
              maxzoom: 19,
              attribution:
                '© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap</a> contributors',
            },
            satellite: {
              type: "raster",
              tiles: [
                "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}",
              ],
              tileSize: 256,
              maxzoom: 19,
              attribution: "Tiles © Esri",
            },
          },
          layers: [
            {
              id: "background",
              type: "background",
              paint: { "background-color": "#eceeec" },
            },
            {
              id: "basemap",
              type: "raster",
              source: "osm",
              paint: { "raster-saturation": -0.55, "raster-opacity": 0.92 },
            },
            {
              id: "satellite-basemap",
              type: "raster",
              source: "satellite",
              layout: { visibility: "none" },
              paint: { "raster-opacity": 1 },
            },
          ],
        },
      });
    } catch {
      setMapError(
        "Peta 2D tidak dapat ditampilkan pada perangkat ini. Gunakan tombol tabel inventaris untuk memilih dan mengedit pohon."
      );
      return;
    }
    mapRef.current = map;

    const nav = new maplibregl.NavigationControl({ showCompass: true });
    const scale = new maplibregl.ScaleControl({ unit: "metric" });
    const attrib = new maplibregl.AttributionControl({ compact: true });

    map.addControl(nav, "bottom-right");
    map.addControl(scale, "bottom-right");
    map.addControl(attrib, "bottom-right");

    const bottomRight = map
      .getContainer()
      .querySelector(".maplibregl-ctrl-bottom-right") as HTMLElement | null;
    const navEl = (nav as any)._container as HTMLElement | undefined;
    const scaleEl = (scale as any)._container as HTMLElement | undefined;
    const attribEl = (attrib as any)._container as HTMLElement | undefined;

    if (bottomRight && navEl && scaleEl && attribEl) {
      bottomRight.style.display = "flex";
      bottomRight.style.flexDirection = "column";
      bottomRight.style.alignItems = "flex-end";
      bottomRight.style.justifyContent = "flex-end";
      bottomRight.style.gap = "6px";
      bottomRight.style.padding = "0 10px 4px 0";

      navEl.style.margin = "0";
      navEl.style.float = "none";

      const bottomRow = document.createElement("div");
      bottomRow.style.display = "flex";
      bottomRow.style.alignItems = "center";
      bottomRow.style.justifyContent = "flex-end";
      bottomRow.style.gap = "6px";
      bottomRow.style.margin = "0";
      bottomRow.style.clear = "both";
      bottomRow.style.pointerEvents = "none";

      scaleEl.style.margin = "0";
      scaleEl.style.float = "none";
      scaleEl.style.pointerEvents = "auto";
      scaleEl.style.fontFamily = FONT_STACK;
      scaleEl.style.fontSize = "10.5px";
      scaleEl.style.fontWeight = "600";
      scaleEl.style.color = CARBON_BLACK;
      scaleEl.style.background = "rgba(255, 255, 255, 0.92)";
      scaleEl.style.borderColor = CARBON_BLACK;
      scaleEl.style.borderRadius = "0 0 4px 4px";
      scaleEl.style.lineHeight = "1.2";

      attribEl.style.margin = "0";
      attribEl.style.float = "none";
      attribEl.style.pointerEvents = "auto";

      bottomRow.appendChild(scaleEl);
      bottomRow.appendChild(attribEl);
      bottomRight.appendChild(bottomRow);
    }

    map.on("error", (e) => {
      if ((e as any).sourceId === "osm") setTilesError(true);
    });
    map.once("style.load", () => {
      map.addSource("boundary", { type: "geojson", data: empty });
      map.addLayer({
        id: "boundary-fill",
        type: "fill",
        source: "boundary",
        paint: { "fill-color": "#557b45", "fill-opacity": 0.035 },
      });
      map.addLayer({
        id: "boundary-line",
        type: "line",
        source: "boundary",
        paint: {
          "line-color": "#6f9460",
          "line-width": 1.5,
          "line-dasharray": [4, 3],
        },
      });
      map.addSource("trees", { type: "geojson", data: empty });
      map.addSource("crowns", { type: "geojson", data: empty });
      map.addSource("tree-trunks-3d", { type: "geojson", data: empty });
      map.addSource("tree-canopies-3d", { type: "geojson", data: empty });

      // Batas luar area survei: mengikuti footprint TIFF bila bounds tersedia,
      // atau kotak yang mengurung plot paling utara/selatan/timur/barat.
      map.addSource("plot-extent", { type: "geojson", data: empty });
      map.addLayer({
        id: "plot-extent-fill",
        type: "fill",
        source: "plot-extent",
        paint: { "fill-color": "#d7e6d8", "fill-opacity": 0.055 },
      });
      map.addLayer({
        id: "plot-extent-line",
        type: "line",
        source: "plot-extent",
        paint: {
          "line-color": "#e8c85a",
          "line-width": 3,
          "line-opacity": 0.98,
          "line-dasharray": [2, 1.5],
        },
      });

      // Petak analisis plot 10×10 m. Satu poligon mewakili satu kode PLOT dari CSV.
      map.addSource("plot-grid", { type: "geojson", data: empty });
      map.addLayer({
        id: "plot-grid-fill",
        type: "fill",
        source: "plot-grid",
        paint: {
          "fill-color": ["get", "color"],
          "fill-opacity": [
            "case",
            ["boolean", ["get", "selected"], false],
            0.66,
            0.45,
          ],
        },
      });
      map.addLayer({
        id: "plot-grid-line",
        type: "line",
        source: "plot-grid",
        paint: {
          "line-color": [
            "case",
            ["boolean", ["get", "selected"], false],
            "#163d2b",
            "#ffffff",
          ],
          "line-width": [
            "case",
            ["boolean", ["get", "selected"], false],
            3,
            1.25,
          ],
          "line-opacity": 0.98,
        },
      });
      map.addLayer({
        id: "plot-grid-label",
        type: "symbol",
        source: "plot-grid",
        minzoom: 17.8,
        layout: {
          "text-field": ["get", "label"],
          "text-size": 11,
          "text-font": ["Open Sans Regular"],
        },
        paint: {
          "text-color": "#191919",
          "text-halo-color": "#ffffff",
          "text-halo-width": 1.5,
        },
      });

      map.addLayer({
        id: "tree-trunks-3d",
        type: "fill-extrusion",
        source: "tree-trunks-3d",
        paint: {
          "fill-extrusion-color": [
            "case",
            ["boolean", ["get", "selected"], false],
            "#7b451e",
            "#76502f",
          ],
          "fill-extrusion-height": ["get", "height_m"],
          "fill-extrusion-base": 0,
          "fill-extrusion-opacity": 0.98,
          "fill-extrusion-vertical-gradient": true,
        },
      });
      map.addLayer({
        id: "tree-canopies-3d",
        type: "fill-extrusion",
        source: "tree-canopies-3d",
        paint: {
          "fill-extrusion-color": [
            "case",
            ["boolean", ["get", "selected"], false],
            "#e0a52e",
            ["get", "color"],
          ],
          "fill-extrusion-height": ["get", "top_m"],
          "fill-extrusion-base": ["get", "base_m"],
          "fill-extrusion-opacity": 0.97,
          "fill-extrusion-vertical-gradient": true,
        },
      });

      map.addLayer({
        id: "tree-crown-fill",
        type: "fill",
        source: "crowns",
        paint: {
          "fill-color": ["get", "color"],
          "fill-opacity": [
            "case",
            ["boolean", ["get", "selected"], false],
            0.45,
            0.23,
          ],
        },
      });
      map.addLayer({
        id: "tree-crown-line",
        type: "line",
        source: "crowns",
        paint: {
          "line-color": [
            "case",
            ["boolean", ["get", "selected"], false],
            "#223416",
            ["get", "color"],
          ],
          "line-width": ["case", ["boolean", ["get", "selected"], false], 3, 1],
        },
      });
      map.addLayer({
        id: "tree-halos",
        type: "circle",
        source: "trees",
        filter: ["==", ["get", "selected"], true],
        paint: {
          "circle-radius": 16,
          "circle-color": "#ffffff",
          "circle-opacity": 0.85,
          "circle-stroke-color": "#334d22",
          "circle-stroke-width": 1,
        },
      });
      map.addLayer({
        id: "tree-points",
        type: "circle",
        source: "trees",
        paint: {
          "circle-radius": [
            "interpolate",
            ["linear"],
            ["zoom"],
            13,
            3,
            17,
            5,
            20,
            7,
          ],
          "circle-color": ["get", "color"],
          "circle-stroke-color": "#fff",
          "circle-stroke-width": 1.7,
        },
      });
      map.addLayer({
        id: "tree-labels",
        type: "symbol",
        source: "trees",
        minzoom: 18.5,
        layout: {
          "text-field": ["get", "tag"],
          "text-size": 12,
          "text-offset": [0, 1.5],
          "text-font": ["Open Sans Regular"],
          "text-optional": true,
        },
        paint: {
          "text-color": "#263b29",
          "text-halo-color": "#ffffff",
          "text-halo-width": 1.7,
        },
      });
      map.addSource("drawing", { type: "geojson", data: empty });
      map.addLayer({
        id: "drawing-fill",
        type: "fill",
        source: "drawing",
        filter: ["==", ["geometry-type"], "Polygon"],
        paint: { "fill-color": "#557b45", "fill-opacity": 0.2 },
      });
      map.addLayer({
        id: "drawing-line",
        type: "line",
        source: "drawing",
        filter: ["==", ["geometry-type"], "LineString"],
        paint: {
          "line-color": "#334d22",
          "line-width": 2,
          "line-dasharray": [2, 2],
        },
      });
      map.addLayer({
        id: "drawing-points",
        type: "circle",
        source: "drawing",
        filter: ["==", ["geometry-type"], "Point"],
        paint: {
          "circle-color": "#fff",
          "circle-radius": 5,
          "circle-stroke-color": "#334d22",
          "circle-stroke-width": 2,
        },
      });
      setReady(true);
    });
    map.on("click", (e) => {
      const p = latest.current,
        next = modeRef.current;
      if (next === "add") {
        p.onAdd([e.lngLat.lng, e.lngLat.lat]);
        changeMode("browse");
        return;
      }
      if (next === "move" && p.selectedId) {
        p.onMove(p.selectedId, [e.lngLat.lng, e.lngLat.lat]);
        changeMode("browse");
        return;
      }
      if (next === "crown" || next === "area") {
        vertices.current.push([e.lngLat.lng, e.lngLat.lat]);
        draw();
        return;
      }
      // Pohon diprioritaskan supaya klik canopy/trunk tidak memilih poligon plot di bawahnya.
      const treeHits = map.queryRenderedFeatures(e.point, {
        layers: [
          "tree-canopies-3d",
          "tree-trunks-3d",
          "tree-points",
          "tree-crown-fill",
        ],
      });
      const treeFeature = treeHits.find((feature) => feature.properties?.id);
      if (treeFeature?.properties?.id) {
        const treeId = String(treeFeature.properties.id);
        p.onSelect(treeId);
        const plotId = treeFeature.properties.plot_id
          ? String(treeFeature.properties.plot_id)
          : null;
        if (plotId) p.onSelectPlot?.(plotId, true);
        return;
      }

      const plotHits = map.queryRenderedFeatures(e.point, {
        layers: ["plot-grid-fill"],
      });
      const plotFeature = plotHits.find((feature) => feature.properties?.id);
      if (plotFeature?.properties?.id) {
        p.onSelectPlot?.(String(plotFeature.properties.id));
        return;
      }
      p.onSelectPlot?.(null);
    });
    map.on("mousemove", (e) => {
      if (modeRef.current !== "browse") return;
      const hits = map.queryRenderedFeatures(e.point, {
        layers: [
          "tree-canopies-3d",
          "tree-trunks-3d",
          "tree-points",
          "tree-crown-fill",
          "plot-grid-fill",
        ],
      });
      map.getCanvas().style.cursor = hits.length ? "pointer" : "";
    });
    const observer = new ResizeObserver(() => map.resize());
    observer.observe(container.current);
    return () => {
      observer.disconnect();
      map.remove();
      mapRef.current = null;
    };
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map) return;
    map.flyTo({
      center: [props.site.longitude, props.site.latitude],
      zoom: 17.7,
      duration: 600,
    });
    const geometry =
      props.site.boundary?.type === "Feature"
        ? props.site.boundary.geometry
        : props.site.boundary;
    (map.getSource("boundary") as maplibregl.GeoJSONSource).setData(
      geometry ? { type: "Feature", geometry, properties: {} } : empty
    );
    changeMode("browse");
  }, [ready, props.site.id]);

  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map) return;

    const allTrees = props.allTrees || props.trees;
    const visibleIds = new Set(props.trees.map((tree) => tree.id));
    const treesByPlot = new Map<string, Tree[]>();
    for (const tree of allTrees) {
      const plotKey = normalizePlotCode(tree.plot);
      if (!plotKey) continue;
      const group = treesByPlot.get(plotKey) || [];
      group.push(tree);
      treesByPlot.set(plotKey, group);
    }

    const plotAverages = plotInventory.map((plot) => {
      const group = treesByPlot.get(normalizePlotCode(plot.code)) || [];
      const logicalGroups = groupTreesByIdentity(group);
      // Beberapa record seperti P2 (1) dan P2 (2) adalah batang dari satu
      // pohon. Karbon batang dijumlahkan dahulu, baru dirata-ratakan per pohon.
      const treeCarbon = logicalGroups.map((logicalTree) => {
        const values = logicalTree.trees.map(
          (tree) => props.carbonValues?.[tree.id]
        );
        const complete =
          values.length > 0 &&
          values.every(
            (value) => value != null && Number.isFinite(Number(value))
          );
        return complete
          ? values.reduce<number>((sum, value) => sum + Number(value), 0)
          : null;
      });
      const measuredValues = treeCarbon.filter(
        (value): value is number => value != null && Number.isFinite(value)
      );
      return {
        plot,
        group,
        logicalGroups,
        avg: measuredValues.length
          ? measuredValues.reduce((sum, value) => sum + value, 0) /
            measuredValues.length
          : null,
        total: measuredValues.reduce((sum, value) => sum + value, 0),
        measured: measuredValues.length,
      };
    });
    const maxAvg = Math.max(0, ...plotAverages.map((item) => item.avg ?? 0));
    const carbonMax = Math.max(
      1,
      ...plotAverages.flatMap((item) =>
        item.logicalGroups.map((logicalTree) => {
          const values = logicalTree.trees.map(
            (tree) => props.carbonValues?.[tree.id]
          );
          return values.length &&
            values.every(
              (value) => value != null && Number.isFinite(Number(value))
            )
            ? values.reduce<number>((sum, value) => sum + Number(value), 0)
            : 0;
        })
      )
    );

    const plotFeatures = plotAverages
      .map(({ plot, group, logicalGroups, avg, total, measured }) => {
        const polygon = plotPolygon(plot);
        if (!polygon) return null;
        return {
          type: "Feature" as const,
          geometry: { type: "Polygon" as const, coordinates: [polygon] },
          properties: {
            id: String(plot.id),
            code: String(plot.code),
            label: `Plot ${plot.code}`,
            color: carbonColor(avg, maxAvg),
            average_carbon: avg,
            total_carbon: measured ? total : null,
            measured_trees: measured,
            trees: logicalGroups.length,
            stems: plot.summary?.stems ?? 0,
            selected: String(plot.id) === String(props.selectedPlotId || ""),
            has_carbon: avg != null,
          },
        };
      })
      .filter(
        (feature): feature is NonNullable<typeof feature> => feature !== null
      );

    // Satu batas luar mengelilingi seluruh kumpulan plot. TIFF menjadi acuan utama
    // bila bounds orthophoto tersedia; tanpa TIFF, batas dihitung dari plot terluar.
    const tiffBounds =
      sanitizeBounds(props.multispectral?.bounds) ||
      sanitizeBounds(props.layer?.bounds);
    const outerBounds = tiffBounds || geometryBounds(plotFeatures);
    const extentFeatures = outerBounds
      ? [
          {
            type: "Feature" as const,
            geometry: {
              type: "Polygon" as const,
              coordinates: [boundsPolygon(outerBounds)],
            },
            properties: { source: tiffBounds ? "tiff" : "plot_extent" },
          },
        ]
      : [];

    const pointFeatures: any[] = [];
    const crownFeatures: any[] = [];
    const trunkFeatures: any[] = [];
    const canopyFeatures: any[] = [];
    const plotByCode = new Map(
      plotInventory.map((plot) => [normalizePlotCode(plot.code), plot])
    );

    for (const [plotCode, group] of treesByPlot.entries()) {
      const plot = plotByCode.get(normalizePlotCode(plotCode));
      const plotCenter = plot ? plotMapCenter(plot) : null;
      const hasPlotCenter = !!plotCenter;
      const sorted = groupTreesByIdentity(group);
      const sharedPlotGps = treeCoordinatesAreSharedPlotPoint(group);
      sorted.forEach((logicalTree, index) => {
        const visibleMembers = logicalTree.trees.filter((member) =>
          visibleIds.has(member.id)
        );
        if (!visibleMembers.length) return;
        const tree =
          logicalTree.trees.find((member) => member.id === props.selectedId) ||
          visibleMembers[0];
        let position: [number, number] | null = null;
        let positionSource = "visual_only";
        const gpsMember = logicalTree.trees.find(
          (member) =>
            member.longitude != null &&
            member.latitude != null &&
            Number.isFinite(member.longitude) &&
            Number.isFinite(member.latitude)
        );
        const hasTreeGps = !!gpsMember;
        if (hasTreeGps && !sharedPlotGps && gpsMember) {
          position = [
            gpsMember.longitude as number,
            gpsMember.latitude as number,
          ];
          positionSource = "recorded";
        } else if (hasPlotCenter) {
          position = visualTreePosition(
            plotCenter as [number, number],
            index,
            sorted.length,
            `${plotCode}:${logicalTree.tag}`
          );
        } else if (hasTreeGps && gpsMember) {
          position = [
            gpsMember.longitude as number,
            gpsMember.latitude as number,
          ];
          positionSource = "recorded";
        }
        if (position === null) return;

        const condition =
          props.colorMode === "review"
            ? tree.observation?.status || "draft"
            : tree.condition || tree.observation?.condition || "unknown";
        let color =
          condition === "unknown" ? "#4f8a55" : colors[condition] || "#4f8a55";
        const stemCarbonValues = logicalTree.trees.map(
          (member) => props.carbonValues?.[member.id]
        );
        const treeCarbon =
          stemCarbonValues.length &&
          stemCarbonValues.every(
            (value) => value != null && Number.isFinite(Number(value))
          )
            ? stemCarbonValues.reduce<number>(
                (sum, value) => sum + Number(value),
                0
              )
            : null;
        if (props.colorMode === "carbon") {
          color =
            treeCarbon == null
              ? "#939ca2"
              : treeCarbon / carbonMax > 0.66
              ? "#205641"
              : treeCarbon / carbonMax > 0.33
              ? "#629575"
              : "#a3bea1";
        }
        const selected = logicalTree.trees.some(
          (member) => member.id === props.selectedId
        );
        const plotId = plot?.id ? String(plot.id) : "";
        const heights = logicalTree.trees
          .map((member) => Number(member.observation?.height_m))
          .filter((height) => Number.isFinite(height) && height > 0);
        const treeHeight = heights.length
          ? Math.max(2, Math.min(22, Math.max(...heights)))
          : 4.5;
        const dbhValues = logicalTree.trees
          .map((member) => Number(member.observation?.dbh_cm))
          .filter((dbh) => Number.isFinite(dbh) && dbh > 0);
        const equivalentDbh = dbhValues.length
          ? Math.sqrt(dbhValues.reduce((sum, dbh) => sum + dbh ** 2, 0))
          : null;
        const canopyBase = Math.max(1.15, Math.min(2.1, treeHeight * 0.34));
        const canopyRadius =
          equivalentDbh != null
            ? Math.max(0.48, Math.min(1.25, 0.42 + equivalentDbh * 0.018))
            : 0.68;
        const properties = {
          id: tree.id,
          tag: logicalTree.tag,
          plot_id: plotId,
          plot_code: plotCode,
          position_source: positionSource,
          color,
          selected,
        };
        pointFeatures.push({
          type: "Feature",
          geometry: { type: "Point", coordinates: position },
          properties,
        });

        // Model hanya satu tajuk per pohon. Batang-batang yang diimpor dengan
        // akhiran (1), (2), dst. tetap dirender sebagai beberapa batang kecil
        // yang berdekatan di bawah tajuk yang sama.
        const stemMembers = logicalTree.trees.flatMap((member) => {
          const count = Math.max(
            1,
            member.observation?.branches?.length || member.branches?.length || 1
          );
          return Array.from({ length: count }, (_, stemIndex) => ({
            member,
            stemIndex,
            count,
          }));
        });
        stemMembers.forEach(({ member, stemIndex }, stemPositionIndex) => {
          const angle =
            (2 * Math.PI * stemPositionIndex) / Math.max(1, stemMembers.length);
          const offset = stemMembers.length > 1 ? 0.16 : 0;
          const stemPosition: [number, number] = [
            position![0] +
              (Math.cos(angle) * offset) /
                (111320 * Math.cos((position![1] * Math.PI) / 180)),
            position![1] + (Math.sin(angle) * offset) / 110574,
          ];
          trunkFeatures.push({
            type: "Feature",
            geometry: {
              type: "Polygon",
              coordinates: [
                circlePolygon(
                  stemPosition,
                  0.105,
                  `${member.id}:stem:${stemIndex}`
                ),
              ],
            },
            properties: { ...properties, height_m: canopyBase },
          });
        });

        const crownSpan = Math.max(0.8, treeHeight - canopyBase);
        canopyFeatures.push({
          type: "Feature",
          geometry: {
            type: "Polygon",
            coordinates: [
              circlePolygon(
                position,
                canopyRadius,
                `${tree.id}:canopy-lower`,
                true
              ),
            ],
          },
          properties: {
            ...properties,
            base_m: canopyBase * 0.82,
            top_m: canopyBase + crownSpan * 0.68,
          },
        });
        canopyFeatures.push({
          type: "Feature",
          geometry: {
            type: "Polygon",
            coordinates: [
              circlePolygon(
                position,
                canopyRadius * 0.72,
                `${tree.id}:canopy-upper`,
                true
              ),
            ],
          },
          properties: {
            ...properties,
            base_m: canopyBase + crownSpan * 0.43,
            top_m: treeHeight,
          },
        });
        const geom =
          tree.crown_geojson?.type === "Feature"
            ? tree.crown_geojson.geometry
            : tree.crown_geojson;
        if (geom)
          crownFeatures.push({ type: "Feature", geometry: geom, properties });
      });
    }

    // Pohon di luar plot tetap ditampilkan hanya jika koordinat GPS aslinya tersedia.
    for (const tree of allTrees) {
      if (
        tree.plot ||
        tree.longitude == null ||
        tree.latitude == null ||
        !visibleIds.has(tree.id)
      )
        continue;
      const condition =
        tree.condition || tree.observation?.condition || "unknown";
      const color =
        condition === "unknown" ? "#4f8a55" : colors[condition] || "#4f8a55";
      const properties = {
        id: tree.id,
        tag: tree.tag,
        plot_id: "",
        plot_code: "",
        position_source: "recorded",
        color,
        selected: tree.id === props.selectedId,
      };
      const position: [number, number] = [tree.longitude, tree.latitude];
      pointFeatures.push({
        type: "Feature",
        geometry: { type: "Point", coordinates: position },
        properties,
      });
      trunkFeatures.push({
        type: "Feature",
        geometry: {
          type: "Polygon",
          coordinates: [circlePolygon(position, 0.14, `${tree.id}:trunk`)],
        },
        properties: { ...properties, height_m: 1.5 },
      });
      canopyFeatures.push({
        type: "Feature",
        geometry: {
          type: "Polygon",
          coordinates: [
            circlePolygon(position, 0.68, `${tree.id}:canopy-lower`, true),
          ],
        },
        properties: { ...properties, base_m: 1.05, top_m: 3.25 },
      });
      canopyFeatures.push({
        type: "Feature",
        geometry: {
          type: "Polygon",
          coordinates: [
            circlePolygon(position, 0.49, `${tree.id}:canopy-upper`, true),
          ],
        },
        properties: { ...properties, base_m: 2.55, top_m: 4.5 },
      });
    }

    (map.getSource("plot-extent") as maplibregl.GeoJSONSource)?.setData({
      type: "FeatureCollection",
      features: extentFeatures,
    });
    (map.getSource("plot-grid") as maplibregl.GeoJSONSource)?.setData({
      type: "FeatureCollection",
      features: plotFeatures,
    });
    (map.getSource("trees") as maplibregl.GeoJSONSource)?.setData({
      type: "FeatureCollection",
      features: pointFeatures,
    });
    (map.getSource("crowns") as maplibregl.GeoJSONSource)?.setData({
      type: "FeatureCollection",
      features: crownFeatures,
    });
    (map.getSource("tree-trunks-3d") as maplibregl.GeoJSONSource)?.setData({
      type: "FeatureCollection",
      features: trunkFeatures,
    });
    (map.getSource("tree-canopies-3d") as maplibregl.GeoJSONSource)?.setData({
      type: "FeatureCollection",
      features: canopyFeatures,
    });
  }, [
    ready,
    plotInventory,
    props.trees,
    props.allTrees,
    props.selectedId,
    props.selectedPlotId,
    props.colorMode,
    props.carbonValues,
    props.multispectral?.bounds,
    props.layer?.bounds,
  ]);

  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map) return;
    const validPlots = plotInventory.filter((plot) => !!plotMapCenter(plot));
    const tiffBounds =
      sanitizeBounds(props.multispectral?.bounds) ||
      sanitizeBounds(props.layer?.bounds);
    if (!validPlots.length && !tiffBounds) return;
    const fitKey = `${props.surveyId || ""}|${
      tiffBounds?.join(",") || "plots"
    }|${validPlots
      .map((plot) => `${plot.id}:${plot.longitude}:${plot.latitude}`)
      .join("|")}`;
    if (lastPlotFitKey.current === fitKey) return;
    const bounds = new maplibregl.LngLatBounds();
    if (tiffBounds) {
      bounds.extend([tiffBounds[0], tiffBounds[1]]);
      bounds.extend([tiffBounds[2], tiffBounds[3]]);
    } else {
      validPlots.forEach((plot) => {
        const polygon = plotPolygon(plot);
        polygon?.forEach((point) => bounds.extend(point as [number, number]));
      });
    }
    map.fitBounds(bounds, {
      padding: { top: 70, right: 330, bottom: 80, left: 76 },
      maxZoom: 19,
      duration: 700,
    });
    lastPlotFitKey.current = fitKey;
  }, [
    ready,
    plotInventory,
    props.surveyId,
    props.multispectral?.bounds,
    props.layer?.bounds,
  ]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;
    map.setLayoutProperty(
      "basemap",
      "visibility",
      basemap === "street" ? "visible" : "none"
    );
    map.setLayoutProperty(
      "satellite-basemap",
      "visibility",
      basemap === "satellite" ? "visible" : "none"
    );
  }, [basemap, ready]);

  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map) return;
    if (map.getLayer("survey-overlay")) map.removeLayer("survey-overlay");
    if (map.getSource("survey-overlay")) map.removeSource("survey-overlay");
    if (props.layer && props.layer.tile_url !== props.multispectral?.tile_url) {
      map.addSource("survey-overlay", {
        type: "raster",
        tiles: [resolveTileUrl(props.layer.tile_url)],
        tileSize: 256,
        attribution: props.layer.attribution || "",
        ...(sanitizeBounds(props.layer.bounds)
          ? { bounds: sanitizeBounds(props.layer.bounds) }
          : {}),
      });
      map.addLayer(
        {
          id: "survey-overlay",
          type: "raster",
          source: "survey-overlay",
          paint: { "raster-opacity": 0.8 },
        },
        "boundary-fill"
      );
    }
  }, [
    ready,
    props.layer?.id,
    props.layer?.tile_url,
    props.multispectral?.tile_url,
  ]);

  const { lite } = useLiteMode();

  // Render Layer Raster GeoTIFF (.tiff)
  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map) return;
    if (map.getLayer("survey-multispectral-layer")) {
      map.removeLayer("survey-multispectral-layer");
    }
    if (map.getSource("survey-multispectral")) {
      map.removeSource("survey-multispectral");
    }

    const ms = props.multispectral;
    if (ms?.tile_url) {
      const validBounds = sanitizeBounds(ms.bounds);
      map.addSource("survey-multispectral", {
        type: "raster",
        tiles: [resolveTileUrl(ms.tile_url)],
        tileSize: 256,
        // Batasi zoom tile: di atasnya MapLibre cukup memperbesar tile yang ada (tanpa request baru)
        maxzoom: ms.maxzoom ?? (lite ? 17 : 19),
        ...(validBounds ? { bounds: validBounds } : {}),
      });
      map.addLayer(
        {
          id: "survey-multispectral-layer",
          type: "raster",
          source: "survey-multispectral",
          paint: {
            "raster-opacity": ms.opacity ?? 0.85,
            "raster-fade-duration": lite ? 0 : 150,
          },
        },
        "boundary-fill"
      );
    }
  }, [ready, props.multispectral?.tile_url, lite]);

  // Update opasitas GeoTIFF secara halus tanpa memuat ulang tile
  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map || !map.getLayer("survey-multispectral-layer")) return;
    map.setPaintProperty(
      "survey-multispectral-layer",
      "raster-opacity",
      props.multispectral?.opacity ?? 0.85
    );
  }, [ready, props.multispectral?.opacity, props.multispectral?.tile_url]);

  // Zoom / arahkan kamera ke lokasi GeoTIFF saat layer dipilih, tombol "Arahkan" ditekan, atau selesai upload
  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map || !props.multispectral?.focusSeq) return;
    const validBounds = sanitizeBounds(props.multispectral.bounds);
    if (!validBounds) return;
    map.fitBounds(
      [
        [validBounds[0], validBounds[1]],
        [validBounds[2], validBounds[3]],
      ],
      { padding: 48, maxZoom: 21, duration: 900 }
    );
  }, [ready, props.multispectral?.focusSeq]);

  // Zoom ke area plot yang dipilih pengguna dari Panel data.
  const lastPlotFocusSeq = useRef(0);
  useEffect(() => {
    const map = mapRef.current;
    const focus = props.plotFocus;
    if (!ready || !map || !focus || focus.seq === lastPlotFocusSeq.current)
      return;
    const plot = plotInventory.find(
      (item) => String(item.id) === String(focus.id)
    );
    // Inventaris plot di peta mungkin belum termuat; tunggu render berikutnya.
    if (!plot) return;
    lastPlotFocusSeq.current = focus.seq;
    const polygon = plotPolygon(plot);
    if (!polygon) return;
    const bounds = new maplibregl.LngLatBounds();
    polygon.forEach((point) => bounds.extend(point as [number, number]));
    // Panel kanan (lebar 340 px) menutupi sisi kanan peta pada layar lebar.
    const container = map.getContainer();
    const wide = container.clientWidth >= 700 && container.clientHeight >= 300;
    map.fitBounds(bounds, {
      padding: wide ? { top: 70, right: 380, bottom: 80, left: 76 } : 40,
      maxZoom: 21,
      duration: 800,
    });
  }, [ready, props.plotFocus?.seq, plotInventory]);

  const selected = props.trees.find((t) => t.id === props.selectedId);
  const narrow = useWidth() < 560;

  const fit = () => {
    if (!mapRef.current) return;
    const tiffBounds =
      sanitizeBounds(props.multispectral?.bounds) ||
      sanitizeBounds(props.layer?.bounds);
    const locatedPlots = plotInventory.filter((plot) => !!plotMapCenter(plot));
    if (tiffBounds || locatedPlots.length) {
      const bounds = new maplibregl.LngLatBounds();
      if (tiffBounds) {
        bounds.extend([tiffBounds[0], tiffBounds[1]]);
        bounds.extend([tiffBounds[2], tiffBounds[3]]);
      } else {
        locatedPlots.forEach((plot) =>
          plotPolygon(plot)?.forEach((point) =>
            bounds.extend(point as [number, number])
          )
        );
      }
      mapRef.current.fitBounds(bounds, {
        padding: 90,
        maxZoom: 19,
        duration: 650,
      });
    } else
      mapRef.current.flyTo({
        center: [props.site.longitude, props.site.latitude],
        zoom: 17,
      });
  };

  const cardSurface: CSSProperties = {
    background: "rgba(255, 255, 255, 0.96)",
    backdropFilter: "blur(6px)",
    border: `1px solid ${BORDER_GRAY}`,
    borderRadius: 7,
    boxShadow: "0 3px 12px rgba(25, 25, 25, 0.08)",
    fontFamily: FONT_STACK,
  };

  const floatCard: CSSProperties = {
    position: "absolute",
    ...cardSurface,
  };

  const legendTitle =
    props.colorMode === "review"
      ? "Status tinjauan"
      : props.colorMode === "carbon"
      ? "Stok karbon"
      : props.colorMode === "plot_grid"
      ? "Karbon per petak"
      : "Kondisi pohon";

  const legendItems: string[][] =
    props.colorMode === "plot_grid"
      ? GRID_LEGEND
      : props.colorMode === "review"
      ? [
          ["#398268", "Disetujui"],
          ["#daa04c", "Diajukan"],
          ["#889fa9", "Draf"],
        ]
      : props.colorMode === "carbon"
      ? [
          ["#a3bea1", "Rendah"],
          ["#205641", "Tinggi"],
          ["#939ca2", "Belum tersedia"],
        ]
      : [
          ["#398268", "Hidup"],
          ["#df9b47", "Rusak"],
          ["#b1635d", "Mati"],
          ["#939ca2", "Belum teramati"],
        ];

  const instruction =
    mode === "add"
      ? "Klik lokasi pohon baru"
      : mode === "move"
      ? "Klik posisi pohon yang benar"
      : mode === "crown"
      ? "Klik titik-titik batas tajuk"
      : "Klik titik-titik batas area";

  return (
    <div
      style={{
        position: "relative",
        flex: 1,
        minWidth: 0,
        minHeight: 440,
        overflow: "hidden",
        background: "#eceeec",
        ...props.style,
      }}
    >
      {mapError && (
        <div
          role="status"
          style={{
            ...floatCard,
            left: 14,
            bottom: 14,
            right: 64,
            padding: "8px 10px",
            fontSize: 12,
            color: "#525b64",
            zIndex: 3,
          }}
        >
          {mapError}
        </div>
      )}
      <div
        ref={container}
        aria-label="Peta interaktif pohon"
        style={{
          position: "absolute",
          inset: 0,
          width: "100%",
          height: "100%",
        }}
      />

      {/* Kolom Kiri Atas: Panel Navigasi + Panel Legenda Vertikal Kompak (32px) di bawahnya */}
      <div
        style={{
          position: "absolute",
          left: 14,
          top: 14,
          display: "flex",
          flexDirection: "column",
          alignItems: "flex-start",
          gap: 8,
          zIndex: 4,
          pointerEvents: "none",
        }}
      >
        {/* Panel Navigasi */}
        <div
          role="toolbar"
          aria-label="Alat navigasi dan pemetaan"
          style={{
            ...cardSurface,
            width: 32,
            display: "flex",
            flexDirection: "column",
            overflow: "hidden",
            pointerEvents: "auto",
          }}
        >
          <ToolbarButton
            title="Tampilkan seluruh cakupan pohon"
            ariaLabel="Tampilkan seluruh cakupan pohon"
            hasDivider
            onClick={fit}
          >
            <Scan size={14.5} strokeWidth={1.85} />
          </ToolbarButton>

          <ToolbarButton
            title={
              basemap === "street"
                ? "Beralih ke citra satelit"
                : "Beralih ke peta jalan"
            }
            ariaLabel={
              basemap === "street"
                ? "Tampilkan citra satelit"
                : "Tampilkan peta jalan"
            }
            active={basemap === "satellite"}
            hasDivider
            onClick={() =>
              setBasemap(basemap === "street" ? "satellite" : "street")
            }
          >
            <Layers size={14.5} strokeWidth={1.85} />
          </ToolbarButton>

          <ToolbarButton
            title="Seleksi pohon dalam area"
            ariaLabel="Seleksi pohon dalam area"
            active={mode === "area"}
            hasDivider={props.canEdit}
            onClick={() => changeMode(mode === "area" ? "browse" : "area")}
          >
            <Pentagon size={14.5} strokeWidth={1.85} />
          </ToolbarButton>

          {props.canEdit && (
            <ToolbarButton
              title="Tambahkan pohon di peta"
              ariaLabel="Tambahkan pohon di peta"
              active={mode === "add"}
              onClick={() => changeMode(mode === "add" ? "browse" : "add")}
            >
              <TreePine size={15} strokeWidth={1.85} />
            </ToolbarButton>
          )}
        </div>

        {/* Panel Legenda Vertikal Kompak (Lebar 32px menyerupai panel navigasi di atasnya) */}
        <div
          aria-label={`Legenda ${legendTitle}`}
          style={{
            ...cardSurface,
            width: legendExpanded ? "auto" : 32,
            display: "flex",
            flexDirection: "column",
            pointerEvents: "auto",
            transition: "width 0.18s ease",
          }}
        >
          <button
            type="button"
            onClick={() => setLegendExpanded((v) => !v)}
            title={
              legendExpanded
                ? `Ciutkan ${legendTitle.toLowerCase()}`
                : `${legendTitle} (klik untuk detail)`
            }
            aria-label={
              legendExpanded
                ? `Ciutkan ${legendTitle}`
                : `Tampilkan detail ${legendTitle}`
            }
            aria-expanded={legendExpanded}
            style={{
              width: "100%",
              height: 24,
              display: "flex",
              alignItems: "center",
              justifyContent: legendExpanded ? "space-between" : "center",
              gap: 8,
              padding: legendExpanded ? "0 8px" : 0,
              border: 0,
              borderBottom: `1px solid ${LIGHT_GRAY_DIVIDER}`,
              borderRadius: "6px 6px 0 0",
              background: "transparent",
              color: "#525b64",
              fontFamily: "inherit",
              cursor: "pointer",
            }}
          >
            {legendExpanded && (
              <span
                style={{
                  fontSize: 9,
                  fontWeight: 700,
                  letterSpacing: "0.06em",
                  textTransform: "uppercase",
                  color: CARBON_BLACK,
                  whiteSpace: "nowrap",
                }}
              >
                {legendTitle}
              </span>
            )}
            {legendExpanded ? (
              <ChevronLeft size={12.5} strokeWidth={2} />
            ) : (
              <ChevronRight size={12.5} strokeWidth={2} />
            )}
          </button>

          <div
            style={{
              display: "flex",
              flexDirection: "column",
            }}
          >
            {legendItems.map(([color, text], index) => {
              const isLast = index === legendItems.length - 1;
              const isItemHovered = hoveredLegend === text;

              return (
                <div
                  key={text}
                  title={text}
                  onMouseEnter={() => setHoveredLegend(text)}
                  onMouseLeave={() => setHoveredLegend(null)}
                  style={{
                    position: "relative",
                    height: 25,
                    display: "flex",
                    alignItems: "center",
                    justifyContent: legendExpanded ? "flex-start" : "center",
                    gap: 8,
                    padding: legendExpanded ? "0 10px 0 9px" : 0,
                    borderBottom: isLast
                      ? "none"
                      : `1px solid ${LIGHT_GRAY_DIVIDER}`,
                    borderRadius: isLast ? "0 0 6px 6px" : 0,
                    background: isItemHovered
                      ? LIGHT_GRAY_HOVER
                      : "transparent",
                    cursor: "default",
                    transition: "background-color 0.12s ease",
                  }}
                >
                  <i
                    aria-hidden="true"
                    style={{
                      width: 10,
                      height: 10,
                      borderRadius: 2,
                      background: color,
                      border: `1px solid ${CARBON_BLACK}`,
                      display: "inline-block",
                      flex: "none",
                      boxSizing: "border-box",
                    }}
                  />

                  {legendExpanded && (
                    <span
                      style={{
                        fontSize: 11,
                        fontWeight: 500,
                        color: "#252b31",
                        whiteSpace: "nowrap",
                      }}
                    >
                      {text}
                    </span>
                  )}

                  {/* Tooltip singkat saat hover dalam mode kompak 32px */}
                  {!legendExpanded && isItemHovered && (
                    <span
                      role="tooltip"
                      style={{
                        position: "absolute",
                        left: 38,
                        top: "50%",
                        transform: "translateY(-50%)",
                        padding: "3px 8px",
                        borderRadius: 5,
                        background: CARBON_BLACK,
                        color: "#ffffff",
                        fontSize: 11,
                        fontWeight: 500,
                        whiteSpace: "nowrap",
                        boxShadow: "0 3px 10px rgba(0, 0, 0, 0.2)",
                        pointerEvents: "none",
                        zIndex: 10,
                      }}
                    >
                      {text}
                    </span>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* Bar Pohon Terpilih */}
      {selected && (
        <div
          style={{
            ...floatCard,
            display: "inline-flex",
            alignItems: "center",
            gap: 2,
            top: 14,
            left: 54,
            padding: "0 4px 0 10px",
            height: 32,
            maxWidth: "calc(100% - 72px)",
            color: CARBON_BLACK,
            fontSize: 12,
            borderLeft: `3px solid ${ACCENT_GREEN}`,
          }}
        >
          <MapPin size={13} style={{ color: ACCENT_GREEN, flex: "none" }} />
          <strong
            style={{
              fontWeight: 700,
              margin: "0 5px 0 6px",
              color: CARBON_BLACK,
              whiteSpace: "nowrap",
              overflow: "hidden",
              textOverflow: "ellipsis",
            }}
          >
            {selected.tag}
          </strong>
          <InlineToolButton
            title="Fokus pohon"
            ariaLabel="Fokus pohon terpilih"
            onClick={() => {
              if (selected.longitude == null || selected.latitude == null)
                return;
              mapRef.current?.flyTo({
                center: [selected.longitude, selected.latitude],
                zoom: 20,
                duration: 500,
              });
            }}
          >
            <LocateFixed size={13.5} />
          </InlineToolButton>
          {props.canEdit && (
            <>
              <InlineToolButton
                title="Koreksi posisi"
                ariaLabel="Koreksi posisi pohon"
                active={mode === "move"}
                onClick={() => changeMode(mode === "move" ? "browse" : "move")}
              >
                <Crosshair size={13.5} />
              </InlineToolButton>
              <InlineToolButton
                title="Gambar batas tajuk"
                ariaLabel="Gambar batas tajuk"
                active={mode === "crown"}
                onClick={() =>
                  changeMode(mode === "crown" ? "browse" : "crown")
                }
              >
                <Pentagon size={13.5} />
              </InlineToolButton>
            </>
          )}
        </div>
      )}

      {/* Instruksi Menggambar */}
      {mode !== "browse" && (
        <div
          style={{
            position: "absolute",
            top: selected ? 54 : 14,
            left: 54,
            maxWidth: "calc(100% - 72px)",
            display: "inline-flex",
            alignItems: "center",
            gap: 7,
            padding: "5px 7px 5px 11px",
            background: CARBON_BLACK,
            color: "#ffffff",
            borderRadius: 7,
            borderLeft: `3px solid ${ACCENT_GREEN_INDICATOR}`,
            boxShadow: "0 6px 18px rgba(0, 0, 0, 0.22)",
            fontFamily: FONT_STACK,
            fontSize: 12,
            flexWrap: "wrap",
          }}
        >
          <span style={{ fontWeight: 500 }}>
            {instruction}
            {count > 0 && (
              <span style={{ color: "#9ca3af" }}> · {count} titik</span>
            )}
          </span>
          {["crown", "area"].includes(mode) && (
            <>
              <button
                type="button"
                disabled={!count}
                title="Batalkan titik terakhir"
                aria-label="Batalkan titik terakhir"
                onClick={() => {
                  vertices.current.pop();
                  draw();
                }}
                style={{
                  width: 26,
                  height: 26,
                  display: "grid",
                  placeItems: "center",
                  padding: 0,
                  borderRadius: 5,
                  border: "1px solid rgba(255, 255, 255, 0.14)",
                  background: "rgba(255, 255, 255, 0.06)",
                  color: count ? "#f3f4f6" : "#6b7280",
                  cursor: count ? "pointer" : "not-allowed",
                }}
              >
                <Undo2 size={13} />
              </button>
              <button
                type="button"
                disabled={count < 3}
                onClick={finish}
                onMouseEnter={() => setFinishHover(true)}
                onMouseLeave={() => setFinishHover(false)}
                style={{
                  height: 26,
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 5,
                  padding: "0 9px",
                  borderRadius: 5,
                  border: 0,
                  background:
                    count < 3
                      ? "rgba(255, 255, 255, 0.12)"
                      : finishHover
                      ? ACCENT_GREEN_HOVER
                      : ACCENT_GREEN,
                  color: count < 3 ? "#9ca3af" : "#ffffff",
                  fontFamily: "inherit",
                  fontSize: 11.5,
                  fontWeight: 600,
                  cursor: count < 3 ? "not-allowed" : "pointer",
                  transition: "background-color 0.15s ease",
                }}
              >
                <Check size={13} />
                <span>Selesai</span>
              </button>
            </>
          )}
          <button
            type="button"
            title="Batalkan"
            aria-label="Batalkan menggambar"
            onClick={() => changeMode("browse")}
            style={{
              width: 26,
              height: 26,
              display: "grid",
              placeItems: "center",
              padding: 0,
              borderRadius: 5,
              border: 0,
              background: "transparent",
              color: "#d1d5db",
              cursor: "pointer",
            }}
          >
            <X size={14} />
          </button>
        </div>
      )}

      {tilesError && basemap === "street" && !narrow && (
        <div
          style={{
            position: "absolute",
            top: 14,
            right: 14,
            maxWidth: 280,
            background: "rgba(255, 255, 255, 0.94)",
            border: `1px solid ${BORDER_GRAY}`,
            padding: "5px 9px",
            fontSize: 11,
            color: "#4b5563",
            borderRadius: 6,
          }}
        >
          Peta dasar belum tersedia. Data pohon tetap dapat digunakan.
        </div>
      )}
    </div>
  );
}
