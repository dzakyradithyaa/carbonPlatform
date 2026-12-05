import { useState, useEffect } from "react";
import type { CSSProperties, ReactNode } from "react";
import type { LucideIcon } from "lucide-react";
import {
  Map,
  ScanLine,
  CalendarDays,
  ClipboardList,
  ChartNoAxesCombined,
  FileText,
  ClipboardCheck,
  ShieldCheck,
  LogOut,
  Menu,
  MapPin,
  ChevronDown,
  RefreshCw,
  X,
  PanelLeftClose,
  PanelLeftOpen,
  TrendingUp,
} from "lucide-react";
import type { Site, Survey, User } from "../types";
import { roleLabels } from "../types";

type Item = readonly [string, string, LucideIcon];
type NavGroup = { title: string; items: Item[] };

const navGroups: NavGroup[] = [
  {
    title: "Pemetaan & 3D",
    items: [
      ["map", "Peta pohon", Map],
      ["lidar", "LiDAR 3D", ScanLine],
    ],
  },
  {
    title: "Survei & Lapangan",
    items: [
      ["data", "Survei & data", CalendarDays],
      ["fieldwork", "Protokol lapangan", ClipboardList],
    ],
  },
  {
    title: "Analisis & Tinjauan",
    items: [
      ["carbon", "Analisis karbon", ChartNoAxesCombined],
      ["forecast", "Prakiraan pohon", TrendingUp],
      ["reports", "Laporan", FileText],
      ["review", "Tinjauan peta", ClipboardCheck],
    ],
  },
];

const adminGroup: NavGroup = {
  title: "Administrasi",
  items: [["settings", "Kawasan & tim", ShieldCheck]],
};

export const DARK_GREEN = "#1e5631";
export const DARK_GREEN_HOVER = "#164225";
export const DARK_GREEN_SOFT = "#e8f3ec";
export const DARK_GREEN_TINT = "#f1f6f3";

const SIDEBAR_ACTIVE_BG = "#eaedf0";
const SIDEBAR_HOVER_BG = "#f4f5f7";
const FONT_STACK = '"Ubuntu", "Segoe UI", system-ui, sans-serif';

