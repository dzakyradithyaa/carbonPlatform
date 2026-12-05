import { useCallback, useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import {
  Box,
  ZoomIn,
  ZoomOut,
  SquareDashedMousePointer,
  ScanSearch,
  MessageSquareText,
  Ruler,
  ArrowUpDown,
  Scissors,
  StickyNote,
  MousePointerClick,
  Upload,
  RotateCcw,
  Layers,
  Info,
  Sun,
  Map as MapIcon,
  ArrowDownToLine,
  Columns2,
} from "lucide-react";
import { api, post, query } from "../api";
import { adaptiveRegion, normalizedRegion, visibleRegion } from "../lidarView";
import type { ScreenRegion } from "../lidarView";

type TreeRef = { id: string; tag: string; longitude: number; latitude: number };
type Props = {
  scanId?: string;
  scans?: { id: string; name: string; survey_id?: string }[];
  onScanChange?: (id: string) => void;
  surveyId?: string;
  tree?: TreeRef;
  trees?: TreeRef[];
  selectedId?: string | null;
  canEdit?: boolean;
  fullPage?: boolean;
  paneLabel?: string;
  onImport?: () => void;
  onTreeSelect?: (id: string) => void;
  onNotice?: (message: string) => void;
  notify?: (message: string) => void;
  onRefresh?: () => void;
  syncGroup?: string;
};
type Scan = {
  id: string;
  name: string;
  point_count: number;
  bounds: number[];
  attributes: string[];
  crs: string | null;
  coordinate_state: string;
  is_demo: boolean;
  registration_version: number;
  quality_status: string;
  vertical_reference: string;
};
type ClassLegend = { code: number | null; label: string; color: number[] };
type CloudPage = {
  positions: number[];
  colors: number[];
  point_indices: number[];
  classifications: (number | null)[];
  classification_legend: ClassLegend[];
  origin: number[];
  total: number;
  matched_total: number;
  sample_total: number;
  next_offset: number | null;
  bounds: number[];
  crs: string | null;
  coordinate_state: string;
  registration_version: number;
  is_decimated: boolean;
};
type Cloud = CloudPage & { loaded: number };
type Pick = { index: number; xyz: number[] };
type Annotation = {
  id: string;
  measure_type: string;
  value: number | null;
  units: string;
  note: string;
  status: string;
  tree_id: string | null;
  needs_review: boolean;
  created_at: string;
  registration_version: number;
  coordinates: number[][];
  point_indices: number[];
};
type Link = {
  id: string;
  tree_id: string;
  kind: string;
  bounds: number[];
  point_indices: number[] | null;
  status: string;
  needs_review: boolean;
};
type Candidate = { id: string; tag: string; distance_m: number };
type Mode =
  | "inspect"
  | "distance"
  | "vertical_difference"
  | "cross_section"
  | "note";
type GroundStyle = "basemap" | "white";
type SceneHandle = {
  scene: THREE.Scene;
  renderer: THREE.WebGLRenderer;
  camera: THREE.PerspectiveCamera;
  controls: OrbitControls;
  points: THREE.Points<THREE.BufferGeometry, THREE.PointsMaterial>;
  overlays: THREE.Group;
  gridGroup: THREE.Group;
  updateGrid: (size?: number, zOffset?: number, style?: GroundStyle) => void;
  reset: (view?: "perspective" | "top" | "side", bounds?: number[]) => void;
};
type Live = {
  cloud: Cloud | null;
  mode: Mode;
  links: Link[];
  picks: Pick[];
  bounds: number[] | null;
  selecting: boolean;
  onPick?: (pick: Pick) => void;
  onCameraChange?: () => void;
  refineDetail?: () => void;
  onRegion?: (region: ScreenRegion) => void;
  onOverview?: () => void;
  onCancelSelection?: () => void;
};

const styles = `
.lidar-view{height:100%;min-height:440px;min-width:0;display:flex;flex-direction:column;background:#f4f6f7;color:#252b31;border-radius:9px;overflow:hidden;position:relative;font-size:12px;font-family:"Ubuntu","Segoe UI",system-ui,sans-serif}
.lidar-view.fullpage{border-radius:0;min-height:0;height:100%;width:100%;min-width:0;}
.lidar-bar{display:flex;flex:0 0 auto;flex-wrap:wrap;align-items:center;gap:6px;padding:9px 12px;border-bottom:1px solid #dfe3e7;background:#ffffff;z-index:3;min-width:0}
.lidar-bar.sub{background:#fafbfb;padding:7px 12px;border-bottom:1px solid #eceff2}
.lidar-bar label{display:inline-flex;align-items:center;gap:5px;color:#525b64;font-size:11.5px;font-weight:600}
.lidar-view select,.lidar-view input,.lidar-view textarea{color:#191919;background:#ffffff;border:1px solid #d5dbe0;border-radius:6px;padding:4px 8px;font:inherit;font-size:11.5px;max-width:100%}
.lidar-view select:focus,.lidar-view input:focus,.lidar-view textarea:focus{outline:none;border-color:#1e5631;box-shadow:0 0 0 2.5px rgba(30,86,49,0.12)}
.lidar-view input[type=checkbox]{accent-color:#1e5631;cursor:pointer}
.lidar-view input[type=range]{width:68px;padding:0;accent-color:#1e5631;cursor:pointer}
.lidar-view button{display:inline-flex;align-items:center;justify-content:center;gap:5px;height:28px;background:#ffffff;border:1px solid #d5dbe0;color:#252b31;padding:0 9px;border-radius:6px;font:inherit;font-size:11.5px;font-weight:600;cursor:pointer;transition:background-color .15s ease,border-color .15s ease,color .15s ease}
.lidar-view button.lidar-icon-btn{width:28px;padding:0}
.lidar-view button:hover:not(:disabled){background:#f1f7f3;border-color:#1e5631;color:#1e5631}
.lidar-view button:disabled{opacity:.45;cursor:not-allowed}
.lidar-view button[aria-pressed=true]{background:#191919;color:#ffffff;border-color:#191919;font-weight:600}
.lidar-view button[aria-pressed=true]:hover:not(:disabled){background:#2c3034;color:#ffffff;border-color:#2c3034}
.lidar-view .lidar-primary{background:#1e5631;color:#ffffff;border-color:#1e5631;font-weight:600}
.lidar-view .lidar-primary:hover:not(:disabled){background:#164225;color:#ffffff;border-color:#164225}
.lidar-title{display:inline-flex;align-items:center;gap:7px;font-weight:700;color:#191919;margin-right:auto;font-size:12px}
.lidar-cam-group{display:inline-flex;align-items:center;gap:3px;padding:2px;border-radius:7px;background:#f4f6f7;border:1px solid #dfe3e7}
.lidar-cam-group button{height:24px;width:24px;padding:0;border-radius:5px;border-color:transparent;background:transparent}
.lidar-cam-group button:hover:not(:disabled){background:#ffffff;border-color:#d5dbe0}
.lidar-cam-group button[aria-pressed=true]{background:#191919;color:#ffffff;border-color:#191919}
.lidar-stage{position:relative;flex:1 1 0%;min-height:260px;min-width:0;background:#f1f4f5;overflow:hidden}
.lidar-canvas{position:absolute;inset:0}
.lidar-canvas canvas{display:block;touch-action:none}
.lidar-banner{position:absolute;top:14px;right:14px;left:14px;pointer-events:none;display:flex;flex-wrap:wrap;justify-content:flex-end;gap:6px;z-index:2}
.lidar-chip{display:inline-flex;align-items:center;gap:5px;background:rgba(255,255,255,0.96);border:1px solid #dfe3e7;backdrop-filter:blur(8px);border-radius:9px;padding:6px 10px;color:#191919;font-size:11px;font-weight:600;box-shadow:0 4px 14px rgba(25,25,25,0.08)}
.lidar-chip.accent{color:#1e5631}
.lidar-demo{background:#fef3c7;border-color:#f59e0b;color:#92400e}
.lidar-error{margin:8px 12px;background:#fef2f2;border:1px solid #fecaca;padding:9px 12px;border-radius:9px;color:#991b1b;font-size:12px}
.lidar-grid-guide{position:absolute;left:50%;bottom:52px;transform:translateX(-50%);width:min(430px,calc(100% - 28px));background:rgba(255,255,255,0.96);border:1px solid #dfe3e7;backdrop-filter:blur(8px);border-radius:9px;padding:10px 12px;display:flex;flex-direction:column;gap:8px;box-shadow:0 8px 24px rgba(25,25,25,0.12);z-index:2}
.lidar-grid-guide-head{display:flex;align-items:center;justify-content:space-between;gap:10px}
.lidar-grid-guide strong{color:#191919;font-size:12px;font-weight:700}
.lidar-grid-guide p{margin:0;color:#525b64;font-size:11.5px;font-weight:500;line-height:1.45}
.lidar-empty-overlay{position:absolute;inset:0;display:grid;place-content:center;text-align:center;padding:24px;pointer-events:none;z-index:2}
.lidar-empty-card{background:rgba(255,255,255,0.96);border:1px solid #dfe3e7;backdrop-filter:blur(8px);border-radius:9px;padding:10px 14px;color:#252b31;font-size:12px;font-weight:500;line-height:1.5;max-width:360px;box-shadow:0 6px 20px rgba(25,25,25,0.1)}
.lidar-status{position:absolute;bottom:14px;left:14px;right:14px;display:flex;flex-wrap:wrap;justify-content:space-between;gap:6px;pointer-events:none;z-index:2}
.lidar-footer{padding:9px 12px;background:#ffffff;border-top:1px solid #dfe3e7;color:#5c6670;font-size:11.5px;line-height:1.45}
.lidar-inspector{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:12px;padding:10px 12px;background:#fafbfb;border-top:1px solid #dfe3e7;max-height:260px;overflow:auto}
.lidar-inspector h4{margin:0 0 8px;font-size:12px;font-weight:700;color:#191919}
.lidar-inspector p{margin:5px 0;color:#374151}
.lidar-inspector textarea{width:100%;box-sizing:border-box;min-height:46px;margin-top:6px}
.lidar-actions{display:flex;flex-wrap:wrap;gap:6px;margin-top:8px}
.lidar-annotation{padding:8px 0;border-bottom:1px solid #eceff2}
.lidar-annotation strong{color:#1e5631}
.lidar-annotation small{color:#68717a}
.lidar-candidates{display:flex;gap:6px;flex-wrap:wrap;margin:8px 0}
.lidar-mono{font-family:'Ubuntu Mono',ui-monospace,monospace;font-size:11.5px;overflow-wrap:anywhere}
.lidar-warning{color:#b45309;font-weight:600}
.lidar-sr{position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap;border:0}
@media(max-width:900px){.lidar-view.fullpage{min-height:0}.lidar-stage{min-height:240px}.lidar-inspector{max-height:240px}}
@media(max-width:650px){.lidar-inspector{grid-template-columns:1fr;max-height:220px;gap:8px;padding:9px 10px}.lidar-bar{gap:5px;padding:8px 10px}.lidar-bar.sub{gap:8px}.lidar-stage{min-height:220px;flex:1 1 220px}.lidar-title{width:100%;margin-right:0}.lidar-banner{top:8px;left:8px;right:8px;gap:4px}.lidar-chip{padding:5px 7px;font-size:10px}.lidar-status{left:8px;right:8px;bottom:8px}.lidar-status .lidar-chip:last-child{display:none}.lidar-grid-guide{bottom:40px;padding:9px 10px}.lidar-footer{padding:8px 10px;overflow-wrap:anywhere}.lidar-legend{max-height:160px;padding:8px 10px}.lidar-classes{max-height:90px;gap:7px 10px}.lidar-view select{min-width:0;max-width:100%}.lidar-cam-group{max-width:100%}}
@media(max-height:720px) and (min-width:651px){.lidar-stage{min-height:210px}.lidar-inspector{max-height:190px}}
.lidar-selection{position:absolute;border:2px solid #1e5631;background:rgba(30,86,49,0.14);pointer-events:none;z-index:3}
.lidar-selecting canvas{cursor:crosshair}
.lidar-legend{flex:0 0 auto;position:relative;z-index:4;max-height:190px;overflow:auto;background:#fafbfb;padding:9px 12px;border-bottom:1px solid #eceff2}
.lidar-legend summary{position:sticky;top:0;cursor:pointer;color:#191919;font-weight:600;background:#fafbfb;padding:2px 0;z-index:1}
.lidar-classes{display:flex;flex-wrap:wrap;gap:8px 14px;max-height:118px;overflow:auto;margin:10px 0}
.lidar-classes label{display:flex;align-items:center;gap:5px;color:#252b31}
.lidar-swatch{width:10px;height:10px;border-radius:2px;display:inline-block;border:1px solid #191919}
.lidar-region-note{color:#1e5631;font-size:11.5px;background:#f4f8f5;border-top:1px solid #eceff2}
`;

function createBasemapGroundTexture(sizeMeters: number): THREE.CanvasTexture {
  const px = 1024;
  const canvas = document.createElement("canvas");
  canvas.width = px;
  canvas.height = px;
  const ctx = canvas.getContext("2d")!;

  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, px, px);

  const majorCells = 12;
  const minorPerMajor = 5;
  const totalMinor = majorCells * minorPerMajor;
  const minorStep = px / totalMinor;
  const majorStep = px / majorCells;

  for (let r = 0; r < majorCells; r++) {
    for (let c = 0; c < majorCells; c++) {
      if ((r + c) % 2 === 1) {
        ctx.fillStyle = "#f8fafb";
        ctx.fillRect(c * majorStep, r * majorStep, majorStep, majorStep);
      }
    }
  }

  ctx.strokeStyle = "#e8edf0";
  ctx.lineWidth = 1;
  for (let i = 1; i < totalMinor; i++) {
    if (i % minorPerMajor === 0) continue;
    const pos = Math.round(i * minorStep) + 0.5;
    ctx.beginPath();
    ctx.moveTo(pos, 0);
    ctx.lineTo(pos, px);
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(0, pos);
    ctx.lineTo(px, pos);
    ctx.stroke();
  }

  ctx.strokeStyle = "rgba(30, 86, 49, 0.11)";
  ctx.lineWidth = 1.5;
  [0.18, 0.28, 0.38, 0.46].forEach((ratio) => {
    ctx.beginPath();
    ctx.ellipse(
      px * 0.5,
      px * 0.5,
      px * ratio,
      px * ratio * 0.86,
      -0.25,
      0,
      Math.PI * 2
    );
    ctx.stroke();
  });

  ctx.strokeStyle = "#cbd5dc";
  ctx.lineWidth = 1.5;
  for (let i = 1; i < majorCells; i++) {
    const pos = Math.round(i * majorStep) + 0.5;
    ctx.beginPath();
    ctx.moveTo(pos, 0);
    ctx.lineTo(pos, px);
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(0, pos);
    ctx.lineTo(px, pos);
    ctx.stroke();
  }

  const mid = px / 2;
  ctx.strokeStyle = "rgba(30, 86, 49, 0.45)";
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(mid, 0);
  ctx.lineTo(mid, px);
  ctx.moveTo(0, mid);
  ctx.lineTo(px, mid);
  ctx.stroke();

  ctx.fillStyle = "#64748b";
  ctx.font = '600 16px "Ubuntu", "Segoe UI", sans-serif';
  const metersPerMajor = Math.round(sizeMeters / majorCells);
  for (let i = 1; i < majorCells; i++) {
    if (i === majorCells / 2) continue;
    const offsetM = (i - majorCells / 2) * metersPerMajor;
    const pos = i * majorStep;
    ctx.fillText(`${offsetM}m`, pos + 5, mid - 6);
  }

  ctx.fillStyle = "#191919";
  ctx.beginPath();
  ctx.arc(mid, 46, 20, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = "#86efac";
  ctx.font = '700 18px "Ubuntu", "Segoe UI", sans-serif';
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText("U", mid, 47);

  ctx.strokeStyle = "#1e5631";
  ctx.lineWidth = 6;
  ctx.strokeRect(3, 3, px - 6, px - 6);

  const tex = new THREE.CanvasTexture(canvas);
  tex.anisotropy = 8;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function buildLightGrid(
  size = 120,
  zOffset = 0,
  groundStyle: GroundStyle = "basemap"
) {
  const group = new THREE.Group();
  group.position.z = zOffset;
  const half = size / 2;

  if (groundStyle === "basemap") {
    const tex = createBasemapGroundTexture(size);
    const planeGeo = new THREE.PlaneGeometry(size, size);
    const planeMat = new THREE.MeshBasicMaterial({
      map: tex,
      side: THREE.DoubleSide,
    });
    const plane = new THREE.Mesh(planeGeo, planeMat);
    plane.position.z = -0.01;
    group.add(plane);
  } else {
    const majorStep = size <= 40 ? 5 : size <= 160 ? 10 : 25;
    const minorStep = majorStep / 5;

    const minorGrid = new THREE.GridHelper(
      size,
      Math.max(10, Math.round(size / minorStep)),
      0xe5e7eb,
      0xf1f3f5
    );
    minorGrid.rotation.x = Math.PI / 2;
    group.add(minorGrid);

    const majorGrid = new THREE.GridHelper(
      size,
      Math.max(4, Math.round(size / majorStep)),
      0x9ca3af,
      0xd1d5db
    );
    majorGrid.rotation.x = Math.PI / 2;
    majorGrid.position.z = 0.005;
    group.add(majorGrid);

    const borderPts = [
      new THREE.Vector3(-half, -half, 0.01),
      new THREE.Vector3(half, -half, 0.01),
      new THREE.Vector3(half, half, 0.01),
      new THREE.Vector3(-half, half, 0.01),
      new THREE.Vector3(-half, -half, 0.01),
    ];
    group.add(
      new THREE.Line(
        new THREE.BufferGeometry().setFromPoints(borderPts),
        new THREE.LineBasicMaterial({ color: 0x1e5631 })
      )
    );
  }

  const axisLen = Math.min(12, size * 0.14);
  const makeAxis = (to: THREE.Vector3, hex: number) =>
    new THREE.Line(
      new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(0, 0, 0.03),
        to,
      ]),
      new THREE.LineBasicMaterial({ color: hex })
    );
  group.add(makeAxis(new THREE.Vector3(axisLen, 0, 0.03), 0xdc2626));
  group.add(makeAxis(new THREE.Vector3(0, axisLen, 0.03), 0x16a34a));
  group.add(makeAxis(new THREE.Vector3(0, 0, axisLen * 0.85), 0x2563eb));

  return group;
}

