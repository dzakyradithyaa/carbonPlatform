// Field protocol helpers. The server enforces every rule; these mirror it so the
// tally form can explain a problem while the surveyor is still typing.
export type PlotDesign = {
  width_m: number;
  small_length_m: number;
  large_length_m: number;
  small_min_dbh_cm: number;
  large_min_dbh_cm: number;
};
export type FieldPlot = {
  id: string;
  survey_id: string;
  code: string;
  name: string;
  planned_day: number | null;
  status: string;
  longitude: number | null;
  latitude: number | null;
  coordinate_crs: string;
  coordinate_x: number | null;
  coordinate_y: number | null;
  position_accuracy_m: number | null;
  bearing_deg: number;
  large_plot_enabled: boolean;
  design: PlotDesign;
  soil_type: string;
  vegetation_class: string;
  measured_on: string;
  agb_measurers: string;
  soc_measurers: string;
  notes: string;
  revision: number;
  summary: any;
  warnings: string[];
  trees?: TreeRow[];
  soil_samples?: SampleRow[];
};
export type TreeRow = {
  id: string;
  row_no: number;
  x_m: number;
  y_m: number;
  circumference_cm: number | null;
  height_method: string;
  removed_at: string | null;
  removed_reason: string;
  revision: number;
  created_tree: boolean;
  subplot: string;
  expansion_factor: number | null;
  basal_area_m2: number | null;
  tree: {
    id: string;
    tag: string;
    species: string;
    longitude: number;
    latitude: number;
    archived: boolean;
  };
  observation: any;
};
export type SampleRow = {
  id: string;
  row_no: number;
  sample_code: string;
  photo_code: string;
  soil_type: string;
  depth_top_cm: number | null;
  depth_bottom_cm: number | null;
  bulk_density_g_cm3: number | null;
  organic_carbon_pct: number | null;
  sand_pct: number | null;
  silt_pct: number | null;
  clay_pct: number | null;
  ash_content_pct: number | null;
  collected_on: string;
  collected_by: string;
  notes: string;
  removed_at: string | null;
  revision: number;
  soc_stock_mg_ha: number | null;
  lab_complete: boolean;
};

export const DEFAULT_DESIGN: PlotDesign = {
  width_m: 20,
  small_length_m: 20,
  large_length_m: 50,
  small_min_dbh_cm: 20,
  large_min_dbh_cm: 30,
};
export const plotStatusLabels: Record<string, string> = {
  planned: "Direncanakan",
  in_progress: "Sedang diukur",
  completed: "Selesai",
  skipped: "Dilewati",
};
export const plotStatusBadge: Record<string, string> = {
  planned: "queued",
  in_progress: "running",
  completed: "approved",
  skipped: "draft",
};
export const soilTypeLabels: Record<string, string> = {
  mineral: "Tanah mineral",
  peat: "Gambut",
  unknown: "Belum ditentukan",
};
export const heightMethodLabels: Record<string, string> = {
  range_finder: "Range finder",
  clinometer: "Clinometer + pita ukur",
  estimated: "Taksiran",
  not_measured: "Tidak diukur",
};
export const crsOptions: [string, string][] = [
  ["EPSG:4326", "WGS84 · bujur/lintang (derajat)"],
  ...[47, 48, 49, 50, 51, 52, 53].map(
    (zone) =>
      [`EPSG:326${zone}`, `UTM ${zone}N · WGS84 (meter)`] as [string, string]
  ),
  ...[47, 48, 49, 50, 51, 52, 53, 54].map(
    (zone) =>
      [`EPSG:327${zone}`, `UTM ${zone}S · WGS84 (meter)`] as [string, string]
  ),
];

const round = (value: number, digits = 2) =>
  Math.round(value * 10 ** digits) / 10 ** digits;
export const toNumber = (value: string) =>
  value.trim() === "" ? null : Number(value.replace(",", "."));
