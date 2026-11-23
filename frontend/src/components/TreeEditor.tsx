import { useState } from "react";
import type { Site, Tree, Survey } from "../types";
import { patch, post } from "../api";
import {
  PopActions,
  PopError,
  PopField,
  PopNote,
  PopupShell,
  ppInput,
} from "./popupUi";

const twoCols = {
  display: "grid",
  gridTemplateColumns: "1fr 1fr",
  gap: 8,
} as const;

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
    <PopupShell
      title={modalTitle}
      subtitle={tree ? `${tree.tag} · Revisi ${tree.revision}` : site.name}
      onClose={onClose}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
      >
        {geometry && (
          <PopNote>
            Batas tajuk diperbarui ({geometry.coordinates[0].length - 1} titik
            koordinat). Riwayat sebelumnya tetap tersimpan.
          </PopNote>
        )}

        <div style={twoCols}>
          <PopField label="Tag pohon *">
            <input
              style={ppInput}
              autoComplete="off"
              required
              value={tag}
              onChange={(e) => setTag(e.target.value)}
              placeholder="NY-0065"
              maxLength={100}
            />
          </PopField>
          <PopField label="Plot">
            <input
              style={ppInput}
              value={plot}
              onChange={(e) => setPlot(e.target.value)}
              placeholder="Plot A"
            />
          </PopField>
        </div>

        <PopField label="Spesies *">
          <input
            style={{ ...ppInput, fontStyle: "italic" }}
            required
            value={species}
            onChange={(e) => setSpecies(e.target.value)}
          />
        </PopField>

        <div style={twoCols}>
          <PopField label="Lintang *">
            <input
              style={ppInput}
              type="number"
              required
              step="any"
              min="-90"
              max="90"
              value={lat}
              onChange={(e) => setLat(e.target.value)}
            />
          </PopField>
          <PopField label="Bujur *">
            <input
              style={ppInput}
              type="number"
              required
              step="any"
              min="-180"
              max="180"
              value={lng}
              onChange={(e) => setLng(e.target.value)}
            />
          </PopField>
        </div>

        <div style={twoCols}>
          <PopField label="Sumber posisi">
            <select
              style={ppInput}
              value={source}
              onChange={(e) => setSource(e.target.value)}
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
          </PopField>
          <PopField label="Akurasi (m)">
            <input
              style={ppInput}
              type="number"
              min="0"
              step="any"
              value={accuracy}
              onChange={(e) => setAccuracy(e.target.value)}
              placeholder="Opsional"
            />
          </PopField>
        </div>

        <PopField label="Catatan lapangan (opsional)">
          <textarea
            style={ppInput}
            rows={2}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="Kondisi fisik batang, tajuk, atau tanda lokasi…"
          />
        </PopField>

        {tree && (
          <PopField label="Alasan perubahan *">
            <textarea
              style={ppInput}
              rows={2}
              required
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="Jelaskan dasar koreksi data atau koordinat…"
            />
          </PopField>
        )}

        <PopError message={error} />
        <PopActions
          onCancel={onClose}
          busy={busy}
          submitLabel={busy ? "Menyimpan…" : ctaLabel}
        />
      </form>
    </PopupShell>
  );
}
