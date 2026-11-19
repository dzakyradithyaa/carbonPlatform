import { useEffect, useState } from "react";
import type { CSSProperties } from "react";
import type { Site, Tree, Survey } from "../types";
import { patch, post } from "../api";
import { ErrorNote, Modal } from "./UI";

const DARK_GREEN = "#1e5631";
const DARK_GREEN_HOVER = "#164225";
const DARK_GREEN_TINT = "#f1f6f3";
const FONT_STACK = '"Ubuntu", "Segoe UI", system-ui, sans-serif';

function useIsCompact(breakpoint = 600) {
  const [compact, setCompact] = useState(() =>
    typeof window !== "undefined" ? window.innerWidth <= breakpoint : false
  );

  useEffect(() => {
    const mq = window.matchMedia(`(max-width: ${breakpoint}px)`);
    const update = () => setCompact(mq.matches);
    update();
    mq.addEventListener("change", update);
    return () => mq.removeEventListener("change", update);
  }, [breakpoint]);

  return compact;
}

const inputStyle: CSSProperties = {
  width: "100%",
  height: 36,
  padding: "0 11px",
  borderRadius: 7,
  border: "1px solid #d5dbe0",
  background: "#ffffff",
  color: "#191919",
  fontFamily: FONT_STACK,
  fontSize: 13,
  boxSizing: "border-box",
  outline: "none",
};

const textareaStyle: CSSProperties = {
  width: "100%",
  padding: "9px 11px",
  borderRadius: 7,
  border: "1px solid #d5dbe0",
  background: "#ffffff",
  color: "#191919",
  fontFamily: FONT_STACK,
  fontSize: 13,
  lineHeight: 1.45,
  boxSizing: "border-box",
  outline: "none",
  resize: "vertical",
};

const labelTitleStyle: CSSProperties = {
  display: "block",
  fontSize: 12,
  fontWeight: 600,
  color: "#2b333b",
  marginBottom: 5,
};