// Konsisten dengan metode Nyamplung pada skripsi: DBH = keliling / 3,14.
export const dbhFromCircumference = (circumference: number) =>
  circumference / 3.14;

/** The DBH that will be stored for a tally row, or an explanation of why the row is inconsistent. */
export function resolveDbh(
  dbh: number | null,
  circumference: number | null
): { dbh: number | null; error?: string } {
  if (circumference == null) return { dbh };
  const derived = dbhFromCircumference(circumference);
  if (dbh != null && Math.abs(derived - dbh) > 1)
    return {
      dbh,
      error: `DBH ${dbh} cm tidak sesuai dengan keliling ${circumference} cm (K/3,14 = ${derived} cm).`,
    };
  return { dbh: dbh ?? derived };
}

/** Protocol inclusion rule for a tree at plot position (x, y). Returns an Indonesian message or ''. */
export function protocolIssue(
  design: PlotDesign,
  largeEnabled: boolean,
  x: number | null,
  y: number | null,
  dbh: number | null,
  missingReason = ""
): string {
  if (x == null || y == null || !Number.isFinite(x) || !Number.isFinite(y))
    return "Isi posisi x dan y pohon di dalam plot.";
  const length = largeEnabled ? design.large_length_m : design.small_length_m;
  if (x < 0 || y < 0)
    return "Posisi x dan y diukur dari sudut GPS (0, 0) dan tidak boleh negatif.";
  if (y > design.width_m)
    return `y = ${y} m berada di luar lebar plot ${design.width_m} m.`;
  if (x > length)
    return largeEnabled
      ? `x = ${x} m berada di luar plot ${design.width_m} × ${length} m.`
      : `x = ${x} m berada di luar plot ${design.width_m} × ${length} m. Aktifkan plot 20 × 50 m untuk mencatat pohon besar di luar 20 m.`;
  if (dbh == null)
    return missingReason.trim().length >= 3
      ? ""
      : "Isi DBH atau keliling, atau jelaskan alasan diameter tidak terukur.";
  if (dbh < design.small_min_dbh_cm)
    return `Protokol hanya mencatat pohon DBH ≥ ${
      design.small_min_dbh_cm
    } cm (keliling ≥ ${Math.round(design.small_min_dbh_cm * 3.14)} cm).`;
  if (x > design.small_length_m && dbh < design.large_min_dbh_cm)
    return `Di luar plot ${design.width_m} × ${design.small_length_m} m hanya pohon DBH ≥ ${design.large_min_dbh_cm} cm yang dicatat.`;
  return "";
}

/** SOC stock (Mg C/ha) = BD (g/cm³) × layer thickness (cm) × organic carbon (%). */
export function socStock(
  bd: number | null,
  top: number | null,
  bottom: number | null,
  oc: number | null
) {
  if (
    bd == null ||
    top == null ||
    bottom == null ||
    oc == null ||
    bottom <= top
  )
    return null;
  return round(bd * (bottom - top) * oc, 3);
}

export function textureIssue(
  sand: number | null,
  silt: number | null,
  clay: number | null
) {
  if (sand == null || silt == null || clay == null) return "";
  const total = sand + silt + clay;
  return total < 98 || total > 102
    ? `Pasir, debu, dan liat harus berjumlah 100% (±2); saat ini ${round(
        total,
        1
      )}%.`
    : "";
}

export const csvTemplates: Record<"agb" | "soc", string> = {
  agb: "No,Tag,Nama Jenis,DBH (cm),Keliling (cm),x,y,Tinggi,Metode Tinggi,Kondisi,Catatan\n1,,Shorea sp.,24.5,,3.5,4.0,15.2,range_finder,hidup,\n",
  soc: "No,Kode Sampel,Kode Foto,Jenis Tanah,Kedalaman Atas (cm),Kedalaman Bawah (cm),Nilai BD,Nilai OC,Pasir,Debu,Liat,Kadar Abu,Catatan\n1,,IMG_0001,gambut,0,30,,,,,,,\n",
};
