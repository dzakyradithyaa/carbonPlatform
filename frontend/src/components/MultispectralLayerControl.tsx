import { useEffect, useState } from "react";
import { Layers, Eye, EyeOff, Crosshair } from "lucide-react";
import { api } from "../api";
import { t } from "../theme";
import { DARK_GREEN, DARK_GREEN_TINT } from "./Navbar";

export type MultispectralLayerMeta = {
  available: boolean;
  name?: string;
  composite?: string;
  crs?: string;
  bounds?: [number, number, number, number]; // [minLon, minLat, maxLon, maxLat]
  tile_url?: string;
};

export default function MultispectralLayerControl({
  surveyId,
  refreshKey = 0,
  onLayerChange,
  onFlyToBounds,
}: {
  surveyId?: string;
  refreshKey?: number;
  onLayerChange: (
    layer: MultispectralLayerMeta | null,
    options: { visible: boolean; opacity: number }
  ) => void;
  onFlyToBounds: (bounds: [number, number, number, number]) => void;
}) {
  const [layer, setLayer] = useState<MultispectralLayerMeta | null>(null);
  const [visible, setVisible] = useState(true);
  const [opacity, setOpacity] = useState(0.9);
  const [flyHover, setFlyHover] = useState(false);

  useEffect(() => {
    let cancelled = false;
    if (!surveyId) {
      setLayer(null);
      onLayerChange(null, { visible: false, opacity });
      return;
    }

    api<MultispectralLayerMeta>(`/surveys/${surveyId}/multispectral`)
      .then((res) => {
        if (cancelled) return;
        if (res?.available && res.tile_url) {
          setLayer(res);
          setVisible(true);
          onLayerChange(res, { visible: true, opacity });
          // Otomatis arahkan kamera peta ke lokasi .tiff jika baru di-upload
          if (refreshKey > 0 && res.bounds) {
            onFlyToBounds(res.bounds);
          }
        } else {
          setLayer(null);
          onLayerChange(null, { visible: false, opacity });
        }
      })
      .catch(() => {
        if (!cancelled) {
          setLayer(null);
          onLayerChange(null, { visible: false, opacity });
        }
      });

    return () => {
      cancelled = true;
    };
  }, [surveyId, refreshKey]);

  useEffect(() => {
    onLayerChange(layer, { visible, opacity });
  }, [visible, opacity]);

  if (!layer?.available || !layer.tile_url) return null;

  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        gap: 8,
        width: 240,
        padding: "10px 12px",
        background: "#ffffff",
        borderRadius: 9,
        borderWidth: 1,
        borderStyle: "solid",
        borderColor: "#dfe3e7",
        boxShadow: "0 6px 18px rgba(25, 25, 25, 0.12)",
        fontFamily: t.font,
      }}
    >
      {/* Baris Judul & Toggle Mata */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 8,
        }}
      >
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 6,
            minWidth: 0,
          }}
        >
          <Layers size={14} style={{ color: DARK_GREEN, flex: "none" }} />
          <div style={{ minWidth: 0 }}>
            <div
              title={layer.name}
              style={{
                fontSize: 12,
                fontWeight: 700,
                color: "#191919",
                whiteSpace: "nowrap",
                overflow: "hidden",
                textOverflow: "ellipsis",
              }}
            >
              {layer.name || "Layer GeoTIFF"}
            </div>
            <div style={{ fontSize: 10.5, color: "#68717a" }}>
              {(layer.composite || "rgb").toUpperCase()} · {layer.crs}
            </div>
          </div>
        </div>

        <button
          type="button"
          onClick={() => setVisible((v) => !v)}
          title={visible ? "Sembunyikan layer" : "Tampilkan layer"}
          style={{
            width: 26,
            height: 26,
            flex: "none",
            display: "grid",
            placeItems: "center",
            borderRadius: 6,
            borderWidth: 1,
            borderStyle: "solid",
            borderColor: visible ? "#cce3d4" : "#dce0e3",
            background: visible ? DARK_GREEN_TINT : "#f7f8f9",
            color: visible ? DARK_GREEN : "#68717a",
            cursor: "pointer",
          }}
        >
          {visible ? <Eye size={14} /> : <EyeOff size={14} />}
        </button>
      </div>

      {/* Slider Opasitas */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: 8,
          fontSize: 11,
          color: "#68717a",
        }}
      >
        <span>Opasitas</span>
        <input
          type="range"
          min={0.1}
          max={1}
          step={0.05}
          value={opacity}
          disabled={!visible}
          onChange={(e) => setOpacity(Number(e.target.value))}
          style={{ flex: 1, accentColor: DARK_GREEN, cursor: "pointer" }}
        />
        <span style={{ width: 30, textAlign: "right", fontWeight: 600 }}>
          {Math.round(opacity * 100)}%
        </span>
      </div>

      {/* Tombol Arahkan / Zoom ke Layer .tiff */}
      {layer.bounds && (
        <button
          type="button"
          onClick={() => layer.bounds && onFlyToBounds(layer.bounds)}
          onMouseEnter={() => setFlyHover(true)}
          onMouseLeave={() => setFlyHover(false)}
          style={{
            height: 28,
            display: "inline-flex",
            alignItems: "center",
            justifyContent: "center",
            gap: 6,
            borderRadius: 6,
            borderWidth: 1,
            borderStyle: "solid",
            borderColor: "#cce3d4",
            background: flyHover ? "#e3f1e8" : DARK_GREEN_TINT,
            color: DARK_GREEN,
            fontFamily: "inherit",
            fontSize: 11.5,
            fontWeight: 600,
            cursor: "pointer",
          }}
        >
          <Crosshair size={13} />
          <span>Arahkan ke Layer</span>
        </button>
      )}
    </div>
  );
}
