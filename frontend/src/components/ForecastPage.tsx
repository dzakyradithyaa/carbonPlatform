import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { MouseEvent, ReactNode } from "react";
import {
  ArrowUpRight,
  Info,
  Leaf,
  Ruler,
  Search,
  TrendingUp,
  Trees,
  TriangleAlert,
} from "lucide-react";
import type { Site } from "../types";
import { formatDate, formatNumber } from "../types";
import { api, query } from "../api";
import { Empty, ErrorNote, Field, Spinner } from "./UI";
import { Pill } from "./panelUi";
import type { Tone } from "./panelUi";

/* ------------------------------------------------------------------ */
/* Tipe respons /api/forecast/trees                                     */
/* ------------------------------------------------------------------ */

type HistoryPoint = {
  date: string;
  survey_id: string;
  survey_name: string;
  observation_id: string;
  dbh_cm: number | null;
  height_m: number | null;
  condition: string;
  carbon_kg: number | null;
};
type ForecastPoint = {
  date: string;
  years_ahead: number;
  dbh_cm: number | null;
  dbh_low: number | null;
  dbh_high: number | null;
  carbon_kg: number | null;
  carbon_low: number | null;
  carbon_high: number | null;
};
type TreeForecast = {
  tree_id: string;
  tag: string;
  plot: string;
  species: string;
  status: "ok" | "provisional" | "insufficient_history" | "excluded";
  reasons: string[];
  flags: string[];
  history: HistoryPoint[];
  fit: null | {
    n: number;
    r2: number | null;
    residual_sd: number | null;
    span_years: number;
    dbh_growth_cm_per_year: number;
    relative_growth_pct_per_year: number;
    interval_available: boolean;
    provisional?: boolean;
    source?: "site" | "reference";
    source_label?: string;
    site_trees?: number | null;
  };
  current: null | { date: string; dbh_cm: number; carbon_kg: number | null };
  forecast: ForecastPoint[];
};
type ForecastResponse = {
  method: string;
  method_info: { label: string; formula: string; description: string };
  horizon_years: number;
  reference_date: string | null;
  targets: string[];
  model: null | { id: string; name: string; version: string; family: string; is_demo: boolean };
  disclaimer: string;
  summary: {
    trees_total: number;
    trees_forecast: number;
    trees_provisional: number;
    trees_provisional_in_total: number;
    trees_insufficient: number;
    trees_excluded: number;
    trees_in_carbon_total: number;
    carbon_current_kg: number | null;
    carbon_series: { date: string; carbon_kg: number }[];
  };
  trees: TreeForecast[];
  provisional: {
    mode: ProvisionalMode;
    source: "site" | "reference" | null;
    rate_cm_per_year: number | null;
    label: string | null;
    unavailable: string | null;
    site_rate_cm_per_year: number | null;
    site_trees: number;
    reference_rate_cm_per_year: number | null;
    min_site_trees_for_auto: number;
  };
};
type ProvisionalMode = "auto" | "site" | "reference" | "off";

type Props = {
  site: Site;
  selectedTreeId: string | null;
  onSelectTree: (id: string) => void;
  onOpenMap: (id: string) => void;
};

const STATUS: Record<TreeForecast["status"], { label: string; tone: Tone }> = {
  ok: { label: "Diprakirakan", tone: "green" },
  provisional: { label: "Sementara", tone: "blue" },
  insufficient_history: { label: "Riwayat kurang", tone: "amber" },
  excluded: { label: "Dikecualikan", tone: "neutral" },
};

const HORIZONS = [1, 3, 5, 10, 20, 30];

/**
 * Nilai awal laju pertambahan diameter Nyamplung untuk prakiraan sementara.
 * Angka ini adalah perkiraan kasar dari pustaka (diameter ÷ umur), bukan riap yang
 * dilaporkan langsung. Peneliti sebaiknya memverifikasi atau menggantinya.
 */
const REFERENCE_PRESETS = [
  {
    value: "1.3",
    label: "1,3 cm/th · tanaman muda",
    note: "Tanaman umur 4 tahun di lahan pasir pantai Pangandaran: diameter rata-rata 5,08 cm ÷ 4 tahun.",
  },
  {
    value: "0.7",
    label: "0,7 cm/th · tegakan tua",
    note: "Tegakan alam di Malaysia: DBH 50 cm dalam 70 tahun (dikutip dalam buku bioenergi CIFOR-ICRAF 2022).",
  },
];
const SERIES = "#1e5631"; // hijau aplikasi (DARK_GREEN)
const BAND = "#dcebe1";

