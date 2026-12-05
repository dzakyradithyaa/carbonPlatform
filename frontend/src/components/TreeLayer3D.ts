// Layer kustom MapLibre + three.js: pohon 3D bercabang (low-poly, gaya ilustratif).
//
// Prinsip:
//  - Tinggi pohon = tinggi data. Setelah pohon dibangun, sumbu Z diskalakan
//    sehingga titik tertinggi tepat setinggi data.
//  - Jumlah batang = jumlah batang pada data (spec.stems). Tiap batang punya
//    diameter dari DBH, condong ke luar, dan tajuknya sendiri.
//  - Percabangan: batang utama (leader) -> cabang primer -> cabang sekunder
//    -> gugus daun (blob low-poly dengan variasi warna per sisi).
//  - Semua bentuk di-seed dari id pohon, jadi stabil saat refresh.

import * as THREE from "three";
import * as maplibregl from "maplibre-gl";
import type { CustomLayerInterface } from "maplibre-gl";

export type TreeStemSpec = { dbhCm: number | null; heightM?: number | null };

export type TreeSpec = {
  id: string;
  plotId?: string;
  lng: number;
  lat: number;
  heightM: number;
  color: string; // warna daun (status / karbon)
  selected: boolean;
  bare?: boolean; // pohon mati: tanpa daun
  stems: TreeStemSpec[];
  equivalentDbhCm: number | null;
};

type V3 = [number, number, number];
type RGB = [number, number, number];

/* ----------------------------- util dasar ----------------------------- */

const add = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const mul = (a: V3, k: number): V3 => [a[0] * k, a[1] * k, a[2] * k];
const cross = (a: V3, b: V3): V3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const norm = (a: V3): V3 => {
  const l = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};
const clamp = (v: number, lo: number, hi: number) =>
  Math.max(lo, Math.min(hi, v));

