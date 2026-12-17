import { useState, type FormEvent } from "react";
import { FileImage, Upload, Calculator, AlertTriangle } from "lucide-react";
import { api } from "../api";
import { Field } from "./UI";

type Props = { siteId: string; notify: (message: string) => void };

const number = (value: number | null | undefined, digits = 3) =>
  value == null || !Number.isFinite(value)
    ? "—"
    : new Intl.NumberFormat("id-ID", { maximumFractionDigits: digits }).format(
        value
      );

export default function RasterCarbonPanel({ siteId, notify }: Props) {
  const [file, setFile] = useState<File | null>(null);
  const [unit, setUnit] = useState("agb_t_ha");
  const [fraction, setFraction] = useState("0.47");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<any>(null);

  async function analyze(event: FormEvent) {
    event.preventDefault();
    if (!file) {
      setError("Pilih file GeoTIFF terlebih dahulu.");
      return;
    }
    setBusy(true);
    setError("");
    setResult(null);
    const form = new FormData();
    form.append("site_id", siteId);
    form.append("raster_unit", unit);
    form.append("carbon_fraction", fraction);
    form.append("raster_file", file);
    try {
      const response = await api<any>("/carbon/raster/analyze", {
        method: "POST",
        body: form,
      });
      setResult(response);
      notify(
        "Analisis raster selesai. Periksa asumsi satuan sebelum menggunakan hasil."
      );
    } catch (err: any) {
      setError(err.message || "Raster gagal dianalisis.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="carbon-raster-workspace">
      <section className="surface" style={{ padding: 22, marginBottom: 18 }}>
        <div className="section-heading">
          <div>
            <span className="eyebrow">ANALISIS BERBASIS GEOTIFF</span>
            <h2>Raster Carbon Analysis</h2>
            <p>
              Unggah raster satu band untuk menghitung total biomassa/karbon,
              luas valid, densitas rata-rata, dan ekuivalen CO₂.
            </p>
          </div>
          <div className="soft-icon">
            <FileImage size={24} />
          </div>
        </div>

        <div
          style={{
            display: "flex",
            gap: 10,
            padding: 13,
            background: "#fff8e8",
            border: "1px solid #f0dfb5",
            borderRadius: 9,
            marginBottom: 18,
          }}
        >
          <AlertTriangle
            size={18}
            style={{ flexShrink: 0, color: "#94651d" }}
          />
          <p style={{ margin: 0, fontSize: 13, color: "#654b20" }}>
            Pastikan satuan nilai pixel sesuai dengan produk raster. Nama file,
            rentang nilai, dan metadata umum tidak cukup untuk membuktikan
            apakah pixel berisi AGB atau karbon.
          </p>
        </div>

        <form
          onSubmit={analyze}
          style={{ display: "grid", gap: 15, maxWidth: 760 }}
        >
          <Field label="File GeoTIFF (.tif / .tiff)">
            <input
              type="file"
              accept=".tif,.tiff,image/tiff"
              onChange={(event) => {
                setFile(event.target.files?.[0] || null);
                setResult(null);
                setError("");
              }}
              required
            />
          </Field>
          <Field label="Makna dan satuan nilai pixel">
            <select
              value={unit}
              onChange={(event) => setUnit(event.target.value)}
            >
              <option value="agb_t_ha">
                AGB density — ton biomassa kering / ha
              </option>
              <option value="agb_kg_pixel">
                AGB — kg biomassa kering / pixel
              </option>
              <option value="carbon_t_ha">Carbon density — ton C / ha</option>
              <option value="carbon_kg_pixel">Carbon — kg C / pixel</option>
            </select>
          </Field>
          {unit.startsWith("agb_") && (
            <Field label="Fraksi karbon biomassa (default 0,47)">
              <input
                type="number"
                min="0.0001"
                max="1"
                step="0.01"
                value={fraction}
                onChange={(event) => setFraction(event.target.value)}
                required
              />
            </Field>
          )}
          {error && (
            <p role="alert" style={{ color: "#b42318", margin: 0 }}>
              {error}
            </p>
          )}
          <div>
            <button
              className="button primary"
              type="submit"
              disabled={busy || !file}
            >
              <Calculator size={15} />
              {busy ? "Memproses raster…" : "Hitung karbon dari TIFF"}
            </button>
          </div>
        </form>
      </section>

      {result && (
        <>
          <section className="stats-grid carbon-stats">
            <div className="stat-card">
              <div className="stat-title">Total stok karbon</div>
              <strong>
                {number(result.carbon_total_tC, 3)} <small>ton C</small>
              </strong>
              <span>Estimasi pada seluruh pixel valid</span>
            </div>
            <div className="stat-card">
              <div className="stat-title">CO₂ ekuivalen</div>
              <strong>
                {number(result.co2e_total_t, 3)} <small>ton CO₂e</small>
              </strong>
              <span>Konversi stok karbon × 44/12</span>
            </div>
            <div className="stat-card">
              <div className="stat-title">Luas valid</div>
              <strong>
                {number(result.valid_area_ha, 4)} <small>ha</small>
              </strong>
              <span>{number(result.valid_pixel_count, 0)} pixel valid</span>
            </div>
            <div className="stat-card">
              <div className="stat-title">Densitas karbon rata-rata</div>
              <strong>
                {number(result.carbon_mean_tC_ha, 3)} <small>ton C/ha</small>
              </strong>
              <span>Rata-rata area pixel valid</span>
            </div>
          </section>
          <section className="surface" style={{ padding: 22, marginTop: 18 }}>
            <h3 style={{ marginTop: 0 }}>Metadata dan pemeriksaan raster</h3>
            <div className="table-scroll">
              <table>
                <tbody>
                  <tr>
                    <th>File</th>
                    <td>{result.filename}</td>
                  </tr>
                  <tr>
                    <th>CRS</th>
                    <td>{result.crs}</td>
                  </tr>
                  <tr>
                    <th>Dimensi</th>
                    <td>
                      {number(result.width, 0)} × {number(result.height, 0)}{" "}
                      pixel
                    </td>
                  </tr>
                  <tr>
                    <th>Luas satu pixel</th>
                    <td>{number(result.pixel_area_m2, 5)} m²</td>
                  </tr>
                  <tr>
                    <th>Interpretasi</th>
                    <td>{result.input_interpretation}</td>
                  </tr>
                  <tr>
                    <th>Rentang nilai valid</th>
                    <td>
                      {number(result.input_min, 6)} –{" "}
                      {number(result.input_max, 6)}
                    </td>
                  </tr>
                  <tr>
                    <th>Rata-rata nilai pixel</th>
                    <td>{number(result.input_mean, 6)}</td>
                  </tr>
                  {result.agb_total_t != null && (
                    <tr>
                      <th>Total biomassa kering</th>
                      <td>{number(result.agb_total_t, 3)} ton</td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
            <h4>Asumsi perhitungan</h4>
            <ul>
              {(result.assumptions || []).map((item: string, index: number) => (
                <li key={index}>{item}</li>
              ))}
            </ul>
            <p style={{ fontSize: 12, color: "#69737d", marginBottom: 0 }}>
              Hasil ini merupakan ringkasan raster, belum menjadi hasil yang
              tervalidasi secara ilmiah atau otomatis masuk ke inventaris pohon
              dan baseline survei.
            </p>
          </section>
        </>
      )}
    </div>
  );
}