const year = (value?: string | null) => (value ? value.slice(0, 4) : "—");
const num = (value: number | null | undefined, digits = 1) =>
  formatNumber(value ?? null, digits);
const median = (values: number[]) => {
  const sorted = values.filter(Number.isFinite).sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (!sorted.length) return null;
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
};
const withUnit = (value: number | null | undefined, unit: string, digits = 1) =>
  value == null || !Number.isFinite(value) ? "—" : `${formatNumber(value, digits)} ${unit}`;
/** DBH terukur terakhir, juga untuk pohon yang riwayatnya belum cukup. */
const lastDbh = (r: TreeForecast) =>
  r.current?.dbh_cm ?? [...r.history].reverse().find((h) => h.dbh_cm != null)?.dbh_cm ?? null;

/* ------------------------------------------------------------------ */
/* Grafik garis: titik terukur + garis prakiraan + pita interval 95 %   */
/* ------------------------------------------------------------------ */

type ChartPoint = {
  date: string;
  value: number | null;
  low?: number | null;
  high?: number | null;
  kind: "observed" | "forecast";
  label?: string;
};

function useWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [width, setWidth] = useState(560);
  useLayoutEffect(() => {
    if (!ref.current) return;
    const observer = new ResizeObserver(([entry]) =>
      setWidth(Math.max(260, Math.round(entry.contentRect.width)))
    );
    observer.observe(ref.current);
    return () => observer.disconnect();
  }, []);
  return [ref, width] as const;
}

function niceTicks(min: number, max: number, count = 4) {
  if (min === max) {
    min -= 1;
    max += 1;
  }
  const raw = (max - min) / count;
  const magnitude = 10 ** Math.floor(Math.log10(raw));
  const step =
    [1, 2, 2.5, 5, 10].map((m) => m * magnitude).find((s) => s >= raw) ||
    raw;
  const start = Math.floor(min / step) * step;
  const end = Math.ceil(max / step) * step;
  const ticks: number[] = [];
  for (let v = start; v <= end + step / 2; v += step) ticks.push(+v.toFixed(10));
  return ticks;
}

