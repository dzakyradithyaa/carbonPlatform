import { useState } from "react";
import type { CSSProperties, ReactNode } from "react";

/**
 * Token dan komponen dasar untuk MapRightPanel dan TreePanel.
 *
 * Mengikuti toolbar TreeMap: radius 7 untuk panel, 6 untuk kartu, 5 untuk kontrol,
 * tinggi kontrol 24-32 px, pemisah tipis, font Ubuntu. Warna hijau-abu muda dan putih
 * (tanpa hitam, tanpa transparansi). Nama ekspor sengaja sama dengan panelUi
 * supaya halaman lain yang masih memakai panelUi tidak terpengaruh.
 */

export const FONT_STACK = '"Ubuntu", "Segoe UI", system-ui, sans-serif';

export const RADIUS = { panel: 7, card: 6, control: 5 } as const;

export const P = {
  surface: "#ffffff",
  canvas: "#f5f7f5", // dasar panel: abu kehijauan sangat muda
  subtle: "#f1f5f2",
  hover: "#eaf0eb",
  press: "#dfe8e1",
  track: "#e7ede8",
  hairline: "#e4e9e5",
  border: "#dfe3e7", // sama dengan BORDER_GRAY di TreeMap
  text: "#243029",
  text2: "#5d6a62",
  accent: "#1e5631", // sama dengan ACCENT_GREEN di TreeMap
  accentHover: "#164225",
  accentMark: "#2d7a47",
  accentSoft: "#e2eee5",
  danger: "#a95750",
  dangerHover: "#93453f",
  dangerSoft: "#f5e0de",
};

export const card: CSSProperties = {
  background: P.surface,
  border: `1px solid ${P.hairline}`,
  borderRadius: RADIUS.card,
  overflow: "hidden",
};

export function useHover(): [
  boolean,
  { onMouseEnter: () => void; onMouseLeave: () => void }
] {
  const [hover, setHover] = useState(false);
  return [
    hover,
    {
      onMouseEnter: () => setHover(true),
      onMouseLeave: () => setHover(false),
    },
  ];
}

/* ---------- Pill ---------- */

export type Tone = "neutral" | "green" | "blue" | "amber" | "red";

const TONES: Record<Tone, { bg: string; fg: string }> = {
  neutral: { bg: "#edf1ee", fg: "#4f5b53" },
  green: { bg: "#dcebe0", fg: "#1e5631" },
  blue: { bg: "#e1ecf3", fg: "#2c5a78" },
  amber: { bg: "#f7ebd3", fg: "#85561a" },
  red: { bg: "#f5e0de", fg: "#9a3d36" },
};

export function Pill({
  tone = "neutral",
  children,
}: {
  tone?: Tone;
  children: ReactNode;
}) {
  const c = TONES[tone];
  return (
    <span
      style={{
        display: "inline-flex",
        alignItems: "center",
        height: 17,
        padding: "0 6px",
        borderRadius: 4,
        background: c.bg,
        color: c.fg,
        fontSize: 10.5,
        fontWeight: 600,
        lineHeight: 1,
        whiteSpace: "nowrap",
        fontVariantNumeric: "tabular-nums",
      }}
    >
      {children}
    </span>
  );
}

/* ---------- Tombol ---------- */

type Variant = "primary" | "secondary" | "quiet" | "danger";

const BTN: Record<
  Variant,
  { bg: string; bgHover: string; fg: string; border: string }
> = {
  primary: {
    bg: P.accent,
    bgHover: P.accentHover,
    fg: "#ffffff",
    border: "transparent",
  },
  secondary: {
    bg: P.surface,
    bgHover: P.hover,
    fg: P.text,
    border: P.border,
  },
  quiet: {
    bg: "transparent",
    bgHover: P.hover,
    fg: P.accent,
    border: "transparent",
  },
  danger: {
    bg: P.danger,
    bgHover: P.dangerHover,
    fg: "#ffffff",
    border: "transparent",
  },
};

export function Btn({
  variant = "secondary",
  size = "md",
  full = false,
  disabled = false,
  title,
  type = "button",
  onClick,
  children,
}: {
  variant?: Variant;
  size?: "sm" | "md";
  full?: boolean;
  disabled?: boolean;
  title?: string;
  type?: "button" | "submit";
  onClick?: () => void | Promise<void>;
  children: ReactNode;
}) {
  const [hover, bind] = useHover();
  const c = BTN[variant];
  const small = size === "sm";
  return (
    <button
      type={type}
      title={title}
      disabled={disabled}
      onClick={onClick}
      {...bind}
      style={{
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "center",
        gap: 6,
        width: full ? "100%" : undefined,
        height: small ? 24 : 28,
        padding: small ? "0 9px" : "0 12px",
        border: `1px solid ${c.border}`,
        borderRadius: RADIUS.control,
        background: hover && !disabled ? c.bgHover : c.bg,
        color: c.fg,
        fontFamily: "inherit",
        fontSize: small ? 11 : 11.5,
        fontWeight: 600,
        whiteSpace: "nowrap",
        opacity: disabled ? 0.5 : 1,
        cursor: disabled ? "not-allowed" : "pointer",
        transition: "background-color 0.15s ease",
      }}
    >
      {children}
    </button>
  );
}