export default function TreeEditor({
  site,
  survey,
  tree,
  coordinates,
  geometry,
  onClose,
  onSaved,
}: {
  site: Site;
  survey?: Survey;
  tree?: Tree;
  coordinates?: [number, number];
  geometry?: any;
  onClose: () => void;
  onSaved: (tree: Tree) => void;
}) {
  const isMobile = useIsCompact(600);
  const [tag, setTag] = useState(tree?.tag || "");
  const [plot, setPlot] = useState(tree?.plot || "");
  const [species, setSpecies] = useState(
    tree?.species || "Calophyllum inophyllum"
  );
  const [lat, setLat] = useState(
    String(coordinates?.[1] ?? tree?.latitude ?? site.latitude)
  );
  const [lng, setLng] = useState(
    String(coordinates?.[0] ?? tree?.longitude ?? site.longitude)
  );
  const [source, setSource] = useState(tree?.location_source || "manual_map");
  const [accuracy, setAccuracy] = useState(
    String(tree?.position_accuracy_m ?? "")
  );
  const [notes, setNotes] = useState(tree?.notes || "");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [saveHover, setSaveHover] = useState(false);
  const [cancelHover, setCancelHover] = useState(false);

  async function save() {
    setBusy(true);
    setError("");
    try {
      const data = {
        tag,
        plot,
        species,
        latitude: Number(lat),
        longitude: Number(lng),
        location_source: source,
        position_accuracy_m: accuracy === "" ? null : Number(accuracy),
        notes,
        ...(geometry ? { crown_geojson: geometry } : {}),
        survey_id: survey?.id,
      };
      const saved = tree
        ? await patch<Tree>(`/trees/${tree.id}`, {
            ...data,
            revision: tree.revision,
            reason,
          })
        : await post<Tree>("/trees", { ...data, site_id: site.id });
      onSaved(saved);
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  const modalTitle = tree
    ? geometry
      ? "Koreksi batas tajuk"
      : "Edit catatan pohon"
    : "Tambah pohon baru";

  const ctaLabel = tree
    ? geometry
      ? "Simpan batas tajuk"
      : "Simpan perubahan"
    : "Simpan pohon";

  return (
    <Modal
      title={modalTitle}
      subtitle={tree ? `${tree.tag} · Revisi ${tree.revision}` : site.name}
      onClose={onClose}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
        style={{
          display: "flex",
          flexDirection: "column",
          gap: 13,
          fontFamily: FONT_STACK,
        }}
      >
        {geometry && (
          <div
            style={{
              padding: "9px 12px",
              borderRadius: 7,
              background: DARK_GREEN_TINT,
              border: "1px solid #cfe0d5",
              color: DARK_GREEN,
              fontSize: 12,
              fontWeight: 500,
            }}
          >
            Batas tajuk diperbarui ({geometry.coordinates[0].length - 1} titik
            koordinat). Riwayat sebelumnya tetap tersimpan.
          </div>
        )}

        {/* Baris 1: Tag & Plot */}
        <div
          style={{
            display: "grid",
            gridTemplateColumns: isMobile ? "1fr" : "1fr 1fr",
            gap: 10,
          }}
        >
          <div>
            <label style={labelTitleStyle}>Tag pohon *</label>
            <input
              autoComplete="off"
              required
              value={tag}
              onChange={(e) => setTag(e.target.value)}
              placeholder="NY-0065"
              maxLength={100}
              style={inputStyle}
            />
          </div>
          <div>
            <label style={labelTitleStyle}>Plot</label>
            <input
              value={plot}
              onChange={(e) => setPlot(e.target.value)}
              placeholder="Plot A"
              style={inputStyle}
            />
          </div>
        </div>

        {/* Baris 2: Spesies */}
        <div>
          <label style={labelTitleStyle}>Spesies *</label>
          <input
            required
            value={species}
            onChange={(e) => setSpecies(e.target.value)}
            style={{ ...inputStyle, fontStyle: "italic" }}
          />
        </div>

        {/* Baris 3: Lintang & Bujur */}
        <div
          style={{
            display: "grid",
            gridTemplateColumns: isMobile ? "1fr" : "1fr 1fr",
            gap: 10,
          }}
        >
          <div>
            <label style={labelTitleStyle}>Lintang (Latitude) *</label>
            <input
              type="number"
              required
              step="any"
              min="-90"
              max="90"
              value={lat}
              onChange={(e) => setLat(e.target.value)}
              style={inputStyle}
            />
          </div>
          <div>
            <label style={labelTitleStyle}>Bujur (Longitude) *</label>
            <input
              type="number"
              required
              step="any"
              min="-180"
              max="180"
              value={lng}
              onChange={(e) => setLng(e.target.value)}
              style={inputStyle}
            />
          </div>
        </div>

        {/* Baris 4: Sumber Posisi & Akurasi */}
        <div
          style={{
            display: "grid",
            gridTemplateColumns: isMobile ? "1fr" : "1fr 1fr",
            gap: 10,
          }}
        >
          <div>
            <label style={labelTitleStyle}>Sumber posisi</label>
            <select
              value={source}
              onChange={(e) => setSource(e.target.value)}
              style={inputStyle}
            >
              {[
                ["manual_map", "Penempatan pada peta"],
                ["gnss", "Pengukuran GNSS"],
                ["lidar", "Hasil LiDAR"],
                ["crown_centroid", "Pusat tajuk"],
                ["import", "Data impor"],
                ["synthetic", "Data sintetis"],
              ].map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label style={labelTitleStyle}>Akurasi posisi (m)</label>
            <input
              type="number"
              min="0"
              step="any"
              value={accuracy}
              onChange={(e) => setAccuracy(e.target.value)}
              placeholder="Opsional"
              style={inputStyle}
            />
          </div>
        </div>

        {/* Catatan */}
        <div>
          <label style={labelTitleStyle}>Catatan lapangan (opsional)</label>
          <textarea
            rows={2}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="Kondisi fisik batang, tajuk, atau tanda lokasi…"
            style={textareaStyle}
          />
        </div>

        {/* Alasan Perubahan (Wajib saat Edit) */}
        {tree && (
          <div style={{ paddingTop: 6, borderTop: "1px solid #eceff2" }}>
            <label style={labelTitleStyle}>Alasan perubahan *</label>
            <textarea
              rows={2}
              required
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="Jelaskan dasar koreksi data atau koordinat…"
              style={textareaStyle}
            />
          </div>
        )}

        <ErrorNote message={error} />

        {/* CTA To-The-Point */}
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "flex-end",
            gap: 8,
            paddingTop: 8,
            borderTop: "1px solid #eceff2",
          }}
        >
          <button
            type="button"
            onClick={onClose}
            onMouseEnter={() => setCancelHover(true)}
            onMouseLeave={() => setCancelHover(false)}
            style={{
              height: 36,
              padding: "0 14px",
              borderRadius: 7,
              border: "1px solid #d5dbe0",
              background: cancelHover ? "#f3f5f7" : "#ffffff",
              color: "#374151",
              fontFamily: "inherit",
              fontSize: 12.5,
              fontWeight: 600,
              cursor: "pointer",
            }}
          >
            Batal
          </button>

          <button
            type="submit"
            disabled={busy}
            onMouseEnter={() => setSaveHover(true)}
            onMouseLeave={() => setSaveHover(false)}
            style={{
              height: 36,
              padding: "0 16px",
              borderRadius: 7,
              border: `1px solid ${busy ? "#cbd2d9" : "#184728"}`,
              background: busy
                ? "#cbd2d9"
                : saveHover
                ? DARK_GREEN_HOVER
                : DARK_GREEN,
              color: "#ffffff",
              fontFamily: "inherit",
              fontSize: 12.5,
              fontWeight: 600,
              cursor: busy ? "not-allowed" : "pointer",
              transition: "background-color 0.15s ease",
            }}
          >
            {busy ? "Menyimpan…" : ctaLabel}
          </button>
        </div>
      </form>
    </Modal>
  );
}
