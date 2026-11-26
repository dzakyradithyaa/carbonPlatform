import type { Tree } from "../types";

export type PlotInventoryItem = {
  id: string;
  code: string;
  name?: string;
  longitude: number | null;
  latitude: number | null;
  coordinate_kind: "origin" | "center";
  bearing_deg?: number;
  source: "fieldwork" | "tree_inventory";
  summary: {
    trees: number;
    stems: number;
    [key: string]: any;
  };
  [key: string]: any;
};

export function normalizePlotCode(value: unknown): string {
  return String(value ?? "")
    .trim()
    .toLocaleLowerCase("id-ID");
}

function validCoordinate(value: unknown): value is number {
  return (
    value !== null &&
    value !== undefined &&
    value !== "" &&
    Number.isFinite(Number(value))
  );
}

function getTreeCoordinates(trees: Tree[]): Array<[number, number]> {
  return trees
    .filter(
      (tree) =>
        validCoordinate(tree.longitude) && validCoordinate(tree.latitude)
    )
    .map((tree) => [Number(tree.longitude), Number(tree.latitude)]);
}

function meanCoordinate(
  points: Array<[number, number]>
): [number, number] | null {
  if (!points.length) return null;
  return [
    points.reduce((sum, point) => sum + point[0], 0) / points.length,
    points.reduce((sum, point) => sum + point[1], 0) / points.length,
  ];
}

function treeStemCount(tree: Tree): number {
  const branches =
    tree.observation?.branches?.length || tree.branches?.length || 0;
  return Math.max(1, branches);
}

/**
 * Menggabungkan plot protokol (jika ada) dengan kelompok PLOT dari CSV.
 * CSV umum sering hanya membuat record pohon, bukan record SamplePlot; karena itu
 * kelompok pohon menjadi sumber fallback agar peta dan panel tetap sinkron.
 */
export function buildPlotInventory(
  fieldworkPlots: any[] = [],
  trees: Tree[] = []
): PlotInventoryItem[] {
  const treesByCode = new Map<string, Tree[]>();
  for (const tree of trees) {
    const key = normalizePlotCode(tree.plot);
    if (!key) continue;
    const group = treesByCode.get(key) || [];
    group.push(tree);
    treesByCode.set(key, group);
  }

  const output: PlotInventoryItem[] = [];
  const included = new Set<string>();

  for (const raw of fieldworkPlots || []) {
    const code = String(raw?.code ?? raw?.plot ?? "").trim();
    const key = normalizePlotCode(code);
    if (!key) continue;
    included.add(key);
    const group = treesByCode.get(key) || [];
    const hasRawCoordinate =
      validCoordinate(raw?.longitude) && validCoordinate(raw?.latitude);
    const fallbackCenter = meanCoordinate(getTreeCoordinates(group));
    const hasCoordinate = hasRawCoordinate || !!fallbackCenter;
    output.push({
      ...raw,
      id: String(raw?.id || `inventory:${key}`),
      code,
      longitude: hasRawCoordinate
        ? Number(raw.longitude)
        : fallbackCenter?.[0] ?? null,
      latitude: hasRawCoordinate
        ? Number(raw.latitude)
        : fallbackCenter?.[1] ?? null,
      coordinate_kind: hasRawCoordinate ? "origin" : "center",
      source: hasRawCoordinate ? "fieldwork" : "tree_inventory",
      summary: {
        ...(raw?.summary || {}),
        trees: Number(raw?.summary?.trees ?? group.length),
        stems: Number(
          raw?.summary?.stems ??
            group.reduce((sum, tree) => sum + treeStemCount(tree), 0)
        ),
      },
      has_coordinates: hasCoordinate,
    });
  }

  for (const [key, group] of treesByCode) {
    if (included.has(key)) continue;
    const code = String(group[0]?.plot ?? "").trim();
    const center = meanCoordinate(getTreeCoordinates(group));
    output.push({
      id: `inventory:${key}`,
      code,
      name: `Plot ${code}`,
      longitude: center?.[0] ?? null,
      latitude: center?.[1] ?? null,
      coordinate_kind: "center",
      source: "tree_inventory",
      summary: {
        trees: group.length,
        stems: group.reduce((sum, tree) => sum + treeStemCount(tree), 0),
      },
      has_coordinates: !!center,
    });
  }

  return output.sort((a, b) =>
    a.code.localeCompare(b.code, "id", { numeric: true })
  );
}

/** SamplePlot menyimpan titik asal sudut; CSV umum menyimpan titik pusat plot. */
export function plotMapCenter(
  plot: PlotInventoryItem
): [number, number] | null {
  if (!validCoordinate(plot.longitude) || !validCoordinate(plot.latitude))
    return null;
  const origin: [number, number] = [
    Number(plot.longitude),
    Number(plot.latitude),
  ];
  if (plot.coordinate_kind !== "origin") return origin;

  const bearing = (Number(plot.bearing_deg ?? 90) * Math.PI) / 180;
  // Titik pusat persegi 10 x 10 m dari sudut (0, 0), dengan bearing plot.
  const east = 5 * Math.sin(bearing) + 5 * Math.sin(bearing - Math.PI / 2);
  const north = 5 * Math.cos(bearing) + 5 * Math.cos(bearing - Math.PI / 2);
  const latRad = (origin[1] * Math.PI) / 180;
  return [
    origin[0] + east / (111320 * Math.max(0.15, Math.cos(latRad))),
    origin[1] + north / 110574,
  ];
}

function distanceMeters(a: [number, number], b: [number, number]): number {
  const meanLat = ((a[1] + b[1]) / 2) * (Math.PI / 180);
  const dx = (a[0] - b[0]) * 111320 * Math.cos(meanLat);
  const dy = (a[1] - b[1]) * 110574;
  return Math.sqrt(dx * dx + dy * dy);
}

/** True bila semua GPS pohon di plot pada dasarnya satu koordinat yang sama. */
export function treeCoordinatesAreSharedPlotPoint(
  trees: Tree[],
  toleranceM = 0.45
): boolean {
  const points = getTreeCoordinates(trees);
  if (points.length < 2) return false;
  const reference = points[0];
  return points.every(
    (point) => distanceMeters(reference, point) <= toleranceM
  );
}