/** Tombol ikon 26 px, ukuran sama dengan InlineToolButton di TreeMap. */
export function IconButton({
  title,
  onClick,
  children,
}: {
  title: string;
  onClick: () => void;
  children: ReactNode;
}) {
  const [hover, bind] = useHover();
  return (
    <button
      type="button"
      title={title}
      aria-label={title}
      onClick={onClick}
      {...bind}
      style={{
        width: 26,
        height: 26,
        flex: "none",
        display: "grid",
        placeItems: "center",
        padding: 0,
        border: 0,
        borderRadius: RADIUS.control,
        background: hover ? P.hover : "transparent",
        color: hover ? P.text : P.text2,
        cursor: "pointer",
        transition: "background-color 0.15s ease, color 0.15s ease",
      }}
    >
      {children}
    </button>
  );
}

export function Switch({
  checked,
  onChange,
  label,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  label: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      title={label}
      onClick={() => onChange(!checked)}
      style={{
        position: "relative",
        width: 30,
        height: 18,
        flex: "none",
        padding: 0,
        border: 0,
        borderRadius: 9,
        background: checked ? P.accentMark : "#c9d2cb",
        cursor: "pointer",
        transition: "background-color 0.15s ease",
      }}
    >
      <span
        aria-hidden="true"
        style={{
          position: "absolute",
          top: 2,
          left: checked ? 14 : 2,
          width: 14,
          height: 14,
          borderRadius: "50%",
          background: "#ffffff",
          boxShadow: "0 1px 2px rgba(0, 0, 0, 0.2)",
          transition: "left 0.15s ease",
        }}
      />
    </button>
  );
}

/* ---------- Teks dan daftar ---------- */

export function GroupLabel({
  children,
  right,
}: {
  children: ReactNode;
  right?: ReactNode;
}) {
  return (
    <div
      style={{
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        gap: 8,
        minHeight: 24,
        marginTop: 4,
        padding: "0 2px",
      }}
    >
      <span style={{ fontSize: 11.5, fontWeight: 600, color: P.text2 }}>
        {children}
      </span>
      {right != null && (
        <span style={{ fontSize: 11, fontWeight: 500, color: P.text2 }}>
          {right}
        </span>
      )}
    </div>
  );
}

export type KV = { id: string; label: ReactNode; value: ReactNode };

export function KeyValueList({ rows }: { rows: KV[] }) {
  return (
    <div style={card}>
      {rows.map((r, i) => (
        <div
          key={r.id}
          style={{
            display: "flex",
            alignItems: "baseline",
            justifyContent: "space-between",
            gap: 12,
            minHeight: 28,
            padding: "6px 10px",
            borderTop: i ? `1px solid ${P.hairline}` : "none",
            fontSize: 11.5,
          }}
        >
          <span style={{ flex: "none", color: P.text2 }}>{r.label}</span>
          <span
            style={{
              minWidth: 0,
              color: P.text,
              fontWeight: 500,
              textAlign: "right",
              overflowWrap: "anywhere",
              fontVariantNumeric: "tabular-nums",
            }}
          >
            {r.value}
          </span>
        </div>
      ))}
    </div>
  );
}

export function InfoCard({ children }: { children: ReactNode }) {
  return (
    <div
      style={{
        ...card,
        padding: "9px 10px",
        fontSize: 11.5,
        lineHeight: 1.5,
        color: P.text2,
      }}
    >
      {children}
    </div>
  );
}

export function EmptyNote({
  title,
  children,
}: {
  title: string;
  children?: ReactNode;
}) {
  return (
    <div style={{ ...card, padding: "9px 10px" }}>
      <div style={{ fontSize: 12, fontWeight: 600, color: P.text }}>
        {title}
      </div>
      {children && (
        <div
          style={{
            marginTop: 2,
            fontSize: 11.5,
            lineHeight: 1.45,
            color: P.text2,
          }}
        >
          {children}
        </div>
      )}
    </div>
  );
}

export function Hint({ children }: { children: ReactNode }) {
  return (
    <p
      style={{
        margin: 0,
        padding: "0 2px",
        fontSize: 11,
        lineHeight: 1.5,
        color: P.text2,
      }}
    >
      {children}
    </p>
  );
}