function ForecastChart({
  points,
  unit,
  digits = 1,
  zeroBased = false,
  ariaLabel,
}: {
  points: ChartPoint[];
  unit: string;
  digits?: number;
  zeroBased?: boolean;
  ariaLabel: string;
}) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const valid = points.filter((p) => p.value != null);
  if (valid.length < 2)
    return (
      <div ref={ref} style={{ padding: "28px 0", color: "#8a978b", fontSize: 12.5 }}>
        Data belum cukup untuk digambar.
      </div>
    );

  const height = 230;
  const m = { top: 26, right: 18, bottom: 30, left: 52 };
  const times = valid.map((p) => Date.parse(p.date));
  const values = valid.flatMap((p) =>
    [p.value, p.low, p.high].filter((v): v is number => v != null && Number.isFinite(v))
  );
  const ticks = niceTicks(zeroBased ? 0 : Math.min(...values), Math.max(...values));
  const yMin = ticks[0];
  const yMax = ticks[ticks.length - 1];
  const tMin = Math.min(...times);
  const tMax = Math.max(...times);
  const x = (time: number) =>
    m.left + ((time - tMin) / (tMax - tMin || 1)) * (width - m.left - m.right);
  const y = (value: number) =>
    m.top + (1 - (value - yMin) / (yMax - yMin || 1)) * (height - m.top - m.bottom);

  const observed = valid.filter((p) => p.kind === "observed");
  const forecast = valid.filter((p) => p.kind === "forecast");
  const lastObserved = observed[observed.length - 1];
  const path = (rows: ChartPoint[]) =>
    rows
      .map((p, i) => `${i ? "L" : "M"}${x(Date.parse(p.date)).toFixed(1)},${y(p.value!).toFixed(1)}`)
      .join(" ");
  const banded = forecast.filter((p) => p.low != null && p.high != null);
  const band =
    banded.length >= 1 && lastObserved
      ? [
          `M${x(Date.parse(lastObserved.date))},${y(lastObserved.value!)}`,
          ...banded.map((p) => `L${x(Date.parse(p.date))},${y(p.high!)}`),
          ...[...banded].reverse().map((p) => `L${x(Date.parse(p.date))},${y(p.low!)}`),
          "Z",
        ].join(" ")
      : "";
  const xYears = Array.from(
    new Set(valid.map((p) => p.date.slice(0, 4)))
  ).filter((_, i, all) => all.length <= 8 || i % Math.ceil(all.length / 8) === 0);

  const active = hover != null ? valid[hover] : null;
  function onMove(event: MouseEvent<SVGRectElement>) {
    const box = event.currentTarget.getBoundingClientRect();
    const px = event.clientX - box.left + m.left;
    let best = 0;
    valid.forEach((p, i) => {
      if (Math.abs(x(Date.parse(p.date)) - px) < Math.abs(x(Date.parse(valid[best].date)) - px))
        best = i;
    });
    setHover(best);
  }

  return (
    <div ref={ref} style={{ position: "relative", width: "100%" }}>
      <svg
        width={width}
        height={height}
        role="img"
        aria-label={ariaLabel}
        style={{ display: "block", overflow: "visible" }}
      >
        {ticks.map((tick) => (
          <g key={tick}>
            <line x1={m.left} x2={width - m.right} y1={y(tick)} y2={y(tick)} stroke="#eef0ec" />
            <text x={m.left - 8} y={y(tick) + 4} textAnchor="end" fontSize={11} fill="#8a978b">
              {formatNumber(tick, 1)}
            </text>
          </g>
        ))}
        {xYears.map((label) => {
          const time = Date.parse(`${label}-07-01`);
          if (time < tMin || time > tMax) return null;
          return (
            <text key={label} x={x(time)} y={height - 8} textAnchor="middle" fontSize={11} fill="#8a978b">
              {label}
            </text>
          );
        })}
        <text x={m.left} y={11} fontSize={11} fill="#8a978b" textAnchor="end" dx={-8}>
          {unit}
        </text>
        {band && <path d={band} fill={BAND} />}
        {lastObserved && forecast.length > 0 && (
          <path
            d={path([lastObserved, ...forecast])}
            fill="none"
            stroke={SERIES}
            strokeWidth={2}
            strokeDasharray="5 4"
          />
        )}
        {observed.length > 1 && (
          <path d={path(observed)} fill="none" stroke={SERIES} strokeWidth={2} />
        )}
        {observed.map((p) => (
          <circle
            key={`o-${p.date}`}
            cx={x(Date.parse(p.date))}
            cy={y(p.value!)}
            r={4.5}
            fill={SERIES}
            stroke="#fff"
            strokeWidth={2}
          />
        ))}
        {forecast.map((p) => (
          <circle
            key={`f-${p.date}`}
            cx={x(Date.parse(p.date))}
            cy={y(p.value!)}
            r={4}
            fill="#fff"
            stroke={SERIES}
            strokeWidth={2}
          />
        ))}
        {active && (
          <line
            x1={x(Date.parse(active.date))}
            x2={x(Date.parse(active.date))}
            y1={m.top}
            y2={height - m.bottom}
            stroke="#b8c2b4"
            strokeDasharray="2 3"
          />
        )}
        <rect
          x={m.left}
          y={m.top}
          width={Math.max(0, width - m.left - m.right)}
          height={height - m.top - m.bottom}
          fill="transparent"
          onMouseMove={onMove}
          onMouseLeave={() => setHover(null)}
        />
      </svg>
      {active && (
        <div
          role="status"
          style={{
            position: "absolute",
            top: 6,
            left: Math.min(Math.max(x(Date.parse(active.date)) + 10, 0), width - 190),
            width: 180,
            pointerEvents: "none",
            background: "#fff",
            border: "1px solid #e2e5e8",
            borderRadius: 8,
            boxShadow: "0 2px 8px #1720151a",
            padding: "8px 10px",
            fontSize: 12,
            color: "#253d34",
          }}
        >
          <div style={{ color: "#8a978b", marginBottom: 3 }}>
            {formatDate(active.date)} · {active.kind === "observed" ? "Terukur" : "Prakiraan"}
          </div>
          <strong style={{ fontSize: 14 }}>
            {num(active.value, digits)} {unit}
          </strong>
          {active.low != null && active.high != null && (
            <div style={{ color: "#6e6e73", marginTop: 2 }}>
              Interval 95%: {num(active.low, digits)} – {num(active.high, digits)}
            </div>
          )}
          {active.label && <div style={{ color: "#6e6e73", marginTop: 2 }}>{active.label}</div>}
        </div>
      )}
      <div style={{ display: "flex", gap: 16, flexWrap: "wrap", fontSize: 12, color: "#5d6b60", marginTop: 6 }}>
        <Legend swatch={<circle cx={7} cy={7} r={4.5} fill={SERIES} />} label="Terukur" />
        <Legend
          swatch={<line x1={0} x2={14} y1={7} y2={7} stroke={SERIES} strokeWidth={2} strokeDasharray="4 3" />}
          label="Prakiraan"
        />
        {band && <Legend swatch={<rect width={14} height={10} y={2} fill={BAND} />} label="Interval prediksi 95%" />}
      </div>
    </div>
  );
}

