import { useEffect, useRef, useState } from "react";
import * as maplibregl from "maplibre-gl";
import mapWorkerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url";
import "maplibre-gl/dist/maplibre-gl.css";
import {
  Crosshair,
  Layers,
  Pentagon,
  Plus,
  LocateFixed,
  Check,
  X,
  Undo2,
  MapPin,
  Maximize2,
} from "lucide-react";
import type { Site, Tree } from "../types";

// MapLibre 6 needs an explicit bundled worker, including its shared module.
maplibregl.setWorkerUrl(mapWorkerUrl);

type Mode = "browse" | "add" | "move" | "crown" | "area";
type Props = {
  site: Site;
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

export default function TreeMap(props: Props) {
  const container = useRef<HTMLDivElement>(null),
    mapRef = useRef<maplibregl.Map | null>(null),
    latest = useRef(props);
  const modeRef = useRef<Mode>("browse"),
    vertices = useRef<number[][]>([]);
  const [ready, setReady] = useState(false),
    [mode, setMode] = useState<Mode>("browse"),
    [count, setCount] = useState(0),
    [basemap, setBasemap] = useState(true),
    [tilesError, setTilesError] = useState(false),
    [mapError, setMapError] = useState("");
  latest.current = props;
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
          .filter((t) => inside([t.longitude, t.latitude], polygon))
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
        attributionControl: { compact: true },
        style: {
          version: 8,
          glyphs: "https://demotiles.maplibre.org/font/{fontstack}/{range}.pbf",
          sources: {
            osm: {
              type: "raster",
              tiles: ["https://tile.openstreetmap.org/{z}/{x}/{y}.png"],
              tileSize: 256,
              maxzoom: 19,
              attribution:
                '© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap</a> contributors',
            },
          },
          layers: [
            {
              id: "background",
              type: "background",
              paint: { "background-color": "#e9eee4" },
            },
            {
              id: "basemap",
              type: "raster",
              source: "osm",
              paint: { "raster-saturation": -0.78, "raster-opacity": 0.7 },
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
    map.addControl(
      new maplibregl.NavigationControl({ showCompass: true }),
      "bottom-right"
    );
    map.addControl(
      new maplibregl.ScaleControl({ unit: "metric" }),
      "bottom-left"
    );
    map.on("error", (e) => {
      if ((e as any).sourceId === "osm") setTilesError(true);
    });
    map.once("style.load", () => {
      map.addSource("boundary", { type: "geojson", data: empty });
      map.addLayer({
        id: "boundary-fill",
        type: "fill",
        source: "boundary",
        paint: { "fill-color": "#2f7156", "fill-opacity": 0.035 },
      });
      map.addLayer({
        id: "boundary-line",
        type: "line",
        source: "boundary",
        paint: {
          "line-color": "#628d72",
          "line-width": 1.5,
          "line-dasharray": [4, 3],
        },
      });
      map.addSource("trees", { type: "geojson", data: empty });
      map.addSource("crowns", { type: "geojson", data: empty });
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
            "#1c493b",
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
          "circle-color": "#faf9ee",
          "circle-opacity": 0.85,
          "circle-stroke-color": "#294f3e",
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
          "text-color": "#264b3c",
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
        paint: { "fill-color": "#497d68", "fill-opacity": 0.2 },
      });
      map.addLayer({
        id: "drawing-line",
        type: "line",
        source: "drawing",
        filter: ["==", ["geometry-type"], "LineString"],
        paint: {
          "line-color": "#295d49",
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
          "circle-stroke-color": "#295d49",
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
    if (!ready || !map) return;
    const points: any[] = [],
      crowns: any[] = [];
    const vals = Object.values(props.carbonValues || {});
    const max = Math.max(1, ...vals);
    props.trees.forEach((t) => {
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
  useEffect(() => {
    const map = mapRef.current;
    if (map?.getLayer("basemap"))
      map.setLayoutProperty(
        "basemap",
        "visibility",
        basemap ? "visible" : "none"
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
        tiles: [props.layer.tile_url],
        tileSize: 256,
        attribution: props.layer.attribution || "",
        ...(props.layer.bounds ? { bounds: props.layer.bounds } : {}),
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
  const selected = props.trees.find((t) => t.id === props.selectedId);
  const fit = () => {
    if (!mapRef.current) return;
    if (props.trees.length) {
      const bounds = new maplibregl.LngLatBounds();
      props.trees.forEach((t) => bounds.extend([t.longitude, t.latitude]));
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
  return (
    <div className="map-wrap">
      {mapError && (
        <div className="map-tile-note" role="status">
          {mapError}
        </div>
      )}
      <div
        ref={container}
        className="map-canvas"
        aria-label="Peta interaktif pohon"
      />
      <div className="map-tools">
        <button
          title="Tampilkan seluruh pohon"
          aria-label="Tampilkan seluruh pohon"
          onClick={fit}
        >
          <Maximize2 size={18} />
        </button>
        <button
          title="Peta dasar"
          aria-label="Tampilkan peta dasar"
          className={basemap ? "active" : ""}
          onClick={() => setBasemap(!basemap)}
        >
          <Layers size={18} />
        </button>
        <button
          title="Pilih area"
          aria-label="Pilih area"
          className={mode === "area" ? "active" : ""}
          onClick={() => changeMode(mode === "area" ? "browse" : "area")}
        >
          <Pentagon size={18} />
        </button>
        {props.canEdit && (
          <button
            title="Tambahkan pohon di peta"
            aria-label="Tambahkan pohon di peta"
            className={mode === "add" ? "active" : ""}
            onClick={() => changeMode(mode === "add" ? "browse" : "add")}
          >
            <Plus size={19} />
          </button>
        )}
      </div>
      {selected && (
        <div className="map-selection">
          <MapPin size={14} />
          <strong>{selected.tag}</strong>
          <button
            title="Fokus pohon"
            aria-label="Fokus pohon terpilih"
            onClick={() =>
              mapRef.current?.flyTo({
                center: [selected.longitude, selected.latitude],
                zoom: 20,
                duration: 500,
              })
            }
          >
            <LocateFixed size={16} />
          </button>
          {props.canEdit && (
            <>
              <button
                title="Koreksi posisi"
                aria-label="Koreksi posisi pohon"
                onClick={() => changeMode("move")}
              >
                <Crosshair size={16} />
              </button>
              <button
                title="Gambar batas tajuk"
                aria-label="Gambar batas tajuk"
                onClick={() => changeMode("crown")}
              >
                <Pentagon size={16} />
              </button>
            </>
          )}
        </div>
      )}
      {mode !== "browse" && (
        <div className="draw-instruction">
          <span>
            {mode === "add"
              ? "Klik lokasi pohon baru"
              : mode === "move"
              ? "Klik posisi pohon yang benar"
              : mode === "crown"
              ? "Klik titik-titik batas tajuk"
              : "Klik titik-titik batas area"}
            {count > 0 && ` · ${count} titik`}
          </span>
          {["crown", "area"].includes(mode) && (
            <>
              <button
                disabled={!count}
                aria-label="Batalkan titik terakhir"
                onClick={() => {
                  vertices.current.pop();
                  draw();
                }}
              >
                <Undo2 size={15} />
              </button>
              <button disabled={count < 3} onClick={finish}>
                <Check size={15} />
                Selesai
              </button>
            </>
          )}
          <button
            aria-label="Batalkan menggambar"
            onClick={() => changeMode("browse")}
          >
            <X size={16} />
          </button>
        </div>
      )}
      <div className="map-legend">
        <span className="legend-title">
          {props.colorMode === "review"
            ? "STATUS TINJAUAN"
            : props.colorMode === "carbon"
            ? "STOK KARBON"
            : "KONDISI POHON"}
        </span>
        {(props.colorMode === "review"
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
            ]
        ).map(([color, label]) => (
          <span key={label}>
            <i style={{ background: color }} />
            {label}
          </span>
        ))}
      </div>
      {tilesError && basemap && (
        <div className="map-tile-note">
          Peta dasar belum tersedia. Data pohon tetap dapat digunakan.
        </div>
      )}
    </div>
  );
}
