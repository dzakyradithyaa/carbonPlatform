// Model 3D pohon untuk MapLibre fill-extrusion.
// Prinsip (mengacu pada morfologi pohon umum dalam inventarisasi hutan):
//  - Tinggi total pohon = tinggi data (puncak tajuk tepat di treeHeight).
//  - Batas bebas cabang (bole) ~34% tinggi, batang meruncing (taper) dengan
//    pangkal melebar (butress ringan).
//  - Jumlah batang = jumlah batang pada data; diameter batang dari DBH bila ada.
//  - Tajuk berbentuk ovoid (elipsoid, lebar maksimum di ~40% tinggi tajuk),
//    disusun dari beberapa lapisan dengan tepi tidak beraturan dan gradasi
//    warna (bagian bawah ternaungi, puncak lebih terang).
//  - Beberapa cabang utama (scaffold limbs) terlihat di bawah tajuk.

type LngLat = [number, number];

function hashUnit(value: string): number {
  let hash = 2166136261;
  for (let i = 0; i < value.length; i++) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0) / 4294967295;
}

function toLngLat(center: LngLat, eastM: number, northM: number): LngLat {
  const latRad = (center[1] * Math.PI) / 180;
  return [
    center[0] + eastM / (111320 * Math.max(0.15, Math.cos(latRad))),
    center[1] + northM / 110574,
  ];
}

/** amount: -1..0 menggelapkan, 0..1 mencerahkan. */
export function shade(hex: string, amount: number): string {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex);
  if (!m) return hex;
  const n = parseInt(m[1], 16);
  const ch = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((c) => {
    const v = amount < 0 ? c * (1 + amount) : c + (255 - c) * amount;
    return Math.max(0, Math.min(255, Math.round(v)));
  });
  return `#${ch.map((c) => c.toString(16).padStart(2, "0")).join("")}`;
}

function ring(
  center: LngLat,
  radiusM: number,
  seed: string,
  irregularity = 0,
  points = 14
): number[][] {
  const out: number[][] = [];
  const phase = hashUnit(`${seed}:phase`) * Math.PI * 2;
  for (let i = 0; i < points; i++) {
    const a = phase + (i / points) * Math.PI * 2;
    const v = 1 + (hashUnit(`${seed}:${i}`) - 0.5) * 2 * irregularity;
    out.push(
      toLngLat(center, Math.cos(a) * radiusM * v, Math.sin(a) * radiusM * v)
    );
  }
  out.push(out[0]);
  return out;
}

/** Persegi panjang tipis dari pusat ke luar (untuk cabang utama). */
function limb(
  center: LngLat,
  angle: number,
  fromM: number,
  toM: number,
  halfWidthM: number
): number[][] {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  const p = (d: number, w: number) =>
    toLngLat(center, c * d - s * w, s * d + c * w);
  return [
    p(fromM, -halfWidthM),
    p(toM, -halfWidthM * 0.6),
    p(toM, halfWidthM * 0.6),
    p(fromM, halfWidthM),
    p(fromM, -halfWidthM),
  ];
}

export type StemInput = { dbhCm: number | null };

export type TreeModelInput = {
  id: string;
  position: LngLat;
  heightM: number; // tinggi data (sudah di-clamp oleh pemanggil)
  color: string; // warna status/karbon untuk tajuk
  selected: boolean;
  stems: StemInput[]; // satu elemen per batang pada data
  equivalentDbhCm: number | null;
  properties: Record<string, unknown>;
};

export function buildTreeModel(input: TreeModelInput) {
  const { id, position, heightM: H, selected, properties } = input;
  const trunks: any[] = [];
  const canopies: any[] = [];

  const crownBase = Math.max(1.15, Math.min(2.1, H * 0.34)); // tinggi bole
  const crownBottom = crownBase * 0.82;
  const crownR =
    (input.equivalentDbhCm != null
      ? Math.max(0.5, Math.min(1.3, 0.44 + input.equivalentDbhCm * 0.018))
      : 0.7) * 1.12;

  const barkBase = selected ? "#7b451e" : "#6b4a2f";
  const leafBase = selected ? "#e0a52e" : input.color;

  // ---- Batang: meruncing, jumlah sesuai data ----
  const n = Math.max(1, input.stems.length);
  input.stems.forEach((stem, i) => {
    const angle = (2 * Math.PI * i) / n;
    const spread = n > 1 ? 0.2 : 0;
    const origin = toLngLat(
      position,
      Math.cos(angle) * spread,
      Math.sin(angle) * spread
    );
    const r =
      stem.dbhCm != null && Number.isFinite(stem.dbhCm)
        ? Math.max(0.07, Math.min(0.3, (stem.dbhCm / 200) * 1.6))
        : 0.105;
    const segs: [number, number, number][] = [
      [0, 0.22, 1.35], // pangkal melebar
      [0.22, 0.62, 1.0],
      [0.62, 1.0, 0.8], // meruncing ke arah tajuk
    ];
    segs.forEach(([a, b, k], si) => {
      trunks.push({
        type: "Feature",
        geometry: {
          type: "Polygon",
          coordinates: [ring(origin, r * k, `${id}:stem:${i}:${si}`, 0.05, 12)],
        },
        properties: {
          ...properties,
          base_m: crownBase * a,
          height_m: crownBase * b,
          trunk_color: shade(barkBase, -0.12 * si * 0.5),
        },
      });
    });
  });

  // ---- Cabang utama di bawah tajuk ----
  const limbCount = H > 3 ? 4 : 3;
  const limbPhase = hashUnit(`${id}:limbs`) * Math.PI * 2;
  for (let i = 0; i < limbCount; i++) {
    const a =
      limbPhase +
      (i / limbCount) * Math.PI * 2 +
      (hashUnit(`${id}:l${i}`) - 0.5) * 0.5;
    const lift = 0.9 + (i % 2) * 0.12; // bergantian tinggi pangkal
    trunks.push({
      type: "Feature",
      geometry: {
        type: "Polygon",
        coordinates: [limb(position, a, 0.05, crownR * 0.78, 0.045)],
      },
      properties: {
        ...properties,
        base_m: crownBase * lift,
        height_m: crownBase * lift + 0.09,
        trunk_color: shade(barkBase, -0.1),
      },
    });
  }

  // ---- Tajuk ovoid berlapis ----
  const tiers = 5;
  const span = H - crownBottom;
  const dz = span / tiers;
  for (let t = 0; t < tiers; t++) {
    const tm = (t + 0.5) / tiers;
    const u = tm < 0.4 ? (tm - 0.4) / 0.4 : (tm - 0.4) / 0.6;
    const r = crownR * Math.max(0.35, Math.sqrt(Math.max(0, 1 - u * u)));
    // lapisan bergeser sedikit agar tajuk tidak simetris sempurna
    const drift = toLngLat(
      position,
      (hashUnit(`${id}:dx${t}`) - 0.5) * 0.14,
      (hashUnit(`${id}:dy${t}`) - 0.5) * 0.14
    );
    const z0 = crownBottom + t * dz;
    const z1 = t === tiers - 1 ? H : crownBottom + (t + 1) * dz + 0.04;
    canopies.push({
      type: "Feature",
      geometry: {
        type: "Polygon",
        coordinates: [ring(drift, r, `${id}:tier:${t}`, 0.16, 16)],
      },
      properties: {
        ...properties,
        base_m: z0,
        top_m: z1,
        tier_color: shade(leafBase, -0.2 + 0.34 * tm),
      },
    });
  }

  return { trunks, canopies };
}