export default function PointCloudView({
  scanId: scanIdProp = "",
  scans,
  onScanChange,
  tree: treeProp,
  trees,
  selectedId,
  canEdit: canEditProp,
  fullPage = false,
  paneLabel,
  onImport,
  onTreeSelect,
  onNotice,
  notify,
  syncGroup,
}: Props) {
  const scanId = scanIdProp || scans?.[0]?.id || "";
  const tree =
    treeProp ||
    (selectedId && trees ? trees.find((t) => t.id === selectedId) : undefined);
  const emitNotice = onNotice || notify;

  const container = useRef<HTMLDivElement>(null);
  const scene = useRef<SceneHandle | null>(null);
  const live = useRef<Live>({
    cloud: null,
    mode: "inspect",
    links: [],
    picks: [],
    bounds: null,
    selecting: false,
  });
  const detailTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [scan, setScan] = useState<Scan | null>(null);
  const [cloud, setCloud] = useState<Cloud | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [webglError, setWebglError] = useState("");
  const [color, setColor] = useState("rgb");
  const [budget, setBudget] = useState(100000);
  const [size, setSize] = useState(2.5);
  const [mode, setMode] = useState<Mode>("inspect");
  const [picks, setPicks] = useState<Pick[]>([]);
  const [note, setNote] = useState("");
  const [annotations, setAnnotations] = useState<Annotation[]>([]);
  const [links, setLinks] = useState<Link[]>([]);
  const [candidates, setCandidates] = useState<Candidate[]>([]);
  const [treePoint, setTreePoint] = useState<{
    x: number;
    y: number;
    z: number;
  } | null>(null);
  const [focus, setFocus] = useState(false);
  const [radius, setRadius] = useState(5);
  const [inspector, setInspector] = useState(false);
  const [saving, setSaving] = useState(false);
  const [role, setRole] = useState("viewer");
  const [adaptive, setAdaptive] = useState(true);
  const [cameraBounds, setCameraBounds] = useState<number[] | null>(null);
  const [regionBounds, setRegionBounds] = useState<number[] | null>(null);
  const [selecting, setSelecting] = useState(false);
  const [dragRegion, setDragRegion] = useState<ScreenRegion | null>(null);
  const [classes, setClasses] = useState<number[] | null>(null);
  const [legend, setLegend] = useState<ClassLegend[]>([]);
  const [cameraPreset, setCameraPreset] = useState<
    "perspective" | "top" | "side"
  >("perspective");
  const [groundStyle, setGroundStyle] = useState<GroundStyle>("basemap");

  const hasScan = Boolean(scanId);
  const canEdit =
    canEditProp ?? ["admin", "researcher", "surveyor"].includes(role);
  const canReview = ["admin", "researcher"].includes(role);

  const treeBounds =
    focus && treePoint && scan
      ? [
          Math.max(scan.bounds[0], treePoint.x - radius),
          Math.max(scan.bounds[1], treePoint.y - radius),
          scan.bounds[2],
          Math.min(scan.bounds[3], treePoint.x + radius),
          Math.min(scan.bounds[4], treePoint.y + radius),
          scan.bounds[5],
        ]
      : null;
  const manualBounds = treeBounds || regionBounds;
  const manualKey = manualBounds?.join(",") || "";
  const requestedBounds = (adaptive ? cameraBounds : null) || manualBounds;
  const cropKey = requestedBounds?.join(",") || "";
  const classesKey =
    classes === null ? null : [...classes].sort((a, b) => a - b).join(",");

  const overview = () => {
    setFocus(false);
    setRegionBounds(null);
    setCameraBounds(null);
    setSelecting(false);
    setDragRegion(null);
    setCameraPreset("perspective");
    scene.current?.reset("perspective", scan?.bounds);
  };

  const refreshEvidence = useCallback(async () => {
    if (!scanId) {
      setAnnotations([]);
      setLinks([]);
      return;
    }
    const [saved, connected] = await Promise.all([
      api<Annotation[]>(`/scans/${scanId}/annotations`),
      api<Link[]>(`/scans/${scanId}/links`),
    ]);
    setAnnotations(saved);
    setLinks(connected);
  }, [scanId]);

  useEffect(() => {
    let cancelled = false;
    if (detailTimer.current) clearTimeout(detailTimer.current);
    setScan(null);
    setCloud(null);
    setPicks([]);
    setLinks([]);
    setAnnotations([]);
    setTreePoint(null);
    setCandidates([]);
    setError("");
    setFocus(false);
    setCameraBounds(null);
    setRegionBounds(null);
    setClasses(null);
    setLegend([]);
    setSelecting(false);
    setColor("rgb");
    setCameraPreset("perspective");

    if (!scanId) {
      setLoading(false);
      scene.current?.updateGrid(120, 0, groundStyle);
      scene.current?.reset("perspective");
      return;
    }

    Promise.all([
      api<Scan>(`/scans/${scanId}`),
      api<{ role: string }>("/auth/me"),
    ])
      .then(([record, user]) => {
        if (!cancelled) {
          setScan(record);
          setRole(user.role);
        }
      })
      .catch((e) => {
        if (!cancelled) setError(e.message);
      });
    refreshEvidence().catch((e) => {
      if (!cancelled) setError(e.message);
    });
    return () => {
      cancelled = true;
    };
  }, [scanId, refreshEvidence]);

  useEffect(() => {
    if (!scene.current) return;
    if (cloud) {
      const spanX = Math.abs(cloud.bounds[3] - cloud.bounds[0]);
      const spanY = Math.abs(cloud.bounds[4] - cloud.bounds[1]);
      const gridSpan = Math.max(40, Math.ceil(Math.max(spanX, spanY) * 1.45));
      const baseZ = cloud.bounds[2] - cloud.origin[2];
      scene.current.updateGrid(gridSpan, baseZ, groundStyle);
    } else {
      scene.current.updateGrid(120, 0, groundStyle);
    }
  }, [groundStyle]);

  useEffect(() => {
    let cancelled = false;
    setTreePoint(null);
    if (scanId && tree && scan)
      api<{ available: boolean; x: number; y: number; z: number }>(
        `/scans/${scanId}/tree-position?${query({ tree_id: tree.id })}`
      )
        .then((p) => {
          if (!cancelled) setTreePoint(p.available ? p : null);
        })
        .catch((e) => {
          if (!cancelled) setError(e.message);
        });
    return () => {
      cancelled = true;
    };
  }, [scanId, tree?.id, scan?.registration_version, scan?.id]);

  useEffect(() => {
    if (!scanId || !scan || scan.id !== scanId) return;
    const controller = new AbortController();
    setLoading(true);
    setError("");
    async function load() {
      let offset: number | null = 0;
      let combined: Cloud | null = null;
      try {
        do {
          const classQuery =
            classesKey === null
              ? ""
              : `&classes=${encodeURIComponent(classesKey)}`;
          const page: CloudPage = await api(
            `/scans/${scanId}/points?${query({
              // Larger pages for big budgets: 2M points = 20 requests, not 100.
              limit: budget > 250000 ? 100000 : 20000,
              offset,
              budget,
              bounds: cropKey,
              color_by: color,
              registration_version: scan!.registration_version,
            })}${classQuery}`,
            { signal: controller.signal }
          );
          if (controller.signal.aborted) return;
          combined = combined
            ? {
                ...page,
                positions: [...combined.positions, ...page.positions],
                colors: [...combined.colors, ...page.colors],
                point_indices: [
                  ...combined.point_indices,
                  ...page.point_indices,
                ],
                classifications: [
                  ...combined.classifications,
                  ...page.classifications,
                ],
                loaded: combined.loaded + page.point_indices.length,
              }
            : { ...page, loaded: page.point_indices.length };
          setLegend((previous) =>
            Array.from(
              new Map(
                [...previous, ...page.classification_legend].map((item) => [
                  item.code,
                  item,
                ])
              ).values()
            )
          );
          setCloud(combined);
          offset = page.next_offset;
        } while (offset !== null);
      } catch (e: any) {
        if (!controller.signal.aborted) {
          setError(e.message);
          setCloud(null);
        }
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }
    load();
    return () => controller.abort();
  }, [
    scanId,
    scan?.id,
    scan?.registration_version,
    budget,
    color,
    cropKey,
    classesKey,
  ]);

  live.current = {
    cloud,
    mode,
    links,
    picks,
    selecting,
    bounds: manualBounds || scan?.bounds || null,
    onOverview: overview,
    onCancelSelection: () => {
      setSelecting(false);
      setDragRegion(null);
    },
    onCameraChange: () => {
      if (detailTimer.current) clearTimeout(detailTimer.current);
      detailTimer.current = setTimeout(
        () => live.current.refineDetail?.(),
        400
      );
    },
    refineDetail: () => {
      if (
        !adaptive ||
        selecting ||
        !scene.current ||
        !scan ||
        scan.id !== scanId ||
        !cloud
      )
        return;
      const next = adaptiveRegion(
        scene.current.camera,
        manualBounds || scan.bounds,
        cloud.origin
      );
      setCameraBounds((previous) =>
        previous?.join(",") === next?.join(",") ? previous : next
      );
    },
    onRegion: (screenRegion) => {
      if (!scene.current || !cloud || !scan) return;
      const next = visibleRegion(
        scene.current.camera,
        scan.bounds,
        cloud.origin,
        screenRegion
      );
      setSelecting(false);
      setDragRegion(null);
      if (!next) {
        setError(
          "Area pilihan tidak berpotongan dengan pemindaian. Coba tampilan Atas atau Perspektif."
        );
        return;
      }
      setError("");
      setFocus(false);
      setCameraBounds(null);
      setRegionBounds(next);
    },
    onPick: (pick) => {
      setInspector(true);
      setPicks((previous) =>
        mode === "inspect" || mode === "note"
          ? [pick]
          : previous.length >= 2
          ? [pick]
          : [...previous, pick]
      );
      const segment = links.find(
        (link) =>
          link.kind === "segment" &&
          link.status === "approved" &&
          !link.needs_review &&
          link.point_indices?.includes(pick.index)
      );
      if (segment && mode === "inspect") onTreeSelect?.(segment.tree_id);
      if (scanId) {
        api<{ candidates: Candidate[] }>(
          `/scans/${scanId}/candidates?${query({
            x: pick.xyz[0],
            y: pick.xyz[1],
          })}`
        )
          .then((result) => setCandidates(result.candidates))
          .catch(() => setCandidates([]));
      }
    },
  };

  useEffect(() => {
    if (!container.current) return;
    const host = container.current;
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false });
    } catch {
      setWebglError(
        "Tampilan 3D WebGL tidak tersedia pada perangkat ini. Peta 2D, data pohon, dan unduhan pemindaian tetap dapat digunakan."
      );
      return;
    }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setClearColor(0xf2f5f6);
    renderer.domElement.setAttribute(
      "aria-label",
      "Ruang kerja 3D perspective grid dan point cloud LiDAR. Seret untuk memutar, klik kanan untuk menggeser, gulir untuk memperbesar."
    );
    renderer.domElement.setAttribute("tabindex", "0");
    host.appendChild(renderer.domElement);

    const world = new THREE.Scene();
    world.fog = new THREE.FogExp2(0xf2f5f6, 0.0014);

    const camera = new THREE.PerspectiveCamera(48, 1, 0.03, 100000);
    camera.up.set(0, 0, 1);
    camera.position.set(44, -62, 36);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controls.target.set(0, 0, 2);

    const material = new THREE.PointsMaterial({
      vertexColors: true,
      size: 2.5,
      sizeAttenuation: false,
    });
    const points = new THREE.Points(new THREE.BufferGeometry(), material);
    world.add(points);

    const overlays = new THREE.Group();
    world.add(overlays);

    let gridGroup = buildLightGrid(120, 0, groundStyle);
    world.add(gridGroup);

    const updateGrid = (
      gridSize = 120,
      zOffset = 0,
      style: GroundStyle = "basemap"
    ) => {
      world.remove(gridGroup);
      gridGroup.traverse((obj) => {
        const item = obj as THREE.Mesh;
        item.geometry?.dispose();
        if (Array.isArray(item.material)) {
          item.material.forEach((m) => {
            (m as THREE.MeshBasicMaterial).map?.dispose();
            m.dispose();
          });
        } else if (item.material) {
          (item.material as THREE.MeshBasicMaterial).map?.dispose();
          item.material.dispose();
        }
      });
      const bgHex = style === "white" ? 0xffffff : 0xf2f5f6;
      renderer.setClearColor(bgHex);
      world.fog = new THREE.FogExp2(bgHex, 0.0014);
      gridGroup = buildLightGrid(gridSize, zOffset, style);
      world.add(gridGroup);
      if (scene.current) scene.current.gridGroup = gridGroup;
    };

    const reset = (
      view: "perspective" | "top" | "side" = "perspective",
      bounds?: number[]
    ) => {
      const current = live.current.cloud;
      const frameBounds = bounds || live.current.bounds;

      if (!current || !frameBounds) {
        const defaultDist = 52;
        controls.target.set(0, 0, 2);
        if (view === "top") {
          camera.position.set(0.001, -0.001, defaultDist * 1.35);
        } else if (view === "side") {
          camera.position.set(0, -defaultDist * 1.25, 10);
        } else {
          camera.position.set(44, -62, 36);
        }
        camera.near = 0.1;
        camera.far = 5000;
        camera.updateProjectionMatrix();
        controls.update();
        return;
      }

      const box = new THREE.Box3(
        new THREE.Vector3(
          ...(frameBounds.slice(0, 3).map((v, i) => v - current.origin[i]) as [
            number,
            number,
            number
          ])
        ),
        new THREE.Vector3(
          ...(frameBounds.slice(3).map((v, i) => v - current.origin[i]) as [
            number,
            number,
            number
          ])
        )
      );
      const center = box.getCenter(new THREE.Vector3());
      const extent = box.getSize(new THREE.Vector3());
      const distance =
        Math.max(extent.x, extent.y, extent.z, 5) *
        Math.max(
          1.45,
          0.7 /
            (Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) * camera.aspect)
        );
      controls.target.copy(center);
      if (view === "top")
        camera.position
          .copy(center)
          .add(new THREE.Vector3(0.001, -0.001, distance));
      else if (view === "side")
        camera.position.copy(center).add(new THREE.Vector3(0, -distance, 0));
      else
        camera.position
          .copy(center)
          .add(
            new THREE.Vector3(distance * 0.62, -distance * 0.82, distance * 0.6)
          );
      camera.near = Math.max(0.01, distance / 10000);
      camera.far = Math.max(10000, distance * 20);
      camera.updateProjectionMatrix();
      controls.update();
    };

    scene.current = {
      scene: world,
      renderer,
      camera,
      controls,
      points,
      overlays,
      gridGroup,
      updateGrid,
      reset,
    };

    const resize = new ResizeObserver(() => {
      const width = host.clientWidth,
        height = host.clientHeight;
      if (width && height) {
        camera.aspect = width / height;
        camera.updateProjectionMatrix();
        renderer.setSize(width, height);
        live.current.onCameraChange?.();
      }
    });
    resize.observe(host);

    let down = { x: 0, y: 0 };
    let selectionStart: { x: number; y: number } | null = null;
    const pointerDown = (event: PointerEvent) => {
      down = { x: event.clientX, y: event.clientY };
      if (!live.current.selecting || event.button !== 0) return;
      const rect = renderer.domElement.getBoundingClientRect();
      selectionStart = {
        x: event.clientX - rect.left,
        y: event.clientY - rect.top,
      };
      renderer.domElement.setPointerCapture(event.pointerId);
      event.stopImmediatePropagation();
      event.preventDefault();
    };
    const pointerMove = (event: PointerEvent) => {
      if (!selectionStart) return;
      const rect = renderer.domElement.getBoundingClientRect();
      setDragRegion(
        normalizedRegion(
          selectionStart,
          { x: event.clientX - rect.left, y: event.clientY - rect.top },
          rect.width,
          rect.height
        )
      );
    };
    const pointerUp = (event: PointerEvent) => {
      if (selectionStart) {
        const start = selectionStart;
        selectionStart = null;
        const rect = renderer.domElement.getBoundingClientRect();
        if (renderer.domElement.hasPointerCapture(event.pointerId))
          renderer.domElement.releasePointerCapture(event.pointerId);
        if (
          Math.hypot(
            event.clientX - rect.left - start.x,
            event.clientY - rect.top - start.y
          ) > 8
        )
          live.current.onRegion?.(
            normalizedRegion(
              start,
              { x: event.clientX - rect.left, y: event.clientY - rect.top },
              rect.width,
              rect.height
            )
          );
        else setDragRegion(null);
        event.stopImmediatePropagation();
        return;
      }
      if (live.current.selecting) return;
      if (
        event.button !== 0 ||
        Math.hypot(event.clientX - down.x, event.clientY - down.y) > 5
      )
        return;
      const current = live.current.cloud;
      if (!current) return;
      const rect = renderer.domElement.getBoundingClientRect();
      const mouse = new THREE.Vector2(
        ((event.clientX - rect.left) / rect.width) * 2 - 1,
        (-(event.clientY - rect.top) / rect.height) * 2 + 1
      );
      const ray = new THREE.Raycaster();
      ray.params.Points = {
        threshold: Math.max(
          0.07,
          camera.position.distanceTo(controls.target) * 0.004
        ),
      };
      ray.setFromCamera(mouse, camera);
      const hit = ray.intersectObject(points)[0];
      if (hit?.index === undefined) return;
      const index = hit.index;
      live.current.onPick?.({
        index: current.point_indices[index],
        xyz: [0, 1, 2].map(
          (axis) => current.positions[index * 3 + axis] + current.origin[axis]
        ),
      });
    };
    const cancelSelection = () => {
      selectionStart = null;
      live.current.onCancelSelection?.();
    };
    const keyDown = (event: KeyboardEvent) => {
      if (event.key === "Home") {
        live.current.onOverview?.();
        event.preventDefault();
      }
      if (event.key.toLowerCase() === "t") {
        setCameraPreset("top");
        reset("top");
      }
      if (event.key === "Escape") cancelSelection();
    };
    renderer.domElement.addEventListener("pointerdown", pointerDown, true);
    renderer.domElement.addEventListener("pointermove", pointerMove);
    renderer.domElement.addEventListener("pointerup", pointerUp, true);
    renderer.domElement.addEventListener("pointercancel", cancelSelection);
    renderer.domElement.addEventListener("keydown", keyDown);
    const cameraChanged = () => live.current.onCameraChange?.();
    controls.addEventListener("change", cameraChanged);
    const contextLost = (event: Event) => {
      event.preventDefault();
      setWebglError(
        "Konteks grafis 3D terputus. Muat ulang tampilan atau turunkan anggaran titik."
      );
    };
    renderer.domElement.addEventListener("webglcontextlost", contextLost);
    renderer.setAnimationLoop(() => {
      controls.update();
      renderer.render(world, camera);
    });
    return () => {
      if (detailTimer.current) clearTimeout(detailTimer.current);
      renderer.domElement.removeEventListener("webglcontextlost", contextLost);
      renderer.domElement.removeEventListener("pointerdown", pointerDown, true);
      renderer.domElement.removeEventListener("pointermove", pointerMove);
      renderer.domElement.removeEventListener("pointerup", pointerUp, true);
      renderer.domElement.removeEventListener("pointercancel", cancelSelection);
      renderer.domElement.removeEventListener("keydown", keyDown);
      resize.disconnect();
      renderer.setAnimationLoop(null);
      controls.dispose();
      points.geometry.dispose();
      material.dispose();
      world.traverse((object) => {
        const mesh = object as THREE.Mesh;
        mesh.geometry?.dispose();
        if (Array.isArray(mesh.material))
          mesh.material.forEach((m) => m.dispose());
        else mesh.material?.dispose();
      });
      renderer.dispose();
      renderer.forceContextLoss();
      renderer.domElement.remove();
      scene.current = null;
    };
  }, []);

  const lastFrame = useRef("");
  useEffect(() => {
    if (!scene.current) return;
    const view = scene.current;
    if (!cloud) {
      view.points.geometry.dispose();
      view.points.geometry = new THREE.BufferGeometry();
      lastFrame.current = "";
      return;
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute(
      "position",
      new THREE.Float32BufferAttribute(cloud.positions, 3)
    );
    geometry.setAttribute(
      "color",
      new THREE.Float32BufferAttribute(cloud.colors, 3)
    );
    geometry.computeBoundingSphere();
    view.points.geometry.dispose();
    view.points.geometry = geometry;

    const frameKey = `${scanId}|${manualKey}|${cloud.registration_version}`;
    if (lastFrame.current !== frameKey) {
      const spanX = Math.abs(cloud.bounds[3] - cloud.bounds[0]);
      const spanY = Math.abs(cloud.bounds[4] - cloud.bounds[1]);
      const gridSpan = Math.max(40, Math.ceil(Math.max(spanX, spanY) * 1.45));
      const baseZ = cloud.bounds[2] - cloud.origin[2];
      view.updateGrid(gridSpan, baseZ, groundStyle);
      view.reset("perspective");
      setCameraPreset("perspective");
      lastFrame.current = frameKey;
    }
  }, [cloud, scanId, manualKey, groundStyle]);

  useEffect(() => {
    if (scene.current) scene.current.controls.enabled = !selecting;
  }, [selecting]);
  useEffect(() => {
    setCameraBounds(null);
  }, [manualKey]);
  useEffect(() => {
    if (adaptive) live.current.onCameraChange?.();
    else setCameraBounds(null);
  }, [adaptive]);

  useEffect(() => {
    if (scene.current) scene.current.points.material.size = size;
  }, [size]);

  useEffect(() => {
    const view = scene.current;
    if (!view) return;
    while (view.overlays.children.length) {
      const obj = view.overlays.children[0] as THREE.Mesh;
      obj.geometry?.dispose();
      if (!Array.isArray(obj.material)) obj.material?.dispose();
      view.overlays.remove(obj);
    }
    if (!cloud) return;

    const coords = picks.map(
      (p) =>
        new THREE.Vector3(
          ...(p.xyz.map((value, axis) => value - cloud.origin[axis]) as [
            number,
            number,
            number
          ])
        )
    );
    if (coords.length > 1) {
      const line = new THREE.Line(
        new THREE.BufferGeometry().setFromPoints(coords),
        new THREE.LineBasicMaterial({ color: 0xd97706, depthTest: false })
      );
      line.renderOrder = 2;
      view.overlays.add(line);
    }
    for (const point of coords) {
      const marker = new THREE.Mesh(
        new THREE.SphereGeometry(0.14, 12, 10),
        new THREE.MeshBasicMaterial({ color: 0xd97706, depthTest: false })
      );
      marker.position.copy(point);
      marker.renderOrder = 3;
      view.overlays.add(marker);
    }
    if (treePoint && !focus) {
      const linked = links.find(
        (l) => l.tree_id === tree?.id && !l.needs_review
      );
      const b = linked?.bounds || [
        treePoint.x - radius,
        treePoint.y - radius,
        cloud.bounds[2],
        treePoint.x + radius,
        treePoint.y + radius,
        cloud.bounds[5],
      ];
      const box = new THREE.Box3(
        new THREE.Vector3(
          b[0] - cloud.origin[0],
          b[1] - cloud.origin[1],
          b[2] - cloud.origin[2]
        ),
        new THREE.Vector3(
          b[3] - cloud.origin[0],
          b[4] - cloud.origin[1],
          b[5] - cloud.origin[2]
        )
      );
      const helper = new THREE.Box3Helper(box, 0x1e5631);
      view.overlays.add(helper);
    }
  }, [picks, cloud, treePoint, tree?.id, focus, radius, links]);

  useEffect(() => {
    if (!syncGroup || !scene.current || !cloud || !scanId) return;
    const view = scene.current,
      sender = `${scanId}-${Math.random()}`;
    let incoming = false;
    const publish = () => {
      if (incoming) return;
      window.dispatchEvent(
        new CustomEvent("primestep-lidar-camera", {
          detail: {
            group: syncGroup,
            sender,
            crs: cloud.crs,
            camera: view.camera.position
              .toArray()
              .map((v, i) => v + cloud.origin[i]),
            target: view.controls.target
              .toArray()
              .map((v, i) => v + cloud.origin[i]),
          },
        })
      );
    };
    const receive = (event: Event) => {
      const detail = (event as CustomEvent).detail;
      if (
        detail.group !== syncGroup ||
        detail.sender === sender ||
        detail.crs !== cloud.crs ||
        cloud.coordinate_state !== "referenced"
      )
        return;
      incoming = true;
      view.camera.position.fromArray(
        detail.camera.map((v: number, i: number) => v - cloud.origin[i])
      );
      view.controls.target.fromArray(
        detail.target.map((v: number, i: number) => v - cloud.origin[i])
      );
      view.controls.update();
      incoming = false;
    };
    view.controls.addEventListener("end", publish);
    window.addEventListener("primestep-lidar-camera", receive);
    return () => {
      view.controls.removeEventListener("end", publish);
      window.removeEventListener("primestep-lidar-camera", receive);
    };
  }, [syncGroup, scanId, cloud]);

  const saveAnnotation = async () => {
    if (!scanId || !cloud || mode === "inspect") return;
    setSaving(true);
    setError("");
    try {
      await post(`/scans/${scanId}/annotations`, {
        tree_id: tree?.id || null,
        registration_version: cloud.registration_version,
        measure_type: mode,
        point_indices: picks.map((p) => p.index),
        note,
      });
      await refreshEvidence();
      setPicks([]);
      setNote("");
      emitNotice?.(
        "Anotasi 3D tersimpan beserta titik sumber dan versi registrasi."
      );
    } catch (e: any) {
      setError(e.message);
    } finally {
      setSaving(false);
    }
  };

  const saveRegion = async () => {
    if (!scanId || !tree || !requestedBounds || !cloud) return;
    setSaving(true);
    setError("");
    try {
      await post(`/scans/${scanId}/links`, {
        tree_id: tree.id,
        kind: "region",
        bounds: requestedBounds,
        registration_version: cloud.registration_version,
      });
      await refreshEvidence();
      emitNotice?.(
        `Wilayah ditautkan ke ${tree.tag}. Vegetasi di sekitarnya mungkin ikut tercakup.`
      );
    } catch (e: any) {
      setError(e.message);
    } finally {
      setSaving(false);
    }
  };

  const selectedAnnotations = annotations.filter(
    (a) => !tree || a.tree_id === tree.id
  );
  const measurement =
    picks.length === 2
      ? mode === "vertical_difference"
        ? picks[1].xyz[2] - picks[0].xyz[2]
        : Math.hypot(
            ...picks[1].xyz
              .slice(0, mode === "cross_section" ? 2 : 3)
              .map((value, i) => value - picks[0].xyz[i])
          )
      : null;

  return (
    <section
      className={`lidar-view ${fullPage ? "fullpage" : ""}`}
      aria-label="Ruang inspeksi 3D grid dan point cloud LiDAR"
    >
      <style>{styles}</style>

      {/* Bar Navigasi Kamera & Latar 3D */}
      <div className="lidar-bar">
        <span className="lidar-title">
          <Box size={15} style={{ color: "#1e5631" }} />
          <span>
            {paneLabel ||
              `3D · ${
                scan?.name ||
                (hasScan ? "Memuat pemindaian…" : "Ruang Basemap 3D")
              }`}
          </span>
        </span>

        {scans && scans.length > 0 && onScanChange && (
          <select
            aria-label="Pilih pemindaian LiDAR"
            value={scanId}
            onChange={(e) => onScanChange(e.target.value)}
            style={{ maxWidth: 170 }}
          >
            {scans.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        )}

        <button
          type="button"
          aria-pressed={groundStyle === "basemap"}
          onClick={() =>
            setGroundStyle((v) => (v === "basemap" ? "white" : "basemap"))
          }
          title="Ganti latar antara Basemap 3D dan Putih Polos"
        >
          {groundStyle === "basemap" ? (
            <>
              <MapIcon size={13} />
              <span>Basemap 3D</span>
            </>
          ) : (
            <>
              <Sun size={13} />
              <span>Putih Polos</span>
            </>
          )}
        </button>

        {/* Kelompok Ikon Sudut Pandang Compact: Perspektif, Atas, Samping, Zoom */}
        <div
          className="lidar-cam-group"
          role="group"
          aria-label="Sudut pandang kamera 3D"
        >
          <button
            type="button"
            className="lidar-icon-btn"
            aria-pressed={cameraPreset === "perspective"}
            aria-label="Perspektif 3D"
            title="Perspektif 3D (Home)"
            onClick={overview}
          >
            <Box size={14} />
          </button>

          <button
            type="button"
            className="lidar-icon-btn"
            aria-pressed={cameraPreset === "top"}
            aria-label="Tampilan Atas"
            title="Tampilan Atas (T)"
            onClick={() => {
              setCameraPreset("top");
              scene.current?.reset("top");
            }}
          >
            <ArrowDownToLine size={14} />
          </button>

          <button
            type="button"
            className="lidar-icon-btn"
            aria-pressed={cameraPreset === "side"}
            aria-label="Tampilan Samping"
            title="Tampilan Samping"
            onClick={() => {
              setCameraPreset("side");
              scene.current?.reset("side");
            }}
          >
            <Columns2 size={14} />
          </button>

          <button
            type="button"
            className="lidar-icon-btn"
            aria-label="Perbesar tampilan"
            title="Perbesar (+)"
            onClick={() => {
              const view = scene.current;
              if (view) {
                view.camera.position
                  .sub(view.controls.target)
                  .multiplyScalar(0.7)
                  .add(view.controls.target);
                view.controls.update();
              }
            }}
          >
            <ZoomIn size={14} />
          </button>

          <button
            type="button"
            className="lidar-icon-btn"
            aria-label="Perkecil tampilan"
            title="Perkecil (−)"
            onClick={() => {
              const view = scene.current;
              if (view) {
                view.camera.position
                  .sub(view.controls.target)
                  .multiplyScalar(1 / 0.7)
                  .add(view.controls.target);
                view.controls.update();
              }
            }}
          >
            <ZoomOut size={14} />
          </button>
        </div>

        {hasScan && (
          <>
            <button
              type="button"
              aria-pressed={selecting}
              disabled={!cloud}
              onClick={() => {
                setSelecting((v) => !v);
                setDragRegion(null);
                container.current?.querySelector("canvas")?.focus();
              }}
            >
              <SquareDashedMousePointer size={13} />
              <span>{selecting ? "Batal pilih" : "Pilih area"}</span>
            </button>

            <button
              type="button"
              disabled={!cloud}
              title="Periksa area yang terlihat tanpa menggambar kotak"
              onClick={() =>
                live.current.onRegion?.({
                  left: 0,
                  top: 0,
                  right: 1,
                  bottom: 1,
                })
              }
            >
              <ScanSearch size={13} />
              <span>Inspeksi</span>
            </button>

            <button
              type="button"
              onClick={() => setInspector((v) => !v)}
              aria-expanded={inspector}
            >
              <MessageSquareText size={13} />
              <span>
                Anotasi{" "}
                {selectedAnnotations.length > 0
                  ? `(${selectedAnnotations.length})`
                  : ""}
              </span>
            </button>
          </>
        )}
      </div>

      {/* Bar Pengaturan Visual Point Cloud */}
      {hasScan && (
        <div className="lidar-bar sub">
          <label>
            Warna{" "}
            <select
              aria-label="Mode warna titik"
              value={color}
              onChange={(e) => setColor(e.target.value)}
            >
              <option value="rgb">
                {scan?.attributes.includes("red")
                  ? "Warna asli (RGB)"
                  : "Elevasi (tanpa RGB)"}
              </option>
              <option value="elevation">Elevasi</option>
              {["classification", "height_above_ground", "intensity"]
                .filter((a) => scan?.attributes.includes(a))
                .map((a) => (
                  <option key={a} value={a}>
                    {a.replaceAll("_", " ")}
                  </option>
                ))}
              <option value="segment">Segmen terverifikasi</option>
            </select>
          </label>
          <label>
            Anggaran{" "}
            <select
              aria-label="Anggaran titik"
              value={budget}
              onChange={(e) => setBudget(Number(e.target.value))}
            >
              <option value={20000}>20k</option>
              <option value={50000}>50k</option>
              <option value={100000}>100k</option>
              <option value={250000}>250k</option>
              <option value={500000}>500k</option>
              <option value={1000000}>1M</option>
              <option value={2000000}>2M</option>
            </select>
          </label>
          <label>
            Ukuran{" "}
            <input
              aria-label="Ukuran titik"
              type="range"
              min="1"
              max="5"
              step=".5"
              value={size}
              onChange={(e) => setSize(Number(e.target.value))}
            />
          </label>
          <label title="Muat sampel lebih padat untuk area terlihat setelah kamera berhenti">
            <input
              type="checkbox"
              checked={adaptive}
              onChange={(e) => setAdaptive(e.target.checked)}
            />{" "}
            Detail adaptif
          </label>
          {tree && (
            <label
              title={
                treePoint
                  ? "Potong area di sekitar pohon terpilih"
                  : "Penyelarasan peta belum tersedia untuk scan ini"
              }
            >
              <input
                type="checkbox"
                checked={focus}
                disabled={!treePoint}
                onChange={(e) => {
                  setFocus(e.target.checked);
                  setCameraBounds(null);
                  setRegionBounds(null);
                }}
              />{" "}
              Fokus {tree.tag}
            </label>
          )}
          {focus && (
            <label>
              Radius{" "}
              <select
                aria-label="Radius pemotongan pohon"
                value={radius}
                onChange={(e) => setRadius(Number(e.target.value))}
              >
                <option value={3}>3 m</option>
                <option value={5}>5 m</option>
                <option value={10}>10 m</option>
              </select>
            </label>
          )}
        </div>
      )}

      {scan?.attributes.includes("classification") && (
        <details className="lidar-legend">
          <summary>
            Klasifikasi & legenda ·{" "}
            {classes === null ? "Semua kelas" : `${classes.length} kelas aktif`}
            {color === "classification" ? " · warna kelas tetap" : ""}
          </summary>
          <div className="lidar-actions">
            <button type="button" onClick={() => setClasses(null)}>
              Semua kelas
            </button>
            <button type="button" onClick={() => setClasses([2])}>
              Tanah saja
            </button>
            <button type="button" onClick={() => setClasses([3, 4, 5])}>
              Vegetasi saja
            </button>
            <button type="button" onClick={() => setClasses([])}>
              Sembunyikan semua
            </button>
            <button type="button" onClick={() => setColor("classification")}>
              Gunakan warna kelas
            </button>
          </div>
          <div className="lidar-classes">
            {legend
              .filter((item) => item.code !== null)
              .sort((a, b) => a.code! - b.code!)
              .map((item) => (
                <label key={item.code}>
                  <input
                    type="checkbox"
                    checked={classes === null || classes.includes(item.code!)}
                    onChange={(e) =>
                      setClasses((previous) => {
                        const enabled =
                          previous ?? Array.from({ length: 256 }, (_, i) => i);
                        return e.target.checked
                          ? [...new Set([...enabled, item.code!])]
                          : enabled.filter((code) => code !== item.code);
                      })
                    }
                  />
                  <span
                    className="lidar-swatch"
                    style={{
                      background: `rgb(${item.color
                        .map((v) => Math.round(v * 255))
                        .join(",")})`,
                    }}
                  />
                  {item.code} · {item.label}
                </label>
              ))}
          </div>
        </details>
      )}

      {/* Stage Utama: Kanvas 3D Terang / Basemap 3D + Point Cloud */}
      <div className="lidar-stage">
        <div
          className={`lidar-canvas ${selecting ? "lidar-selecting" : ""}`}
          ref={container}
        />

        {dragRegion && (
          <div
            className="lidar-selection"
            style={{
              left: `${dragRegion.left * 100}%`,
              top: `${dragRegion.top * 100}%`,
              width: `${(dragRegion.right - dragRegion.left) * 100}%`,
              height: `${(dragRegion.bottom - dragRegion.top) * 100}%`,
            }}
          />
        )}

        <div className="lidar-banner">
          <span className="lidar-chip accent">
            <Layers size={12} />
            <span>
              {groundStyle === "basemap" ? "Basemap 3D" : "Grid Putih 3D"} ·
              Z-Up
            </span>
          </span>

          {scan?.is_demo && (
            <span className="lidar-chip lidar-demo">SIMULASI DEMO</span>
          )}

          {hasScan ? (
            <span className="lidar-chip">
              {scan?.coordinate_state === "local"
                ? "Koordinat lokal"
                : scan?.crs || "Memuat koordinat…"}
            </span>
          ) : (
            <span className="lidar-chip">Lembar 120 × 120 m</span>
          )}

          {tree && (
            <span className="lidar-chip">
              {tree.tag}
              {focus ? " · terpotong" : " · terpilih"}
            </span>
          )}
        </div>

        {webglError && (
          <div className="lidar-empty-overlay" role="status">
            <div className="lidar-empty-card">{webglError}</div>
          </div>
        )}

        {!webglError && hasScan && !cloud && loading && (
          <div className="lidar-banner" style={{ top: 48 }} role="status">
            <span className="lidar-chip accent">
              Menyiapkan pratinjau point cloud…
            </span>
          </div>
        )}

        {!webglError && !hasScan && (
          <div
            className="lidar-grid-guide"
            role="region"
            aria-label="Panduan ruang 3D"
          >
            <div className="lidar-grid-guide-head">
              <strong>Ruang Basemap 3D Siap Digunakan</strong>
              <button
                type="button"
                onClick={overview}
                title="Atur ulang posisi kamera perspektif"
              >
                <RotateCcw size={12} />
                <span>Reset sudut</span>
              </button>
            </div>
            <p>
              Putar, geser, dan perbesar lembar{" "}
              <strong style={{ color: "#1e5631" }}>Basemap 3D</strong> ini
              secara bebas. Unggah berkas LAS, LAZ, atau XYZ CSV (maks. 3 GB)
              melalui panel <strong>Pustaka Pemindaian</strong> untuk
              menampilkan struktur pohon 3D.
            </p>
            {canEdit && onImport && (
              <div style={{ display: "flex", justifyContent: "flex-end" }}>
                <button
                  type="button"
                  className="lidar-primary"
                  onClick={onImport}
                >
                  <Upload size={13.5} />
                  <span>Impor pemindaian</span>
                </button>
              </div>
            )}
          </div>
        )}

        {selecting && (
          <div className="lidar-banner" style={{ top: 48 }} role="status">
            <span className="lidar-chip accent">
              Seret persegi pada kanvas · Esc untuk batal · Tampilan Atas
              memberikan jejak paling jelas
            </span>
          </div>
        )}

        {cloud && cloud.loaded === 0 && !loading && !selecting && (
          <div className="lidar-empty-overlay">
            <div className="lidar-empty-card">
              Tidak ada titik yang cocok dengan filter area dan kelas saat ini.
              <br />
              Coba pilih Semua kelas, perluas area, atau klik ikon Perspektif.
            </div>
          </div>
        )}

        <div className="lidar-status">
          <span className="lidar-chip">
            {cloud
              ? `${cloud.loaded.toLocaleString(
                  "id-ID"
                )} / ${cloud.matched_total.toLocaleString("id-ID")} titik${
                  loading ? " · memperhalus…" : ""
                }`
              : hasScan
              ? "Menunggu data titik…"
              : "Sumbu: X (Merah) · Y (Hijau) · Z Elevasi (Biru)"}
          </span>
          <span className="lidar-chip">
            Orbit · seret kiri / Geser · seret kanan / Zoom · gulir
          </span>
        </div>
      </div>

      {hasScan && (
        <div className="lidar-bar lidar-region-note" role="status">
          <Info size={13} style={{ flex: "none" }} />
          <span>
            {regionBounds
              ? "Area terpilih"
              : focus
              ? "Wilayah pohon"
              : cameraBounds && adaptive
              ? "Detail area terlihat"
              : "Tampilan keseluruhan scan"}
            {requestedBounds
              ? ` · ${(requestedBounds[3] - requestedBounds[0]).toFixed(
                  1
                )} × ${(requestedBounds[4] - requestedBounds[1]).toFixed(
                  1
                )} m · rentang vertikal penuh`
              : ""}
            {adaptive
              ? " · penyempurnaan otomatis saat zoom/geser"
              : " · detail adaptif dijeda"}
            {loading ? " · memuat titik…" : ""}
          </span>
        </div>
      )}

      {error && (
        <div className="lidar-error" role="alert">
          {error}
        </div>
      )}

      {hasScan && (
        <div className="lidar-bar">
          {(
            [
              ["inspect", "Inspeksi", MousePointerClick],
              ["distance", "Jarak", Ruler],
              ["vertical_difference", "Selisih ΔZ", ArrowUpDown],
              ["cross_section", "Penampang", Scissors],
              ["note", "Catatan", StickyNote],
            ] as const
          ).map(([value, label, Icon]) => (
            <button
              key={value}
              type="button"
              aria-pressed={mode === value}
              disabled={value !== "inspect" && !canEdit}
              onClick={() => {
                setMode(value);
                setPicks([]);
                setInspector(value !== "inspect" || inspector);
              }}
            >
              <Icon size={13} />
              <span>{label}</span>
            </button>
          ))}
          {tree && manualBounds && canEdit && (
            <button
              type="button"
              onClick={saveRegion}
              disabled={saving || loading}
            >
              Tautkan wilayah ke pohon
            </button>
          )}
        </div>
      )}

      {hasScan && inspector && (
        <div className="lidar-inspector">
          <div>
            <h4>
              {mode === "inspect"
                ? "Inspeksi titik sumber"
                : mode === "cross_section"
                ? "Tali busur horizontal manual"
                : `Draf pengukuran (${mode.replaceAll("_", " ")})`}
            </h4>
            <p>
              {mode === "inspect"
                ? "Klik titik pada awan titik untuk memeriksa koordinat dan segmen pohon."
                : mode === "note"
                ? "Klik satu titik lalu tuliskan catatan bukti lapangan."
                : "Klik dua titik sumber untuk menentukan pengukuran."}
            </p>
            {picks.map((pick, i) => (
              <p className="lidar-mono" key={`${pick.index}-${i}`}>
                P{i + 1} · #{pick.index} ·{" "}
                {pick.xyz.map((v) => v.toFixed(3)).join(", ")} m
              </p>
            ))}
            {measurement !== null && (
              <p>
                <strong style={{ color: "#1e5631" }}>
                  {measurement.toFixed(3)} m
                </strong>
                {mode === "vertical_difference"
                  ? " · selisih elevasi titik kedua dikurangi pertama"
                  : mode === "cross_section"
                  ? " · jarak horizontal; bukan fitting DBH otomatis"
                  : " · jarak lurus 3D"}
              </p>
            )}
            {candidates.length > 0 && (
              <div className="lidar-candidates">
                {candidates.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => onTreeSelect?.(c.id)}
                  >
                    {c.tag} · {c.distance_m} m
                  </button>
                ))}
              </div>
            )}
            {candidates.length > 0 && (
              <small style={{ color: "#68717a" }}>
                Kandidat kedekatan perlu ditinjau; tajuk yang tumpang tindih
                dapat berasal dari pohon berbeda.
              </small>
            )}
            {mode !== "inspect" && (
              <>
                <label className="lidar-sr" htmlFor={`lidar-note-${scanId}`}>
                  Catatan anotasi
                </label>
                <textarea
                  id={`lidar-note-${scanId}`}
                  placeholder="Jelaskan hasil pengukuran dan catatan keterbatasannya…"
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                />
                <div className="lidar-actions">
                  <button
                    type="button"
                    className="lidar-primary"
                    disabled={
                      saving ||
                      !note.trim() ||
                      picks.length !== (mode === "note" ? 1 : 2)
                    }
                    onClick={saveAnnotation}
                  >
                    {saving ? "Menyimpan…" : "Simpan draf anotasi"}
                  </button>
                  <button type="button" onClick={() => setPicks([])}>
                    Hapus titik
                  </button>
                </div>
              </>
            )}
          </div>
          <div>
            <h4>Bukti tersimpan{tree ? ` · ${tree.tag}` : ""}</h4>
            {!selectedAnnotations.length && (
              <p>
                Belum ada anotasi. Bukti yang disimpan mempertahankan koordinat
                titik sumber dan versi registrasinya.
              </p>
            )}
            {selectedAnnotations.map((item) => (
              <div className="lidar-annotation" key={item.id}>
                <strong>
                  {item.measure_type.replaceAll("_", " ")}
                  {item.value !== null
                    ? ` · ${item.value.toFixed(3)} ${item.units}`
                    : ""}
                </strong>
                <p>{item.note}</p>
                <small>
                  {item.status} · registrasi v{item.registration_version} ·{" "}
                  {new Date(item.created_at).toLocaleDateString("id-ID")}
                  {item.needs_review
                    ? " · registrasi berubah — perlu peninjauan ulang"
                    : ""}
                </small>
                <div className="lidar-actions">
                  <button
                    type="button"
                    onClick={() => {
                      if (item.needs_review) {
                        setError(
                          "Anotasi ini menggunakan versi registrasi sebelumnya. Buka versi registrasi terkait untuk memeriksanya."
                        );
                        return;
                      }
                      setPicks(
                        item.point_indices.map((index, i) => ({
                          index,
                          xyz: item.coordinates[i],
                        }))
                      );
                      setMode("inspect");
                    }}
                  >
                    Tampilkan titik
                  </button>
                  {canReview &&
                    item.status !== "approved" &&
                    !item.needs_review && (
                      <button
                        type="button"
                        onClick={async () => {
                          try {
                            await post(
                              `/scans/${scanId}/annotations/${item.id}/review`,
                              {
                                status: "approved",
                                reason:
                                  "Reviewed source points and measurement definition in 3D workspace.",
                              }
                            );
                            await refreshEvidence();
                          } catch (e: any) {
                            setError(e.message);
                          }
                        }}
                      >
                        Setujui
                      </button>
                    )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {hasScan && (
        <div className="lidar-footer">
          {cloud?.is_decimated
            ? "Tampilan menggunakan sampel adaptif; seluruh titik sumber tetap tersimpan untuk analisis. "
            : "Seluruh rekaman titik sumber tersimpan penuh. "}
          {focus
            ? "Area yang dipotong dapat mencakup vegetasi di sekitarnya. "
            : ""}
          {scan?.coordinate_state === "local"
            ? "Pemindaian lokal belum dapat mencocokkan posisi pohon di peta. "
            : ""}
          <span className="lidar-warning">
            {scan?.is_demo
              ? "Geometri simulasi; bukan hasil survei lapangan."
              : scan?.quality_status}
          </span>
          {" · "}
          Referensi vertikal: {scan?.vertical_reference || "unknown"} ·{" "}
          <a
            style={{ color: "#1e5631", fontWeight: 600 }}
            href={`/api/scans/${scanId}/file`}
          >
            Unduh sumber
          </a>{" "}
          ·{" "}
          <a
            style={{ color: "#1e5631", fontWeight: 600 }}
            href={`/api/scans/${scanId}/analysis`}
          >
            CSV analisis
          </a>
        </div>
      )}
    </section>
  );
}
