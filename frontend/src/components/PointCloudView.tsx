import { useCallback, useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { api, post, query } from "../api";
import { adaptiveRegion, normalizedRegion, visibleRegion } from "../lidarView";
import type { ScreenRegion } from "../lidarView";

type TreeRef = { id: string; tag: string; longitude: number; latitude: number };
type Props = {
  scanId: string;
  tree?: TreeRef;
  onTreeSelect?: (id: string) => void;
  onNotice?: (message: string) => void;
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
type SceneHandle = {
  scene: THREE.Scene;
  renderer: THREE.WebGLRenderer;
  camera: THREE.PerspectiveCamera;
  controls: OrbitControls;
  points: THREE.Points<THREE.BufferGeometry, THREE.PointsMaterial>;
  overlays: THREE.Group;
  reset: (view?: "top" | "side", bounds?: number[]) => void;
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
.lidar-view{height:100%;min-height:520px;display:flex;flex-direction:column;background:#102b29;color:#e4efeb;border-radius:14px;overflow:hidden;position:relative;font-size:12px}
.lidar-bar{display:flex;flex-wrap:wrap;align-items:center;gap:8px;padding:12px 14px;border-bottom:1px solid #ffffff14;background:#183431}
.lidar-bar label{display:flex;align-items:center;gap:6px;color:#b5cbc3}.lidar-view select,.lidar-view input,.lidar-view textarea{color:#e7f2ee;background:#23443f;border:1px solid #ffffff26;border-radius:6px;padding:6px;font:inherit;max-width:100%}.lidar-view input[type=checkbox]{accent-color:#9ddd83}.lidar-view input[type=range]{width:72px;padding:0}.lidar-view button{background:#264b43;border:1px solid #ffffff20;color:#e4efeb;padding:7px 10px;border-radius:6px;font:inherit;cursor:pointer}.lidar-view button:hover{background:#345f51}.lidar-view button:disabled{opacity:.4;cursor:default}.lidar-view button[aria-pressed=true],.lidar-view .lidar-primary{background:#bfe3a0;color:#17392e;border-color:#bfe3a0}.lidar-title{font-weight:700;color:white;margin-right:auto}.lidar-stage{position:relative;flex:1;min-height:340px}.lidar-canvas{position:absolute;inset:0}.lidar-canvas canvas{display:block;touch-action:none}.lidar-banner{position:absolute;top:14px;left:14px;right:14px;pointer-events:none;display:flex;flex-wrap:wrap;gap:6px}.lidar-chip{background:#123730d9;border:1px solid #86ae9838;backdrop-filter:blur(10px);border-radius:5px;padding:5px 8px;color:#d5e6dc}.lidar-demo{background:#7a5428e6;color:#fff0c7}.lidar-error{margin:10px 14px;background:#5c332f;padding:12px;border-radius:6px;color:#ffe3dd}.lidar-empty{position:absolute;inset:0;display:grid;place-content:center;text-align:center;padding:24px;gap:12px;background:#102b29dd;pointer-events:none}.lidar-status{position:absolute;bottom:14px;left:14px;right:14px;display:flex;flex-wrap:wrap;gap:6px;pointer-events:none}.lidar-footer{padding:10px 14px;background:#183431;border-top:1px solid #ffffff14;color:#b5cbc3;line-height:1.5}.lidar-inspector{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:12px;padding:12px 14px;background:#16322e;border-top:1px solid #ffffff14;max-height:290px;overflow:auto}.lidar-inspector h4{margin:0 0 9px;font-size:12px;color:#e6eee8}.lidar-inspector p{margin:5px 0}.lidar-inspector textarea{width:100%;box-sizing:border-box;min-height:45px}.lidar-actions{display:flex;flex-wrap:wrap;gap:6px;margin-top:8px}.lidar-annotation{padding:8px 0;border-bottom:1px solid #ffffff15}.lidar-annotation strong{color:#cde5b7}.lidar-annotation small{color:#92ada2}.lidar-candidates{display:flex;gap:6px;flex-wrap:wrap;margin:8px 0}.lidar-mono{font-family:'Ubuntu Mono',ui-monospace,monospace;font-size:12px;overflow-wrap:anywhere}.lidar-warning{color:#efc986}.lidar-sr{position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap;border:0}
@media(max-width:650px){.lidar-view{min-height:570px}.lidar-inspector{grid-template-columns:1fr;max-height:240px}.lidar-bar{gap:6px;padding:9px}.lidar-stage{min-height:300px}.lidar-title{width:100%}.lidar-bar label{font-size:12px}.lidar-footer{font-size:12px}}
.lidar-selection{position:absolute;border:2px solid #c8e8a5;background:#c8e8a526;pointer-events:none;z-index:3}.lidar-selecting canvas{cursor:crosshair}.lidar-legend{background:#183431;padding:8px 14px;border-bottom:1px solid #ffffff14}.lidar-legend summary{cursor:pointer;color:#d5e6dc}.lidar-classes{display:flex;flex-wrap:wrap;gap:8px 14px;max-height:140px;overflow:auto;margin:10px 0}.lidar-classes label{display:flex;align-items:center;gap:5px}.lidar-swatch{width:11px;height:11px;border-radius:2px;display:inline-block;border:1px solid #ffffff40}.lidar-region-note{color:#c8e8a5}
.lidar-view{overflow-y:auto}.lidar-view>:not(.lidar-stage){flex-shrink:0}.scan-viewers:has(>.lidar-view){height:auto;min-height:650px;align-items:stretch}.scan-viewers>.lidar-view{height:auto;min-height:650px}
`;

export default function PointCloudView({
  scanId,
  tree,
  onTreeSelect,
  onNotice,
  syncGroup,
}: Props) {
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
  const [size, setSize] = useState(2);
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
  const canEdit = ["admin", "researcher", "surveyor"].includes(role);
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
    if (scan) scene.current?.reset(undefined, scan.bounds);
  };

  const refreshEvidence = useCallback(async () => {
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
    let cancelled = false;
    setTreePoint(null);
    if (tree && scan)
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
    if (!scan || scan.id !== scanId) return;
    const controller = new AbortController();
    setLoading(true);
    setError("");
    async function load() {
      let offset: number | null = 0;
      let combined: Cloud | null = null;
      try {
        do {
          // query() intentionally omits empty values; classes= explicitly means no classes.
          const classQuery =
            classesKey === null
              ? ""
              : `&classes=${encodeURIComponent(classesKey)}`;
          const page: CloudPage = await api(
            `/scans/${scanId}/points?${query({
              limit: 20000,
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
          "This selection does not intersect the scan. Try Top view or Overview."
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
      api<{ candidates: Candidate[] }>(
        `/scans/${scanId}/candidates?${query({
          x: pick.xyz[0],
          y: pick.xyz[1],
        })}`
      )
        .then((result) => setCandidates(result.candidates))
        .catch(() => setCandidates([]));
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
        "3D rendering is unavailable on this device. The map, tree records and scan downloads remain available."
      );
      return;
    }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setClearColor(0x102b29);
    renderer.domElement.setAttribute(
      "aria-label",
      "Interactive LiDAR point cloud. Drag to orbit, right drag to pan, scroll to zoom. Select a measurement tool and click source points."
    );
    renderer.domElement.setAttribute("tabindex", "0");
    host.appendChild(renderer.domElement);
    const world = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(50, 1, 0.03, 100000);
    camera.up.set(0, 0, 1);
    camera.position.set(40, -55, 45);
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    const material = new THREE.PointsMaterial({
      vertexColors: true,
      size: 2,
      sizeAttenuation: false,
    });
    const points = new THREE.Points(new THREE.BufferGeometry(), material);
    world.add(points);
    const overlays = new THREE.Group();
    world.add(overlays);
    const grid = new THREE.GridHelper(200, 20, 0x315b50, 0x24493f);
    grid.rotation.x = Math.PI / 2;
    grid.position.z = -15;
    world.add(grid);
    const reset = (view?: "top" | "side", bounds?: number[]) => {
      const current = live.current.cloud;
      const frameBounds = bounds || live.current.bounds;
      if (!current || !frameBounds) return;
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
            new THREE.Vector3(distance * 0.6, -distance * 0.8, distance * 0.65)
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
      if (event.key.toLowerCase() === "t") reset("top");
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
        "The graphics context was lost. Reload this view or lower the point budget."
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
    if (!cloud || !scene.current) return;
    const view = scene.current;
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
    // Adaptive refinements must not move the camera or start a reset/reload loop.
    const frameKey = `${scanId}|${manualKey}|${cloud.registration_version}`;
    if (lastFrame.current !== frameKey) {
      view.reset();
      lastFrame.current = frameKey;
    }
  }, [cloud, scanId, manualKey]);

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
    if (!view || !cloud) return;
    while (view.overlays.children.length) {
      const obj = view.overlays.children[0] as THREE.Mesh;
      obj.geometry?.dispose();
      if (!Array.isArray(obj.material)) obj.material?.dispose();
      view.overlays.remove(obj);
    }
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
        new THREE.LineBasicMaterial({ color: 0xffd68a, depthTest: false })
      );
      line.renderOrder = 2;
      view.overlays.add(line);
    }
    for (const point of coords) {
      const marker = new THREE.Mesh(
        new THREE.SphereGeometry(0.13, 10, 8),
        new THREE.MeshBasicMaterial({ color: 0xffdb8e, depthTest: false })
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
      const helper = new THREE.Box3Helper(box, 0xc8e8a5);
      view.overlays.add(helper);
    }
  }, [
    picks,
    cloud?.origin.join(","),
    treePoint,
    tree?.id,
    focus,
    radius,
    links,
  ]);

  useEffect(() => {
    if (!syncGroup || !scene.current || !cloud) return;
    const view = scene.current,
      sender = `${scanId}-${Math.random()}`;
    let incoming = false;
    const publish = () => {
      if (incoming) return;
      // Absolute metric camera/target positions preserve map/scan frame offsets.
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
  }, [syncGroup, scanId, cloud?.crs, cloud?.origin.join(",")]);

  const saveAnnotation = async () => {
    if (!cloud || mode === "inspect") return;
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
      onNotice?.(
        "3D annotation saved with source points and registration version."
      );
    } catch (e: any) {
      setError(e.message);
    } finally {
      setSaving(false);
    }
  };

  const saveRegion = async () => {
    if (!tree || !requestedBounds || !cloud) return;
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
      onNotice?.(
        `Region linked to ${tree.tag}. Neighboring vegetation may be included.`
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
    <section className="lidar-view" aria-label="LiDAR inspection workspace">
      <style>{styles}</style>
      <div className="lidar-bar">
        <span className="lidar-title">3D · {scan?.name || "Loading scan"}</span>
        <button onClick={overview} title="Return to the complete scan (Home)">
          Overview
        </button>
        <button
          onClick={() => scene.current?.reset("top")}
          title="Top view (T)"
        >
          Top
        </button>
        <button onClick={() => scene.current?.reset("side")}>Side</button>
        <button
          aria-label="Zoom in"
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
          Zoom +
        </button>
        <button
          aria-label="Zoom out"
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
          Zoom −
        </button>
        <button
          aria-pressed={selecting}
          disabled={!cloud}
          onClick={() => {
            setSelecting((v) => !v);
            setDragRegion(null);
            container.current?.querySelector("canvas")?.focus();
          }}
        >
          {selecting ? "Cancel selection" : "Select area"}
        </button>
        <button
          disabled={!cloud}
          title="Inspect the visible area without drawing a rectangle"
          onClick={() =>
            live.current.onRegion?.({ left: 0, top: 0, right: 1, bottom: 1 })
          }
        >
          Inspect view
        </button>
        <button
          onClick={() => setInspector((v) => !v)}
          aria-expanded={inspector}
        >
          Annotations{" "}
          {selectedAnnotations.length > 0
            ? `(${selectedAnnotations.length})`
            : ""}
        </button>
      </div>
      <div className="lidar-bar">
        <label>
          Color{" "}
          <select
            aria-label="Point color"
            value={color}
            onChange={(e) => setColor(e.target.value)}
          >
            <option value="rgb">
              {scan?.attributes.includes("red")
                ? "True color"
                : "Elevation (no RGB)"}
            </option>
            <option value="elevation">Elevation</option>
            {["classification", "height_above_ground", "intensity"]
              .filter((a) => scan?.attributes.includes(a))
              .map((a) => (
                <option key={a} value={a}>
                  {a.replaceAll("_", " ")}
                </option>
              ))}
            <option value="segment">Reviewed segments</option>
          </select>
        </label>
        <label>
          Budget{" "}
          <select
            aria-label="Point budget"
            value={budget}
            onChange={(e) => setBudget(Number(e.target.value))}
          >
            <option value={20000}>20k</option>
            <option value={50000}>50k</option>
            <option value={100000}>100k</option>
            <option value={250000}>250k</option>
          </select>
        </label>
        <label>
          Size{" "}
          <input
            aria-label="Point size"
            type="range"
            min="1"
            max="5"
            step=".5"
            value={size}
            onChange={(e) => setSize(Number(e.target.value))}
          />
        </label>
        <label title="Load a denser sample for the visible area after the camera settles">
          <input
            type="checkbox"
            checked={adaptive}
            onChange={(e) => setAdaptive(e.target.checked)}
          />{" "}
          Adaptive detail
        </label>
        {tree && (
          <label
            title={
              treePoint
                ? "Crop around the selected tree"
                : "Map alignment is unavailable for this scan"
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
            Focus {tree.tag}
          </label>
        )}
        {focus && (
          <label>
            Radius{" "}
            <select
              aria-label="Tree clipping radius"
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
      {scan?.attributes.includes("classification") && (
        <details className="lidar-legend">
          <summary>
            Classes & legend ·{" "}
            {classes === null
              ? "All classes"
              : `${classes.length} classes enabled`}
            {color === "classification" ? " · fixed class colors" : ""}
          </summary>
          <div className="lidar-actions">
            <button onClick={() => setClasses(null)}>All classes</button>
            <button onClick={() => setClasses([2])}>Ground only</button>
            <button onClick={() => setClasses([3, 4, 5])}>
              Vegetation only
            </button>
            <button onClick={() => setClasses([])}>Hide all</button>
            <button onClick={() => setColor("classification")}>
              Use class colors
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
          <small>
            Filters apply before sampling, including points absent from the
            overview. Missing/invalid class values are gray in class-color mode
            and included only with All classes. Class labels are not verified
            tree identities.
          </small>
        </details>
      )}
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
          {scan?.is_demo && (
            <span className="lidar-chip lidar-demo">
              SYNTHETIC DEMONSTRATION
            </span>
          )}
          <span className="lidar-chip">
            {scan?.coordinate_state === "local"
              ? "Unpositioned · local coordinates"
              : scan?.crs || "Coordinate frame loading"}
          </span>
          {tree && (
            <span className="lidar-chip">
              {tree.tag}
              {focus ? " · clipped region" : " · selected"}
            </span>
          )}
        </div>
        {(webglError || (!cloud && loading)) && (
          <div className="lidar-empty" role="status">
            {webglError || "Preparing the first point-cloud preview…"}
          </div>
        )}
        {selecting && (
          <div className="lidar-banner" style={{ top: 52 }} role="status">
            <span className="lidar-chip">
              Drag a rectangle · Escape cancels · Full vertical range retained ·
              Top view gives the clearest footprint
            </span>
          </div>
        )}
        {cloud && cloud.loaded === 0 && !loading && !selecting && (
          <div className="lidar-empty">
            No points match this area and class filter.
            <br />
            Try All classes, a larger region, or Overview.
          </div>
        )}
        <div className="lidar-status">
          <span className="lidar-chip">
            {cloud
              ? `${cloud.loaded.toLocaleString()} / ${cloud.matched_total.toLocaleString()} points${
                  loading ? " · refining…" : ""
                }`
              : "Waiting for points"}
          </span>
          <span className="lidar-chip">
            Orbit · drag / Pan · right drag / Zoom · scroll
          </span>
        </div>
      </div>
      <div className="lidar-bar lidar-region-note" role="status">
        {regionBounds
          ? "Selected area"
          : focus
          ? "Tree region"
          : cameraBounds && adaptive
          ? "Visible-area detail"
          : "Whole-scan overview"}
        {requestedBounds
          ? ` · ${(requestedBounds[3] - requestedBounds[0]).toFixed(1)} × ${(
              requestedBounds[4] - requestedBounds[1]
            ).toFixed(1)} m · full vertical range`
          : ""}
        {adaptive
          ? " · automatic refinement on zoom/pan"
          : " · adaptive detail paused"}
        {loading ? " · loading points…" : ""}
      </div>
      {error && (
        <div className="lidar-error" role="alert">
          {error}
        </div>
      )}
      <div className="lidar-bar">
        {(
          [
            ["inspect", "Inspect"],
            ["distance", "Distance"],
            ["vertical_difference", "Vertical Δ"],
            ["cross_section", "Cross-section"],
            ["note", "Note"],
          ] as [Mode, string][]
        ).map(([value, label]) => (
          <button
            key={value}
            aria-pressed={mode === value}
            disabled={value !== "inspect" && !canEdit}
            onClick={() => {
              setMode(value);
              setPicks([]);
              setInspector(value !== "inspect" || inspector);
            }}
          >
            {label}
          </button>
        ))}
        {tree && manualBounds && canEdit && (
          <button onClick={saveRegion} disabled={saving || loading}>
            Link region to tree
          </button>
        )}
      </div>
      {inspector && (
        <div className="lidar-inspector">
          <div>
            <h4>
              {mode === "inspect"
                ? "Source point inspection"
                : mode === "cross_section"
                ? "Manual horizontal chord"
                : `Draft ${mode.replaceAll("_", " ")}`}
            </h4>
            <p>
              {mode === "inspect"
                ? "Click a point to inspect its coordinates and reviewed tree segment."
                : mode === "note"
                ? "Click one point and describe the evidence."
                : "Click two source points to define the measurement."}
            </p>
            {picks.map((pick, i) => (
              <p className="lidar-mono" key={`${pick.index}-${i}`}>
                P{i + 1} · #{pick.index} ·{" "}
                {pick.xyz.map((v) => v.toFixed(3)).join(", ")} m
              </p>
            ))}
            {measurement !== null && (
              <p>
                <strong>{measurement.toFixed(3)} m</strong>
                {mode === "vertical_difference"
                  ? " · second elevation minus first"
                  : mode === "cross_section"
                  ? " · horizontal chord; not fitted DBH"
                  : " · straight 3D distance"}
              </p>
            )}
            {candidates.length > 0 && (
              <div className="lidar-candidates">
                {candidates.map((c) => (
                  <button key={c.id} onClick={() => onTreeSelect?.(c.id)}>
                    {c.tag} · {c.distance_m} m
                  </button>
                ))}
              </div>
            )}
            {candidates.length > 0 && (
              <small>
                Proximity candidates require review; overlapping crowns may
                belong to different trees.
              </small>
            )}
            {mode !== "inspect" && (
              <>
                <label className="lidar-sr" htmlFor={`lidar-note-${scanId}`}>
                  Annotation notes
                </label>
                <textarea
                  id={`lidar-note-${scanId}`}
                  placeholder="Describe the measurement and any limitations…"
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                />
                <div className="lidar-actions">
                  <button
                    className="lidar-primary"
                    disabled={
                      saving ||
                      !note.trim() ||
                      picks.length !== (mode === "note" ? 1 : 2)
                    }
                    onClick={saveAnnotation}
                  >
                    {saving ? "Saving…" : "Save draft annotation"}
                  </button>
                  <button onClick={() => setPicks([])}>Clear points</button>
                </div>
              </>
            )}
          </div>
          <div>
            <h4>Saved evidence{tree ? ` · ${tree.tag}` : ""}</h4>
            {!selectedAnnotations.length && (
              <p>
                No annotations yet. Saved evidence retains its exact source
                points and registration version.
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
                  {item.status} · registration {item.registration_version} ·{" "}
                  {new Date(item.created_at).toLocaleDateString()}
                  {item.needs_review
                    ? " · registration changed — review required"
                    : ""}
                </small>
                <div className="lidar-actions">
                  <button
                    onClick={() => {
                      if (item.needs_review) {
                        setError(
                          "This annotation uses an earlier registration; its coordinates remain historical. Open the corresponding registration to inspect it."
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
                    Show points
                  </button>
                  {canReview &&
                    item.status !== "approved" &&
                    !item.needs_review && (
                      <button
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
                        Approve
                      </button>
                    )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
      <div className="lidar-footer">
        {cloud?.is_decimated
          ? "Display is sampled; all source points are retained for analysis. "
          : "Full source point records retained. "}
        {focus ? "A clipped region may include neighboring vegetation. " : ""}
        {scan?.coordinate_state === "local"
          ? "Unpositioned scans cannot identify nearby mapped trees. "
          : ""}
        <span className="lidar-warning">
          {scan?.is_demo
            ? "Synthetic geometry; no surveyed accuracy or scientific estimates."
            : scan?.quality_status}
        </span>
        <br />Z is elevation · vertical reference:{" "}
        {scan?.vertical_reference || "unknown"} ·{" "}
        <a style={{ color: "#c4dfab" }} href={`/api/scans/${scanId}/file`}>
          Original scan
        </a>{" "}
        ·{" "}
        <a style={{ color: "#c4dfab" }} href={`/api/scans/${scanId}/analysis`}>
          Complete analysis CSV
        </a>
      </div>
    </section>
  );
}
