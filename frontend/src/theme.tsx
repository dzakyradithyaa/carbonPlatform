import { useEffect, useState } from "react";
import type { ButtonHTMLAttributes, CSSProperties } from "react";

/* Token: diambil dari login (netral slate, input 8px) dan sidebar (hijau monokrom, radius 4px). */
export const t = {
  font: '"Ubuntu", "Segoe UI", system-ui, sans-serif',
  mono: '"Ubuntu Mono", ui-monospace, Consolas, monospace',
  ink: "#252b31", // judul (login)
  text: "#343a34", // teks isi
  sub: "#424b53",
  muted: "#707982", // deskripsi (login)
  faint: "#929aa1",
  label: "#7b8479", // label grup sidebar
  line: "#e2e5e8", // border netral (login)
  lineInput: "#dce0e3",
  lineGreen: "#dce4d8", // border sidebar
  soft: "#f7f8f9",
  softHover: "#eef0f2",
  softGreen: "#f3f6f1",
  activeBg: "#e7eee3", // item sidebar aktif
  activeLine: "#dce7d7",
  accent: "#557b45", // aksen kiri sidebar aktif
  accentInk: "#263b29",
  accentIcon: "#42663a",
  dark: "#303840", // tombol utama login
  darkHover: "#454e57",
  white: "#fff",
  page: "#f6f7f3",
  r4: 4,
  r8: 8,
  shadow: "0 2px 8px #1720151a",
  ring: "0 0 0 3px #69737c17",
} as const;

export const row = (gap = 8, extra: CSSProperties = {}): CSSProperties => ({
  display: "flex",
  alignItems: "center",
  gap,
  ...extra,
});

export const label10: CSSProperties = {
  fontSize: 10,
  fontWeight: 700,
  letterSpacing: 0.95,
  textTransform: "uppercase",
  color: t.label,
};

export const panel: CSSProperties = {
  background: t.white,
  border: `1px solid ${t.line}`,
  borderRadius: t.r8,
};

export function useHover() {
  const [hover, set] = useState(false);
  return [
    hover,
    { onMouseEnter: () => set(true), onMouseLeave: () => set(false) },
  ] as const;
}

export function useWidth() {
  const [w, setW] = useState(() => window.innerWidth);
  useEffect(() => {
    const on = () => setW(window.innerWidth);
    window.addEventListener("resize", on);
    return () => window.removeEventListener("resize", on);
  }, []);
  return w;
}

type Kind = "primary" | "secondary" | "ghost" | "tool" | "link";
type BtnProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  kind?: Kind;
  active?: boolean;
  small?: boolean;
};

/* Satu komponen tombol untuk semua varian; hover/active dihitung di JS (tanpa CSS). */
export function Btn({
  kind = "secondary",
  active,
  small,
  style,
  disabled,
  children,
  ...rest
}: BtnProps) {
  const [hover, bind] = useHover();
  const on = hover && !disabled;
  const base: CSSProperties = {
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    gap: 7,
    fontFamily: "inherit",
    fontWeight: 500,
    whiteSpace: "nowrap",
    cursor: disabled ? "not-allowed" : "pointer",
    opacity: disabled ? 0.5 : 1,
    transition: "background-color 150ms, border-color 150ms, color 150ms",
  };
  const kinds: Record<Kind, CSSProperties> = {
    primary: {
      minHeight: small ? 34 : 40,
      padding: small ? "0 12px" : "0 16px",
      fontSize: small ? 12.5 : 13.5,
      borderRadius: t.r8,
      border: `1px solid ${t.dark}`,
      background: on ? t.darkHover : t.dark,
      color: t.white,
    },
    secondary: {
      minHeight: small ? 34 : 40,
      padding: small ? "0 12px" : "0 16px",
      fontSize: small ? 12.5 : 13,
      borderRadius: t.r8,
      border: `1px solid ${on ? "#cbd0d4" : t.lineInput}`,
      background: on ? t.softHover : t.soft,
      color: t.sub,
    },
    ghost: {
      minHeight: 32,
      padding: "0 10px",
      fontSize: 12.5,
      borderRadius: t.r4,
      border: `1px solid ${active ? t.activeLine : "transparent"}`,
      background: active || on ? t.activeBg : "transparent",
      color: active || on ? t.accentInk : t.sub,
    },
    tool: {
      width: 34,
      height: 34,
      padding: 0,
      border: 0,
      borderRadius: 0,
      background: active ? t.activeBg : on ? t.softGreen : "transparent",
      color: active || on ? t.accentIcon : "#737d71",
    },
    link: {
      padding: 0,
      border: 0,
      background: "none",
      fontSize: 12,
      color: on ? t.accentInk : t.accentIcon,
      textDecoration: on ? "underline" : "none",
    },
  };
  return (
    <button
      {...rest}
      {...bind}
      disabled={disabled}
      style={{ ...base, ...kinds[kind], ...style }}
    >
      {children}
    </button>
  );
}
