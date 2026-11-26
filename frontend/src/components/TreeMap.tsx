import { useEffect, useRef, useState } from "react";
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
import { buildCarbonGrid, GRID_LEGEND } from "../utils/branchCarbon";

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
  trees: Tree[];
  selectedId: string | null;
  onSelect: (id: string) => void;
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
  const [plotFeatures, setPlotFeatures] = useState<any[]>([]);
  const container = useRef<HTMLDivElement>(null),
    mapRef = useRef<maplibregl.Map | null>(null),
    latest = useRef(props);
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
      setPlotFeatures([]);
      return;
    }
    api<any>(`/fieldwork/surveys/${encodeURIComponent(props.surveyId)}`)
      .then((result) => {
        if (!active) return;
        const features = (result?.plots || [])
          .filter(
            (plot: any) =>
              Number.isFinite(plot.longitude) && Number.isFinite(plot.latitude)
          )
          .map((plot: any) => ({
            type: "Feature",
            geometry: {
              type: "Point",
              coordinates: [plot.longitude, plot.latitude],
            },
            properties: {
              id: plot.id,
              code: plot.code,
              trees: plot.summary?.trees ?? 0,
              stems: plot.summary?.stems ?? 0,
            },
          }));
        setPlotFeatures(features);
      })
      .catch(() => {
        if (active) setPlotFeatures([]);
      });
    return () => {
      active = false;
    };
  }, [props.surveyId]);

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
      map.addSource("plot-points", { type: "geojson", data: empty });
      map.addLayer({
        id: "plot-points-circle",
        type: "circle",
        source: "plot-points",
        paint: {
          "circle-radius": ["interpolate", ["linear"], ["zoom"], 8, 5, 16, 9],
          "circle-color": "#f59e0b",
          "circle-stroke-color": "#ffffff",
          "circle-stroke-width": 2,
          "circle-opacity": 0.96,
        },
      });
      map.addLayer({
        id: "plot-points-label",
        type: "symbol",
        source: "plot-points",
        layout: {
          "text-field": ["get", "code"],
          "text-size": 11,
          "text-offset": [0, 1.35],
          "text-allow-overlap": false,
        },
        paint: {
          "text-color": "#202820",
          "text-halo-color": "#ffffff",
          "text-halo-width": 1.5,
        },
      });
      map.addSource("crowns", { type: "geojson", data: empty });

      // Petak analisis plot (grid 10×10 m, rata-rata karbon). Ditambahkan sebelum layer
      // pohon supaya titik dan tajuk pohon tetap tampil di atas petak.
      map.addSource("plot-grid", { type: "geojson", data: empty });
      map.addLayer({
        id: "plot-grid-fill",
        type: "fill",
        source: "plot-grid",
        layout: { visibility: "none" },
        paint: { "fill-color": ["get", "color"], "fill-opacity": 0.55 },
      });
      map.addLayer({
        id: "plot-grid-line",
        type: "line",
        source: "plot-grid",
        layout: { visibility: "none" },
        paint: {
          "line-color": "#ffffff",
          "line-width": 1,
          "line-opacity": 0.9,
        },
      });
      map.addLayer({
        id: "plot-grid-label",
        type: "symbol",
        source: "plot-grid",
        minzoom: 18,
        layout: {
          visibility: "none",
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
      if (!map.getLayer("tree-points")) return;
      const points = map.queryRenderedFeatures(e.point, {
        layers: ["tree-points"],
      });
      const features = points.length
        ? points
        : map.queryRenderedFeatures(e.point, { layers: ["tree-crown-fill"] });
      const ids = [...new Set(features.map((f) => String(f.properties.id)))];
      if (ids.length === 1) p.onSelect(ids[0]);
      else if (ids.length > 1) p.onCandidates(ids);
    });
    map.on("mousemove", (e) => {
      if (modeRef.current !== "browse") return;
      const hits = map.getLayer("tree-points")
        ? map.queryRenderedFeatures(e.point, {
            layers: ["tree-points", "tree-crown-fill"],
          })
        : [];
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
    if (!ready || !map || !map.getSource("plot-points")) return;
    (map.getSource("plot-points") as maplibregl.GeoJSONSource).setData({
      type: "FeatureCollection",
      features: plotFeatures,
    });
  }, [plotFeatures, ready]);

  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map) return;
    const points: any[] = [],
      crowns: any[] = [];
    const vals = Object.values(props.carbonValues || {});
    const max = Math.max(1, ...vals);
    props.trees.forEach((t) => {
      if (t.longitude == null || t.latitude == null) return;
      let color =
        colors[
          props.colorMode === "review"
            ? t.observation?.status || "draft"
            : t.condition || t.observation?.condition || "unknown"
        ] || "#939ca2";
      if (props.colorMode === "carbon") {
        const v = props.carbonValues?.[t.id];
        color =
          v == null
            ? "#939ca2"
            : v / max > 0.66
            ? "#205641"
            : v / max > 0.33
            ? "#629575"
            : "#a3bea1";
      }
      const properties = {
        id: t.id,
        tag: t.tag,
        color,
        selected: t.id === props.selectedId,
      };
      points.push({
        type: "Feature",
        geometry: { type: "Point", coordinates: [t.longitude, t.latitude] },
        properties,
      });
      const geom =
        t.crown_geojson?.type === "Feature"
          ? t.crown_geojson.geometry
          : t.crown_geojson;
      if (geom) crowns.push({ type: "Feature", geometry: geom, properties });
    });
    (map.getSource("trees") as maplibregl.GeoJSONSource).setData({
      type: "FeatureCollection",
      features: points,
    });
    (map.getSource("crowns") as maplibregl.GeoJSONSource).setData({
      type: "FeatureCollection",
      features: crowns,
    });
  }, [
    props.trees,
    props.selectedId,
    props.colorMode,
    props.carbonValues,
    ready,
  ]);

  // Petak analisis plot: rata-rata karbon pohon per petak 10×10 m
  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map) return;
    const on = props.colorMode === "plot_grid";
    for (const id of ["plot-grid-fill", "plot-grid-line", "plot-grid-label"]) {
      if (map.getLayer(id))
        map.setLayoutProperty(id, "visibility", on ? "visible" : "none");
    }
    const source = map.getSource("plot-grid") as
      | maplibregl.GeoJSONSource
      | undefined;
    if (!source) return;
    source.setData(
      on
        ? buildCarbonGrid(
            props.trees,
            props.carbonValues || {},
            props.site.latitude
          )
        : empty
    );
  }, [
    ready,
    props.colorMode,
    props.trees,
    props.carbonValues,
    props.site.latitude,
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
    if (props.layer) {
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
  }, [ready, props.layer?.id]);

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

  const selected = props.trees.find((t) => t.id === props.selectedId);
  const narrow = useWidth() < 560;

  const fit = () => {
    if (!mapRef.current) return;
    const locatedTrees = props.trees.filter(
      (t) => t.longitude != null && t.latitude != null
    );
    if (locatedTrees.length || plotFeatures.length) {
      const bounds = new maplibregl.LngLatBounds();
      locatedTrees.forEach((t) => bounds.extend([t.longitude!, t.latitude!]));
      plotFeatures.forEach((feature) =>
        bounds.extend(feature.geometry.coordinates as [number, number])
      );
      mapRef.current.fitBounds(bounds, {
        padding: 90,
        maxZoom: 19,
        duration: 600,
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