export function useIsCompact(breakpoint = 900) {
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

type SidebarProps = {
  page: string;
  user: User;
  isAdmin: boolean;
  sidebarOpen: boolean;
  mobileNav: boolean;
  onNavigate: (page: string) => void;
  onToggleSidebar: () => void;
  onMobileNav: (open: boolean) => void;
  onLogout: () => void;
};

export function Sidebar(p: SidebarProps) {
  const isMobile = useIsCompact(900);
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [closeHovered, setCloseHovered] = useState(false);
  const [logoutHovered, setLogoutHovered] = useState(false);

  const initials = p.user.name
    .split(" ")
    .slice(0, 2)
    .map((s) => s[0])
    .join("");

  const groupsAll = p.isAdmin ? [...navGroups, adminGroup] : navGroups;

  const asideStyle: CSSProperties = isMobile
    ? {
        position: "fixed",
        top: 0,
        bottom: 0,
        left: 0,
        width: 268,
        height: "100%",
        background: "#ffffff",
        borderRight: "1px solid #e2e6ea",
        display: "flex",
        flexDirection: "column",
        fontFamily: FONT_STACK,
        zIndex: 55,
        boxSizing: "border-box",
        transform: p.mobileNav ? "translateX(0)" : "translateX(-100%)",
        transition: "transform 0.22s ease",
        boxShadow: p.mobileNav ? "0 12px 32px rgba(0, 0, 0, 0.24)" : "none",
      }
    : {
        position: "relative",
        width: p.sidebarOpen ? 248 : 0,
        flex: p.sidebarOpen ? "0 0 248px" : "0 0 0px",
        height: "100%",
        background: "#ffffff",
        borderRight: p.sidebarOpen ? "1px solid #e2e6ea" : "none",
        display: "flex",
        flexDirection: "column",
        fontFamily: FONT_STACK,
        zIndex: 45,
        boxSizing: "border-box",
        overflow: "hidden",
        transition: "width 0.2s ease, flex-basis 0.2s ease",
      };

  return (
    <>
      {isMobile && p.mobileNav && (
        <div
          onClick={() => p.onMobileNav(false)}
          style={{
            position: "fixed",
            inset: 0,
            background: "rgba(0, 0, 0, 0.45)",
            zIndex: 50,
          }}
        />
      )}

      <aside
        style={asideStyle}
        aria-label="Sidebar navigasi"
        aria-hidden={!isMobile && !p.sidebarOpen}
      >
        <div
          style={{
            width: isMobile ? 268 : 248,
            height: "100%",
            display: "flex",
            flexDirection: "column",
          }}
        >
          {/* Header Sidebar Minimalis Tanpa Logo Atas */}
          <div
            style={{
              height: 44,
              flex: "none",
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              padding: "0 10px 0 16px",
              borderBottom: "1px solid #eceff2",
            }}
          >
            <span
              style={{
                fontSize: 10.5,
                fontWeight: 700,
                letterSpacing: "0.08em",
                textTransform: "uppercase",
                color: "#8c96a0",
              }}
            >
              Menu Navigasi
            </span>

            <button
              type="button"
              title="Tutup sidebar"
              aria-label="Tutup sidebar"
              onClick={() =>
                isMobile ? p.onMobileNav(false) : p.onToggleSidebar()
              }
              onMouseEnter={() => setCloseHovered(true)}
              onMouseLeave={() => setCloseHovered(false)}
              style={{
                width: 28,
                height: 28,
                border: 0,
                borderRadius: 6,
                background: closeHovered ? SIDEBAR_HOVER_BG : "transparent",
                color: closeHovered ? DARK_GREEN : "#6b747d",
                display: "grid",
                placeItems: "center",
                cursor: "pointer",
                transition: "background-color 0.15s ease, color 0.15s ease",
              }}
            >
              {isMobile ? <X size={16} /> : <PanelLeftClose size={16} />}
            </button>
          </div>

          {/* Menu Navigasi (Hover & Active Abu Muda) */}
          <nav
            aria-label="Navigasi utama"
            style={{
              flex: 1,
              overflowY: "auto",
              padding: "10px 10px 12px",
              display: "flex",
              flexDirection: "column",
              gap: 6,
            }}
          >
            {groupsAll.map((group, idx) => (
              <div
                key={group.title}
                style={{
                  display: "flex",
                  flexDirection: "column",
                  gap: 2,
                  paddingTop: idx > 0 ? 8 : 0,
                  borderTop: idx > 0 ? "1px solid #f0f2f4" : "none",
                }}
              >
                <div
                  style={{
                    fontSize: 10,
                    fontWeight: 700,
                    letterSpacing: "0.06em",
                    textTransform: "uppercase",
                    color: "#8c96a0",
                    padding: "4px 10px",
                  }}
                >
                  {group.title}
                </div>
                {group.items.map(([id, label, Icon]) => {
                  const isActive = p.page === id;
                  const isHovered = hoveredId === id;
                  return (
                    <button
                      key={id}
                      type="button"
                      onClick={() => p.onNavigate(id)}
                      onMouseEnter={() => setHoveredId(id)}
                      onMouseLeave={() => setHoveredId(null)}
                      title={label}
                      aria-current={isActive ? "page" : undefined}
                      style={{
                        width: "100%",
                        height: 34,
                        display: "flex",
                        alignItems: "center",
                        gap: 10,
                        padding: "0 10px",
                        border: 0,
                        borderRadius: 6,
                        background: isActive
                          ? SIDEBAR_ACTIVE_BG
                          : isHovered
                          ? SIDEBAR_HOVER_BG
                          : "transparent",
                        color: isActive
                          ? "#191919"
                          : isHovered
                          ? DARK_GREEN
                          : "#4b5563",
                        fontFamily: "inherit",
                        fontSize: 12.5,
                        fontWeight: isActive ? 600 : 400,
                        textAlign: "left",
                        cursor: "pointer",
                        transition:
                          "background-color 0.15s ease, color 0.15s ease",
                      }}
                    >
                      <Icon
                        size={16}
                        strokeWidth={isActive ? 2.1 : 1.8}
                        style={{
                          flex: "none",
                          color: isActive
                            ? "#191919"
                            : isHovered
                            ? DARK_GREEN
                            : "#6b7280",
                          transition: "color 0.15s ease",
                        }}
                      />
                      <span
                        style={{
                          overflow: "hidden",
                          textOverflow: "ellipsis",
                          whiteSpace: "nowrap",
                        }}
                      >
                        {label}
                      </span>
                    </button>
                  );
                })}
              </div>
            ))}
          </nav>

          {/* Logo PRIME SteP & UGM + Keterangan Akademik Platform (dari Login.tsx) */}
          <div
            style={{
              flex: "none",
              padding: "10px 12px 0",
              borderTop: "1px solid #eceff2",
              background: "#ffffff",
            }}
          >
            <div
              aria-label="PRIME SteP dan Universitas Gadjah Mada"
              style={{
                padding: "10px 11px",
                borderRadius: 8,
                background: "#f8faf9",
                border: "1px solid #e4e9e6",
                display: "flex",
                flexDirection: "column",
                gap: 8,
              }}
            >
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "flex-start",
                  gap: 10,
                }}
              >
                <a
                  href="/"
                  aria-label="PRIME SteP"
                  onClick={(e) => {
                    e.preventDefault();
                    p.onNavigate("map");
                  }}
                  style={{
                    display: "inline-flex",
                    alignItems: "center",
                    minWidth: 0,
                  }}
                >
                  <img
                    src="/Logo-Primestep.png"
                    alt="Logo PRIME SteP"
                    style={{
                      height: 26,
                      width: "auto",
                      maxWidth: 104,
                      objectFit: "contain",
                      display: "block",
                    }}
                  />
                </a>

                <span
                  aria-hidden="true"
                  style={{
                    width: 1,
                    height: 22,
                    background: "#dce2df",
                    flex: "none",
                  }}
                />

                <div
                  aria-label="Universitas Gadjah Mada"
                  style={{
                    display: "inline-flex",
                    alignItems: "center",
                    minWidth: 0,
                  }}
                >
                  <img
                    src="/ugm%20logo.png"
                    alt="Logo Universitas Gadjah Mada"
                    style={{
                      height: 26,
                      width: "auto",
                      maxWidth: 96,
                      objectFit: "contain",
                      display: "block",
                    }}
                  />
                </div>
              </div>

              <div
                style={{
                  display: "flex",
                  flexDirection: "column",
                  gap: 4,
                }}
              >
                <div
                  style={{
                    fontSize: 10.5,
                    fontWeight: 600,
                    lineHeight: 1.38,
                    color: DARK_GREEN_HOVER,
                  }}
                >
                  Platform Estimasi dan Validasi Serapan Karbon Pohon Berbasis
                  Penginderaan Jauh
                </div>
                <p
                  style={{
                    margin: 0,
                    fontSize: 10,
                    lineHeight: 1.45,
                    color: "#525c65",
                  }}
                >
                  Satu platform untuk mengelola pengamatan lapangan, visualisasi
                  LiDAR 3D, dan estimasi karbon dalam satu alur kerja.
                </p>
                <div
                  style={{
                    marginTop: 2,
                    fontSize: 9.5,
                    fontWeight: 600,
                    letterSpacing: "0.03em",
                    color: "#7b848e",
                  }}
                >
                  PRIME SteP 2026
                </div>
              </div>
            </div>
          </div>

          {/* Profil Pengguna & Tombol CTA Logout */}
          <div
            style={{
              flex: "none",
              padding: "10px 12px 12px",
              background: "#ffffff",
              display: "flex",
              flexDirection: "column",
              gap: 8,
            }}
          >
            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: 9,
                padding: "2px 2px",
              }}
            >
              <span
                title={`${p.user.name} · ${roleLabels[p.user.role]}`}
                style={{
                  width: 28,
                  height: 28,
                  flex: "none",
                  borderRadius: "50%",
                  background: DARK_GREEN,
                  color: "#ffffff",
                  fontSize: 10.5,
                  fontWeight: 700,
                  textTransform: "uppercase",
                  display: "grid",
                  placeItems: "center",
                }}
              >
                {initials}
              </span>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div
                  style={{
                    fontSize: 12,
                    fontWeight: 600,
                    color: "#191919",
                    whiteSpace: "nowrap",
                    overflow: "hidden",
                    textOverflow: "ellipsis",
                  }}
                >
                  {p.user.name}
                </div>
                <div
                  style={{
                    fontSize: 10,
                    color: "#6b747d",
                    whiteSpace: "nowrap",
                    overflow: "hidden",
                    textOverflow: "ellipsis",
                  }}
                >
                  {roleLabels[p.user.role]}
                </div>
              </div>
            </div>

            <button
              type="button"
              onClick={p.onLogout}
              onMouseEnter={() => setLogoutHovered(true)}
              onMouseLeave={() => setLogoutHovered(false)}
              style={{
                width: "100%",
                height: 32,
                display: "inline-flex",
                alignItems: "center",
                justifyContent: "center",
                gap: 7,
                padding: "0 12px",
                borderRadius: 6,
                border: `1px solid ${logoutHovered ? "#dc2626" : "#dfe3e7"}`,
                background: logoutHovered ? "#fef2f2" : "#f8f9fa",
                color: logoutHovered ? "#b91c1c" : "#374151",
                fontFamily: "inherit",
                fontSize: 12,
                fontWeight: 600,
                cursor: "pointer",
                transition:
                  "background-color 0.15s ease, color 0.15s ease, border-color 0.15s ease",
              }}
            >
              <LogOut size={14} />
              <span>Keluar</span>
            </button>
          </div>
        </div>
      </aside>
    </>
  );
}

