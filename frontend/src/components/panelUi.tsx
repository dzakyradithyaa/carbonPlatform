import { useState } from "react";
import type { CSSProperties, ReactNode } from "react";
import { DARK_GREEN, DARK_GREEN_HOVER } from "./Navbar";

/**
 * Token desain panel kanan peta.
 * Kanvas abu muda, permukaan putih, semua warna solid (tanpa transparansi).
 */
export const P = {
  canvas: "#f5f5f7",
  surface: "#ffffff",
  subtle: "#fafafa",
  hairline: "#e5e5ea",
  track: "#e8e8ed",
  hover: "#ececf0",
  press: "#dedee3",
  text: "#1d1d1f",
  text2: "#6e6e73",
  danger: "#c0392b",
  dangerHover: "#a93226",
  dangerSoft: "#fbe9e7",
  accent: DARK_GREEN,
  accentHover: DARK_GREEN_HOVER,
} as const;

/** Kartu putih solid di atas kanvas abu. */
export const card: CSSProperties = {
  background: P.surface,
  border: `1px solid ${P.hairline}`,
  borderRadius: 12,
  overflow: "hidden",
};

export function useHover() {
  const [hover, setHover] = useState(false);
  return [
    hover,
    {
      onMouseEnter: () => setHover(true),
      onMouseLeave: () => setHover(false),
    },
  ] as const;
}

type BtnProps = {
  variant?: "primary" | "secondary" | "danger" | "quiet";
  size?: "sm" | "md";
  full?: boolean;
  disabled?: boolean;
  title?: string;
  type?: "button" | "submit";
  onClick?: () => void | Promise<void>;
  children: ReactNode;
};

export function Btn({
  variant = "secondary",
  size = "md",
  full,
  disabled,
  title,
  type = "button",
  onClick,
  children,
}: BtnProps) {
  const [hover, bind] = useHover();
  const look = {
    primary: {
      bg: P.accent,
      bgHover: P.accentHover,
      fg: "#ffffff",
      border: P.accent,
    },
    secondary: {
      bg: P.surface,
      bgHover: P.hover,
      fg: P.text,
      border: P.hairline,
    },
    danger: {
      bg: P.danger,
      bgHover: P.dangerHover,
      fg: "#ffffff",
      border: P.danger,
    },
    quiet: {
      bg: P.canvas,
      bgHover: P.hover,
      fg: P.accent,
      border: P.canvas,
    },
  }[variant];

  return (
    <button
      type={type}
      title={title}
      disabled={disabled}
      onClick={onClick}
      {...bind}
      style={{
        width: full ? "100%" : undefined,
        height: size === "sm" ? 28 : 36,
        padding: size === "sm" ? "0 12px" : "0 16px",
        flex: "none",
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "center",
        gap: 6,
        borderRadius: 8,
        border: `1px solid ${disabled ? "#e5e5ea" : look.border}`,
        background: disabled ? "#e5e5ea" : hover ? look.bgHover : look.bg,
        color: disabled ? "#8e8e93" : look.fg,
        fontFamily: "inherit",
        fontSize: size === "sm" ? 12.5 : 13.5,
        fontWeight: 600,
        whiteSpace: "nowrap",
        cursor: disabled ? "not-allowed" : "pointer",
        transition: "background-color 0.15s ease",
      }}
    >
      {children}
    </button>
  );
}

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
        width: 30,
        height: 30,
        marginRight: 6,
        flex: "none",
        display: "grid",
        placeItems: "center",
        border: 0,
        borderRadius: 8,
        background: hover ? P.press : "inherit",
        color: P.text2,
        cursor: "pointer",
        transition: "background-color 0.15s ease",
      }}
    >
      {children}
    </button>
  );
}

