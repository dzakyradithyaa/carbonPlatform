import { useState, useEffect, useMemo } from "react";
import type { CSSProperties } from "react";
import {
  Upload,
  Box,
  ScanLine,
  Download,
  MapPin,
  GitCompareArrows,
  FileCheck2,
  Search,
  X,
  ChevronDown,
  ChevronUp,
  Info,
  AlertTriangle,
  History,
  RotateCcw,
} from "lucide-react";
import type { Site, Survey, Scan, User, Tree } from "../types";
import { formatNumber, formatDate } from "../types";
import { api, post, uploadWithProgress } from "../api";
import { Empty, ErrorNote, Field, Modal } from "./UI";
import PointCloudView from "./PointCloudView";
import ProcessingStatus from "./ProcessingStatus";
import { t } from "../theme";
import {
  DARK_GREEN,
  DARK_GREEN_SOFT,
  DARK_GREEN_TINT,
  useIsCompact,
} from "./Navbar";

const CARBON_BLACK = "#191919";
const BORDER_GRAY = "#dfe3e7";
const DIVIDER_GRAY = "#eceff2";
const MAX_LIDAR_BYTES = 3 * 1024 * 1024 * 1024; // 3 GiB
const ALLOWED_LIDAR_EXTENSIONS = [".las", ".laz", ".csv"];