function Legend({ swatch, label }: { swatch: ReactNode; label: string }) {
  return (
    <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
      <svg width={14} height={14} aria-hidden>
        {swatch}
      </svg>
      {label}
    </span>
  );
}

/* ------------------------------------------------------------------ */
/* Halaman                                                              */
/* ------------------------------------------------------------------ */

export default function ForecastPage({ site, selectedTreeId, onSelectTree, onOpenMap }: Props) {
  const [method, setMethod] = useState("linear");
  const [horizon, setHorizon] = useState(5);
  const [modelId, setModelId] = useState("");
  const [models, setModels] = useState<any[]>([]);
  const [data, setData] = useState<ForecastResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("");
  const [metric, setMetric] = useState<"dbh" | "carbon">("dbh");
  const [provisionalMode, setProvisionalMode] = useState<ProvisionalMode>("auto");
  const [referenceRate, setReferenceRate] = useState(REFERENCE_PRESETS[0].value);

  useEffect(() => {
    let active = true;
    api<any[]>(`/carbon/models?site_id=${site.id}`)
      .then((rows) => {
        if (active)
          setModels(rows.filter((m) => m.status === "approved" && m.family !== "external"));
      })
      .catch(() => active && setModels([]));
    return () => {
      active = false;
    };
  }, [site.id]);

  const parsedReference = Number(referenceRate.replace(",", "."));
  const validReference =
    Number.isFinite(parsedReference) && parsedReference > 0 && parsedReference <= 10 ? parsedReference : null;

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError("");
    api<ForecastResponse>(
      `/forecast/trees?${query({
        site_id: site.id,
        method,
        horizon_years: horizon,
        model_id: modelId || undefined,
        provisional: provisionalMode,
        reference_growth_cm_per_year: validReference ?? undefined,
      })}`
    )
      .then((result) => active && setData(result))
      .catch((e) => active && setError(e.message || "Prakiraan gagal dimuat."))
      .finally(() => active && setLoading(false));
    return () => {
      active = false;
    };
  }, [site.id, method, horizon, modelId, provisionalMode, validReference]);

  const rows = useMemo(
    () =>
      (data?.trees || []).filter(
        (r) =>
          (!status || r.status === status) &&
          (!search || `${r.tag} ${r.plot} ${r.species}`.toLowerCase().includes(search.toLowerCase()))
      ),
    [data, search, status]
  );
  const selected =
    data?.trees.find((r) => r.tree_id === selectedTreeId) ||
    rows.find((r) => r.status === "ok" || r.status === "provisional") ||
    rows[0];
  const finalYear = year(data?.targets[data.targets.length - 1]);
  const okRows = (data?.trees || []).filter((r) => r.status === "ok" && r.fit);
  const rates = okRows.map((r) => r.fit!.dbh_growth_cm_per_year);
  const medianRate = median(rates);
  // Laju karbon per pohon = rata-rata pertambahan karbon per tahun dari pengukuran terakhir
  // sampai titik prakiraan terakhir. Hanya pohon dengan tren sendiri, sama seperti median laju DBH.
  const carbonRates = okRows.flatMap((r) => {
    const end = r.forecast[r.forecast.length - 1];
    const now = r.current?.carbon_kg;
    return end && end.carbon_kg != null && now != null && end.years_ahead > 0
      ? [(end.carbon_kg - now) / end.years_ahead]
      : [];
  });
  const medianCarbonRate = median(carbonRates);
  const totalEnd = data?.summary.carbon_series[data.summary.carbon_series.length - 1]?.carbon_kg ?? null;
  const totalNow = data?.summary.carbon_current_kg ?? null;

  const treePoints: ChartPoint[] = selected
    ? [
        ...selected.history
          .filter((h) => (metric === "dbh" ? h.dbh_cm : h.carbon_kg) != null)
          .map((h) => ({
            date: h.date,
            value: metric === "dbh" ? h.dbh_cm : h.carbon_kg,
            kind: "observed" as const,
            label: h.survey_name,
          })),
        ...selected.forecast.map((p) => ({
          date: p.date,
          value: metric === "dbh" ? p.dbh_cm : p.carbon_kg,
          low: metric === "dbh" ? p.dbh_low : p.carbon_low,
          high: metric === "dbh" ? p.dbh_high : p.carbon_high,
          kind: "forecast" as const,
        })),
      ]
    : [];
  const sitePoints: ChartPoint[] =
    data && totalNow != null && data.reference_date
      ? [
          { date: data.reference_date, value: totalNow, kind: "observed", label: "Dari DBH terakhir tiap pohon" },
          ...data.summary.carbon_series.map((p) => ({ date: p.date, value: p.carbon_kg, kind: "forecast" as const })),
        ]
      : [];

  return (
    <div className="page-content">
      <header className="page-intro">
        <div>
          <span className="eyebrow">PRAKIRAAN PERTUMBUHAN</span>
          <h1>Prakiraan pohon</h1>
          <p>
            Tren DBH tiap pohon dihitung dari pengukuran yang sudah disetujui, lalu diproyeksikan ke depan.
            Karbon prakiraan memakai model karbon yang sudah disetujui.
          </p>
        </div>
      </header>

      <section className="surface" style={{ marginBottom: 16 }}>
        <div style={{ display: "grid", gap: 14, gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))" }}>
          <Field label="Algoritma" hint={data?.method_info.formula}>
            <select value={method} onChange={(e) => setMethod(e.target.value)}>
              <option value="linear">Regresi linier (OLS)</option>
              <option value="exponential">Pertumbuhan eksponensial</option>
            </select>
          </Field>
          <Field label="Horizon prakiraan">
            <select value={horizon} onChange={(e) => setHorizon(Number(e.target.value))}>
              {HORIZONS.map((h) => (
                <option key={h} value={h}>
                  {h} tahun
                </option>
              ))}
            </select>
          </Field>
          <Field
            label="Model karbon"
            hint={models.length ? undefined : "Belum ada model disetujui; hanya DBH yang diprakirakan."}
          >
            <select value={modelId} onChange={(e) => setModelId(e.target.value)} disabled={!models.length}>
              <option value="">Otomatis (terbaru disetujui)</option>
              {models.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name} · v{m.version}
                </option>
              ))}
            </select>
          </Field>
          <Field
            label="Prakiraan sementara"
            hint="Untuk pohon yang baru diukur sekali."
          >
            <select value={provisionalMode} onChange={(e) => setProvisionalMode(e.target.value as ProvisionalMode)}>
              <option value="auto">Otomatis (kawasan, lalu referensi)</option>
              <option value="site">Rata-rata kawasan</option>
              <option value="reference">Laju referensi</option>
              <option value="off">Nonaktif</option>
            </select>
          </Field>
          <Field
            label="Laju referensi (cm/tahun)"
            hint={
              REFERENCE_PRESETS.find((p) => p.value === referenceRate)?.note ||
              (validReference == null ? "Isi angka antara 0 dan 10." : "Nilai dari peneliti.")
            }
          >
            <div style={{ display: "flex", gap: 8 }}>
              <select
                aria-label="Pilih nilai referensi"
                value={REFERENCE_PRESETS.some((p) => p.value === referenceRate) ? referenceRate : "custom"}
                onChange={(e) => e.target.value !== "custom" && setReferenceRate(e.target.value)}
                disabled={provisionalMode === "off" || provisionalMode === "site"}
                style={{ flex: "1 1 auto", minWidth: 0 }}
              >
                {REFERENCE_PRESETS.map((p) => (
                  <option key={p.value} value={p.value}>
                    {p.label}
                  </option>
                ))}
                <option value="custom">Nilai sendiri</option>
              </select>
              <input
                aria-label="Laju referensi dalam cm per tahun"
                inputMode="decimal"
                value={referenceRate}
                onChange={(e) => setReferenceRate(e.target.value)}
                disabled={provisionalMode === "off" || provisionalMode === "site"}
                style={{ width: 72, flex: "none" }}
              />
            </div>
          </Field>
        </div>
        {data && data.provisional.mode !== "off" && (
          <p style={{ display: "flex", gap: 8, alignItems: "flex-start", marginTop: 14, fontSize: 12.5, color: "#1f4f9a" }}>
            <Info size={15} style={{ flex: "none", marginTop: 1 }} />
            <span>
              {data.provisional.rate_cm_per_year != null && data.provisional.label
                ? `Prakiraan sementara memakai ${num(data.provisional.rate_cm_per_year, 2)} cm/tahun: ${data.provisional.label}.`
                : data.provisional.unavailable}
              {data.provisional.site_trees > 0 &&
                data.provisional.source !== "site" &&
                ` Rata-rata kawasan saat ini ${num(data.provisional.site_rate_cm_per_year, 2)} cm/tahun dari ${data.provisional.site_trees} pohon` +
                  (data.provisional.mode === "auto" && data.provisional.site_trees < data.provisional.min_site_trees_for_auto
                    ? ` (mode otomatis baru memakainya setelah ada ${data.provisional.min_site_trees_for_auto} pohon bila laju referensi diisi).`
                    : ".")}
            </span>
          </p>
        )}
        {data && (
          <p style={{ display: "flex", gap: 8, alignItems: "flex-start", marginTop: 14, fontSize: 12.5, color: "#6e7a70" }}>
            <Info size={15} style={{ flex: "none", marginTop: 1 }} />
            <span>
              {data.method_info.description} {data.disclaimer}
              {data.model?.is_demo && " Model karbon yang dipakai adalah model demonstrasi."}
            </span>
          </p>
        )}
      </section>

      <ErrorNote message={error} />

      {loading && !data ? (
        <Spinner label="Menghitung prakiraan…" />
      ) : !data ? null : !data.trees.length ? (
        <Empty title="Belum ada pohon di kawasan ini" icon={<Trees size={32} />}>
          Tambahkan pohon dan pengukuran terlebih dahulu.
        </Empty>
      ) : (
        <div style={{ opacity: loading ? 0.6 : 1, transition: "opacity .15s" }}>
          <div
            className="stats-grid"
            style={{ gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 150px), 1fr))" }}
          >
            <div className="stat-card">
              <div className="stat-title">
                <Trees size={17} /> Pohon diprakirakan
              </div>
              <strong>
                {data.summary.trees_forecast + data.summary.trees_provisional}
                <small> / {data.summary.trees_total}</small>
              </strong>
              <span>
                {data.summary.trees_forecast} tren sendiri · {data.summary.trees_provisional} sementara ·{" "}
                {data.summary.trees_insufficient} riwayat kurang · {data.summary.trees_excluded} dikecualikan
              </span>
            </div>
            <div className="stat-card">
              <div className="stat-title">
                <Ruler size={17} /> Median laju DBH
              </div>
              <strong>
                {num(medianRate, 2)}
                <small> cm/tahun</small>
              </strong>
              <span>Dari {rates.length} pohon yang diprakirakan</span>
            </div>
            <div className="stat-card">
              <div className="stat-title">
                <Leaf size={17} /> Median laju karbon
              </div>
              <strong>
                {num(medianCarbonRate, 2)}
                <small> kg C/tahun</small>
              </strong>
              <span>
                {data.model
                  ? `Rata-rata per tahun hingga ${finalYear} · ${carbonRates.length} pohon`
                  : "Belum ada model karbon disetujui"}
              </span>
            </div>
            <div className="stat-card">
              <div className="stat-title">
                <Leaf size={17} /> Karbon saat ini
              </div>
              <strong>
                {num(totalNow, 0)}
                <small> kg C</small>
              </strong>
              <span>
                {data.model
                  ? `${data.summary.trees_in_carbon_total} pohon · per ${formatDate(data.reference_date || undefined)}`
                  : "Belum ada model karbon disetujui"}
              </span>
            </div>
            <div className="stat-card">
              <div className="stat-title">
                <TrendingUp size={17} /> Karbon {finalYear}
              </div>
              <strong>
                {num(totalEnd, 0)}
                <small> kg C</small>
              </strong>
              <span>
                {totalEnd != null && totalNow
                  ? `${totalEnd >= totalNow ? "+" : ""}${num(((totalEnd - totalNow) / totalNow) * 100, 1)}% dari saat ini`
                  : "—"}
              </span>
            </div>
          </div>

          {sitePoints.length > 1 && (
            <section className="surface" style={{ marginBottom: 16 }}>
              <div className="section-heading">
                <div>
                  <span className="eyebrow">TOTAL KAWASAN</span>
                  <h2 style={{ fontSize: 16, marginTop: 4 }}>Prakiraan stok karbon {site.name}</h2>
                </div>
              </div>
              <ForecastChart
                points={sitePoints}
                unit="kg C"
                digits={0}
                zeroBased
                ariaLabel="Grafik prakiraan total karbon kawasan"
              />
              <p style={{ fontSize: 12, color: "#8a978b", marginTop: 8 }}>
                Total hanya menjumlahkan {data.summary.trees_in_carbon_total} pohon yang karbonnya tersedia pada
                semua titik waktu
                {data.summary.trees_provisional_in_total > 0
                  ? `, termasuk ${data.summary.trees_provisional_in_total} pohon dengan prakiraan sementara.`
                  : "."}
              </p>
            </section>
          )}

          <div style={{ display: "grid", gap: 16, gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 420px), 1fr))", alignItems: "start" }}>
            <section className="surface" style={{ minWidth: 0 }}>
              <div className="section-heading">
                <div>
                  <span className="eyebrow">SETIAP POHON</span>
                  <h2 style={{ fontSize: 16, marginTop: 4 }}>Hasil per pohon</h2>
                </div>
              </div>
              <div style={{ display: "flex", gap: 10, flexWrap: "wrap", marginBottom: 12 }}>
                <label className="field" style={{ flex: "1 1 180px", margin: 0 }}>
                  <span style={{ display: "flex", alignItems: "center", gap: 6 }}>
                    <Search size={13} /> Cari tag / plot
                  </span>
                  <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="mis. NY-0101" />
                </label>
                <label className="field" style={{ flex: "0 1 180px", margin: 0 }}>
                  <span>Status</span>
                  <select value={status} onChange={(e) => setStatus(e.target.value)}>
                    <option value="">Semua</option>
                    <option value="ok">Diprakirakan</option>
                    <option value="provisional">Sementara</option>
                    <option value="insufficient_history">Riwayat kurang</option>
                    <option value="excluded">Dikecualikan</option>
                  </select>
                </label>
              </div>
              <div className="table-scroll" style={{ maxHeight: 560 }}>
                <table>
                  <thead>
                    <tr>
                      <th>Pohon</th>
                      <th>Plot</th>
                      <th>n</th>
                      <th>DBH kini</th>
                      <th>Laju</th>
                      <th>DBH {finalYear}</th>
                      <th>Karbon {finalYear}</th>
                      <th>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((r) => {
                      const end = r.forecast[r.forecast.length - 1];
                      const isSelected = selected?.tree_id === r.tree_id;
                      return (
                        <tr
                          key={r.tree_id}
                          onClick={() => onSelectTree(r.tree_id)}
                          style={{ cursor: "pointer", background: isSelected ? "#eef5ee" : undefined }}
                          aria-selected={isSelected}
                        >
                          <td>
                            <button className="table-link" onClick={() => onSelectTree(r.tree_id)}>
                              {r.tag}
                            </button>
                          </td>
                          <td>{r.plot || "—"}</td>
                          <td>{r.history.filter((h) => h.dbh_cm != null).length}</td>
                          <td>{withUnit(lastDbh(r), "cm")}</td>
                          <td>{r.fit ? `${num(r.fit.dbh_growth_cm_per_year, 2)} cm/th` : "—"}</td>
                          <td>{withUnit(end?.dbh_cm, "cm")}</td>
                          <td>{end?.carbon_kg != null ? `${num(end.carbon_kg)} kg C` : "—"}</td>
                          <td>
                            <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                              <Pill tone={STATUS[r.status].tone}>{STATUS[r.status].label}</Pill>
                              {r.flags.length > 0 && (
                                <span title={r.flags.join("\n")} style={{ display: "inline-flex", color: "#a06a00" }}>
                                  <TriangleAlert size={14} aria-label={`${r.flags.length} catatan`} />
                                </span>
                              )}
                            </span>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
                {!rows.length && (
                  <p style={{ padding: 16, fontSize: 12.5, color: "#8a978b" }}>Tidak ada pohon yang cocok dengan filter.</p>
                )}
              </div>
            </section>

            <section className="surface" style={{ minWidth: 0 }}>
              {!selected ? (
                <Empty title="Pilih pohon" icon={<Trees size={30} />}>
                  Klik salah satu pohon pada tabel untuk melihat prakiraannya.
                </Empty>
              ) : (
                <>
                  <div className="section-heading">
                    <div>
                      <span className="eyebrow">DETAIL PRAKIRAAN</span>
                      <h2 style={{ fontSize: 16, marginTop: 4 }}>
                        {selected.tag}{" "}
                        <span style={{ fontWeight: 400, color: "#8a978b", fontSize: 13 }}>
                          {selected.plot ? `${selected.plot} · ` : ""}
                          {selected.species}
                        </span>
                      </h2>
                    </div>
                    <button className="button secondary small" onClick={() => onOpenMap(selected.tree_id)}>
                      Lihat di peta <ArrowUpRight size={14} />
                    </button>
                  </div>

                  {selected.status !== "ok" && selected.status !== "provisional" ? (
                    <div style={{ display: "grid", gap: 8 }}>
                      <Pill tone={STATUS[selected.status].tone}>{STATUS[selected.status].label}</Pill>
                      {selected.reasons.map((reason) => (
                        <p key={reason} style={{ fontSize: 13, color: "#5d6b60" }}>
                          {reason}
                        </p>
                      ))}
                    </div>
                  ) : (
                    <>
                      <nav className="content-tabs" aria-label="Besaran grafik" style={{ marginBottom: 12 }}>
                        <button className={metric === "dbh" ? "active" : ""} onClick={() => setMetric("dbh")}>
                          DBH
                        </button>
                        <button
                          className={metric === "carbon" ? "active" : ""}
                          onClick={() => setMetric("carbon")}
                          disabled={!data.model}
                          title={data.model ? undefined : "Belum ada model karbon disetujui"}
                        >
                          Karbon
                        </button>
                      </nav>
                      <ForecastChart
                        points={treePoints}
                        unit={metric === "dbh" ? "cm" : "kg C"}
                        digits={1}
                        ariaLabel={`Grafik prakiraan ${metric === "dbh" ? "DBH" : "karbon"} pohon ${selected.tag}`}
                      />

                      {selected.fit && (
                        <dl
                          style={{
                            display: "grid",
                            gridTemplateColumns: "repeat(auto-fit, minmax(130px, 1fr))",
                            gap: 10,
                            margin: "16px 0",
                            fontSize: 12.5,
                          }}
                        >
                          {[
                            ["Laju DBH", `${num(selected.fit.dbh_growth_cm_per_year, 2)} cm/tahun`],
                            ["Laju relatif", `${num(selected.fit.relative_growth_pct_per_year, 1)}%/tahun`],
                            ["Jumlah pengukuran", String(selected.fit.n)],
                            ...(selected.fit.provisional
                              ? [
                                  ["Jenis prakiraan", "Sementara"],
                                  [
                                    "Sumber laju",
                                    selected.fit.source === "site"
                                      ? `Rata-rata kawasan (${selected.fit.site_trees} pohon)`
                                      : "Laju referensi",
                                  ],
                                ]
                              : [
                                  ["Rentang data", `${num(selected.fit.span_years * 12, 0)} bulan`],
                                  ["R²", selected.fit.r2 == null ? "—" : num(selected.fit.r2, 3)],
                                  [
                                    "Galat baku residu",
                                    selected.fit.residual_sd == null ? "—" : num(selected.fit.residual_sd, 3),
                                  ],
                                ]),
                          ].map(([label, value]) => (
                            <div key={label} style={{ background: "#f7f8f5", borderRadius: 8, padding: "8px 10px" }}>
                              <dt style={{ color: "#8a978b", fontSize: 11.5 }}>{label}</dt>
                              <dd style={{ margin: "3px 0 0", fontWeight: 600 }}>{value}</dd>
                            </div>
                          ))}
                        </dl>
                      )}

                      {selected.flags.length > 0 && (
                        <ul style={{ margin: "0 0 14px", padding: 0, listStyle: "none", display: "grid", gap: 6 }}>
                          {selected.flags.map((flag) => (
                            <li key={flag} style={{ display: "flex", gap: 8, fontSize: 12.5, color: "#7a5200", background: "#fbefd5", borderRadius: 8, padding: "7px 10px" }}>
                              <TriangleAlert size={14} style={{ flex: "none", marginTop: 2 }} />
                              <span>{flag}</span>
                            </li>
                          ))}
                        </ul>
                      )}

                      <div className="table-scroll">
                        <table>
                          <thead>
                            <tr>
                              <th>Tanggal</th>
                              <th>Jenis</th>
                              <th>DBH (cm)</th>
                              <th>Karbon (kg C)</th>
                            </tr>
                          </thead>
                          <tbody>
                            {selected.history.map((h) => (
                              <tr key={h.observation_id}>
                                <td>{formatDate(h.date)}</td>
                                <td>Terukur · {h.survey_name}</td>
                                <td>{num(h.dbh_cm)}</td>
                                <td>{num(h.carbon_kg)}</td>
                              </tr>
                            ))}
                            {selected.forecast.map((p) => (
                              <tr key={p.date}>
                                <td>{formatDate(p.date)}</td>
                                <td>Prakiraan</td>
                                <td>
                                  {num(p.dbh_cm)}
                                  {p.dbh_low != null && p.dbh_high != null && (
                                    <small style={{ color: "#8a978b" }}> ({num(p.dbh_low)}–{num(p.dbh_high)})</small>
                                  )}
                                </td>
                                <td>
                                  {num(p.carbon_kg)}
                                  {p.carbon_low != null && p.carbon_high != null && (
                                    <small style={{ color: "#8a978b" }}> ({num(p.carbon_low)}–{num(p.carbon_high)})</small>
                                  )}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </>
                  )}
                </>
              )}
            </section>
          </div>
        </div>
      )}
    </div>
  );
}
