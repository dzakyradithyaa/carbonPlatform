import { useEffect, useRef, useState } from "react";
import type { CSSProperties } from "react";
import { ChevronLeft, ChevronRight, BarChart3 } from "lucide-react";

const CARBON_BLACK = "#191919";
const LIGHT_GRAY = "#f3f4f6";
const BORDER_GRAY = "#dfe3e7";
const ACCENT_GREEN = "#1e5631";
const FONT_STACK = '"Ubuntu", "Segoe UI", system-ui, sans-serif';

type MapStatsDrawerProps = {
  treesCount: number;
  approvedCount: number;
  totalForApproval?: number;
  reviewedCount: number;
  scanCount: number;
  /** Ambang lebar kontainer (px) sebelum panel otomatis melipat ke kanan */
  collapseThreshold?: number;
  style?: CSSProperties;
};

export function MapStatsDrawer({
  treesCount,
  approvedCount,
  totalForApproval,
  reviewedCount,
  scanCount,
  collapseThreshold = 460,
  style,
}: MapStatsDrawerProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const [minimized, setMinimized] = useState(false);
  const [toggleHover, setToggleHover] = useState(false);

  // Auto-minimize ke kanan ketika ruang kontainer terlalu sempit
  useEffect(() => {
    const el = hostRef.current?.parentElement || hostRef.current;
    if (!el) return;

    const checkWidth = () => {
      if (el.clientWidth > 0 && el.clientWidth < collapseThreshold) {
        setMinimized(true);
      }
    };

    checkWidth();
    const observer = new ResizeObserver(checkWidth);
    observer.observe(el);
    return () => observer.disconnect();
  }, [collapseThreshold]);

  const totalDenominator = totalForApproval ?? treesCount;

  const statItems = [
    {
      value: `${treesCount}`,
      sub: "",
      label: "pohon",
      highlight: true,
    },
    {
      value: `${approvedCount}`,
      sub: `/ ${totalDenominator}`,
      label: "disetujui",
      highlight: false,
    },
    {
      value: `${reviewedCount}`,
      sub: "",
      label: "ditinjau",
      highlight: false,
    },
    {
      value: `${scanCount}`,
      sub: "",
      label: "scan",
      highlight: false,
    },
  ];

  return (
    <div
      ref={hostRef}
      style={{
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "flex-end",
        marginLeft: "auto",
        maxWidth: "100%",
        fontFamily: FONT_STACK,
        ...style,
      }}
    >
      <div
        role="region"
        aria-label="Ringkasan statistik survei"
        style={{
          display: "inline-flex",
          alignItems: "center",
          background: "rgba(255, 255, 255, 0.96)",
          backdropFilter: "blur(6px)",
          border: `1px solid ${BORDER_GRAY}`,
          borderRight: minimized ? 0 : `1px solid ${BORDER_GRAY}`,
          borderRadius: minimized ? "8px 0 0 8px" : 8,
          boxShadow: "0 3px 12px rgba(25, 25, 25, 0.08)",
          overflow: "hidden",
          transition: "all 0.22s cubic-bezier(0.22, 1, 0.36, 1)",
        }}
      >
        {/* Tombol Panah Kiri (saat tertutup) / Panah Kanan (saat terbuka) */}
        <button
          type="button"
          onClick={() => setMinimized((prev) => !prev)}
          onMouseEnter={() => setToggleHover(true)}
          onMouseLeave={() => setToggleHover(false)}
          title={minimized ? "Tampilkan statistik" : "Sembunyikan ke kanan"}
          aria-label={
            minimized ? "Tampilkan statistik" : "Sembunyikan statistik ke kanan"
          }
          aria-expanded={!minimized}
          style={{
            height: 36,
            padding: minimized ? "0 10px 0 8px" : "0 7px",
            display: "inline-flex",
            alignItems: "center",
            justifyContent: "center",
            gap: 5,
            border: 0,
            borderRight: minimized ? "none" : "1px solid #eceff2",
            background: minimized
              ? toggleHover
                ? "#262626"
                : CARBON_BLACK
              : toggleHover
              ? LIGHT_GRAY
              : "transparent",
            color: minimized ? "#ffffff" : CARBON_BLACK,
            cursor: "pointer",
            flex: "none",
            transition: "background-color 0.15s ease, color 0.15s ease",
          }}
        >
          {minimized ? (
            <>
              <ChevronLeft size={15} strokeWidth={2.2} />
              <BarChart3 size={14} style={{ color: "#86efac" }} />
            </>
          ) : (
            <ChevronRight size={15} strokeWidth={2} />
          )}
        </button>

        {/* Konten Statistik Satu Baris (Anti-Wrap) */}
        <div
          style={{
            display: "inline-flex",
            alignItems: "center",
            maxWidth: minimized ? 0 : 520,
            opacity: minimized ? 0 : 1,
            overflow: "hidden",
            whiteSpace: "nowrap",
            pointerEvents: minimized ? "none" : "auto",
            transition:
              "max-width 0.24s cubic-bezier(0.22, 1, 0.36, 1), opacity 0.16s ease",
          }}
        >
          {statItems.map((item, idx) => (
            <div
              key={item.label}
              style={{
                display: "inline-flex",
                alignItems: "baseline",
                gap: 4,
                padding: "0 11px",
                height: 36,
                borderLeft: idx > 0 ? "1px solid #eceff2" : "none",
                whiteSpace: "nowrap",
                flex: "none",
              }}
            >
              <strong
                style={{
                  fontSize: 13,
                  fontWeight: 700,
                  color: item.highlight ? ACCENT_GREEN : CARBON_BLACK,
                  lineHeight: "36px",
                }}
              >
                {item.value}
              </strong>
              {item.sub && (
                <span
                  style={{
                    fontSize: 11.5,
                    fontWeight: 600,
                    color: "#6b747d",
                  }}
                >
                  {item.sub}
                </span>
              )}
              <span
                style={{
                  fontSize: 11.5,
                  fontWeight: 500,
                  color: "#525b64",
                }}
              >
                {item.label}
              </span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
