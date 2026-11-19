export type User = { id: string; name: string; email: string; role: string };
export type Site = {
  id: string;
  name: string;
  description: string;
  latitude: number;
  longitude: number;
  boundary?: any;
  is_demo: boolean;
};
export type Survey = {
  id: string;
  site_id: string;
  name: string;
  acquired_at: string;
  status: string;
  notes: string;
  is_demo: boolean;
  revision?: number;
};
// Satu cabang pohon. Karbon dihitung dari jumlah kuadrat diameter tiap cabang (Σ d²).
export type Branch = { id?: string; label?: string; diameter_cm: number };
export type Observation = {
  id: string;
  tree_id: string;
  survey_id: string;
  observed_at: string;
  dbh_cm: number | null;
  height_m: number | null;
  condition: string;
  notes: string;
  status: string;
  revision: number;
  observer_id?: string;
  created_at?: string;
  supersedes_id?: string | null;
  measurement_method?: string;
  missing_reason?: string;
  branches?: Branch[];
};
export type Tree = {
  id: string;
  tag: string;
  site_id: string;
  plot: string;
  species: string;
  longitude: number;
  latitude: number;
  location_source: string;
  position_accuracy_m: number | null;
  notes: string;
  revision: number;
  archived: boolean;
  crown_geojson?: any;
  condition?: string;
  observation?: Observation | null;
  observations?: Observation[];
  audit?: any[];
  attachments?: any[];
  branches?: Branch[];
};
export type Scan = {
  id: string;
  site_id: string;
  survey_id: string;
  name: string;
  point_count: number;
  bounds: any;
  attributes: string[];
  coordinate_state: string;
  crs: string | null;
  units: string;
  status: string;
  is_demo: boolean;
  registration_version?: number;
  acquisition_type?: string;
};
export type Bootstrap = { user: User; sites: Site[]; surveys: Survey[] };

export const conditionLabels: Record<string, string> = {
  alive: "Hidup",
  healthy: "Sehat",
  damaged: "Rusak",
  dead: "Mati",
  not_observed: "Belum teramati",
  unknown: "Belum diketahui",
};
export const statusLabels: Record<string, string> = {
  draft: "Draf",
  submitted: "Menunggu tinjauan",
  approved: "Disetujui",
  changes_requested: "Perlu perbaikan",
  completed: "Selesai",
  failed: "Gagal",
  running: "Diproses",
  queued: "Antrean",
  ready: "Siap",
  active: "Aktif",
};
export const roleLabels: Record<string, string> = {
  admin: "Administrator",
  researcher: "Peneliti",
  surveyor: "Surveyor",
  viewer: "Pengamat",
};
export const formatNumber = (n: number | null | undefined, digits = 1) =>
  n == null || !Number.isFinite(n)
    ? "—"
    : n.toLocaleString("id-ID", { maximumFractionDigits: digits });
export const formatDate = (v?: string) =>
  v
    ? new Date(v).toLocaleDateString("id-ID", {
        day: "numeric",
        month: "short",
        year: "numeric",
      })
    : "—";