type NavbarProps = {
  page: string;
  user: User;
  isAdmin: boolean;
  sites: Site[];
  siteId: string;
  surveys: Survey[];
  surveyId: string;
  loading: boolean;
  sidebarOpen: boolean;
  mobileNav: boolean;
  onNavigate: (page: string) => void;
  onToggleSidebar: () => void;
  onSite: (id: string) => void;
  onSurvey: (id: string) => void;
  onRefresh: () => void;
  onMobileNav: (open: boolean) => void;
  onLogout: () => void;
  /** Baris alat tambahan — tetap di dalam navbar. */
  children?: ReactNode;
};

const pageTitles: Record<string, string> = {
  map: "PETA POHON",
  lidar: "LIDAR 3D",
  data: "SURVEI & DATA",
  fieldwork: "PROTOKOL LAPANGAN",
  carbon: "ANALISIS KARBON",
  forecast: "PRAKIRAAN POHON",
  reports: "LAPORAN",
  review: "TINJAUAN",
  settings: "KAWASAN & TIM",
};

function RollingPageTitle({ title }: { title: string }) {
  const parts = title.split(/(\s+)/);
  const wordIndexes = parts.reduce<number[]>((indexes, part, index) => {
    if (/[A-Z0-9]/i.test(part)) indexes.push(index);
    return indexes;
  }, []);
  const rollingIndex = wordIndexes.length > 1 ? wordIndexes[1] : -1;

  return (
    <>
      {parts.map((part, index) =>
        index === rollingIndex ? (
          <span
            className="navbar-title-roll"
            key={`${index}-${part}`}
            aria-label={part}
          >
            <span className="navbar-title-roll-track" aria-hidden="true">
              <span>{part}</span>
              <span>{part}</span>
            </span>
          </span>
        ) : (
          <span key={`${index}-${part}`}>{part}</span>
        )
      )}
    </>
  );
}