function seedOf(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function mulberry32(seed: number) {
  let a = seed | 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

class Buf {
  pos: number[] = [];
  col: number[] = [];
  tri(a: V3, b: V3, c: V3, rgb: RGB) {
    this.pos.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
    this.col.push(...rgb, ...rgb, ...rgb);
  }
}

const tint = (c: RGB, k: number): RGB => [
  Math.min(1, c[0] * k),
  Math.min(1, c[1] * k),
  Math.min(1, c[2] * k),
];

/* ------------------------------ primitif ------------------------------ */

function cylinder(
  b: Buf,
  p0: V3,
  p1: V3,
  r0: number,
  r1: number,
  color: RGB,
  sides: number
) {
  const axis = norm(sub(p1, p0));
  const ref: V3 = Math.abs(axis[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0];
  const u = norm(cross(axis, ref));
  const v = cross(axis, u);
  const ring = (p: V3, r: number, k: number): V3 => {
    const a = (k / sides) * Math.PI * 2;
    const c = Math.cos(a) * r;
    const s = Math.sin(a) * r;
    return [
      p[0] + u[0] * c + v[0] * s,
      p[1] + u[1] * c + v[1] * s,
      p[2] + u[2] * c + v[2] * s,
    ];
  };
  for (let k = 0; k < sides; k++) {
    const a0 = ring(p0, r0, k);
    const a1 = ring(p0, r0, k + 1);
    const b0 = ring(p1, r1, k);
    const b1 = ring(p1, r1, k + 1);
    b.tri(a0, a1, b1, color);
    b.tri(a0, b1, b0, color);
  }
}

let TPL: { uniq: V3[]; faces: [number, number, number][] } | null = null;
function template() {
  if (TPL) return TPL;
  let g: THREE.BufferGeometry = new THREE.IcosahedronGeometry(1, 0);
  if (g.index) g = g.toNonIndexed();
  const p = g.getAttribute("position");
  const seen = new Map<string, number>();
  const uniq: V3[] = [];
  const idx: number[] = [];
  for (let i = 0; i < p.count; i++) {
    const v: V3 = [p.getX(i), p.getY(i), p.getZ(i)];
    const key = v.map((n) => n.toFixed(3)).join(",");
    let id = seen.get(key);
    if (id === undefined) {
      id = uniq.length;
      seen.set(key, id);
      uniq.push(v);
    }
    idx.push(id);
  }
  const faces: [number, number, number][] = [];
  for (let i = 0; i < idx.length; i += 3)
    faces.push([idx[i], idx[i + 1], idx[i + 2]]);
  g.dispose();
  TPL = { uniq, faces };
  return TPL;
}

/** Gugus daun: ikosahedron low-poly, tidak beraturan, atas terang / bawah gelap. */
function blob(
  b: Buf,
  c: V3,
  radius: number,
  base: RGB,
  light: number,
  rng: () => number,
  squash = 0.8
) {
  const { uniq, faces } = template();
  const f = uniq.map(() => 0.8 + rng() * 0.4);
  for (const face of faces) {
    const vs = face.map(
      (i): V3 => [
        c[0] + uniq[i][0] * radius * f[i],
        c[1] + uniq[i][1] * radius * f[i],
        c[2] + uniq[i][2] * radius * f[i] * squash,
      ]
    );
    const az = (uniq[face[0]][2] + uniq[face[1]][2] + uniq[face[2]][2]) / 3;
    const s = light * (1 + (rng() - 0.5) * 0.2 + az * 0.2);
    b.tri(vs[0], vs[1], vs[2], tint(base, s));
  }
}

/* --------------------------- pembangun pohon --------------------------- */

type StemInfo = { r: number; h: number; dx: number; dy: number };

type TreeOpts = {
  x: number;
  y: number;
  H: number;
  crownR: number;
  stems: StemInfo[];
  spread: number;
  lean: number;
  leaf: RGB;
  bark: RGB;
  lite: boolean;
  bare: boolean;
};

/**
 * Satu pohon utuh: satu pangkal (collar) bersama, N batang yang keluar dari
 * pangkal itu lalu menyebar, dan SATU tajuk gabungan. Cabang tajuk menempel
 * pada batang-batang tersebut secara bergantian. Pohon 1 batang = 1 leader.
 */
function genTree(bark: Buf, leaf: Buf, rng: () => number, o: TreeOpts) {
  const b0 = bark.pos.length;
  const l0 = leaf.pos.length;
  const n = o.stems.length;
  const multi = n > 1;
  const sides = o.lite ? 5 : 7;
  const tops = o.stems.map((s) => s.h * 0.9);
  const boles = o.stems.map((s) => clamp(s.h * (multi ? 0.4 : 0.32), 1.0, 2.6));
  const phases = o.stems.map(() => [rng() * 6.28, rng() * 6.28]);

  // Posisi batang i pada fraksi tinggi t. Pada pohon multi-batang, batang
  // menyebar keluar sampai ujung bebas cabang (bole), lalu hanya sedikit lagi.
  const leaderAt = (i: number, t: number): V3 => {
    const s = o.stems[i];
    const tb = clamp(boles[i] / tops[i], 0.2, 0.8);
    const f = Math.min(1, t / tb);
    const above = Math.max(0, (t - tb) / (1 - tb));
    const off = o.spread + o.lean * Math.pow(f, 1.3) + o.lean * 0.3 * above;
    const w = multi ? 0.03 : 0.07;
    return [
      o.x + s.dx * off + Math.sin(t * 3 + phases[i][0]) * w * t,
      o.y + s.dy * off + Math.sin(t * 3 + phases[i][1]) * w * t,
      tops[i] * t,
    ];
  };
  const rad = (i: number, t: number) => o.stems[i].r * (1.3 - 1.05 * t);

  // Pangkal bersama (akar banir) yang menyatukan semua batang.
  const collar = Math.sqrt(o.stems.reduce((a, s) => a + s.r * s.r, 0));
  cylinder(
    bark,
    [o.x, o.y, 0],
    [o.x, o.y, 0.22],
    collar * 1.35 + o.spread,
    collar * 1.05 + o.spread * 0.8,
    tint(o.bark, 0.8),
    sides + 1
  );

  // Batang-batang.
  const segs = 8;
  for (let i = 0; i < n; i++) {
    for (let k = 0; k < segs; k++) {
      const t0 = k / segs;
      const t1 = (k + 1) / segs;
      cylinder(
        bark,
        leaderAt(i, t0),
        leaderAt(i, t1),
        rad(i, t0),
        rad(i, t1),
        tint(o.bark, 0.92 + rng() * 0.16),
        sides
      );
    }
  }

  const addBlob = (c: V3, rr: number, u: number) => {
    if (o.bare) return;
    const light = 0.82 + 0.3 * u;
    blob(leaf, c, rr, o.leaf, light, rng);
    if (!o.lite) {
      for (let k = 0; k < 2; k++) {
        const a = rng() * Math.PI * 2;
        const e = (rng() - 0.3) * 1.2;
        const d = rr * 0.75;
        blob(
          leaf,
          [
            c[0] + Math.cos(a) * d,
            c[1] + Math.sin(a) * d,
            c[2] + Math.sin(e) * d * 0.6,
          ],
          rr * 0.58,
          o.leaf,
          light * (0.95 + rng() * 0.12),
          rng
        );
      }
    }
  };

  // Satu tajuk: cabang primer -> sekunder -> gugus daun, menempel bergantian
  // pada batang-batang (j % n).
  const np = multi ? (o.lite ? 4 + n : 6 + n) : o.lite ? 5 : 7;
  const per = Math.ceil(np / n);
  const golden = 2.399963;
  const az0 = rng() * Math.PI * 2;
  for (let j = 0; j < np; j++) {
    const i = j % n;
    const s = o.stems[i];
    const u = (Math.floor(j / n) + 0.5) / per;
    const tStart = clamp(boles[i] / tops[i], 0.28, 0.6);
    const t = tStart + (0.94 - tStart) * u;
    const p0 = leaderAt(i, t);
    const az = az0 + j * golden + (rng() - 0.5) * 0.4;
    const el = 0.3 + 0.75 * u + (rng() - 0.5) * 0.15;
    const L = o.crownR * (1.1 - 0.55 * u) * (0.9 + 0.2 * rng());
    const r0 = Math.max(0.025, s.r * 0.5 * (1 - 0.5 * u));
    const br = o.crownR * (0.36 + 0.1 * rng()) * (1 - 0.2 * u);
    const hu = clamp(p0[2] / o.H, 0, 1);

    const pts: V3[] = [p0];
    let cur = p0;
    for (let k = 0; k < 3; k++) {
      const ek = el + (k === 0 ? 0.12 : k === 1 ? -0.02 : -0.16);
      const d: V3 = [
        Math.cos(ek) * Math.cos(az),
        Math.cos(ek) * Math.sin(az),
        Math.sin(ek),
      ];
      const next = add(cur, mul(d, L / 3));
      cylinder(
        bark,
        cur,
        next,
        r0 * (1 - 0.22 * k),
        r0 * (1 - 0.22 * (k + 1)),
        tint(o.bark, 0.9 + rng() * 0.15),
        sides
      );
      pts.push(next);
      cur = next;
    }

    for (let q = 0; q < 2; q++) {
      const base = pts[q + 1];
      const az2 = az + (q === 0 ? 1 : -1) * (0.6 + rng() * 0.5);
      const el2 = el + 0.15 + rng() * 0.3;
      let c2 = base;
      for (let k = 0; k < 2; k++) {
        const ek = el2 - k * 0.12;
        const d: V3 = [
          Math.cos(ek) * Math.cos(az2),
          Math.cos(ek) * Math.sin(az2),
          Math.sin(ek),
        ];
        const next = add(c2, mul(d, (L * 0.55) / 2));
        cylinder(
          bark,
          c2,
          next,
          r0 * 0.5 * (1 - 0.3 * k),
          r0 * 0.5 * (1 - 0.3 * (k + 1)),
          tint(o.bark, 0.9 + rng() * 0.15),
          Math.max(4, sides - 2)
        );
        c2 = next;
      }
      addBlob(c2, br * 0.9, hu);
    }
    addBlob(pts[3], br, hu);
    addBlob(pts[2], br * 0.8, hu);
  }

  // Pucuk tiap batang + satu gugus pengisi di tengah agar tajuk menyatu.
  const rt = o.crownR * (multi ? 0.36 : 0.42);
  let cx = 0;
  let cy = 0;
  for (let i = 0; i < n; i++) {
    const tip = leaderAt(i, 1);
    cx += tip[0] / n;
    cy += tip[1] / n;
    addBlob([tip[0], tip[1], o.stems[i].h - rt * 0.85], rt, 1);
  }
  if (multi) addBlob([cx, cy, o.H * 0.74], o.crownR * 0.5, 0.8);

  // Skala Z agar titik tertinggi tepat = tinggi data.
  let maxZ = 0.001;
  for (let i = b0 + 2; i < bark.pos.length; i += 3)
    maxZ = Math.max(maxZ, bark.pos[i]);
  for (let i = l0 + 2; i < leaf.pos.length; i += 3)
    maxZ = Math.max(maxZ, leaf.pos[i]);
  const k = o.H / maxZ;
  for (let i = b0 + 2; i < bark.pos.length; i += 3) bark.pos[i] *= k;
  for (let i = l0 + 2; i < leaf.pos.length; i += 3) leaf.pos[i] *= k;
}

function buildTree(
  bark: Buf,
  leaf: Buf,
  shadow: Buf,
  spec: TreeSpec,
  x: number,
  y: number,
  lite: boolean
): number {
  const rng = mulberry32(seedOf(spec.id));
  const H = spec.heightM;
  const stems = spec.stems.length ? spec.stems : [{ dbhCm: null }];
  const n = stems.length;
  const multi = n > 1;

  // Tinggi per batang: data per batang bila lengkap, kalau tidak variasi kecil.
  const allHave = stems.every(
    (s) =>
      s.heightM != null && Number.isFinite(s.heightM) && Number(s.heightM) > 0
  );
  const rawH = stems.map((s) =>
    allHave ? Number(s.heightM) : 1 - (multi ? rng() * 0.14 : 0)
  );
  const maxRaw = Math.max(...rawH);

  const phase = rng() * Math.PI * 2;
  const infos: StemInfo[] = stems.map((s, i) => {
    const ang =
      phase + (2 * Math.PI * i) / n + (multi ? (rng() - 0.5) * 0.5 : 0);
    return {
      r:
        s.dbhCm != null && Number.isFinite(s.dbhCm)
          ? clamp((s.dbhCm / 200) * 1.8, 0.07, 0.28)
          : multi
          ? 0.095
          : 0.11,
      h: Math.max(1.6, (H * rawH[i]) / maxRaw),
      dx: Math.cos(ang),
      dy: Math.sin(ang),
    };
  });

  const dbhCrown =
    spec.equivalentDbhCm != null ? 0.44 + spec.equivalentDbhCm * 0.018 : 0.7;
  const crownR0 = clamp(Math.max(dbhCrown * 1.12, H * 0.22), 0.6, 4.5);
  const spread = multi ? 0.04 + 0.02 * n : 0;
  const lean = multi ? Math.min(0.9, 0.35 + 0.12 * n) : 0;

  const leafC = new THREE.Color(spec.selected ? "#e0a52e" : spec.color);
  const barkC = new THREE.Color(
    spec.bare ? "#5d544a" : spec.selected ? "#7b451e" : "#6b4a2f"
  );

  genTree(bark, leaf, rng, {
    x,
    y,
    H,
    crownR: crownR0,
    stems: infos,
    spread,
    lean,
    leaf: [leafC.r, leafC.g, leafC.b],
    bark: [barkC.r, barkC.g, barkC.b],
    lite,
    bare: !!spec.bare,
  });

  // Bayangan datar di tanah.
  const sr = crownR0 * 1.05 + lean;
  const seg = 16;
  for (let k = 0; k < seg; k++) {
    const a0 = (k / seg) * Math.PI * 2;
    const a1 = ((k + 1) / seg) * Math.PI * 2;
    shadow.tri(
      [x, y, 0.04],
      [x + Math.cos(a0) * sr, y + Math.sin(a0) * sr, 0.04],
      [x + Math.cos(a1) * sr, y + Math.sin(a1) * sr, 0.04],
      [0, 0, 0]
    );
  }
  return crownR0;
}

/* ------------------------------- layer ------------------------------- */

type Entry = { spec: TreeSpec; x: number; y: number; crownR: number };

export class TreeLayer3D implements CustomLayerInterface {
  id = "trees-3d";
  type = "custom" as const;
  renderingMode = "3d" as const;

  private map?: maplibregl.Map;
  private renderer?: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.Camera();
  private group = new THREE.Group();
  private origin: maplibregl.MercatorCoordinate;
  private meter: number;
  private specs: TreeSpec[] = [];
  private lite = false;
  private entries: Entry[] = [];
  private lastProj = new THREE.Matrix4();

  private barkMat = new THREE.MeshLambertMaterial({
    vertexColors: true,
    flatShading: true,
    side: THREE.DoubleSide,
  });
  private leafMat = new THREE.MeshLambertMaterial({
    vertexColors: true,
    flatShading: true,
    side: THREE.DoubleSide,
  });
  private shadowMat = new THREE.MeshBasicMaterial({
    color: 0x000000,
    transparent: true,
    opacity: 0.2,
    depthWrite: false,
    side: THREE.DoubleSide,
  });

  constructor(originLng: number, originLat: number) {
    this.origin = maplibregl.MercatorCoordinate.fromLngLat([
      originLng,
      originLat,
    ]);
    this.meter = this.origin.meterInMercatorCoordinateUnits();
    this.scene.add(this.group);
    this.scene.add(new THREE.HemisphereLight(0xffffff, 0x6d7a5a, 1.1));
    const sun = new THREE.DirectionalLight(0xfff4e0, 1.9);
    sun.position.set(-0.5, -0.7, 1);
    this.scene.add(sun);
  }

  setTrees(specs: TreeSpec[], opts?: { lite?: boolean }) {
    this.specs = specs;
    this.lite = !!opts?.lite;
    if (this.map) this.rebuild();
  }

  /** Cari pohon di titik layar (px CSS relatif ke peta). */
  pick(pt: { x: number; y: number }): TreeSpec | null {
    if (!this.map || !this.entries.length) return null;
    const canvas = this.map.getCanvas();
    const cw = canvas.clientWidth;
    const ch = canvas.clientHeight;
    const m = this.lastProj.elements;
    const proj = (x: number, y: number, z: number) => {
      const w = m[3] * x + m[7] * y + m[11] * z + m[15];
      if (w <= 0) return null;
      const cx = (m[0] * x + m[4] * y + m[8] * z + m[12]) / w;
      const cy = (m[1] * x + m[5] * y + m[9] * z + m[13]) / w;
      return { x: (cx * 0.5 + 0.5) * cw, y: (1 - (cy * 0.5 + 0.5)) * ch, w };
    };
    let best: TreeSpec | null = null;
    let bestW = Infinity;
    for (const e of this.entries) {
      const h = e.spec.heightM;
      const a = proj(e.x, e.y, 0);
      const t = proj(e.x, e.y, h);
      const mid = proj(e.x, e.y, h * 0.65);
      const edge = proj(e.x + e.crownR, e.y, h * 0.65);
      if (!a || !t || !mid || !edge) continue;
      const rpx = Math.max(8, Math.hypot(edge.x - mid.x, edge.y - mid.y));
      // jarak titik ke ruas a-t
      const vx = t.x - a.x;
      const vy = t.y - a.y;
      const len2 = vx * vx + vy * vy || 1;
      const k = clamp(((pt.x - a.x) * vx + (pt.y - a.y) * vy) / len2, 0, 1);
      const d = Math.hypot(pt.x - (a.x + vx * k), pt.y - (a.y + vy * k));
      if (d <= rpx * 0.8 && mid.w < bestW) {
        best = e.spec;
        bestW = mid.w;
      }
    }
    return best;
  }

  onAdd(
    map: maplibregl.Map,
    gl: WebGLRenderingContext | WebGL2RenderingContext
  ) {
    this.map = map;
    this.renderer = new THREE.WebGLRenderer({
      canvas: map.getCanvas(),
      context: gl,
      antialias: true,
    });
    this.renderer.autoClear = false;
    if (this.specs.length) this.rebuild();
  }

  onRemove() {
    this.clearGroup();
    this.map = undefined;
    this.renderer = undefined;
  }

  render(_gl: unknown, args: any) {
    if (!this.renderer || !this.map) return;
    const raw =
      Array.isArray(args) || ArrayBuffer.isView(args)
        ? args
        : args?.defaultProjectionData?.mainMatrix ??
          args?.modelViewProjectionMatrix;
    if (!raw) return;
    // Model: meter lokal (x timur, y utara, z atas) -> koordinat mercator.
    const model = new THREE.Matrix4()
      .makeTranslation(this.origin.x, this.origin.y, this.origin.z)
      .scale(new THREE.Vector3(this.meter, -this.meter, this.meter));
    const proj = new THREE.Matrix4()
      .fromArray(Array.from(raw as ArrayLike<number>))
      .multiply(model);
    this.camera.projectionMatrix.copy(proj);
    this.camera.projectionMatrixInverse.copy(proj).invert();
    this.lastProj.copy(proj);
    this.renderer.resetState();
    this.renderer.render(this.scene, this.camera);
  }

  private clearGroup() {
    for (const child of [...this.group.children]) {
      this.group.remove(child);
      (child as THREE.Mesh).geometry?.dispose();
    }
  }

  private rebuild() {
    this.clearGroup();
    const bark = new Buf();
    const leaf = new Buf();
    const shadow = new Buf();
    this.entries = [];
    for (const spec of this.specs) {
      const m = maplibregl.MercatorCoordinate.fromLngLat([spec.lng, spec.lat]);
      const x = (m.x - this.origin.x) / this.meter;
      const y = -(m.y - this.origin.y) / this.meter;
      const crownR = buildTree(bark, leaf, shadow, spec, x, y, this.lite);
      this.entries.push({ spec, x, y, crownR });
    }
    const make = (buf: Buf, mat: THREE.Material, order: number) => {
      if (!buf.pos.length) return;
      const g = new THREE.BufferGeometry();
      g.setAttribute("position", new THREE.Float32BufferAttribute(buf.pos, 3));
      g.setAttribute("color", new THREE.Float32BufferAttribute(buf.col, 3));
      g.computeVertexNormals();
      const mesh = new THREE.Mesh(g, mat);
      mesh.frustumCulled = false;
      mesh.renderOrder = order;
      this.group.add(mesh);
    };
    make(shadow, this.shadowMat, 0);
    make(bark, this.barkMat, 1);
    make(leaf, this.leafMat, 2);
    this.map?.triggerRepaint();
  }
}
