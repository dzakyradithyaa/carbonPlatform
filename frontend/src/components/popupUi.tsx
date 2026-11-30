import { useEffect } from "react";
import type { CSSProperties, ReactNode } from "react";
import { createPortal } from "react-dom";

/* Satu sumber gaya untuk semua popup: ukuran, padding, radius, font, warna. */

export const PP = {
  accent: "#1b5e3a",
  text: "#1f2937",
  text2: "#6b7280",
  border: "#d9dce1",
  surface: "#ffffff",
  soft: "#f3f4f6",
  danger: "#b42318",
  dangerBorder: "#e8b4ae",
};

export const ppInput: CSSProperties = {
  width: "100%",
  boxSizing: "border-box",
  padding: "6px 8px",
  border: `1px solid ${PP.border}`,
  borderRadius: 6,
  background: PP.surface,
  color: PP.text,
  fontFamily: "inherit",
  fontSize: 12,
  lineHeight: 1.4,
  outline: "none",
};

export function PopupShell({
  title,
  subtitle,
  onClose,
  children,
}: {
  title: string;
  subtitle?: string;
  onClose: () => void;
  children: ReactNode;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return createPortal(
    <div
      onMouseDown={(e) => e.target === e.currentTarget && onClose()}
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 2147483647,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        padding: 12,
        background: "rgba(0, 0, 0, 0.28)",
        WebkitBackdropFilter: "blur(6px)",
        backdropFilter: "blur(6px)",
      }}
    >
      <style>{`
        .pp-field input:focus, .pp-field select:focus, .pp-field textarea:focus {
          border-color: ${PP.accent}; box-shadow: 0 0 0 1px ${PP.accent};
        }
        .pp-field textarea { resize: vertical; }
        .pp-close { transition: color 180ms ease, background 180ms ease; }
        .pp-close:hover { color: ${PP.text}; background: #e5e7eb; }
        .pp-close span { display: inline-block; transition: transform 260ms cubic-bezier(.2,.75,.25,1); }
        .pp-close:hover span, .pp-close:focus-visible span { transform: rotate(180deg); }
        @media (prefers-reduced-motion: reduce) {
          .pp-close, .pp-close span { transition: none; }
        }
      `}</style>
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        style={{
          width: "min(340px, 100%)",
          maxHeight: "min(85vh, 560px)",
          display: "flex",
          flexDirection: "column",
          background: PP.surface,
          border: `1px solid ${PP.border}`,
          borderRadius: 10,
          boxShadow: "0 10px 30px rgba(0, 0, 0, 0.2)",
          fontSize: 12,
          color: PP.text,
          overflow: "hidden",
        }}
      >
        <div
          style={{
            display: "flex",
            alignItems: "flex-start",
            justifyContent: "space-between",
            gap: 8,
            padding: "10px 12px",
            background: PP.soft,
            borderBottom: `1px solid ${PP.border}`,
            flex: "none",
          }}
        >
          <div style={{ minWidth: 0 }}>
            <h3 style={{ margin: 0, fontSize: 14, fontWeight: 600 }}>
              {title}
            </h3>
            {subtitle && (
              <p style={{ margin: "2px 0 0", fontSize: 11, color: PP.text2 }}>
                {subtitle}
              </p>
            )}
          </div>
          <button
            type="button"
            aria-label="Tutup"
            className="pp-close"
            onClick={onClose}
            style={{
              width: 24,
              height: 24,
              flex: "none",
              display: "grid",
              placeItems: "center",
              border: 0,
              borderRadius: 5,
              background: "transparent",
              color: PP.text2,
              fontSize: 17,
              lineHeight: 1,
              cursor: "pointer",
              padding: 0,
            }}
          >
            <span>×</span>
          </button>
        </div>
        <div style={{ padding: 12, overflowY: "auto", background: PP.surface }}>
          {children}
        </div>
      </div>
    </div>,
    document.body
  );
}

export function PopField({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: ReactNode;
}) {
  return (
    <label className="pp-field" style={{ display: "block", marginBottom: 10 }}>
      <span
        style={{
          display: "block",
          marginBottom: 4,
          fontSize: 12,
          fontWeight: 600,
          color: PP.text,
        }}
      >
        {label}
      </span>
      {children}
      {hint && (
        <span
          style={{
            display: "block",
            marginTop: 3,
            fontSize: 11,
            color: PP.text2,
          }}
        >
          {hint}
        </span>
      )}
    </label>
  );
}

export function PopError({ message }: { message: string }) {
  if (!message) return null;
  return (
    <div
      role="alert"
      style={{
        marginBottom: 10,
        padding: "6px 8px",
        border: `1px solid ${PP.dangerBorder}`,
        borderRadius: 6,
        background: PP.surface,
        color: PP.danger,
        fontSize: 11.5,
        lineHeight: 1.45,
      }}
    >
      {message}
    </div>
  );
}

export function PopNote({ children }: { children: ReactNode }) {
  return (
    <div
      style={{
        marginBottom: 10,
        padding: "6px 8px",
        border: `1px solid ${PP.border}`,
        borderRadius: 6,
        background: PP.soft,
        color: PP.text,
        fontSize: 11.5,
        lineHeight: 1.45,
      }}
    >
      {children}
    </div>
  );
}

export function PopActions({
  onCancel,
  busy,
  submitLabel,
}: {
  onCancel: () => void;
  busy: boolean;
  submitLabel: string;
}) {
  const base: CSSProperties = {
    height: 28,
    padding: "0 12px",
    borderRadius: 6,
    fontFamily: "inherit",
    fontSize: 12,
    fontWeight: 600,
    cursor: "pointer",
  };
  return (
    <div style={{ display: "flex", justifyContent: "flex-end", gap: 6 }}>
      <button
        type="button"
        onClick={onCancel}
        style={{
          ...base,
          border: `1px solid ${PP.border}`,
          background: PP.soft,
          color: PP.text,
        }}
      >
        Batal
      </button>
      <button
        type="submit"
        disabled={busy}
        style={{
          ...base,
          border: `1px solid ${PP.accent}`,
          background: PP.accent,
          color: "#ffffff",
          cursor: busy ? "default" : "pointer",
          opacity: busy ? 0.7 : 1,
        }}
      >
        {submitLabel}
      </button>
    </div>
  );
}