export default function Navbar(p: NavbarProps) {
  const isMobile = useIsCompact(900);
  const [refreshHover, setRefreshHover] = useState(false);
  const [menuHover, setMenuHover] = useState(false);

  const selectBoxStyle: CSSProperties = {
    position: "relative",
    height: isMobile ? 28 : 30,
    minWidth: 0,
    display: "inline-flex",
    alignItems: "center",
    gap: 5,
    padding: "0 8px",
    background: "rgba(255, 255, 255, 0.07)",
    border: "1px solid rgba(255, 255, 255, 0.14)",
    borderRadius: 6,
    color: "#d1d5db",
    boxSizing: "border-box",
  };

  const selectInputStyle: CSSProperties = {
    appearance: "none",
    WebkitAppearance: "none",
    border: 0,
    outline: 0,
    background: "transparent",
    color: "#f3f4f6",
    fontFamily: "inherit",
    fontSize: isMobile ? 11.5 : 12,
    width: isMobile ? "100%" : "auto",
    maxWidth: isMobile ? "none" : 165,
    minWidth: 0,
    paddingRight: 14,
    textOverflow: "ellipsis",
    overflow: "hidden",
    whiteSpace: "nowrap",
    cursor: "pointer",
  };

  const showSidebarOpener = isMobile || !p.sidebarOpen;

  const siteAndSurveyControls = (
    <>
      <label style={selectBoxStyle} title="Kawasan">
        <MapPin size={12.5} style={{ color: "#9ca3af", flex: "none" }} />
        <select
          aria-label="Pilih kawasan"
          value={p.siteId}
          onChange={(e) => p.onSite(e.target.value)}
          style={selectInputStyle}
        >
          {p.sites.map((s) => (
            <option
              value={s.id}
              key={s.id}
              style={{ color: "#191919", background: "#ffffff" }}
            >
              {s.name}
            </option>
          ))}
        </select>
        <ChevronDown
          size={12}
          style={{
            position: "absolute",
            right: 6,
            pointerEvents: "none",
            color: "#9ca3af",
          }}
        />
      </label>

      <label style={selectBoxStyle} title="Survei">
        <CalendarDays size={12.5} style={{ color: "#9ca3af", flex: "none" }} />
        <select
          aria-label="Pilih survei"
          value={p.surveyId}
          onChange={(e) => p.onSurvey(e.target.value)}
          style={selectInputStyle}
        >
          {p.surveys.length ? (
            p.surveys.map((s) => (
              <option
                value={s.id}
                key={s.id}
                style={{ color: "#191919", background: "#ffffff" }}
              >
                {s.name}
              </option>
            ))
          ) : (
            <option
              value=""
              style={{ color: "#191919", background: "#ffffff" }}
            >
              Belum ada survei
            </option>
          )}
        </select>
        <ChevronDown
          size={12}
          style={{
            position: "absolute",
            right: 6,
            pointerEvents: "none",
            color: "#9ca3af",
          }}
        />
      </label>
    </>
  );

  return (
    <header
      style={{
        position: "relative",
        zIndex: 40,
        flex: "none",
        background: "#191919",
        color: "#f3f4f6",
        fontFamily: FONT_STACK,
        fontSize: 12,
        boxShadow: "0 1px 0 rgba(255, 255, 255, 0.08)",
      }}
    >
      {/* Baris Utama Navbar: Tombol Sidebar + Judul Halaman Kapital + Konteks */}
      <div
        style={{
          height: isMobile ? 42 : 48,
          display: "flex",
          alignItems: "center",
          gap: 10,
          padding: isMobile ? "0 10px" : "0 16px",
        }}
      >
        {showSidebarOpener && (
          <button
            type="button"
            title="Buka sidebar"
            aria-label="Buka sidebar"
            aria-expanded={isMobile ? p.mobileNav : p.sidebarOpen}
            onClick={() =>
              isMobile ? p.onMobileNav(!p.mobileNav) : p.onToggleSidebar()
            }
            onMouseEnter={() => setMenuHover(true)}
            onMouseLeave={() => setMenuHover(false)}
            style={{
              width: 30,
              height: 30,
              flex: "none",
              display: "inline-grid",
              placeItems: "center",
              padding: 0,
              border: "1px solid rgba(255, 255, 255, 0.14)",
              borderRadius: 6,
              background: menuHover ? "rgba(30, 86, 49, 0.35)" : "transparent",
              color: menuHover ? "#86efac" : "#e5e7eb",
              cursor: "pointer",
              transition: "background-color 0.15s ease, color 0.15s ease",
            }}
          >
            {isMobile ? <Menu size={17} /> : <PanelLeftOpen size={16} />}
          </button>
        )}

        <h1
          style={{
            margin: 0,
            flex: isMobile ? "1 1 auto" : "0 1 auto",
            minWidth: 0,
            fontSize: isMobile ? 14 : 14.5,
            fontWeight: 500,
            letterSpacing: "0.06em",
            textTransform: "uppercase",
            color: "#ffffff",
            whiteSpace: "nowrap",
            overflow: "hidden",
            textOverflow: "ellipsis",
          }}
        >
          {<RollingPageTitle title={pageTitles[p.page] || "RUANG KERJA"} />}
        </h1>

        <div
          style={{
            marginLeft: isMobile ? 0 : "auto",
            display: "flex",
            alignItems: "center",
            gap: 7,
            flex: "none",
          }}
        >
          {!isMobile && siteAndSurveyControls}

          <button
            type="button"
            aria-label="Muat ulang data"
            title="Muat ulang data"
            onClick={p.onRefresh}
            onMouseEnter={() => setRefreshHover(true)}
            onMouseLeave={() => setRefreshHover(false)}
            style={{
              width: isMobile ? 28 : 30,
              height: isMobile ? 28 : 30,
              display: "inline-grid",
              placeItems: "center",
              padding: 0,
              border: "1px solid rgba(255, 255, 255, 0.12)",
              borderRadius: 6,
              background: refreshHover
                ? "rgba(30, 86, 49, 0.35)"
                : "rgba(255, 255, 255, 0.04)",
              color: refreshHover ? "#86efac" : "#d1d5db",
              cursor: "pointer",
              transition: "background-color 0.15s ease, color 0.15s ease",
            }}
          >
            <RefreshCw
              size={13.5}
              style={{
                transform: p.loading ? "rotate(180deg)" : "none",
                transition: "transform 0.4s ease",
              }}
            />
          </button>
        </div>
      </div>

      {/* Sub-baris Mobile: Kawasan & Survei 2 kolom rapi */}
      {isMobile && (
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "1fr 1fr",
            gap: 6,
            padding: "0 10px 7px",
          }}
        >
          {siteAndSurveyControls}
        </div>
      )}

      {p.children && (
        <div
          style={{
            borderTop: "1px solid rgba(255, 255, 255, 0.1)",
            padding: isMobile ? "6px 10px" : "6px 16px",
            display: "flex",
            flexDirection: "column",
            gap: 6,
            background: "#191919",
          }}
        >
          {p.children}
        </div>
      )}
    </header>
  );
}