const tones = {
  neutral: { bg: "#ececf0", fg: "#515154" },
  green: { bg: "#e3f1e8", fg: "#1e5631" },
  amber: { bg: "#fbefd5", fg: "#7a5200" },
  red: { bg: "#fbe4e1", fg: "#a12a1f" },
  blue: { bg: "#e3ecfa", fg: "#1f4f9a" },
} as const;

export type Tone = keyof typeof tones;

/** Label status kecil: latar solid, tanpa titik berkedip. */
export function Pill({
  tone = "neutral",
  children,
}: {
  tone?: Tone;
  children: ReactNode;
}) {
  const c = tones[tone];
  return (
    <span
      style={{
        display: "inline-flex",
        alignItems: "center",
        height: 22,
        padding: "0 9px",
        borderRadius: 999,
        background: c.bg,
        color: c.fg,
        fontSize: 12,
        fontWeight: 600,
        whiteSpace: "nowrap",
      }}
    >
      {children}
    </span>
  );
}

/** Saklar bergaya iOS dengan warna solid. */
export function Switch({
  checked,
  onChange,
  label,
  disabled,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  label: string;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      style={{
        position: "relative",
        width: 38,
        height: 22,
        flex: "none",
        padding: 0,
        border: 0,
        borderRadius: 11,
        background: disabled ? "#e5e5ea" : checked ? P.accent : "#d1d1d6",
        cursor: disabled ? "not-allowed" : "pointer",
        transition: "background-color 0.18s ease",
      }}
    >
      <span
        style={{
          position: "absolute",
          top: 2,
          left: checked ? 18 : 2,
          width: 18,
          height: 18,
          borderRadius: "50%",
          background: "#ffffff",
          boxShadow: "0 1px 2px rgba(0, 0, 0, 0.25)",
          transition: "left 0.18s ease",
        }}
      />
    </button>
  );
}

/** Judul kelompok kecil di atas kartu. */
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
        minHeight: 28,
        padding: "6px 4px 0",
        fontSize: 12.5,
        fontWeight: 600,
        color: P.text2,
      }}
    >
      <span>{children}</span>
      {right != null && <span style={{ fontWeight: 500 }}>{right}</span>}
    </div>
  );
}

export type KV = { id: string; label: ReactNode; value: ReactNode };

/** Daftar label dan nilai dalam satu kartu putih. */
export function KeyValueList({ rows }: { rows: KV[] }) {
  return (
    <div style={card}>
      {rows.map((row, i) => (
        <div
          key={row.id}
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "baseline",
            gap: 16,
            padding: "10px 14px",
            borderTop: i ? `1px solid ${P.hairline}` : "none",
            fontSize: 13.5,
          }}
        >
          <span style={{ flex: "none", color: P.text2 }}>{row.label}</span>
          <span
            style={{
              minWidth: 0,
              color: P.text,
              textAlign: "right",
              overflowWrap: "anywhere",
              fontVariantNumeric: "tabular-nums",
            }}
          >
            {row.value}
          </span>
        </div>
      ))}
    </div>
  );
}

/** Teks bantuan singkat di bawah kartu. */
export function Hint({ children }: { children: ReactNode }) {
  return (
    <p
      style={{
        margin: "0 4px",
        fontSize: 12.5,
        lineHeight: 1.5,
        color: P.text2,
      }}
    >
      {children}
    </p>
  );
}

/** Kartu berisi satu paragraf, dipakai untuk keadaan kosong. */
export function InfoCard({ children }: { children: ReactNode }) {
  return (
    <div
      style={{
        ...card,
        padding: "14px 16px",
        fontSize: 13.5,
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
    <div style={{ ...card, padding: "20px 16px", textAlign: "center" }}>
      <div style={{ fontSize: 13.5, fontWeight: 600, color: P.text }}>
        {title}
      </div>
      {children && (
        <div
          style={{
            marginTop: 4,
            fontSize: 12.5,
            lineHeight: 1.5,
            color: P.text2,
          }}
        >
          {children}
        </div>
      )}
    </div>
  );
}
