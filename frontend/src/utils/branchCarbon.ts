import type { Branch, Tree } from "../types";

/** Ukuran sisi petak analisis plot (meter). Ubah di sini kalau mau 5×5 atau 20×20. */
export const GRID_SIZE_M = 10;

export const GRID_COLORS = {
  low: "#c8504a", // merah  : karbon rendah
  mid: "#e39a3b", // oranye : karbon sedang
  high: "#2f8a57", // hijau  : karbon tinggi
  none: "#939ca2", // abu    : belum ada nilai karbon
} as const;

export const GRID_LEGEND: string[][] = [
  [GRID_COLORS.low, "Rendah"],
  [GRID_COLORS.mid, "Sedang"],
  [GRID_COLORS.high, "Tinggi"],
  [GRID_COLORS.none, "Belum ada karbon"],
];

/* ------------------------------------------------------------------ */
/* Cabang: karbon memakai Σ(d²) per cabang, BUKAN (Σd)²                */
/* ------------------------------------------------------------------ */

/** Daftar cabang valid milik pohon. Kalau tidak ada data cabang, DBH dipakai sebagai satu batang. */
export function branchesOf(tree: Tree): Branch[] {
  const fromObservation = tree.observation?.branches ?? [];
  const raw = fromObservation.length ? fromObservation : tree.branches ?? [];
  const valid = raw
    .map((b) => ({ ...b, diameter_cm: Number(b.diameter_cm) }))
    .filter((b) => Number.isFinite(b.diameter_cm) && b.diameter_cm > 0);
  if (valid.length) return valid;

  const dbh = tree.observation?.dbh_cm;
  return dbh != null && dbh > 0
    ? [{ label: "Batang utama", diameter_cm: dbh }]
    : [];
}

export function hasRealBranches(tree: Tree): boolean {
  return Boolean(
    (tree.observation?.branches && tree.observation.branches.length) ||
      (tree.branches && tree.branches.length)
  );
}

/** Σ d_i²  (kuadrat tiap cabang, lalu dijumlahkan) */
export const sumOfSquares = (b: Branch[]) =>
  b.reduce((s, x) => s + x.diameter_cm ** 2, 0);

/** (Σ d_i)²  (hanya untuk pembanding; BUKAN yang dipakai untuk karbon) */
export const squareOfSum = (b: Branch[]) =>
  b.reduce((s, x) => s + x.diameter_cm, 0) ** 2;

/** DBH ekuivalen = √(Σ d²) */
export const equivalentDbh = (b: Branch[]) => Math.sqrt(sumOfSquares(b));

/* ------------------------------------------------------------------ */
/* Grid petak karbon (analisis plot)                                   */
/* ------------------------------------------------------------------ */

const R = 6378137;

function toMercator(lon: number, lat: number): [number, number] {
  return [
    (R * lon * Math.PI) / 180,
    R * Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360)),
  ];
}

function fromMercator(x: number, y: number): [number, number] {
  return [
    ((x / R) * 180) / Math.PI,
    ((2 * Math.atan(Math.exp(y / R)) - Math.PI / 2) * 180) / Math.PI,
  ];
}

type Cell = {
  ix: number;
  iy: number;
  sum: number;
  measured: number;
  total: number;
};

/**
 * Bagi area menjadi petak cellM × cellM meter, lalu beri warna berdasarkan
 * rata-rata karbon pohon di dalam tiap petak.
 * Kisi menempel pada koordinat tetap (bukan pada pohon), jadi petaknya tidak
 * bergeser ketika pohon baru ditambahkan.
 * Warna bersifat relatif terhadap petak dengan rata-rata tertinggi:
 * ≤ 33% merah, 33–66% oranye, > 66% hijau.
 */
export function buildCarbonGrid(
  trees: Tree[],
  carbon: Record<string, number>,
  refLat: number,
  cellM: number = GRID_SIZE_M
): any {
  // Mercator memuai ke arah kutub, jadi ukuran petak dikoreksi agar tetap ±cellM meter di tanah.
  const step = cellM / Math.cos((refLat * Math.PI) / 180);
  const cells = new Map<string, Cell>();

  for (const tree of trees) {
    if (!Number.isFinite(tree.longitude) || !Number.isFinite(tree.latitude))
      continue;
    const [x, y] = toMercator(tree.longitude, tree.latitude);
    const ix = Math.floor(x / step);
    const iy = Math.floor(y / step);
    const key = `${ix}:${iy}`;
    const cell = cells.get(key) ?? { ix, iy, sum: 0, measured: 0, total: 0 };
    cell.total += 1;
    const value = carbon[tree.id];
    if (value != null && Number.isFinite(value)) {
      cell.sum += value;
      cell.measured += 1;
    }
    cells.set(key, cell);
  }

  const averages = [...cells.values()]
    .filter((c) => c.measured > 0)
    .map((c) => c.sum / c.measured);
  const max = Math.max(0, ...averages);

  const features = [...cells.values()].map((cell) => {
    const avg = cell.measured > 0 ? cell.sum / cell.measured : null;
    const ratio = avg != null && max > 0 ? avg / max : null;
    const level =
      ratio == null
        ? "none"
        : ratio > 0.66
        ? "high"
        : ratio > 0.33
        ? "mid"
        : "low";

    const [x0, y0] = [cell.ix * step, cell.iy * step];
    const [x1, y1] = [x0 + step, y0 + step];
    const [lon0, lat0] = fromMercator(x0, y0);
    const [lon1, lat1] = fromMercator(x1, y1);

    return {
      type: "Feature",
      geometry: {
        type: "Polygon",
        coordinates: [
          [
            [lon0, lat0],
            [lon1, lat0],
            [lon1, lat1],
            [lon0, lat1],
            [lon0, lat0],
          ],
        ],
      },
      properties: {
        color: GRID_COLORS[level],
        level,
        avg,
        trees: cell.total,
        measured: cell.measured,
        label:
          avg == null
            ? ""
            : `${avg.toLocaleString("id-ID", { maximumFractionDigits: 0 })} kg`,
      },
    };
  });

  return { type: "FeatureCollection", features };
}