export default function LidarPage({
  site,
  survey,
  surveys,
  scans: rawScans,
  user,
  selectedTree,
  onTreeSelect,
  onSurvey,
  onRefresh,
  notify,
}: {
  site: Site;
  survey?: Survey;
  surveys: Survey[];
  scans: Scan[];
  user: User;
  selectedTree?: Tree;
  onTreeSelect: (id: string) => void;
  onSurvey: (id: string) => void;
  onRefresh: () => void;
  notify: (m: string) => void;
}) {
  const isCompact = useIsCompact(900);
  const isSmallMobile = useIsCompact(580);

  const isDemoContext = Boolean(site.is_demo || survey?.is_demo);
  const scans = useMemo(
    () => (isDemoContext ? [] : rawScans.filter((s) => !s.is_demo)),
    [isDemoContext, rawScans]
  );

  const [scanId, setScanId] = useState("");
  const [compareId, setCompareId] = useState("");
  const [scanFilter, setScanFilter] = useState("");
  const [dialog, setDialog] = useState<"" | "upload" | "register">("");
  const [registrationHistory, setRegistrationHistory] = useState<any[]>([]);
  const [libraryExpanded, setLibraryExpanded] = useState(true);
  const [historyOpen, setHistoryOpen] = useState(false);

  const [hoveredScanId, setHoveredScanId] = useState<string | null>(null);
  const [downloadHover, setDownloadHover] = useState(false);
  const [registerHover, setRegisterHover] = useState(false);
  const [historyHover, setHistoryHover] = useState(false);

  useEffect(() => {
    setScanId((previous) => {
      if (scans.some((s) => s.id === previous)) return previous;
      return (
        scans.find((s) => s.survey_id === survey?.id)?.id || scans[0]?.id || ""
      );
    });
    setCompareId("");
  }, [site.id, survey?.id, scans]);

  const scan = scans.find((s) => s.id === scanId);
  const compareScan = scans.find(
    (s) => s.id === compareId && s.id !== scan?.id
  );
  const canEdit = user.role !== "viewer";
  const canReview = ["researcher", "admin"].includes(user.role);

  useEffect(() => {
    if (!scanId) {
      setRegistrationHistory([]);
      return;
    }
    let active = true;
    api<any[]>(`/scans/${scanId}/registrations`)
      .then((res) => {
        if (active) setRegistrationHistory(Array.isArray(res) ? res : []);
      })
      .catch(() => {
        if (active) setRegistrationHistory([]);
      });
    return () => {
      active = false;
    };
  }, [scanId, scans]);

  const filteredScans = useMemo(() => {
    const q = scanFilter.trim().toLowerCase();
    if (!q) return scans;
    return scans.filter((s) => {
      const surveyName =
        surveys.find((sv) => sv.id === s.survey_id)?.name || "";
      return [s.name, s.crs, surveyName].some((val) =>
        String(val || "")
          .toLowerCase()
          .includes(q)
      );
    });
  }, [scans, scanFilter, surveys]);

  const miniBtnStyle = (hovered: boolean, active = false): CSSProperties => ({
    height: 28,
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    gap: 5,
    padding: "0 9px",
    borderRadius: 6,
    border: `1px solid ${active || hovered ? DARK_GREEN : "#d5dbe0"}`,
    background: active
      ? DARK_GREEN_SOFT
      : hovered
      ? DARK_GREEN_TINT
      : "#ffffff",
    color: active || hovered ? DARK_GREEN : "#252b31",
    fontFamily: "inherit",
    fontSize: 11.5,
    fontWeight: 600,
    textDecoration: "none",
    whiteSpace: "nowrap",
    cursor: "pointer",
    transition:
      "background-color 0.15s ease, color 0.15s ease, border-color 0.15s ease",
  });

  return (
    <div
      style={{
        position: "relative",
        width: "100%",
        height: "100%",
        minWidth: 0,
        minHeight: 0,
        flex: 1,
        display: "flex",
        flexDirection: "column",
        overflow: "hidden",
        background: "#f4f6f7",
        color: t.text,
        fontFamily: t.font,
      }}
    >
      <section
        aria-label="Ruang kerja point cloud LiDAR"
        style={{
          position: "relative",
          isolation: "isolate",
          flex: "1 1 auto",
          minHeight: 360,
          overflow: "hidden",
          display: "flex",
          flexDirection: isCompact && compareScan ? "column" : "row",
        }}
      >
        <div
          style={{
            flex: compareScan ? "1 1 50%" : "1 1 100%",
            minWidth: 0,
            minHeight: 0,
            position: "relative",
            borderRight:
              compareScan && !isCompact ? `1px solid ${BORDER_GRAY}` : "none",
            borderBottom:
              compareScan && isCompact ? `1px solid ${BORDER_GRAY}` : "none",
          }}
        >
          <PointCloudView
            key={`${scan?.id || "empty"}-${scan?.registration_version || 0}`}
            scanId={scan?.id || ""}
            tree={selectedTree}
            canEdit={canEdit}
            fullPage
            paneLabel={compareScan ? `Utama · ${scan?.name}` : undefined}
            onImport={survey ? () => setDialog("upload") : undefined}
            onTreeSelect={onTreeSelect}
            onNotice={notify}
            syncGroup={compareScan ? `compare-${site.id}` : undefined}
          />
        </div>

        {compareScan && (
          <div
            style={{
              flex: "1 1 50%",
              minWidth: 0,
              minHeight: 0,
              position: "relative",
            }}
          >
            <PointCloudView
              key={`${compareScan.id}-${compareScan.registration_version || 0}`}
              scanId={compareScan.id}
              tree={selectedTree}
              canEdit={canEdit}
              fullPage
              paneLabel={`Pembanding · ${compareScan.name}`}
              onTreeSelect={onTreeSelect}
              onNotice={notify}
              syncGroup={`compare-${site.id}`}
            />
          </div>
        )}

        <aside
          aria-label="Pustaka pemindaian LiDAR"
          style={{
            position: "absolute",
            top: 56,
            left: 14,
            width: isSmallMobile ? "calc(100% - 28px)" : 292,
            maxHeight: "calc(100% - 108px)",
            background: "rgba(255, 255, 255, 0.96)",
            backdropFilter: "blur(8px)",
            border: `1px solid ${BORDER_GRAY}`,
            borderRadius: 9,
            boxShadow: "0 8px 24px rgba(25, 25, 25, 0.12)",
            display: "flex",
            flexDirection: "column",
            overflow: "hidden",
            zIndex: 12,
          }}
        >
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 8,
              padding: "9px 12px",
              background: CARBON_BLACK,
              color: "#ffffff",
              flex: "none",
            }}
          >
            <div
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 7,
                minWidth: 0,
              }}
            >
              <Box size={14} style={{ color: "#86efac", flex: "none" }} />
              <span
                style={{
                  fontSize: 12,
                  fontWeight: 700,
                  letterSpacing: "0.02em",
                  whiteSpace: "nowrap",
                }}
              >
                Pustaka Pemindaian
              </span>
              <span
                style={{
                  padding: "1px 7px",
                  borderRadius: 99,
                  background: "rgba(134, 239, 172, 0.18)",
                  color: "#86efac",
                  fontSize: 10.5,
                  fontWeight: 700,
                }}
              >
                {scans.length}
              </span>
            </div>

            <div
              style={{ display: "inline-flex", alignItems: "center", gap: 4 }}
            >
              {canEdit && survey && (
                <button
                  type="button"
                  onClick={() => setDialog("upload")}
                  title="Impor pemindaian baru (maks. 3 GiB)"
                  aria-label="Impor pemindaian baru"
                  style={{
                    width: 24,
                    height: 24,
                    display: "grid",
                    placeItems: "center",
                    border: 0,
                    borderRadius: 6,
                    background: "rgba(30, 86, 49, 0.65)",
                    color: "#86efac",
                    cursor: "pointer",
                  }}
                >
                  <Upload size={13} />
                </button>
              )}

              <button
                type="button"
                onClick={() => setLibraryExpanded((v) => !v)}
                title={
                  libraryExpanded
                    ? "Ciutkan pustaka pemindaian"
                    : "Buka pustaka pemindaian"
                }
                aria-label={
                  libraryExpanded
                    ? "Ciutkan pustaka pemindaian"
                    : "Buka pustaka pemindaian"
                }
                aria-expanded={libraryExpanded}
                style={{
                  width: 24,
                  height: 24,
                  display: "grid",
                  placeItems: "center",
                  border: 0,
                  borderRadius: 6,
                  background: "transparent",
                  color: "#d1d5db",
                  cursor: "pointer",
                }}
              >
                {libraryExpanded ? (
                  <ChevronUp size={14} />
                ) : (
                  <ChevronDown size={14} />
                )}
              </button>
            </div>
          </div>

          {libraryExpanded && (
            <div
              style={{
                flex: 1,
                minHeight: 0,
                display: "flex",
                flexDirection: "column",
                overflow: "hidden",
              }}
            >
              {scans.length > 2 && (
                <div
                  style={{
                    padding: "10px 12px",
                    borderBottom: `1px solid ${DIVIDER_GRAY}`,
                    background: "#fafbfb",
                    flex: "none",
                  }}
                >
                  <label
                    style={{
                      height: 30,
                      display: "flex",
                      alignItems: "center",
                      gap: 7,
                      padding: "0 9px",
                      background: "#ffffff",
                      border: `1px solid ${BORDER_GRAY}`,
                      borderRadius: 6,
                      color: "#78818a",
                    }}
                  >
                    <Search size={13} style={{ flex: "none" }} />
                    <input
                      value={scanFilter}
                      onChange={(e) => setScanFilter(e.target.value)}
                      placeholder="Cari nama scan atau CRS…"
                      style={{
                        flex: 1,
                        minWidth: 0,
                        border: 0,
                        outline: 0,
                        background: "transparent",
                        fontFamily: "inherit",
                        fontSize: 11.5,
                        fontWeight: 500,
                        color: CARBON_BLACK,
                      }}
                    />
                    {scanFilter && (
                      <button
                        type="button"
                        aria-label="Hapus pencarian scan"
                        onClick={() => setScanFilter("")}
                        style={{
                          border: 0,
                          padding: 2,
                          background: "transparent",
                          color: "#78818a",
                          cursor: "pointer",
                          display: "grid",
                          placeItems: "center",
                        }}
                      >
                        <X size={12.5} />
                      </button>
                    )}
                  </label>
                </div>
              )}

              <div
                style={{
                  flex: 1,
                  minHeight: 0,
                  overflowY: "auto",
                  padding: "10px 12px",
                  display: "flex",
                  flexDirection: "column",
                  gap: 8,
                }}
              >
                {filteredScans.map((s) => {
                  const isSelected = scanId === s.id;
                  const isCompare = compareId === s.id;
                  const isHovered = hoveredScanId === s.id;
                  const isReferenced = s.coordinate_state === "referenced";
                  const scanSurvey = surveys.find(
                    (sv) => sv.id === s.survey_id
                  );

                  return (
                    <button
                      key={s.id}
                      type="button"
                      onClick={() => {
                        setScanId(s.id);
                        if (s.survey_id && s.survey_id !== survey?.id) {
                          onSurvey(s.survey_id);
                        }
                        if (compareId === s.id) setCompareId("");
                      }}
                      onMouseEnter={() => setHoveredScanId(s.id)}
                      onMouseLeave={() => setHoveredScanId(null)}
                      style={{
                        textAlign: "left",
                        padding: "9px 10px",
                        borderRadius: 7,
                        border: `1px solid ${
                          isSelected
                            ? DARK_GREEN
                            : isCompare
                            ? "#d97706"
                            : isHovered
                            ? "#b8c4be"
                            : BORDER_GRAY
                        }`,
                        background: isSelected
                          ? DARK_GREEN_TINT
                          : isHovered
                          ? "#f8faf9"
                          : "#ffffff",
                        cursor: "pointer",
                        fontFamily: "inherit",
                        display: "flex",
                        flexDirection: "column",
                        gap: 5,
                        transition:
                          "background-color 0.15s ease, border-color 0.15s ease",
                      }}
                    >
                      <div
                        style={{
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "space-between",
                          gap: 6,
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
                          <span
                            style={{
                              width: 24,
                              height: 24,
                              borderRadius: 6,
                              background: isSelected ? DARK_GREEN : "#f0f3f1",
                              color: isSelected ? "#ffffff" : DARK_GREEN,
                              display: "grid",
                              placeItems: "center",
                              flex: "none",
                            }}
                          >
                            <ScanLine size={13} />
                          </span>
                          <strong
                            style={{
                              fontSize: 12,
                              fontWeight: 600,
                              color: CARBON_BLACK,
                              overflow: "hidden",
                              textOverflow: "ellipsis",
                              whiteSpace: "nowrap",
                            }}
                          >
                            {s.name}
                          </strong>
                        </div>

                        <span
                          style={{
                            padding: "1px 6px",
                            borderRadius: 5,
                            background: "#eef1f3",
                            color: "#525b64",
                            fontSize: 10,
                            fontWeight: 600,
                            flex: "none",
                          }}
                        >
                          v{s.registration_version || 0}
                        </span>
                      </div>

                      <div
                        style={{
                          display: "flex",
                          alignItems: "center",
                          flexWrap: "wrap",
                          gap: 5,
                          fontSize: 11,
                          fontWeight: 500,
                          color: "#5c6670",
                        }}
                      >
                        <span>
                          {formatNumber(s.point_count, 0)} titik (
                          {s.units || "m"})
                        </span>
                        {scanSurvey && (
                          <>
                            <span style={{ color: "#cbd2d9" }}>·</span>
                            <span
                              style={{
                                overflow: "hidden",
                                textOverflow: "ellipsis",
                                whiteSpace: "nowrap",
                                maxWidth: 115,
                              }}
                            >
                              {scanSurvey.name}
                            </span>
                          </>
                        )}
                      </div>

                      <div
                        style={{
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "space-between",
                          gap: 6,
                        }}
                      >
                        <span
                          style={{
                            display: "inline-flex",
                            alignItems: "center",
                            gap: 4,
                            padding: "2px 7px",
                            borderRadius: 6,
                            fontSize: 10,
                            fontWeight: 600,
                            background: isReferenced
                              ? DARK_GREEN_SOFT
                              : "#fef3c7",
                            color: isReferenced ? DARK_GREEN : "#92400e",
                          }}
                        >
                          <MapPin size={10} />
                          {isReferenced
                            ? s.crs || "Terreferensi"
                            : "Koordinat lokal"}
                        </span>

                        {isCompare && (
                          <span
                            style={{
                              padding: "2px 6px",
                              borderRadius: 6,
                              background: "#fef3c7",
                              color: "#92400e",
                              fontSize: 10,
                              fontWeight: 600,
                            }}
                          >
                            Pembanding
                          </span>
                        )}
                      </div>
                    </button>
                  );
                })}

                {!scans.length && (
                  <div style={{ padding: "8px 4px" }}>
                    <Empty title="Belum ada pemindaian">
                      Gunakan tombol impor untuk menambahkan berkas LAS, LAZ,
                      atau CSV (maks. 3 GiB).
                    </Empty>
                  </div>
                )}

                {scans.length > 0 && !filteredScans.length && (
                  <div
                    style={{
                      padding: "14px 8px",
                      textAlign: "center",
                      fontSize: 11.5,
                      color: "#68717a",
                    }}
                  >
                    Tidak ada scan yang cocok dengan &ldquo;{scanFilter}&rdquo;.
                  </div>
                )}
              </div>

              {scan && (
                <div
                  style={{
                    borderTop: `1px solid ${DIVIDER_GRAY}`,
                    background: "#fafbfb",
                    padding: "10px 12px",
                    display: "flex",
                    flexDirection: "column",
                    gap: 8,
                    flex: "none",
                  }}
                >
                  <ProcessingStatus
                    siteId={site.id}
                    scanId={scan.id}
                    canEdit={canEdit}
                    onComplete={onRefresh}
                  />

                  {scans.length > 1 && (
                    <label
                      htmlFor="compare-scan"
                      style={{
                        height: 30,
                        display: "flex",
                        alignItems: "center",
                        gap: 6,
                        padding: "0 8px",
                        borderRadius: 6,
                        border: `1px solid ${
                          compareScan ? DARK_GREEN : "#d5dbe0"
                        }`,
                        background: compareScan ? DARK_GREEN_TINT : "#ffffff",
                        color: compareScan ? DARK_GREEN : "#374151",
                        fontSize: 11.5,
                        fontWeight: 600,
                      }}
                    >
                      <GitCompareArrows size={13} style={{ flex: "none" }} />
                      <span style={{ whiteSpace: "nowrap" }}>Bandingkan:</span>
                      <select
                        id="compare-scan"
                        value={compareId}
                        onChange={(e) => setCompareId(e.target.value)}
                        style={{
                          flex: 1,
                          minWidth: 0,
                          border: 0,
                          outline: 0,
                          background: "transparent",
                          fontFamily: "inherit",
                          fontSize: 11.5,
                          fontWeight: 600,
                          color: CARBON_BLACK,
                          cursor: "pointer",
                        }}
                      >
                        <option value="">Satu pemindaian</option>
                        {scans
                          .filter((s) => s.id !== scan.id)
                          .map((s) => (
                            <option key={s.id} value={s.id}>
                              {s.name}
                            </option>
                          ))}
                      </select>
                    </label>
                  )}

                  <div
                    style={{
                      display: "flex",
                      flexWrap: "wrap",
                      alignItems: "center",
                      gap: 6,
                    }}
                  >
                    {canReview && (
                      <button
                        type="button"
                        onClick={() => setDialog("register")}
                        onMouseEnter={() => setRegisterHover(true)}
                        onMouseLeave={() => setRegisterHover(false)}
                        style={miniBtnStyle(registerHover)}
                      >
                        <FileCheck2 size={13} />
                        <span>Registrasi</span>
                      </button>
                    )}

                    <a
                      href={`/api/scans/${scan.id}/file`}
                      onMouseEnter={() => setDownloadHover(true)}
                      onMouseLeave={() => setDownloadHover(false)}
                      style={miniBtnStyle(downloadHover)}
                    >
                      <Download size={13} />
                      <span>Sumber</span>
                    </a>

                    {registrationHistory.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setHistoryOpen((v) => !v)}
                        onMouseEnter={() => setHistoryHover(true)}
                        onMouseLeave={() => setHistoryHover(false)}
                        style={miniBtnStyle(historyHover, historyOpen)}
                      >
                        <History size={13} />
                        <span>v{registrationHistory.length}</span>
                      </button>
                    )}
                  </div>

                  {historyOpen && registrationHistory.length > 0 && (
                    <div
                      style={{
                        maxHeight: 110,
                        overflowY: "auto",
                        borderRadius: 7,
                        border: `1px solid ${BORDER_GRAY}`,
                        background: "#ffffff",
                        padding: "6px 9px",
                        display: "flex",
                        flexDirection: "column",
                        gap: 5,
                      }}
                    >
                      {registrationHistory.map((r: any, idx: number) => (
                        <div
                          key={r.id || idx}
                          style={{
                            fontSize: 11,
                            color: "#374151",
                            borderBottom:
                              idx === registrationHistory.length - 1
                                ? "none"
                                : `1px solid ${DIVIDER_GRAY}`,
                            paddingBottom:
                              idx === registrationHistory.length - 1 ? 0 : 4,
                          }}
                        >
                          <div
                            style={{
                              display: "flex",
                              justifyContent: "space-between",
                              fontWeight: 600,
                              color: CARBON_BLACK,
                            }}
                          >
                            <span>v{r.version}</span>
                            <span
                              style={{
                                fontWeight: 400,
                                color: "#68717a",
                                fontSize: 10,
                              }}
                            >
                              {formatDate(r.created_at)}
                            </span>
                          </div>
                          <div style={{ color: "#5c6670", marginTop: 1 }}>
                            {r.evidence?.reason ||
                              r.reason ||
                              "Pembaruan registrasi"}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}

                  <div
                    style={{
                      display: "flex",
                      alignItems: "flex-start",
                      gap: 6,
                      padding: "7px 9px",
                      borderRadius: 7,
                      border: `1px solid ${
                        compareScan ? "#fde68a" : DIVIDER_GRAY
                      }`,
                      background: compareScan ? "#fffbeb" : "#ffffff",
                      color: compareScan ? "#92400e" : "#4b5563",
                      fontSize: 10.5,
                      lineHeight: 1.4,
                    }}
                  >
                    {compareScan ? (
                      <AlertTriangle
                        size={12.5}
                        style={{ flex: "none", marginTop: 1 }}
                      />
                    ) : (
                      <Info
                        size={12.5}
                        style={{
                          flex: "none",
                          marginTop: 1,
                          color: DARK_GREEN,
                        }}
                      />
                    )}
                    <span>
                      {compareScan
                        ? "Periksa kesamaan CRS & datum vertikal kedua scan."
                        : "Elevasi titik bukan tinggi pohon; gunakan klasifikasi tanah."}
                    </span>
                  </div>
                </div>
              )}
            </div>
          )}
        </aside>
      </section>

      {dialog === "upload" && survey && (
        <ScanUpload
          site={site}
          survey={survey}
          onClose={() => setDialog("")}
          onSaved={() => {
            setDialog("");
            onRefresh();
            notify("Pemindaian tersimpan dan siap diperiksa.");
          }}
        />
      )}

      {dialog === "register" && scan && (
        <RegistrationModal
          scan={scan}
          user={user}
          onClose={() => setDialog("")}
          onSaved={() => {
            setDialog("");
            onRefresh();
            notify("Versi registrasi baru tersimpan.");
          }}
        />
      )}
    </div>
  );
}

function formatFileSize(bytes: number): string {
  if (bytes >= 1024 * 1024 * 1024) {
    return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GiB`;
  }

  if (bytes >= 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(2)} MiB`;
  }

  return `${(bytes / 1024).toFixed(2)} KiB`;
}

function ScanUpload({
  site,
  survey,
  onClose,
  onSaved,
}: {
  site: Site;
  survey: Survey;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [file, setFile] = useState<File | null>(null);
  const [name, setName] = useState("");
  const [state, setState] = useState("local");
  const [crs, setCrs] = useState("");
  const [units, setUnits] = useState("m");
  const [acquisition, setAcquisition] = useState("unknown");
  const [vertical, setVertical] = useState("unknown");
  const [device, setDevice] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [uploadProgress, setUploadProgress] = useState<number | null>(null);

  function handleFileSelect(selected: File | null) {
    setError("");
    setUploadProgress(null);

    if (!selected) {
      setFile(null);
      return;
    }

    const extension = selected.name
      .slice(selected.name.lastIndexOf("."))
      .toLowerCase();

    if (!ALLOWED_LIDAR_EXTENSIONS.includes(extension)) {
      setFile(null);
      setError(
        "Format berkas tidak didukung. Gunakan LAS, LAZ, atau CSV dengan kolom koordinat x, y, dan z."
      );
      return;
    }

    if (selected.size > MAX_LIDAR_BYTES) {
      setFile(null);
      setError(
        `Ukuran berkas (${formatFileSize(
          selected.size
        )}) melebihi batas maksimal 3 GiB.`
      );
      return;
    }

    setFile(selected);

    if (!name) {
      setName(selected.name.replace(/\.[^.]+$/, ""));
    }
  }

  async function save() {
    if (!file || busy) return;

    if (file.size > MAX_LIDAR_BYTES) {
      setError("Ukuran berkas melebihi batas maksimal 3 GiB.");
      return;
    }

    if (!name.trim()) {
      setError("Nama pemindaian harus diisi.");
      return;
    }

    if (state === "referenced" && !crs.trim()) {
      setError("CRS proyeksi wajib diisi untuk koordinat tereferensi.");
      return;
    }

    setBusy(true);
    setError("");
    setUploadProgress(0);

    const formData = new FormData();
    const acquiredAt =
      survey.acquired_at || new Date().toISOString().slice(0, 10);

    Object.entries({
      site_id: site.id,
      survey_id: survey.id,
      name: name.trim() || file.name.replace(/\.[^.]+$/, ""),
      coordinate_state: state,
      crs: state === "referenced" ? crs.trim() : "",
      units,
      acquisition_type: acquisition,
      vertical_reference: vertical.trim() || "unknown",
      device: device.trim() || "unknown",
      acquired_at: acquiredAt,
    }).forEach(([key, value]) => formData.append(key, value));

    formData.append("file", file);

    try {
      await uploadWithProgress("/scans", formData, (loaded, total) => {
        if (total && total > 0) {
          setUploadProgress(Math.min(100, Math.round((loaded / total) * 100)));
        } else {
          setUploadProgress(null);
        }
      });

      onSaved();
    } catch (e: any) {
      setError(e.message || "Gagal mengunggah berkas pemindaian.");
      setUploadProgress(null);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      title="Impor pemindaian LiDAR"
      subtitle={`${site.name} · ${survey.name} · Maksimal 3 GiB`}
      onClose={onClose}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
      >
        <label className="upload-zone compact">
          <Upload size={24} style={{ color: DARK_GREEN }} />
          <strong>
            {file
              ? `${file.name} (${formatFileSize(file.size)})`
              : "Pilih berkas LAS, LAZ, atau CSV (maks. 3 GiB)"}
          </strong>
          <span>
            CSV wajib memiliki kolom x, y, dan z; RGB bersifat opsional.
          </span>
          <input
            required
            type="file"
            accept=".las,.laz,.csv"
            disabled={busy}
            onChange={(e) => handleFileSelect(e.target.files?.[0] || null)}
          />
        </label>

        <Field label="Nama pemindaian">
          <input
            required
            value={name}
            disabled={busy}
            onChange={(e) => setName(e.target.value)}
            placeholder="Contoh: Blok Utara TLS 2026"
          />
        </Field>

        <div className="form-grid">
          <Field label="Jenis akuisisi">
            <select
              value={acquisition}
              disabled={busy}
              onChange={(e) => setAcquisition(e.target.value)}
            >
              {[
                ["unknown", "Belum ditentukan"],
                ["aerial", "UAV / udara"],
                ["ground", "Terestrial (TLS)"],
                ["mobile", "Handheld / mobile"],
              ].map(([key, value]) => (
                <option key={key} value={key}>
                  {value}
                </option>
              ))}
            </select>
          </Field>

          <Field label="Satuan koordinat">
            <select
              value={units}
              disabled={busy}
              onChange={(e) => setUnits(e.target.value)}
            >
              {["m", "cm", "mm", "ft", "us-ft"].map((value) => (
                <option key={value} value={value}>
                  {value}
                </option>
              ))}
            </select>
          </Field>
        </div>

        <Field label="Posisi pemindaian">
          <select
            value={state}
            disabled={busy}
            onChange={(e) => setState(e.target.value)}
          >
            <option value="local">
              Koordinat lokal / belum direferensikan
            </option>
            <option value="referenced">Sudah dalam koordinat peta</option>
          </select>
        </Field>

        {state === "referenced" && (
          <Field label="CRS proyeksi">
            <input
              required
              value={crs}
              disabled={busy}
              onChange={(e) => setCrs(e.target.value)}
              placeholder="Contoh: EPSG:32749"
            />
          </Field>
        )}

        <div className="form-grid">
          <Field label="Referensi vertikal">
            <input
              required
              value={vertical}
              disabled={busy}
              onChange={(e) => setVertical(e.target.value)}
              placeholder="Datum elevasi / unknown"
            />
          </Field>

          <Field label="Perangkat">
            <input
              value={device}
              disabled={busy}
              onChange={(e) => setDevice(e.target.value)}
              placeholder="Contoh: DJI Zenmuse L2 / Faro"
            />
          </Field>
        </div>

        {state === "local" && (
          <div className="info-note">
            Scan dapat langsung diperiksa dalam penampil 3D. Penempatan di peta
            menunggu registrasi koordinat. Gunakan mode ini untuk berkas uji
            dari lokasi lain yang belum direferensikan ke lokasi proyek.
          </div>
        )}

        {busy && (
          <div
            role="status"
            aria-live="polite"
            style={{
              marginTop: 12,
              padding: 12,
              border: "1px solid #dfe3e7",
              borderRadius: 8,
              background: "#f8faf9",
            }}
          >
            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                gap: 8,
                marginBottom: 8,
              }}
            >
              <strong style={{ fontSize: 12, color: "#26352b" }}>
                {uploadProgress === 100
                  ? "Berkas terkirim, menunggu pemrosesan server..."
                  : "Sedang mengunggah berkas LiDAR..."}
              </strong>

              <span
                style={{
                  fontSize: 12,
                  fontWeight: 700,
                  color: DARK_GREEN,
                  whiteSpace: "nowrap",
                }}
              >
                {uploadProgress === null ? "Mengirim" : `${uploadProgress}%`}
              </span>
            </div>

            <div
              style={{
                height: 7,
                overflow: "hidden",
                borderRadius: 99,
                background: "#e5e9e6",
              }}
            >
              <div
                style={{
                  width: uploadProgress === null ? "5%" : `${uploadProgress}%`,
                  height: "100%",
                  borderRadius: 99,
                  background: DARK_GREEN,
                  transition: "width 0.2s ease",
                }}
              />
            </div>

            <p
              style={{
                margin: "8px 0 0",
                fontSize: 10.5,
                color: "#68736b",
                lineHeight: 1.5,
              }}
            >
              Jangan tutup halaman ini sampai server selesai menerima dan
              memproses pemindaian. Progress menunjukkan pengiriman berkas,
              bukan durasi pemrosesan backend.
            </p>
          </div>
        )}

        <ErrorNote message={error} />

        <div className="modal-actions">
          <button
            className="button secondary"
            type="button"
            disabled={busy}
            onClick={onClose}
          >
            Batal
          </button>
          <button className="button primary" disabled={busy || !file}>
            {busy
              ? uploadProgress === 100
                ? "Memproses di server…"
                : "Mengunggah…"
              : "Impor pemindaian"}
          </button>
        </div>
      </form>
    </Modal>
  );
}

const IDENTITY_MATRIX = "1 0 0 0\n0 1 0 0\n0 0 1 0\n0 0 0 1";

function RegistrationModal({
  scan,
  user,
  onClose,
  onSaved,
}: {
  scan: Scan;
  user: User;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [crs, setCrs] = useState(scan.crs || "EPSG:32749");
  const [matrix, setMatrix] = useState(IDENTITY_MATRIX);
  const [applied, setApplied] = useState(
    scan.coordinate_state === "referenced"
  );
  const [controls, setControls] = useState("");
  const [checkpoints, setCheckpoints] = useState("");
  const [reason, setReason] = useState("");
  const [tolerance, setTolerance] = useState("0.1");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  function pairs(value: string) {
    const lines = value
      .split("\n")
      .map((line) => line.trim())
      .filter(Boolean);

    return lines.map((line, index) => {
      const values = line.split(/[,\s]+/).map(Number);

      if (
        values.length !== 6 ||
        values.some((value) => !Number.isFinite(value))
      ) {
        throw new Error(
          `Baris pasangan ke-${
            index + 1
          }: masukkan enam angka X Y Z referensiX referensiY referensiZ.`
        );
      }

      return {
        label: `P${index + 1}`,
        source: values.slice(0, 3),
        target: values.slice(3, 6),
      };
    });
  }

  async function save() {
    setError("");
    setBusy(true);

    try {
      const values = matrix
        .trim()
        .split(/[,\s]+/)
        .map(Number);

      if (
        values.length !== 16 ||
        values.some((value) => !Number.isFinite(value))
      ) {
        throw new Error("Matriks transformasi harus memuat 16 angka (4 × 4).");
      }

      const parsedControls = pairs(controls);

      if (parsedControls.length < 3) {
        throw new Error(
          "Masukkan minimal 3 pasangan titik kontrol untuk validasi registrasi."
        );
      }

      await post(`/scans/${scan.id}/registrations`, {
        expected_version: scan.registration_version || 0,
        target_crs: crs.trim(),
        matrix: values,
        already_applied: applied,
        source_frame: scan.crs || "original local metric frame",
        target_frame: crs.trim(),
        controls: parsedControls,
        checkpoints: pairs(checkpoints),
        tolerance_m: Number(tolerance),
        global_shift: [0, 0, 0],
        global_scale: 1,
        scale_reason: "",
        software: "CloudCompare",
        operator: user.name || user.email || "PRIME SteP reviewer",
        reason: reason.trim(),
        vertical_reference: "As documented in source scan",
      });

      onSaved();
    } catch (e: any) {
      setError(e.message || "Gagal menyimpan versi registrasi.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      title="Catat registrasi CloudCompare"
      subtitle={`${scan.name} · berkas sumber asli tetap tersimpan`}
      wide
      onClose={onClose}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
      >
        <div className="form-grid">
          <Field label="CRS target">
            <input
              required
              value={crs}
              onChange={(e) => setCrs(e.target.value)}
              placeholder="EPSG:32749"
            />
          </Field>

          <Field label="Toleransi pemeriksaan (m)">
            <input
              type="number"
              required
              min="0.001"
              step="any"
              value={tolerance}
              onChange={(e) => setTolerance(e.target.value)}
            />
          </Field>
        </div>

        <Field label="Matriks transformasi 4 × 4">
          <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            <textarea
              className="mono"
              rows={4}
              required
              value={matrix}
              onChange={(e) => setMatrix(e.target.value)}
            />
            <div style={{ display: "flex", justifyContent: "flex-end" }}>
              <button
                type="button"
                onClick={() => setMatrix(IDENTITY_MATRIX)}
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 5,
                  padding: "3px 8px",
                  borderRadius: 6,
                  border: `1px solid ${BORDER_GRAY}`,
                  background: "#f8f9fa",
                  color: "#495057",
                  fontSize: 11,
                  fontWeight: 600,
                  cursor: "pointer",
                }}
              >
                <RotateCcw size={11.5} /> Reset matriks identitas
              </button>
            </div>
          </div>
        </Field>

        <label className="checkbox-label">
          <input
            type="checkbox"
            checked={applied}
            onChange={(e) => setApplied(e.target.checked)}
          />
          Koordinat berkas sudah ditransformasi saat diekspor
        </label>

        <Field
          label="Pasangan titik kontrol (minimal 3)"
          hint="Satu pasangan per baris: X Y Z referensiX referensiY referensiZ, dalam satuan meter."
        >
          <textarea
            className="mono"
            rows={4}
            required
            value={controls}
            onChange={(e) => setControls(e.target.value)}
            placeholder="10.25 24.80 1.12 432110.25 9145224.80 125.12"
          />
        </Field>

        <Field
          label="Checkpoint independen (opsional)"
          hint="Format sama; titik ini digunakan untuk menguji akurasi tanpa memengaruhi transformasi."
        >
          <textarea
            className="mono"
            rows={2}
            value={checkpoints}
            onChange={(e) => setCheckpoints(e.target.value)}
          />
        </Field>

        <Field label="Alasan, sumber kontrol, dan catatan kualitas">
          <textarea
            required
            rows={2}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="Contoh: Registrasi GCP GNSS RTK (RMSE 0.04 m) menggunakan CloudCompare v2.13"
          />
        </Field>

        <ErrorNote message={error} />

        <div className="modal-actions">
          <button
            type="button"
            className="button secondary"
            disabled={busy}
            onClick={onClose}
          >
            Batal
          </button>
          <button className="button primary" disabled={busy}>
            {busy ? "Memeriksa & menyimpan…" : "Periksa & simpan registrasi"}
          </button>
        </div>
      </form>
    </Modal>
  );
}
