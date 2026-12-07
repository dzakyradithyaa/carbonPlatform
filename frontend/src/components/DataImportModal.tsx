import { useEffect, useRef, useState } from "react";
import type { CSSProperties, DragEvent, ReactNode } from "react";
import {
  AlertCircle,
  Box,
  Check,
  ChevronRight,
  FileSpreadsheet,
  Info,
  Layers,
  Leaf,
  RefreshCw,
  UploadCloud,
  X,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import type { Site, Survey } from "../types";
import { post } from "../api";
import { t } from "../theme";
import {
  formatBytes,
  INITIAL_UPLOAD_STATE,
  uploadFileStreamWithProgress,
  uploadWithProgress,
} from "./UploadProgress";
import type { UploadProgressState } from "./UploadProgress";
import type { StepState } from "./ImportStepper";
import { P } from "./panelUi";

type ImportTab = "csv" | "multispectral" | "lidar";

const MAX_UPLOAD_BYTES = 5 * 1024 * 1024 * 1024; // 5 GiB

const EXPLICIT_TAG_KEYS = new Set([
  "tag",
  "no_pohon",
  "nomor_pohon",
  "kode_pohon",
  "id_pohon",
  "tree_id",
  "tree_tag",
]);

const HEADER_ALIASES: Record<string, string> = {
  // Identitas / Tag pohon
  tag: "tag",
  no_pohon: "tag",
  nomor_pohon: "tag",
  kode_pohon: "tag",
  id_pohon: "tag",
  no: "tag",
  nomor: "tag",
  tree: "tag",
  tree_id: "tag",
  tree_tag: "tag",

  // Diameter & Keliling (otomatis dikonversi ke dbh_cm)
  dbh_cm: "dbh_cm",
  dbh: "dbh_cm",
  diameter: "dbh_cm",
  diameter_cm: "dbh_cm",
  diameter_batang: "dbh_cm",
  diameter_batang_cm: "dbh_cm",
  keliling_cm: "__keliling_cm__",
  keliling: "__keliling_cm__",
  keliling_batang: "__keliling_cm__",
  keliling_batang_cm: "__keliling_cm__",
  cbh_cm: "__keliling_cm__",
  cbh: "__keliling_cm__",
  girth_cm: "__keliling_cm__",
  girth: "__keliling_cm__",
  keliling_m: "__keliling_m__",
  cbh_m: "__keliling_m__",
  girth_m: "__keliling_m__",

  // Tinggi
  height_m: "height_m",
  height: "height_m",
  tinggi_m: "height_m",
  tinggi: "height_m",
  tinggi_pohon: "height_m",
  tinggi_total: "height_m",
  height_cm: "__height_cm__",
  tinggi_cm: "__height_cm__",

  // Spesies & Plot
  species: "species",
  spesies: "species",
  jenis: "species",
  jenis_pohon: "species",
  nama_jenis: "species",
  nama_ilmiah: "species",
  nama_lokal: "species",
  plot: "plot",
  petak: "plot",
  blok: "plot",
  kode_plot: "plot",

  // Kondisi
  condition: "condition",
  kondisi: "condition",
  kondisi_pohon: "condition",
  status_pohon: "condition",
  kesehatan: "condition",

  // Koordinat (WGS84 maupun UTM Easting/Northing)
  latitude: "latitude",
  lat: "latitude",
  lintang: "latitude",
  garis_lintang: "latitude",
  y: "latitude",
  utm_y: "latitude",
  northing: "latitude",
  north: "latitude",
  longitude: "longitude",
  lon: "longitude",
  lng: "longitude",
  long: "longitude",
  bujur: "longitude",
  garis_bujur: "longitude",
  x: "longitude",
  utm_x: "longitude",
  easting: "longitude",
  east: "longitude",

  // Catatan
  notes: "notes",
  catatan: "notes",
  keterangan: "notes",
  ket: "notes",
};

const CONDITION_ALIASES: Record<string, string> = {
  hidup: "alive",
  sehat: "alive",
  baik: "alive",
  bagus: "alive",
  normal: "alive",
  alive: "alive",
  healthy: "alive",
  rusak: "damaged",
  sakit: "damaged",
  cacat: "damaged",
  patah: "damaged",
  merana: "damaged",
  damaged: "damaged",
  mati: "dead",
  tumbang: "dead",
  kering: "dead",
  dead: "dead",
};

/**
 * Inventaris hasil segmentasi LiDAR (mis. nyamplung_pohon_semua.csv):
 * satu baris per pohon dengan puluhan kolom turunan point cloud. Hanya kolom
 * yang dipakai platform yang diambil; sisanya diabaikan.
 */
const LIDAR_SIGNATURE_KEYS = ["dbh_method", "tile_id", "crown_radius_p90_m", "n_assigned_points"];

const LIDAR_HEADER_ALIASES: Record<string, string> = {
  // Tinggi pohon = tinggi puncak di atas tanah (height above ground)
  z_hag: "height_m",
  // Kode grid sampel lapangan (K1A, K2B, ...) bila pohon masuk plot sampel
  sample_id_grid: "plot",
  // Metode estimasi DBH dari point cloud -> measurement_method
  dbh_method: "__dbh_method__",
};

/** Kolom yang dikenali backend (lihat CSV_HEADER_ALIASES & CARBON_METRIC_ALIASES di core.py). */
const BACKEND_COLUMNS = new Set([
  "tag",
  "kode",
  "species",
  "plot",
  "plot_id",
  "longitude",
  "latitude",
  "dbh_cm",
  "height_m",
  "condition",
  "status",
  "notes",
  "observed_at",
  "tanggal",
  "date",
  "tanggal_survei",
  "location_source",
  "position_accuracy_m",
  "akurasi_m",
  "measurement_method",
  "metode",
  "missing_reason",
  "alasan_kosong",
  "id",
  "index",
  "carbon_kg",
  "carbon",
  "karbon",
  "stok_karbon",
  "carbon_stock",
  "carbon_stock_kg",
  "biomassa",
  "biomassa_kg",
  "agb",
  "agb_kg",
  "co2e",
  "co2e_kg",
  "wood_density",
  "kerapatan_kayu",
]);

const INTERNAL_COLUMNS = new Set([
  "__keliling_cm__",
  "__keliling_m__",
  "__height_cm__",
  "__dbh_method__",
]);

const NUMERIC_COLUMNS = new Set([
  "dbh_cm",
  "__keliling_cm__",
  "__keliling_m__",
  "height_m",
  "__height_cm__",
  "latitude",
  "longitude",
]);

function utmToWgs84(
  easting: number,
  northing: number,
  zoneNumber: number,
  south: boolean
): { lat: number; lon: number } {
  const a = 6378137.0;
  const f = 1 / 298.257223563;
  const k0 = 0.9996;
  const e2 = 2 * f - f * f;
  const ep2 = e2 / (1 - e2);

  const x = easting - 500000.0;
  const y = northing - (south ? 10000000.0 : 0.0);

  const M = y / k0;
  const mu = M / (a * (1 - e2 / 4 - (3 * e2 ** 2) / 64 - (5 * e2 ** 3) / 256));

  const e1 = (1 - Math.sqrt(1 - e2)) / (1 + Math.sqrt(1 - e2));
  const J1 = (3 * e1) / 2 - (27 * e1 ** 3) / 32;
  const J2 = (21 * e1 ** 2) / 16 - (55 * e1 ** 4) / 32;
  const J3 = (151 * e1 ** 3) / 96;
  const J4 = (1097 * e1 ** 4) / 512;

  const fp =
    mu +
    J1 * Math.sin(2 * mu) +
    J2 * Math.sin(4 * mu) +
    J3 * Math.sin(6 * mu) +
    J4 * Math.sin(8 * mu);

  const sinFp = Math.sin(fp);
  const cosFp = Math.cos(fp);
  const tanFp = Math.tan(fp);

  const C1 = ep2 * cosFp ** 2;
  const T1 = tanFp ** 2;
  const R1 = (a * (1 - e2)) / (1 - e2 * sinFp ** 2) ** 1.5;
  const N1 = a / Math.sqrt(1 - e2 * sinFp ** 2);
  const D = x / (N1 * k0);

  const Q1 = (N1 * tanFp) / R1;
  const Q2 = D ** 2 / 2;
  const Q3 = ((5 + 3 * T1 + 10 * C1 - 4 * C1 ** 2 - 9 * ep2) * D ** 4) / 24;
  const Q4 =
    ((61 + 90 * T1 + 298 * C1 + 45 * T1 ** 2 - 3 * C1 ** 2 - 252 * ep2) *
      D ** 6) /
    720;
  const latRad = fp - Q1 * (Q2 - Q3 + Q4);

  const Q5 = D;
  const Q6 = ((1 + 2 * T1 + C1) * D ** 3) / 6;
  const Q7 =
    ((5 - 2 * C1 + 28 * T1 - 3 * C1 ** 2 + 8 * ep2 + 24 * T1 ** 2) * D ** 5) /
    120;
  const lon0 = (((zoneNumber - 1) * 6 - 180 + 3) * Math.PI) / 180;
  const lonRad = lon0 + (Q5 - Q6 + Q7) / cosFp;

  return {
    lat: Number(((latRad * 180) / Math.PI).toFixed(7)),
    lon: Number(((lonRad * 180) / Math.PI).toFixed(7)),
  };
}

function detectDelimiter(headerLine: string): string {
  const candidates = [",", ";", "\t"];
  let best = ",";
  let bestCount = -1;
  for (const delim of candidates) {
    let count = 0;
    let inQuotes = false;
    for (let i = 0; i < headerLine.length; i++) {
      const ch = headerLine[i];
      if (ch === '"') inQuotes = !inQuotes;
      else if (ch === delim && !inQuotes) count++;
    }
    if (count > bestCount) {
      bestCount = count;
      best = delim;
    }
  }
  return best;
}

function parseCsvRows(text: string, delimiter: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    const next = text[i + 1];

    if (inQuotes) {
      if (ch === '"' && next === '"') {
        field += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      row.push(field.trim());
      field = "";
    } else if (ch === "\r" && next === "\n") {
      row.push(field.trim());
      rows.push(row);
      row = [];
      field = "";
      i++;
    } else if (ch === "\n" || ch === "\r") {
      row.push(field.trim());
      rows.push(row);
      row = [];
      field = "";
    } else {
      field += ch;
    }
  }

  if (field.length > 0 || row.length > 0) {
    row.push(field.trim());
    rows.push(row);
  }

  return rows.filter((r) => r.some((cell) => cell !== ""));
}

// Pembaca ZIP & Excel (.xlsx / .ods) bawaan browser tanpa dependensi eksternal
async function unzipXmlEntries(
  buffer: ArrayBuffer
): Promise<Map<string, string>> {
  const bytes = new Uint8Array(buffer);
  const view = new DataView(buffer);
  const entries = new Map<string, string>();

  let eocdOffset = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65558); i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset === -1) {
    throw new Error("Berkas Excel tidak valid atau rusak.");
  }

  const totalEntries = view.getUint16(eocdOffset + 10, true);
  let cdOffset = view.getUint32(eocdOffset + 16, true);
  const decoder = new TextDecoder("utf-8");

  for (let i = 0; i < totalEntries; i++) {
    if (cdOffset + 46 > bytes.length) break;
    if (view.getUint32(cdOffset, true) !== 0x02014b50) break;

    const method = view.getUint16(cdOffset + 10, true);
    const compSize = view.getUint32(cdOffset + 20, true);
    const nameLen = view.getUint16(cdOffset + 28, true);
    const extraLen = view.getUint16(cdOffset + 30, true);
    const commentLen = view.getUint16(cdOffset + 32, true);
    const localOffset = view.getUint32(cdOffset + 42, true);

    const fileName = decoder.decode(
      bytes.subarray(cdOffset + 46, cdOffset + 46 + nameLen)
    );
    cdOffset += 46 + nameLen + extraLen + commentLen;

    if (!fileName.endsWith(".xml") && !fileName.endsWith(".rels")) continue;
    if (localOffset + 30 > bytes.length) continue;

    const localNameLen = view.getUint16(localOffset + 26, true);
    const localExtraLen = view.getUint16(localOffset + 28, true);
    const dataStart = localOffset + 30 + localNameLen + localExtraLen;
    if (dataStart + compSize > bytes.length) continue;

    const compressed = new Uint8Array(
      bytes.slice(dataStart, dataStart + compSize)
    );

    if (method === 0) {
      entries.set(fileName, decoder.decode(compressed));
    } else if (method === 8) {
      const ds = new DecompressionStream("deflate-raw" as CompressionFormat);
      const writer = ds.writable.getWriter();
      writer.write(compressed);
      writer.close();
      const xmlText = await new Response(ds.readable).text();
      entries.set(fileName, xmlText);
    }
  }

  return entries;
}

function excelColLettersToIndex(cellRef: string): number {
  const letters = cellRef.replace(/[0-9]/g, "").toUpperCase();
  let col = 0;
  for (let i = 0; i < letters.length; i++) {
    col = col * 26 + (letters.charCodeAt(i) - 64);
  }
  return Math.max(0, col - 1);
}

async function parseExcelBuffer(buffer: ArrayBuffer): Promise<string[][]> {
  const entries = await unzipXmlEntries(buffer);
  const parser = new DOMParser();

  // Dukungan LibreOffice / Calc (.ods)
  if (entries.has("content.xml")) {
    const doc = parser.parseFromString(
      entries.get("content.xml")!,
      "application/xml"
    );
    const firstTable = doc.getElementsByTagName("table:table")[0];
    if (!firstTable) return [];
    const rows: string[][] = [];
    const rowNodes = Array.from(
      firstTable.getElementsByTagName("table:table-row")
    );
    for (const rowNode of rowNodes) {
      const cells: string[] = [];
      const cellNodes = Array.from(
        rowNode.getElementsByTagName("table:table-cell")
      );
      for (const cellNode of cellNodes) {
        const repeat = Math.min(
          50,
          Number(cellNode.getAttribute("table:number-columns-repeated") || 1)
        );
        const text = Array.from(cellNode.getElementsByTagName("text:p"))
          .map((p) => p.textContent || "")
          .join(" ")
          .trim();
        for (let r = 0; r < repeat; r++) {
          cells.push(text);
        }
      }
      while (cells.length > 0 && cells[cells.length - 1] === "") cells.pop();
      if (cells.some((c) => c !== "")) rows.push(cells);
    }
    return rows;
  }

  // Dukungan Excel (.xlsx)
  const sharedStrings: string[] = [];
  if (entries.has("xl/sharedStrings.xml")) {
    const ssDoc = parser.parseFromString(
      entries.get("xl/sharedStrings.xml")!,
      "application/xml"
    );
    const siNodes = Array.from(ssDoc.getElementsByTagName("si"));
    for (const si of siNodes) {
      const text = Array.from(si.getElementsByTagName("t"))
        .map((tNode) => tNode.textContent || "")
        .join("");
      sharedStrings.push(text);
    }
  }

  let sheetPath = "";
  if (
    entries.has("xl/workbook.xml") &&
    entries.has("xl/_rels/workbook.xml.rels")
  ) {
    const wbDoc = parser.parseFromString(
      entries.get("xl/workbook.xml")!,
      "application/xml"
    );
    const relsDoc = parser.parseFromString(
      entries.get("xl/_rels/workbook.xml.rels")!,
      "application/xml"
    );
    const firstSheet = wbDoc.getElementsByTagName("sheet")[0];
    const relId =
      firstSheet?.getAttribute("r:id") ||
      firstSheet?.getAttributeNS(
        "http://schemas.openxmlformats.org/officeDocument/2006/relationships",
        "id"
      );
    if (relId) {
      const relNodes = Array.from(relsDoc.getElementsByTagName("Relationship"));
      const match = relNodes.find((r) => r.getAttribute("Id") === relId);
      const target = match?.getAttribute("Target") || "";
      if (target) {
        sheetPath = target.startsWith("/")
          ? target.slice(1)
          : target.startsWith("xl/")
          ? target
          : `xl/${target}`;
      }
    }
  }

  if (!sheetPath || !entries.has(sheetPath)) {
    const sheetCandidates = [...entries.keys()]
      .filter((k) => /^xl\/worksheets\/sheet\d+\.xml$/i.test(k))
      .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
    sheetPath = sheetCandidates[0] || "";
  }

  if (!sheetPath || !entries.has(sheetPath)) {
    throw new Error("Sheet data tidak ditemukan di dalam berkas Excel.");
  }

  const sheetDoc = parser.parseFromString(
    entries.get(sheetPath)!,
    "application/xml"
  );
  const rowNodes = Array.from(sheetDoc.getElementsByTagName("row"));
  const rows: string[][] = [];

  for (const rowNode of rowNodes) {
    const rowCells: string[] = [];
    const cNodes = Array.from(rowNode.getElementsByTagName("c"));

    for (const c of cNodes) {
      const ref = c.getAttribute("r") || "";
      const colIdx = ref ? excelColLettersToIndex(ref) : rowCells.length;
      const cellType = c.getAttribute("t") || "";
      let val = "";

      if (cellType === "s") {
        const idx = Number(
          c.getElementsByTagName("v")[0]?.textContent?.trim() ?? "-1"
        );
        val = sharedStrings[idx] ?? "";
      } else if (cellType === "inlineStr") {
        val = Array.from(c.getElementsByTagName("t"))
          .map((tNode) => tNode.textContent || "")
          .join("");
      } else {
        val = c.getElementsByTagName("v")[0]?.textContent?.trim() ?? "";
      }

      while (rowCells.length < colIdx) rowCells.push("");
      rowCells[colIdx] = val.trim();
    }

    if (rowCells.some((cell) => cell !== "")) {
      rows.push(rowCells);
    }
  }

  return rows;
}

function parseHtmlTableRows(html: string): string[][] {
  const doc = new DOMParser().parseFromString(html, "text/html");
  const table = doc.querySelector("table");
  if (!table) return [];
  const rows: string[][] = [];
  table.querySelectorAll("tr").forEach((tr) => {
    const cells = Array.from(tr.querySelectorAll("th,td")).map((td) =>
      (td.textContent || "").trim()
    );
    if (cells.some((c) => c !== "")) rows.push(cells);
  });
  return rows;
}

function escapeCsvCell(value: string): string {
  if (/[",\n\r]/.test(value)) {
    return `"${value.replace(/"/g, '""')}"`;
  }
  return value;
}

/** Tabel hasil normalisasi (semua baris), dipakai untuk edit spesies sebelum disimpan. */
type CsvTable = {
  headers: string[];
  records: Record<string, string>[];
  fileName: string;
};

function recordsToCsvFile(
  headers: string[],
  records: Record<string, string>[],
  fileName: string
): File {
  const lines: string[] = [
    headers.map(escapeCsvCell).join(","),
    ...records.map((rec) =>
      headers.map((col) => escapeCsvCell(rec[col] ?? "")).join(",")
    ),
  ];
  return new File([lines.join("\n")], fileName, {
    type: "text/csv;charset=utf-8",
  });
}

function parseLocalizedNumber(raw: string): number | null {
  let cleaned = raw.replace(/\s+/g, "");
  if (!cleaned) return null;

  const lastComma = cleaned.lastIndexOf(",");
  const lastDot = cleaned.lastIndexOf(".");

  if (lastComma !== -1 && lastDot !== -1) {
    if (lastComma > lastDot) {
      cleaned = cleaned.replace(/\./g, "").replace(",", ".");
    } else {
      cleaned = cleaned.replace(/,/g, "");
    }
  } else if (lastComma !== -1) {
    cleaned = cleaned.replace(",", ".");
  }

  const num = Number(cleaned);
  return Number.isFinite(num) ? num : null;
}

export async function normalizeSpreadsheetFile(
  file: File,
  site: Site
): Promise<{ file: File; notes: string[]; table?: CsvTable }> {
  const lowerName = file.name.toLowerCase();
  if (lowerName.endsWith(".geojson") || lowerName.endsWith(".json")) {
    return { file, notes: [] };
  }

  const buffer = await file.arrayBuffer();
  const headerBytes = new Uint8Array(buffer.slice(0, 4));
  const isZipContainer =
    headerBytes[0] === 0x50 &&
    headerBytes[1] === 0x4b &&
    headerBytes[2] === 0x03 &&
    headerBytes[3] === 0x04;
  const isLegacyOleBinary =
    headerBytes[0] === 0xd0 &&
    headerBytes[1] === 0xcf &&
    headerBytes[2] === 0x11 &&
    headerBytes[3] === 0xe0;

  let rows: string[][] = [];
  const notes: string[] = [];

  if (isZipContainer) {
    rows = await parseExcelBuffer(buffer);
    notes.push("Excel → CSV standar");
  } else if (isLegacyOleBinary) {
    throw new Error(
      "Format Excel lama (.xls 97-2003) belum didukung. Simpan ulang berkas sebagai .xlsx (Excel Workbook) atau .csv lalu unggah kembali."
    );
  } else {
    const rawText = new TextDecoder("utf-8")
      .decode(buffer)
      .replace(/^\uFEFF/, "");
    if (/<table[\s>]/i.test(rawText)) {
      rows = parseHtmlTableRows(rawText);
      notes.push("Tabel Excel (.xls) → CSV standar");
    } else {
      const firstLine = rawText.split(/\r?\n/)[0] || "";
      const delimiter = detectDelimiter(firstLine);
      if (delimiter === ";") {
        notes.push("pemisah (;) → (,)");
      }
      rows = parseCsvRows(rawText, delimiter);
    }
  }

  if (rows.length < 2) {
    throw new Error("Berkas tidak memiliki baris data yang dapat dibaca.");
  }

  const normalizedKeys = rows[0].map((h) =>
    h
      .toLowerCase()
      .trim()
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^_|_$/g, "")
  );

  const hasExplicitTag = normalizedKeys.some((k) => EXPLICIT_TAG_KEYS.has(k));
  const hasExplicitSpecies = normalizedKeys.some(
    (k) => HEADER_ALIASES[k] === "species"
  );

  const keySet = new Set(normalizedKeys);
  const isLidarInventory =
    keySet.has("z_hag") && LIDAR_SIGNATURE_KEYS.some((k) => keySet.has(k));
  // pos_x/pos_y = posisi pangkal batang (atau puncak tajuk bila batang tidak
  // terdeteksi); x/y = puncak tajuk. Posisi pohon di peta memakai pangkal batang.
  const useStemPosition =
    isLidarInventory && keySet.has("pos_x") && keySet.has("pos_y");
  const lidarAliases: Record<string, string> = isLidarInventory
    ? {
        ...LIDAR_HEADER_ALIASES,
        ...(useStemPosition
          ? { pos_x: "longitude", pos_y: "latitude", x: "", y: "" }
          : {}),
      }
    : {};

  const ignoredColumns: string[] = [];
  const mappedHeaders = normalizedKeys.map((key) => {
    if (!key) return "";
    let mapped: string;
    if (key in lidarAliases) {
      mapped = lidarAliases[key];
    } else if (key === "pohon" || key === "nama_pohon") {
      mapped = hasExplicitTag && !hasExplicitSpecies ? "species" : "tag";
    } else {
      mapped = HEADER_ALIASES[key] || key;
    }
    // Kolom yang tidak dikenali backend akan membuat setiap baris ditolak,
    // jadi dibuang di sini dan dilaporkan sebagai kolom yang diabaikan.
    if (!mapped || (!BACKEND_COLUMNS.has(mapped) && !INTERNAL_COLUMNS.has(mapped))) {
      ignoredColumns.push(key);
      return "";
    }
    return mapped;
  });

  if (isLidarInventory) {
    notes.push("inventaris LiDAR terdeteksi");
  }

  normalizedKeys.forEach((rawKey, idx) => {
    const mapped = mappedHeaders[idx];
    if (!rawKey || !mapped) return;
    if (mapped === "__dbh_method__") {
      notes.push(`${rawKey} → measurement_method`);
    } else if (mapped === "__keliling_cm__") {
      notes.push(`${rawKey} → DBH = K / 3,14 (cm)`);
    } else if (mapped === "__keliling_m__") {
      notes.push(`${rawKey} → DBH = (K × 100) / 3,14 (cm)`);
    } else if (mapped === "__height_cm__") {
      notes.push(`${rawKey} → height_m (÷ 100)`);
    } else if (rawKey !== mapped) {
      notes.push(`${rawKey} → ${mapped}`);
    }
  });

  const hasKelilingCm = mappedHeaders.includes("__keliling_cm__");
  const hasKelilingM = mappedHeaders.includes("__keliling_m__");
  const hasHeightCm = mappedHeaders.includes("__height_cm__");
  const hasDbh = mappedHeaders.includes("dbh_cm");
  const hasHeightM = mappedHeaders.includes("height_m");

  const outputHeaders: string[] = [];
  for (const h of mappedHeaders) {
    if (!h) continue;
    if (h === "__keliling_cm__" || h === "__keliling_m__") {
      if (!hasDbh && !outputHeaders.includes("dbh_cm")) {
        outputHeaders.push("dbh_cm");
      }
    } else if (h === "__height_cm__") {
      if (!hasHeightM && !outputHeaders.includes("height_m")) {
        outputHeaders.push("height_m");
      }
    } else if (h === "__dbh_method__") {
      // ditangani di bawah sebagai measurement_method
    } else if (!outputHeaders.includes(h)) {
      outputHeaders.push(h);
    }
  }
  if (isLidarInventory) {
    for (const h of ["location_source", "measurement_method"]) {
      if (!outputHeaders.includes(h)) outputHeaders.push(h);
    }
  }

  if (ignoredColumns.length > 0) {
    const sample = ignoredColumns.slice(0, 4).join(", ");
    notes.push(
      `${ignoredColumns.length} kolom lain diabaikan (${sample}${
        ignoredColumns.length > 4 ? ", …" : ""
      })`
    );
  }

  // Tentukan Zona UTM otomatis dari lokasi situs (default Zona 49S / Yogyakarta)
  const refLon = Number.isFinite(site.longitude) ? site.longitude : 110.5;
  const refLat = Number.isFinite(site.latitude) ? site.latitude : -7.9;
  const utmZone = Math.floor((refLon + 180) / 6) + 1;
  let convertedUtm = false;

  const records: Record<string, string>[] = [];

  for (let r = 1; r < rows.length; r++) {
    const cells = rows[r];
    const record: Record<string, string> = {};

    mappedHeaders.forEach((col, idx) => {
      if (!col) return;
      let val = (cells[idx] ?? "").trim();
      if (NUMERIC_COLUMNS.has(col)) {
        const num = parseLocalizedNumber(val);
        val = num !== null ? String(num) : val;
      } else if (col === "condition" && val) {
        val = CONDITION_ALIASES[val.toLowerCase()] || val.toLowerCase();
      }
      if (val !== "" || !(col in record)) {
        record[col] = val;
      }
    });

    // Konversi otomatis koordinat UTM (meter) -> WGS84 (derajat)
    const rawLon = parseLocalizedNumber(record["longitude"] || "");
    const rawLat = parseLocalizedNumber(record["latitude"] || "");
    if (
      rawLon !== null &&
      rawLat !== null &&
      (Math.abs(rawLon) > 180 || Math.abs(rawLat) > 90)
    ) {
      const easting =
        rawLon > 2_000_000 && rawLat < 1_000_000 ? rawLat : rawLon;
      const northing =
        rawLon > 2_000_000 && rawLat < 1_000_000 ? rawLon : rawLat;
      const isSouth = northing > 1_000_000 ? true : refLat < 0;
      const wgs = utmToWgs84(easting, northing, utmZone, isSouth);
      record["longitude"] = String(wgs.lon);
      record["latitude"] = String(wgs.lat);
      convertedUtm = true;
    }

    if (hasKelilingCm || hasKelilingM) {
      const existingDbh = parseLocalizedNumber(record["dbh_cm"] || "");
      const kelilingCm = parseLocalizedNumber(record["__keliling_cm__"] || "");
      const kelilingM = parseLocalizedNumber(record["__keliling_m__"] || "");

      if (existingDbh === null) {
        if (kelilingCm !== null && kelilingCm > 0) {
          // Konstanta DBH mengikuti skripsi Nyamplung: D = K / 3,14.
          record["dbh_cm"] = String(kelilingCm / 3.14);
        } else if (kelilingM !== null && kelilingM > 0) {
          record["dbh_cm"] = String((kelilingM * 100) / 3.14);
        }
      }
      delete record["__keliling_cm__"];
      delete record["__keliling_m__"];
    }

    if (hasHeightCm) {
      const existingHeightM = parseLocalizedNumber(record["height_m"] || "");
      const heightCm = parseLocalizedNumber(record["__height_cm__"] || "");
      if (existingHeightM === null && heightCm !== null && heightCm > 0) {
        record["height_m"] = String(Number((heightCm / 100).toFixed(2)));
      }
      delete record["__height_cm__"];
    }

    if (isLidarInventory) {
      // Nilai LiDAR berpresisi floating point penuh; bulatkan ke 2 desimal.
      for (const col of ["dbh_cm", "height_m"]) {
        const num = parseLocalizedNumber(record[col] || "");
        if (num !== null) record[col] = String(Number(num.toFixed(2)));
      }
      const method = (record["__dbh_method__"] || "").trim();
      if (!(record["location_source"] || "").trim()) {
        record["location_source"] = "lidar";
      }
      if (!(record["measurement_method"] || "").trim()) {
        record["measurement_method"] = method ? `lidar_${method}` : "lidar";
      }
    }
    delete record["__dbh_method__"];

    records.push(record);
  }

  // Tag pohon dibuat konsisten antar survei: bila ada kolom plot, tag selalu
  // diberi awalan plot (P1 di plot 13 → 13-P1), tidak bergantung pada isi
  // berkas lain. Dengan begitu pengukuran ulang selalu cocok ke pohon yang sama.
  const usedTags = new Set<string>();
  let plotPrefixedCount = 0;
  let deduplicatedCount = 0;

  records.forEach((rec, idx) => {
    let baseTag = (rec["tag"] || "").trim() || `P${idx + 1}`;
    const plotVal = (rec["plot"] || "").trim();

    if (
      plotVal &&
      !baseTag.toLowerCase().startsWith(`${plotVal.toLowerCase()}-`)
    ) {
      baseTag = `${plotVal}-${baseTag}`;
      plotPrefixedCount++;
    }

    let finalTag = baseTag;
    let suffix = 2;
    while (usedTags.has(finalTag.toLowerCase())) {
      finalTag = `${baseTag}-${suffix}`;
      suffix++;
    }
    if (finalTag !== baseTag) {
      deduplicatedCount++;
    }
    usedTags.add(finalTag.toLowerCase());
    rec["tag"] = finalTag;
  });

  if (plotPrefixedCount > 0) {
    notes.push("tag diberi awalan plot (mis. P1 di plot 13 → 13-P1)");
  }
  if (deduplicatedCount > 0) {
    notes.push("penomoran otomatis tag berulang (mis. P1 → P1-2)");
  }

  if (convertedUtm) {
    const epsg = `${refLat < 0 ? "327" : "326"}${String(utmZone).padStart(
      2,
      "0"
    )}`;
    notes.push(
      `UTM Zona ${utmZone}${refLat < 0 ? "S" : "N"} (EPSG:${epsg}) → WGS84`
    );
  }

  const csvFileName = file.name.replace(/\.(xlsx|xls|ods)$/i, ".csv");

  return {
    file: recordsToCsvFile(outputHeaders, records, csvFileName),
    notes: [...new Set(notes)],
    table: { headers: outputHeaders, records, fileName: csvFileName },
  };
}

/* ---------- Gaya modal (portrait, bersih, animasi) ---------- */

const MODAL_CSS = `
@property --di-a{syntax:"<angle>";inherits:false;initial-value:0deg}
.dim-root{--di-ink:#1f2937;--di-ink2:#6b7280;--di-ink3:#9ca3af;--di-line:#e5e7eb;--di-line2:#d5d9e0;--di-canvas:#f4f5f7;--di-soft:#f9fafb;
--di-tint:color-mix(in srgb,var(--di-accent) 9%,#fff);--di-tint2:color-mix(in srgb,var(--di-accent) 18%,#fff);
--di-edge:color-mix(in srgb,var(--di-accent) 50%,#fff);--di-deep:color-mix(in srgb,var(--di-accent) 70%,#1f2937);
--di-shine:linear-gradient(100deg,var(--di-accent) 40%,var(--di-edge) 50%,var(--di-accent) 60%);
position:fixed;inset:0;z-index:60;display:grid;place-items:center;padding:16px;background:rgba(0,0,0,.28);
-webkit-backdrop-filter:blur(6px);backdrop-filter:blur(6px);color:var(--di-ink);animation:dim-fade .2s ease-out both}
.dim-root *,.dim-root *::before,.dim-root *::after{box-sizing:border-box}

.dim-modal{width:min(440px,100%);height:min(780px,calc(100vh - 32px));height:min(780px,calc(100dvh - 32px));display:flex;flex-direction:column;
background:var(--di-canvas);border:1px solid var(--di-line2);border-radius:18px;overflow:hidden;
box-shadow:0 28px 70px -18px rgba(16,24,40,.35),0 2px 8px rgba(16,24,40,.08);animation:dim-pop .3s cubic-bezier(.16,1,.3,1) both}

.dim-top{flex:none;display:flex;flex-direction:column;gap:14px;padding:16px 16px 14px;background:#fff;border-bottom:1px solid var(--di-line)}
.dim-head{display:flex;align-items:center;gap:12px}
.dim-head-ic{flex:none;width:38px;height:38px;border-radius:11px;display:grid;place-items:center;background:var(--di-tint);color:var(--di-accent)}
.dim-head-tx{flex:1;min-width:0}
.dim-title{margin:0;font-size:15.5px;font-weight:600;letter-spacing:-.1px}
.dim-sub{margin-top:2px;font-size:12.5px;color:var(--di-ink2);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.dim-x{flex:none;width:32px;height:32px;border:0;border-radius:9px;background:transparent;color:var(--di-ink2);display:grid;place-items:center;cursor:pointer;transition:background-color .15s,color .15s}
.dim-x:hover{background:var(--di-canvas);color:var(--di-ink)}
.dim-x:focus-visible{outline:2px solid var(--di-accent);outline-offset:1px}
.dim-x svg{transition:transform .25s}
.dim-x:hover svg{transform:rotate(90deg)}
.dim-x-gap{flex:none;width:32px}

.dim-tabs{position:relative;display:grid;grid-template-columns:repeat(3,1fr);padding:3px;border-radius:12px;background:var(--di-canvas)}
.dim-tab-ind{position:absolute;top:3px;bottom:3px;left:3px;width:calc((100% - 6px) / 3);border-radius:9px;background:#fff;box-shadow:0 1px 2px rgba(16,24,40,.14);
transform:translateX(calc(var(--di-i,0) * 100%));transition:transform .34s cubic-bezier(.3,1.25,.4,1)}
.dim-tab{position:relative;z-index:1;display:flex;align-items:center;justify-content:center;gap:7px;height:34px;border:0;border-radius:9px;background:transparent;
color:var(--di-ink2);font:inherit;font-size:13px;font-weight:500;cursor:pointer;transition:color .2s}
.dim-tab:hover:not(:disabled){color:var(--di-ink)}
.dim-tab:focus-visible{outline:2px solid var(--di-accent);outline-offset:1px}
.dim-tab:disabled{cursor:not-allowed}
.dim-tab.is-on{color:var(--di-ink);font-weight:600}
.dim-tab svg{transition:color .2s,transform .3s}
.dim-tab.is-on svg{color:var(--di-accent);transform:scale(1.1)}

.dim-steps{list-style:none;margin:0;padding:0;display:flex;align-items:center;flex-wrap:nowrap;gap:4px}
.dim-chev{color:var(--di-ink3);display:inline-flex}
.dim-step{display:inline-flex;align-items:center;gap:4px;height:26px;padding:0 9px;border-radius:999px;background:#eef0f3;color:var(--di-ink2);
font-size:12.5px;font-weight:600;white-space:nowrap;transition:background-color .3s,color .3s}
.dim-step.is-done{background:var(--di-tint2);color:var(--di-deep)}
.dim-step.is-done svg{animation:dim-pop-in .4s cubic-bezier(.3,1.6,.5,1) both}
.dim-step.is-active{color:#fff;background-image:var(--di-shine);background-size:300% 100%;animation:dim-sheen 1.6s linear infinite}

.dim-bodywrap{position:relative;flex:1 1 auto;min-height:0}
.dim-body{height:100%;overflow-y:auto;overscroll-behavior:contain;padding:16px}
.dim-pane{display:flex;flex-direction:column;gap:12px;animation:dim-pane .28s cubic-bezier(.16,1,.3,1) both}
.dim-pane>*{flex:none}
.dim-enter{animation:dim-swap .38s cubic-bezier(.16,1,.3,1) both}

.dim-drop{position:relative;display:flex;flex-direction:column;align-items:center;gap:4px;padding:26px 18px;text-align:center;background:#fff;
border:1px solid var(--di-line2);border-radius:16px;cursor:pointer;transition:border-color .2s,background-color .2s,box-shadow .2s,transform .2s}
.dim-drop:hover{border-color:var(--di-edge);background:var(--di-tint)}
.dim-drop:focus-within{border-color:var(--di-accent);box-shadow:0 0 0 3px var(--di-tint2)}
.dim-drop.is-filled{border-color:var(--di-edge);background:var(--di-tint)}
.dim-drop.is-drag{border-color:var(--di-accent);background:var(--di-tint2);transform:scale(1.015);box-shadow:0 0 0 4px var(--di-tint)}
.dim-drop.is-off{cursor:not-allowed}
.dim-drop-ic{width:52px;height:52px;margin-bottom:8px;border-radius:15px;display:grid;place-items:center;background:var(--di-tint);color:var(--di-accent);
transition:transform .25s cubic-bezier(.3,1.4,.5,1),background-color .2s,color .2s}
.dim-drop:hover .dim-drop-ic{transform:translateY(-3px) scale(1.05)}
.dim-drop.is-filled .dim-drop-ic{background:var(--di-accent);color:#fff;animation:dim-pop-in .4s cubic-bezier(.3,1.6,.5,1) both}
.dim-drop.is-drag .dim-drop-ic{background:#fff;color:var(--di-accent);animation:dim-bounce .7s ease-in-out infinite}
.dim-drop-t{display:block;max-width:100%;font-size:14px;font-weight:600;word-break:break-all}
.dim-drop-h{display:block;max-width:310px;font-size:12.5px;line-height:1.5;color:var(--di-ink2)}
.dim-drop-m{margin-top:4px}
.dim-sr{position:absolute;width:1px;height:1px;opacity:0;pointer-events:none}

.dim-card{background:#fff;border:1px solid var(--di-line);border-radius:14px;overflow:hidden}
.dim-pad{padding:14px}
.dim-card-top{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:14px 14px 12px}
.dim-card-h{display:flex;align-items:center;gap:8px;font-size:13.5px;font-weight:600}
.dim-card-h svg{color:var(--di-accent);flex:none}
.dim-muted{margin:0;font-size:12.5px;line-height:1.5;color:var(--di-ink2)}
.dim-note{display:flex;gap:8px;align-items:flex-start;padding:0 14px 12px;font-size:12.5px;line-height:1.5;color:var(--di-ink2)}
.dim-note svg{flex:none;margin-top:2px;color:var(--di-ink3)}

.dim-fields{display:flex;flex-direction:column;gap:14px}
.dim-field{display:flex;flex-direction:column;gap:6px}
.dim-label{font-size:12.5px;font-weight:600}
.dim-label i{font-style:normal;font-weight:400;color:var(--di-ink2)}
.dim-input{display:block;width:100%;height:40px;padding:0 12px;border:1px solid var(--di-line2);border-radius:10px;background:#fff;color:var(--di-ink);
font:inherit;font-size:13.5px;outline:none;transition:border-color .15s,box-shadow .15s}
.dim-input::placeholder{color:var(--di-ink3)}
.dim-input:hover:not(:disabled){border-color:var(--di-ink3)}
.dim-input:focus{border-color:var(--di-accent);box-shadow:0 0 0 3px var(--di-tint2)}
.dim-input:disabled{background:var(--di-canvas);color:var(--di-ink2);cursor:not-allowed}
.dim-input.is-sm{height:34px;font-size:13px}
select.dim-input{appearance:none;-webkit-appearance:none;padding-right:34px;cursor:pointer;background-repeat:no-repeat;background-position:right 12px center;
background-image:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='16' height='16' viewBox='0 0 24 24' fill='none' stroke='%236b7280' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='m6 9 6 6 6-6'/%3E%3C/svg%3E")}
.dim-row2{display:grid;grid-template-columns:minmax(0,1fr) 120px;gap:10px}

.dim-chips{display:flex;flex-wrap:wrap;gap:6px;margin-top:10px}
.dim-chip{padding:4px 9px;border-radius:8px;background:var(--di-tint);color:var(--di-deep);font-size:12px;font-weight:500;line-height:1.35;animation:dim-pop-in .3s cubic-bezier(.3,1.4,.5,1) both}
.dim-badge{display:inline-flex;align-items:center;height:22px;padding:0 9px;border-radius:999px;font-size:12px;font-weight:600;white-space:nowrap}
.dim-badge-green{background:var(--di-tint2);color:var(--di-deep)}
.dim-badge-blue{background:#e5eefc;color:#1e4fb3}
.dim-badge-red{background:#fbe4e1;color:#a12a1f}
.dim-badge-amber{background:#fdf0cf;color:#8a5a00}

.dim-alert{display:flex;gap:10px;align-items:flex-start;padding:11px 13px;border-radius:12px;background:#fbe4e1;color:#a12a1f;font-size:13px;line-height:1.5;animation:dim-shake .4s}
.dim-alert svg{flex:none;margin-top:2px}

.dim-stats{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px;padding:0 14px 14px}
.dim-stat{padding:10px 12px;border-radius:11px;background:var(--di-canvas)}
.dim-stat-l{font-size:12px;color:var(--di-ink2)}
.dim-stat-v{margin-top:2px;font-size:24px;font-weight:650;line-height:1.15;letter-spacing:-.4px;font-variant-numeric:tabular-nums}
.dim-stat.is-green .dim-stat-v{color:var(--di-deep)}
.dim-stat.is-blue .dim-stat-v{color:#1e4fb3}
.dim-errs{max-height:120px;overflow-y:auto;padding:9px 14px;background:#fbe4e1;color:#a12a1f;font-size:12.5px;line-height:1.55}

.dim-tablewrap{overflow-x:auto;border-top:1px solid var(--di-line)}
.dim-table{width:100%;border-collapse:collapse}
.dim-table th{padding:8px 12px;text-align:left;background:var(--di-soft);color:var(--di-ink2);font-size:12px;font-weight:600;white-space:nowrap}
.dim-table td{padding:9px 12px;border-top:1px solid var(--di-line);font-size:13px;white-space:nowrap}
.dim-table tbody tr{transition:background-color .15s}
.dim-table tbody tr:hover{background:var(--di-soft)}

.dim-sp-tools{display:flex;flex-direction:column;gap:8px;padding:12px 14px}
.dim-sp-acts{display:flex;flex-wrap:wrap;align-items:center;gap:8px}
.dim-check-l{display:inline-flex;align-items:center;gap:7px;font-size:12.5px;color:var(--di-ink2);cursor:pointer}
.dim-check-l input{margin:0;accent-color:var(--di-accent)}
.dim-sp-bar{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:8px 14px;background:var(--di-soft);border-top:1px solid var(--di-line);font-size:12.5px;color:var(--di-ink2)}
.dim-sp-list{max-height:300px;overflow-y:auto;overscroll-behavior:contain}
.dim-sp-row{display:grid;grid-template-columns:auto minmax(0,1fr) minmax(0,1.4fr);align-items:center;gap:10px;padding:8px 14px;border-top:1px solid var(--di-line);background:#fff;transition:background-color .15s}
.dim-sp-row.is-sel{background:var(--di-tint)}
.dim-sp-row input[type=checkbox]{margin:0;accent-color:var(--di-accent)}
.dim-sp-tag{display:flex;align-items:center;gap:6px;min-width:0;font-size:13px;font-weight:600}
.dim-sp-tag span:first-child{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.dim-sp-meta{font-size:12px;color:var(--di-ink2)}
.dim-sp-empty{padding:16px 14px;font-size:13px;color:var(--di-ink2)}
.dim-sp-more{padding:10px 14px;border-top:1px solid var(--di-line);text-align:center}
.dim-sp-dirty{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px;padding:10px 14px;background:var(--di-soft);border-top:1px solid var(--di-line);font-size:12.5px}
.dim-sp-dirty>span:last-child{display:inline-flex;gap:8px}

.dim-btn{display:inline-flex;align-items:center;justify-content:center;gap:8px;border:1px solid transparent;font:inherit;font-weight:600;white-space:nowrap;cursor:pointer;
transition:background-color .15s,border-color .15s,box-shadow .2s,filter .15s,transform .12s}
.dim-btn:active:not(:disabled){transform:scale(.97)}
.dim-btn:focus-visible{outline:2px solid var(--di-accent);outline-offset:2px}
.dim-btn-md{height:42px;padding:0 18px;border-radius:11px;font-size:14px}
.dim-btn-sm{height:32px;padding:0 12px;border-radius:9px;font-size:12.5px}
.dim-btn-grow{flex:1}
.dim-btn-primary{background:var(--di-accent);color:#fff;box-shadow:0 1px 2px rgba(16,24,40,.18),inset 0 1px 0 rgba(255,255,255,.18)}
.dim-btn-primary:hover:not(:disabled){filter:brightness(1.07);box-shadow:0 8px 18px -8px var(--di-accent),inset 0 1px 0 rgba(255,255,255,.18)}
.dim-btn-secondary{background:#fff;border-color:var(--di-line2);color:var(--di-ink)}
.dim-btn-secondary:hover:not(:disabled){background:var(--di-canvas)}
.dim-btn:disabled{cursor:not-allowed;background:#eceef1;border-color:transparent;color:var(--di-ink3);box-shadow:none}

.dim-foot{flex:none;display:flex;flex-direction:column;gap:10px;padding:12px 16px 16px;background:#fff;border-top:1px solid var(--di-line)}
.dim-foot-note{display:flex;align-items:center;gap:6px;font-size:12.5px;color:#8a5a00;animation:dim-pane .25s cubic-bezier(.16,1,.3,1) both}
.dim-foot-row{display:flex;gap:8px}

.dim-stage{position:absolute;inset:0;z-index:5;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:16px;padding:28px 24px;
text-align:center;background:var(--di-canvas);animation:dim-fade .22s ease-out both}
.dim-orb{position:relative;width:96px;height:96px;margin-bottom:6px;border-radius:28px;display:grid;place-items:center;background:#fff;color:var(--di-accent);
border:1px solid var(--di-line);box-shadow:0 10px 26px -10px rgba(16,24,40,.25);transition:background-color .3s}
.dim-orb::before{content:"";position:absolute;inset:-5px;padding:3px;border-radius:33px;background:conic-gradient(from var(--di-a),var(--di-tint2),var(--di-accent));
-webkit-mask:linear-gradient(#000 0 0) content-box,linear-gradient(#000 0 0);-webkit-mask-composite:xor;mask:linear-gradient(#000 0 0) content-box exclude,linear-gradient(#000 0 0);
mask-composite:exclude;animation:dim-sweep 1.15s linear infinite}
.dim-orb.is-process::before{animation-duration:1.8s}
.dim-orb.is-done{background:var(--di-tint)}
.dim-orb.is-done::before{animation:none;background:var(--di-accent)}
.dim-orb.is-done::after{content:"";position:absolute;inset:-5px;border-radius:33px;border:2px solid var(--di-accent);animation:dim-burst .9s ease-out both}
.dim-float{animation:dim-float 1.4s ease-in-out infinite}
.dim-breathe{animation:dim-breathe 1.6s ease-in-out infinite}
.dim-check path{stroke-dasharray:24;stroke-dashoffset:24;animation:dim-draw .5s .12s ease-out forwards}
.dim-pct{font-size:48px;font-weight:650;line-height:1;letter-spacing:-1.4px;font-variant-numeric:tabular-nums}
.dim-pct small{margin-left:3px;font-size:20px;font-weight:600;letter-spacing:0;color:var(--di-ink2)}
.dim-stage-t{font-size:19px;font-weight:600;letter-spacing:-.2px;animation:dim-swap .3s both}
.dim-stage-l{max-width:310px;font-size:13.5px;line-height:1.5;color:var(--di-ink2);animation:dim-swap .3s both}
.dim-bar{position:relative;width:min(300px,100%);height:8px;border-radius:8px;background:#e1e4e9;overflow:hidden}
.dim-bar i{position:absolute;left:0;top:0;bottom:0;border-radius:8px;background-image:var(--di-shine);background-size:300% 100%;animation:dim-sheen 1.5s linear infinite}
.dim-bar.is-ind i{width:38%;animation:dim-glide 1.3s cubic-bezier(.45,0,.25,1) infinite,dim-sheen 1.5s linear infinite}
.dim-bar.is-done i{animation:none;background-image:none;background-color:var(--di-accent)}
.dim-meta{display:flex;flex-wrap:wrap;justify-content:center;gap:6px}
.dim-meta span{padding:4px 10px;border-radius:8px;background:#fff;border:1px solid var(--di-line);font-size:12px;color:var(--di-ink2);font-variant-numeric:tabular-nums}
.dim-tip{min-height:20px;font-size:12.5px;color:var(--di-deep);animation:dim-swap .35s both}

@keyframes dim-fade{from{opacity:0}to{opacity:1}}
@keyframes dim-pop{from{opacity:0;transform:translateY(12px) scale(.97)}to{opacity:1;transform:none}}
@keyframes dim-sheet{from{opacity:0;transform:translateY(40px)}to{opacity:1;transform:none}}
@keyframes dim-pane{from{opacity:0;transform:translateX(10px)}to{opacity:1;transform:none}}
@keyframes dim-sweep{to{--di-a:360deg}}
@keyframes dim-float{0%,100%{transform:translateY(4px)}50%{transform:translateY(-5px)}}
@keyframes dim-breathe{0%,100%{transform:scale(1)}50%{transform:scale(1.15)}}
@keyframes dim-sheen{from{background-position:0 0}to{background-position:100% 0}}
@keyframes dim-glide{from{transform:translateX(-110%)}to{transform:translateX(280%)}}
@keyframes dim-draw{to{stroke-dashoffset:0}}
@keyframes dim-burst{from{opacity:.9;transform:scale(1)}to{opacity:0;transform:scale(1.5)}}
@keyframes dim-swap{from{opacity:0;transform:translateY(6px)}to{opacity:1;transform:none}}
@keyframes dim-shake{0%,100%{transform:translateX(0)}25%{transform:translateX(-5px)}50%{transform:translateX(4px)}75%{transform:translateX(-2px)}}
@keyframes dim-bounce{0%,100%{transform:translateY(0)}50%{transform:translateY(-6px)}}
@keyframes dim-pop-in{from{transform:scale(0)}to{transform:scale(1)}}

@media (max-width:520px){
  .dim-root{padding:0;place-items:end center}
  .dim-modal{width:100%;height:min(94vh,780px);height:min(94dvh,780px);border-radius:18px 18px 0 0;animation-name:dim-sheet}
}
@media (prefers-reduced-motion:reduce){
  .dim-root *,.dim-root *::before,.dim-root *::after{animation-duration:.01ms!important;animation-iteration-count:1!important;transition-duration:.01ms!important}
}
`;

/* ---------- Teks status tiap tahap ---------- */

const TIPS = {
  csvCheck: [
    "Memeriksa kolom, satuan, dan koordinat",
    "Mencocokkan tag dengan pohon yang sudah terdaftar",
    "Menghitung karbon sementara untuk pratinjau",
  ],
  csvSave: [
    "Menjumlahkan karbon tiap batang per pohon",
    "Menyimpan pohon ke peta survei",
  ],
  tif: ["Membaca georeferensi dan CRS", "Menghitung statistik band"],
  lidar: ["Mengindeks point cloud", "Menyiapkan pratinjau 3D"],
};

/** Nama survei/situs kadang memuat tanda "·"; di tampilan ini diganti koma agar tanpa titik. */
const plainName = (name: string) => name.replace(/\s*[·•]\s*/g, ", ");

/** Label proses dari helper upload diakhiri tanda titik/elipsis; di tampilan ini dibuang. */
const cleanLabel = (label: string) =>
  (label || "").replace(/[….]+\s*$/, "").trim();

function formatEta(seconds: number): string {
  if (seconds < 60) return `${seconds} dtk`;
  return `${Math.ceil(seconds / 60)} mnt`;
}

/* ---------- Hook animasi ---------- */

/** Angka yang bergerak halus menuju nilai target. */
function useSmooth(target: number, initial: number = target) {
  const [value, setValue] = useState(initial);
  const current = useRef(initial);
  useEffect(() => {
    let raf = 0;
    const step = () => {
      const diff = target - current.current;
      if (Math.abs(diff) < 0.05) {
        current.current = target;
        setValue(target);
        return;
      }
      current.current += diff * 0.14;
      setValue(current.current);
      raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [target]);
  return value;
}

/** Berganti otomatis antar teks status. */
function useRotating(list: string[], ms = 2600) {
  const [index, setIndex] = useState(0);
  useEffect(() => {
    setIndex(0);
    if (list.length < 2) return;
    const id = window.setInterval(() => setIndex((n) => n + 1), ms);
    return () => window.clearInterval(id);
  }, [list, ms]);
  return list.length ? list[index % list.length] : "";
}

/* ---------- Komponen tampilan ---------- */

function Button({
  variant = "primary",
  size = "md",
  grow,
  disabled,
  onClick,
  children,
}: {
  variant?: "primary" | "secondary";
  size?: "md" | "sm";
  grow?: boolean;
  disabled?: boolean;
  onClick?: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      className={`dim-btn dim-btn-${variant} dim-btn-${size}${
        grow ? " dim-btn-grow" : ""
      }`}
      disabled={disabled}
      onClick={onClick}
    >
      {children}
    </button>
  );
}

function Field({
  label,
  optional,
  children,
}: {
  label: string;
  optional?: boolean;
  children: ReactNode;
}) {
  return (
    <label className="dim-field">
      <span className="dim-label">
        {label}
        {optional && <i> (opsional)</i>}
      </span>
      {children}
    </label>
  );
}

function Alert({ children }: { children: ReactNode }) {
  return (
    <div role="alert" className="dim-alert">
      <AlertCircle size={16} />
      <span>{children}</span>
    </div>
  );
}

function Dropzone({
  icon: Icon,
  title,
  hint,
  meta,
  filled,
  dragging,
  disabled,
  dragHandlers,
  children,
}: {
  icon: LucideIcon;
  title: string;
  hint: string;
  meta?: string;
  filled: boolean;
  dragging?: boolean;
  disabled: boolean;
  dragHandlers?: {
    onDragOver: (e: DragEvent) => void;
    onDragLeave: () => void;
    onDrop: (e: DragEvent) => void;
  };
  children: ReactNode;
}) {
  const showCheck = filled && !dragging;
  return (
    <label
      {...dragHandlers}
      className={`dim-drop${filled ? " is-filled" : ""}${
        dragging ? " is-drag" : ""
      }${disabled ? " is-off" : ""}`}
    >
      <span className="dim-drop-ic">
        {showCheck ? (
          <Check size={24} strokeWidth={2.4} />
        ) : (
          <Icon size={24} strokeWidth={1.8} />
        )}
      </span>
      <span className="dim-drop-t">{title}</span>
      {meta && (
        <span className="dim-badge dim-badge-green dim-drop-m">{meta}</span>
      )}
      <span className="dim-drop-h">{hint}</span>
      {children}
    </label>
  );
}

function Segmented({
  items,
  value,
  disabled,
  onChange,
}: {
  items: { key: ImportTab; label: string; icon: LucideIcon }[];
  value: ImportTab;
  disabled: boolean;
  onChange: (key: ImportTab) => void;
}) {
  const index = Math.max(
    0,
    items.findIndex((item) => item.key === value)
  );
  return (
    <div
      role="tablist"
      className="dim-tabs"
      style={{ "--di-i": index } as CSSProperties}
    >
      <span className="dim-tab-ind" aria-hidden="true" />
      {items.map(({ key, label, icon: Icon }) => {
        const selected = value === key;
        return (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={selected}
            disabled={disabled}
            className={`dim-tab${selected ? " is-on" : ""}`}
            onClick={() => onChange(key)}
          >
            <Icon size={15} strokeWidth={2} />
            {label}
          </button>
        );
      })}
    </div>
  );
}

/** Tahap impor: label status berurutan, tahap aktif berkilau, tahap selesai diberi centang. */
function Steps({ labels, states }: { labels: string[]; states: StepState[] }) {
  return (
    <ol className="dim-steps" aria-label="Tahap impor">
      {labels.map((label, i) => {
        const state = states[i];
        return (
          <li
            key={label}
            style={{ display: "contents" }}
            aria-current={state === "active" ? "step" : undefined}
          >
            {i > 0 && (
              <span className="dim-chev" aria-hidden="true">
                <ChevronRight size={12} />
              </span>
            )}
            <span
              className={`dim-step${
                state === "done"
                  ? " is-done"
                  : state === "active"
                  ? " is-active"
                  : ""
              }`}
            >
              {state === "done" && <Check size={13} strokeWidth={2.6} />}
              {label}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

function StatTile({
  label,
  value,
  tone,
}: {
  label: string;
  value: number;
  tone?: "green" | "blue";
}) {
  const shown = useSmooth(Number.isFinite(value) ? value : 0, 0);
  return (
    <div className={`dim-stat${tone ? ` is-${tone}` : ""}`}>
      <div className="dim-stat-l">{label}</div>
      <div className="dim-stat-v">{Math.round(shown)}</div>
    </div>
  );
}

type Stage = "upload" | "process" | "done";

/** Layar proses: ikon berputar, persentase bergerak halus, teks status bergantian, lalu centang selesai. */
function LoadingStage({
  stage,
  state,
  tips,
  doneMessage,
  processIcon: ProcessIcon,
  canCancel,
  onCancel,
}: {
  stage: Stage;
  state: UploadProgressState;
  tips: string[];
  doneMessage: string;
  processIcon: LucideIcon;
  canCancel: boolean;
  onCancel: () => void;
}) {
  const percent = Math.max(0, Math.min(100, state.percent || 0));
  const pct = useSmooth(stage === "done" ? 100 : percent);
  const tip = useRotating(stage === "process" ? tips : []);
  const label =
    stage === "done"
      ? doneMessage
      : cleanLabel(state.label) ||
        (stage === "upload" ? "Mengirim berkas ke server" : "Memproses data");
  const remaining =
    state.speedBps > 0 && state.totalBytes > state.loadedBytes
      ? Math.ceil((state.totalBytes - state.loadedBytes) / state.speedBps)
      : null;

  return (
    <div className="dim-stage" role="status" aria-live="polite">
      <div className={`dim-orb is-${stage}`}>
        {stage === "done" ? (
          <svg
            className="dim-check"
            width="42"
            height="42"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.6"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="M5 12.5l4.5 4.5L19 7.5" />
          </svg>
        ) : stage === "upload" ? (
          <UploadCloud size={38} strokeWidth={1.8} className="dim-float" />
        ) : (
          <ProcessIcon size={38} strokeWidth={1.8} className="dim-breathe" />
        )}
      </div>

      {stage === "upload" && (
        <div className="dim-pct">
          {Math.round(pct)}
          <small>%</small>
        </div>
      )}
      {stage === "process" && (
        <div className="dim-stage-t">Sedang memproses</div>
      )}
      {stage === "done" && <div className="dim-stage-t">Impor selesai</div>}

      <div className="dim-stage-l" key={label}>
        {label}
      </div>

      <div
        className={`dim-bar${
          stage === "process" ? " is-ind" : stage === "done" ? " is-done" : ""
        }`}
      >
        <i
          style={
            stage === "process" ? undefined : { width: `${Math.max(pct, 3)}%` }
          }
        />
      </div>

      {stage === "upload" && state.totalBytes > 0 && (
        <div className="dim-meta">
          <span>
            {formatBytes(state.loadedBytes)} dari{" "}
            {formatBytes(state.totalBytes)}
          </span>
          {state.speedBps > 0 && <span>{formatBytes(state.speedBps)}/dtk</span>}
          {remaining !== null && <span>sisa {formatEta(remaining)}</span>}
        </div>
      )}

      {stage === "process" && tip && (
        <div className="dim-tip" key={tip}>
          {tip}
        </div>
      )}

      {canCancel && stage !== "done" && (
        <Button variant="secondary" size="sm" onClick={onCancel}>
          Batalkan
        </Button>
      )}
    </div>
  );
}

/**
 * Edit spesies sebelum data disimpan.
 * Bisa untuk semua baris, untuk baris terpilih (mis. semua batang dari satu tanaman),
 * atau satu per satu. Perubahan baru dikirim setelah "Terapkan perubahan".
 */
function SpeciesEditor({
  table,
  draft,
  dirtyCount,
  busy,
  onDraft,
  onApply,
}: {
  table: CsvTable;
  draft: string[];
  dirtyCount: number;
  busy: boolean;
  onDraft: (next: string[]) => void;
  onApply: () => void;
}) {
  const [selected, setSelected] = useState<Set<number>>(() => new Set());
  const [bulk, setBulk] = useState("");
  const [onlyEmpty, setOnlyEmpty] = useState(false);
  const [filter, setFilter] = useState("");
  const [limit, setLimit] = useState(50);

  const total = table.records.length;
  const q = filter.trim().toLowerCase();
  const matches: number[] = [];
  for (let i = 0; i < total; i++) {
    if (!q) {
      matches.push(i);
      continue;
    }
    const r = table.records[i];
    if (
      (r.tag || "").toLowerCase().includes(q) ||
      (r.plot || "").toLowerCase().includes(q) ||
      (draft[i] || "").toLowerCase().includes(q)
    ) {
      matches.push(i);
    }
  }
  const shown = matches.slice(0, limit);
  const allMatchedSelected =
    matches.length > 0 && matches.every((i) => selected.has(i));
  const value = bulk.trim();
  const knownSpecies = Array.from(
    new Set(draft.map((s) => s.trim()).filter(Boolean))
  ).slice(0, 30);

  const setMany = (indices: number[]) => {
    const next = draft.slice();
    indices.forEach((i) => {
      next[i] = value;
    });
    onDraft(next);
  };

  const toggleOne = (i: number) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(i)) next.delete(i);
      else next.add(i);
      return next;
    });

  const toggleMatches = () =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (allMatchedSelected) matches.forEach((i) => next.delete(i));
      else matches.forEach((i) => next.add(i));
      return next;
    });

  const allIndices = table.records.map((_, i) => i);

  return (
    <div className="dim-card">
      <div className="dim-pad" style={{ paddingBottom: 0 }}>
        <div className="dim-card-h">
          <Leaf size={16} />
          Edit spesies
        </div>
        <p className="dim-muted" style={{ marginTop: 4 }}>
          Atur satu spesies untuk semua baris, atau centang beberapa baris
          (misalnya semua batang dari satu tanaman). Setiap baris juga bisa
          diubah sendiri.
        </p>
      </div>

      <div className="dim-sp-tools">
        <input
          className="dim-input"
          list="import-species-options"
          value={bulk}
          disabled={busy}
          onChange={(e) => setBulk(e.target.value)}
          placeholder="Nama spesies, contoh: Calophyllum inophyllum"
          aria-label="Nama spesies yang diterapkan"
        />
        <datalist id="import-species-options">
          {knownSpecies.map((s) => (
            <option key={s} value={s} />
          ))}
        </datalist>
        <div className="dim-sp-acts">
          <Button
            size="sm"
            variant="primary"
            disabled={!value || busy}
            onClick={() =>
              setMany(
                allIndices.filter((i) => !onlyEmpty || !(draft[i] || "").trim())
              )
            }
          >
            Terapkan ke semua ({total})
          </Button>
          <Button
            size="sm"
            variant="secondary"
            disabled={!value || selected.size === 0 || busy}
            onClick={() => setMany(Array.from(selected))}
          >
            Terapkan ke {selected.size} dipilih
          </Button>
          <label className="dim-check-l">
            <input
              type="checkbox"
              checked={onlyEmpty}
              disabled={busy}
              onChange={(e) => setOnlyEmpty(e.target.checked)}
            />
            Hanya yang masih kosong
          </label>
        </div>
        <input
          className="dim-input"
          value={filter}
          disabled={busy}
          onChange={(e) => {
            setFilter(e.target.value);
            setLimit(50);
          }}
          placeholder="Cari tag, plot, atau spesies"
          aria-label="Cari baris"
        />
      </div>

      <div className="dim-sp-bar">
        <label className="dim-check-l">
          <input
            type="checkbox"
            checked={allMatchedSelected}
            disabled={busy || matches.length === 0}
            onChange={toggleMatches}
          />
          Pilih semua yang cocok
        </label>
        <span>
          {matches.length} dari {total} baris
        </span>
      </div>

      <div className="dim-sp-list">
        {shown.length === 0 && (
          <div className="dim-sp-empty">Tidak ada baris yang cocok.</div>
        )}
        {shown.map((i) => {
          const rec = table.records[i];
          const changed =
            (draft[i] || "").trim() !== (rec.species || "").trim();
          const meta = [
            rec.plot ? `Plot ${rec.plot}` : "",
            rec.dbh_cm ? `DBH ${rec.dbh_cm} cm` : "",
          ]
            .filter(Boolean)
            .join(", ");
          return (
            <div
              key={i}
              className={`dim-sp-row${selected.has(i) ? " is-sel" : ""}`}
            >
              <input
                type="checkbox"
                checked={selected.has(i)}
                disabled={busy}
                onChange={() => toggleOne(i)}
                aria-label={`Pilih ${rec.tag}`}
              />
              <div style={{ minWidth: 0 }}>
                <div className="dim-sp-tag">
                  <span>{rec.tag}</span>
                  {changed && (
                    <span className="dim-badge dim-badge-amber">Diubah</span>
                  )}
                </div>
                {meta && <div className="dim-sp-meta">{meta}</div>}
              </div>
              <input
                className="dim-input is-sm"
                list="import-species-options"
                value={draft[i] || ""}
                disabled={busy}
                onChange={(e) => {
                  const next = draft.slice();
                  next[i] = e.target.value;
                  onDraft(next);
                }}
                placeholder="Belum ada spesies"
                aria-label={`Spesies ${rec.tag}`}
              />
            </div>
          );
        })}
        {matches.length > shown.length && (
          <div className="dim-sp-more">
            <Button
              size="sm"
              variant="secondary"
              onClick={() => setLimit((n) => n + 50)}
            >
              Tampilkan 50 baris lagi
            </Button>
          </div>
        )}
      </div>

      {dirtyCount > 0 && (
        <div className="dim-sp-dirty">
          <span>{dirtyCount} baris diubah, belum diterapkan</span>
          <span>
            <Button
              size="sm"
              variant="secondary"
              disabled={busy}
              onClick={() => onDraft(table.records.map((r) => r.species || ""))}
            >
              Batalkan
            </Button>
            <Button
              size="sm"
              variant="primary"
              disabled={busy}
              onClick={onApply}
            >
              Terapkan perubahan
            </Button>
          </span>
        </div>
      )}
    </div>
  );
}

export default function DataImportModal({
  site,
  survey,
  onClose,
  onSaved,
}: {
  site: Site;
  survey: Survey;
  onClose: () => void;
  onSaved: (message: string) => void;
}) {
  const [tab, setTab] = useState<ImportTab>("csv");
  const [dragActive, setDragActive] = useState(false);
  const [importDone, setImportDone] = useState(false);
  const [doneMessage, setDoneMessage] = useState("");

  const activeXhrRef = useRef<XMLHttpRequest | null>(null);
  const [uploadState, setUploadState] =
    useState<UploadProgressState>(INITIAL_UPLOAD_STATE);

  // State Excel / CSV Pohon & Karbon
  const [csvFile, setCsvFile] = useState<File | null>(null);
  const [conversionNotes, setConversionNotes] = useState<string[]>([]);
  const [preview, setPreview] = useState<any | null>(null);
  const [csvCommitBusy, setCsvCommitBusy] = useState(false);
  const [csvError, setCsvError] = useState("");
  // Tabel hasil normalisasi + draf spesies per baris (untuk edit spesies)
  const [csvTable, setCsvTable] = useState<CsvTable | null>(null);
  const [speciesDraft, setSpeciesDraft] = useState<string[]>([]);
  const [editorKey, setEditorKey] = useState(0);

  // State Citra GeoTIFF (.tiff)
  const [tifFile, setTifFile] = useState<File | null>(null);
  const [layerName, setLayerName] = useState("");
  const [composite, setComposite] = useState("auto");
  const [crs, setCrs] = useState("");
  const [tifError, setTifError] = useState("");

  // State Pemindaian LiDAR (.las / .laz / .csv)
  const [lidarFile, setLidarFile] = useState<File | null>(null);
  const [scanName, setScanName] = useState("");
  const [coordState, setCoordState] = useState<"referenced" | "local">(
    "referenced"
  );
  const [lidarCrs, setLidarCrs] = useState("EPSG:32749");
  const [lidarUnits, setLidarUnits] = useState("m");
  const [lidarError, setLidarError] = useState("");

  const isUploading = uploadState.phase !== "idle";
  const isBusy = isUploading || csvCommitBusy || importDone;

  const speciesDirtyCount = csvTable
    ? csvTable.records.reduce(
        (n, rec, i) =>
          (speciesDraft[i] || "").trim() !== (rec.species || "").trim()
            ? n + 1
            : n,
        0
      )
    : 0;

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !isBusy) onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isBusy, onClose]);

  // Tampilkan tahap "Selesai" sebentar sebelum modal ditutup
  function finishImport(message: string) {
    setDoneMessage(message);
    setImportDone(true);
    window.setTimeout(() => onSaved(message), 1400);
  }

  function runPreview(file: File, label: string) {
    const fd = new FormData();
    fd.append("site_id", site.id);
    fd.append("survey_id", survey.id);
    fd.append("file", file);

    return uploadWithProgress<any>({
      url: "/imports/preview",
      formData: fd,
      processingLabel: label,
      onProgress: setUploadState,
      onXhrReady: (xhr) => {
        activeXhrRef.current = xhr;
      },
    });
  }

  async function handleCsvSelected(selected: File | null) {
    setCsvError("");
    setPreview(null);
    setConversionNotes([]);
    setCsvTable(null);
    setSpeciesDraft([]);
    setEditorKey((k) => k + 1);
    setCsvFile(selected);
    if (!selected) return;

    try {
      const {
        file: normalizedFile,
        notes,
        table,
      } = await normalizeSpreadsheetFile(selected, site);
      setConversionNotes(notes);
      if (table) {
        setCsvTable(table);
        setSpeciesDraft(table.records.map((rec) => rec.species || ""));
      }

      const res = await runPreview(
        normalizedFile,
        "Memvalidasi koordinat & kolom data…"
      );
      setPreview(res);
    } catch (e: any) {
      setCsvError(e?.message || "Gagal membaca berkas Excel / CSV.");
    } finally {
      activeXhrRef.current = null;
    }
  }

  // Kirim ulang tabel dengan spesies yang sudah diedit, lalu segarkan pratinjau
  async function applySpeciesEdits() {
    if (!csvTable) return;
    setCsvError("");
    const nextRecords = csvTable.records.map((rec, i) => ({
      ...rec,
      species: (speciesDraft[i] || "").trim(),
    }));
    const hasSpeciesColumn = csvTable.headers.includes("species");
    const headers =
      hasSpeciesColumn || !nextRecords.some((rec) => rec.species)
        ? csvTable.headers
        : [...csvTable.headers, "species"];

    try {
      const res = await runPreview(
        recordsToCsvFile(headers, nextRecords, csvTable.fileName),
        "Memperbarui pratinjau dengan spesies baru…"
      );
      setPreview(res);
      setCsvTable({ ...csvTable, headers, records: nextRecords });
      setSpeciesDraft(nextRecords.map((rec) => rec.species));
    } catch (e: any) {
      setCsvError(e?.message || "Gagal menerapkan perubahan spesies.");
    } finally {
      activeXhrRef.current = null;
    }
  }

  async function commitCsvImport() {
    if (!preview?.id) return;
    setCsvCommitBusy(true);
    setCsvError("");
    setUploadState({
      phase: "processing",
      percent: 100,
      loadedBytes: 0,
      totalBytes: 0,
      speedBps: 0,
      label: "Menghitung karbon per pohon & menyimpan ke peta…",
    });
    try {
      const res = await post<any>(`/imports/${preview.id}/commit`, {});
      const created = res?.trees_created ?? preview.valid_rows ?? 0;
      const remeasured = res?.trees_remeasured ?? 0;
      setUploadState(INITIAL_UPLOAD_STATE);
      finishImport(
        remeasured > 0
          ? `${created} pohon baru dan ${remeasured} pengukuran ulang berhasil disimpan ke ${survey.name}.`
          : `${created} data pohon berhasil disimpan ke ${survey.name}.`
      );
    } catch (e: any) {
      setUploadState(INITIAL_UPLOAD_STATE);
      setCsvError(e?.message || "Gagal menyimpan data ke survei.");
    } finally {
      setCsvCommitBusy(false);
    }
  }

  async function commitMultispectralUpload() {
    if (!tifFile) return;
    setTifError("");
    try {
      await uploadFileStreamWithProgress({
        url: `/surveys/${survey.id}/multispectral`,
        file: tifFile,
        params: {
          site_id: site.id,
          name: layerName.trim() || tifFile.name.replace(/\.[^.]+$/, ""),
          composite,
          crs: crs.trim(),
        },
        processingLabel: "Membaca georeferensi GeoTIFF & statistik band…",
        onProgress: setUploadState,
        onXhrReady: (xhr) => {
          activeXhrRef.current = xhr;
        },
      });
      finishImport(`Layer GeoTIFF berhasil dipasang ke ${survey.name}.`);
    } catch (e: any) {
      setTifError(e?.message || "Gagal memproses berkas GeoTIFF.");
    } finally {
      activeXhrRef.current = null;
    }
  }

  async function commitLidarUpload() {
    if (!lidarFile) return;
    setLidarError("");
    try {
      await uploadFileStreamWithProgress({
        url: "/scans/stream",
        file: lidarFile,
        params: {
          site_id: site.id,
          survey_id: survey.id,
          name: scanName.trim() || lidarFile.name.replace(/\.[^.]+$/, ""),
          coordinate_state: coordState,
          crs: coordState === "referenced" ? lidarCrs.trim() : "",
          units: lidarUnits,
        },
        processingLabel: "Mengindeks point cloud LiDAR & pratinjau 3D…",
        onProgress: setUploadState,
        onXhrReady: (xhr) => {
          activeXhrRef.current = xhr;
        },
      });
      finishImport(`Pemindaian LiDAR berhasil diunggah ke ${survey.name}.`);
    } catch (e: any) {
      setLidarError(e?.message || "Gagal memproses berkas LiDAR.");
    } finally {
      activeXhrRef.current = null;
    }
  }

  // Pemilihan berkas (dipakai oleh input dan oleh drag and drop)
  function pickTif(f: File | null) {
    setTifError("");
    if (!f) {
      setTifFile(null);
      return;
    }
    if (!/\.tiff?$/i.test(f.name)) {
      setTifFile(null);
      setTifError("Format berkas harus .tif atau .tiff.");
      return;
    }
    if (f.size > MAX_UPLOAD_BYTES) {
      setTifFile(null);
      setTifError(
        `Ukuran GeoTIFF (${formatBytes(f.size)}) melebihi batas maksimal 5 GiB.`
      );
      return;
    }
    setTifFile(f);
    if (!layerName) {
      setLayerName(f.name.replace(/\.[^.]+$/, ""));
    }
  }

  function pickLidar(f: File | null) {
    setLidarError("");
    if (!f) {
      setLidarFile(null);
      return;
    }
    if (!/\.(las|laz|csv)$/i.test(f.name)) {
      setLidarFile(null);
      setLidarError("Format berkas harus .las, .laz, atau .csv.");
      return;
    }
    if (f.size > MAX_UPLOAD_BYTES) {
      setLidarFile(null);
      setLidarError(
        `Ukuran LiDAR (${formatBytes(f.size)}) melebihi batas maksimal 5 GiB.`
      );
      return;
    }
    setLidarFile(f);
    if (!scanName) {
      setScanName(f.name.replace(/\.[^.]+$/, ""));
    }
  }

  const dropHandlers = (onFile: (file: File) => void) => ({
    onDragOver: (e: DragEvent) => {
      e.preventDefault();
      if (!isBusy) setDragActive(true);
    },
    onDragLeave: () => setDragActive(false),
    onDrop: (e: DragEvent) => {
      e.preventDefault();
      setDragActive(false);
      if (isBusy) return;
      const dropped = e.dataTransfer.files?.[0] ?? null;
      if (dropped) onFile(dropped);
    },
  });

  const previewErrors: any[] = Array.isArray(preview?.errors)
    ? preview.errors
    : [];
  const previewRows: any[] = Array.isArray(preview?.preview)
    ? preview.preview
    : [];
  const remeasureCount: number =
    preview?.remeasure_count ??
    previewRows.filter((r) => r.kind === "remeasure").length;
  const newTreesCount: number =
    preview?.new_trees_count ??
    (preview?.valid_rows ?? previewRows.length) - remeasureCount;
  const canCommitCsv =
    Boolean(preview?.id) &&
    previewRows.length > 0 &&
    previewErrors.length === 0 &&
    speciesDirtyCount === 0;

  const canSubmit =
    tab === "csv"
      ? canCommitCsv
      : tab === "multispectral"
      ? Boolean(tifFile)
      : Boolean(
          lidarFile && (coordState === "local" || lidarCrs.trim().length > 0)
        );

  const stepLabels =
    tab === "csv"
      ? ["Mengunggah", "Menghitung karbon", "Selesai"]
      : ["Mengunggah", "Memproses", "Selesai"];

  const stepStates: StepState[] | null = importDone
    ? ["done", "done", "done"]
    : tab === "csv"
    ? csvCommitBusy
      ? ["done", "active", "pending"]
      : isUploading
      ? ["active", "pending", "pending"]
      : preview
      ? ["done", "pending", "pending"]
      : null
    : isUploading
    ? uploadState.phase === "processing"
      ? ["done", "active", "pending"]
      : ["active", "pending", "pending"]
    : null;

  const tabItems: { key: ImportTab; label: string; icon: LucideIcon }[] = [
    { key: "csv", label: "Excel / CSV", icon: FileSpreadsheet },
    { key: "multispectral", label: "GeoTIFF", icon: Layers },
    { key: "lidar", label: "LiDAR 3D", icon: Box },
  ];

  // Layar proses menutupi isi modal selama unggah, pemrosesan, dan saat selesai
  const stage: Stage | null = importDone
    ? "done"
    : csvCommitBusy || uploadState.phase === "processing"
    ? "process"
    : isUploading
    ? "upload"
    : null;

  const processIcon: LucideIcon =
    tab === "csv" ? Leaf : tab === "multispectral" ? Layers : Box;
  const tips =
    tab === "csv"
      ? csvCommitBusy
        ? TIPS.csvSave
        : TIPS.csvCheck
      : tab === "multispectral"
      ? TIPS.tif
      : TIPS.lidar;

  return (
    <div
      className="dim-root"
      style={{ fontFamily: t.font, "--di-accent": P.accent } as CSSProperties}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !isBusy) onClose();
      }}
    >
      <style>{MODAL_CSS}</style>
      <div
        className="dim-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="import-modal-title"
      >
        {/* Header, tab, dan tahap impor */}
        <div className="dim-top">
          <div className="dim-head">
            <span className="dim-head-ic">
              <UploadCloud size={19} strokeWidth={1.9} />
            </span>
            <div className="dim-head-tx">
              <h2 id="import-modal-title" className="dim-title">
                Impor Data
              </h2>
              <div className="dim-sub">
                Survei {plainName(survey.name)} di {plainName(site.name)}
              </div>
            </div>
            {isBusy ? (
              <span className="dim-x-gap" />
            ) : (
              <button
                type="button"
                className="dim-x"
                title="Tutup"
                aria-label="Tutup"
                onClick={onClose}
              >
                <X size={17} />
              </button>
            )}
          </div>

          <Segmented
            items={tabItems}
            value={tab}
            disabled={isBusy}
            onChange={(key) => {
              setTab(key);
              setDragActive(false);
            }}
          />

          <Steps
            labels={stepLabels}
            states={stepStates ?? ["pending", "pending", "pending"]}
          />
        </div>

        {/* Konten */}
        <div className="dim-bodywrap">
          <div className="dim-body">
            <div className="dim-pane" key={tab}>
              {tab === "csv" && (
                <>
                  <Dropzone
                    icon={FileSpreadsheet}
                    title={
                      csvFile
                        ? csvFile.name
                        : "Pilih atau seret berkas data pohon"
                    }
                    meta={csvFile ? formatBytes(csvFile.size) : undefined}
                    hint={
                      csvFile
                        ? "Klik atau seret untuk mengganti berkas"
                        : "Excel (.xlsx), CSV (termasuk inventaris pohon LiDAR), atau GeoJSON. Konversi UTM, keliling, dan tag duplikat berjalan otomatis."
                    }
                    filled={Boolean(csvFile)}
                    dragging={dragActive}
                    disabled={isBusy}
                    dragHandlers={dropHandlers(handleCsvSelected)}
                  >
                    <input
                      className="dim-sr"
                      type="file"
                      accept=".xlsx,.xls,.ods,.csv,.geojson,.json"
                      disabled={isBusy}
                      onChange={(e) => {
                        const f = e.target.files?.[0] ?? null;
                        e.currentTarget.value = "";
                        handleCsvSelected(f);
                      }}
                    />
                  </Dropzone>

                  {conversionNotes.length > 0 && (
                    <div className="dim-card dim-pad dim-enter">
                      <div className="dim-card-h">
                        <RefreshCw size={15} />
                        Konversi otomatis
                      </div>
                      <div className="dim-chips">
                        {conversionNotes.map((note, i) => (
                          <span
                            key={note}
                            className="dim-chip"
                            style={{
                              animationDelay: `${Math.min(i, 8) * 40}ms`,
                            }}
                          >
                            {note}
                          </span>
                        ))}
                      </div>
                    </div>
                  )}

                  {csvError && <Alert>{csvError}</Alert>}

                  {preview && (
                    <div className="dim-card dim-enter">
                      <div className="dim-card-top">
                        <div className="dim-card-h">
                          {previewErrors.length > 0 ? (
                            <AlertCircle size={16} />
                          ) : (
                            <Check size={16} strokeWidth={2.4} />
                          )}
                          Hasil pemeriksaan
                        </div>
                        {previewErrors.length > 0 ? (
                          <span className="dim-badge dim-badge-red">
                            {previewErrors.length} galat
                          </span>
                        ) : (
                          <span className="dim-badge dim-badge-green">
                            Tidak ada galat
                          </span>
                        )}
                      </div>

                      <div className="dim-stats">
                        <StatTile
                          label="Baris valid"
                          value={preview.valid_rows ?? previewRows.length}
                        />
                        <StatTile
                          label="Pohon baru"
                          value={newTreesCount}
                          tone="green"
                        />
                        <StatTile
                          label="Ukur ulang"
                          value={remeasureCount}
                          tone="blue"
                        />
                      </div>

                      {remeasureCount > 0 && (
                        <div className="dim-note">
                          <Info size={14} />
                          <span>
                            Pohon yang sudah terdaftar di lokasi ini hanya
                            mendapat pengukuran baru (DBH, tinggi, kondisi)
                            untuk survei ini. Tag, lokasi, dan spesiesnya tidak
                            diubah.
                          </span>
                        </div>
                      )}

                      {previewErrors.length > 0 && (
                        <div className="dim-errs">
                          {previewErrors
                            .slice(0, 10)
                            .map((err: any, i: number) => (
                              <div key={i}>
                                Baris {err.row}: {err.message}
                              </div>
                            ))}
                        </div>
                      )}

                      {previewRows.length > 0 && (
                        <div className="dim-tablewrap">
                          <table className="dim-table">
                            <thead>
                              <tr>
                                <th>Tag</th>
                                <th>Status</th>
                                <th>Spesies</th>
                                <th>DBH</th>
                                <th>Karbon</th>
                              </tr>
                            </thead>
                            <tbody>
                              {previewRows
                                .slice(0, 6)
                                .map((r: any, idx: number) => {
                                  const tree = r.tree || r;
                                  const obs = r.observation || {};
                                  return (
                                    <tr key={idx}>
                                      <td style={{ fontWeight: 600 }}>
                                        {tree.tag}
                                      </td>
                                      <td>
                                        {r.kind === "remeasure" ? (
                                          <span className="dim-badge dim-badge-blue">
                                            Ukur ulang
                                          </span>
                                        ) : (
                                          <span className="dim-badge dim-badge-green">
                                            Baru
                                          </span>
                                        )}
                                      </td>
                                      <td>{tree.species || "Belum ada"}</td>
                                      <td>{obs.dbh_cm ?? "Belum ada"}</td>
                                      <td>
                                        {r.carbon_kg != null
                                          ? `${r.carbon_kg} kg`
                                          : "Belum ada"}
                                      </td>
                                    </tr>
                                  );
                                })}
                            </tbody>
                          </table>
                        </div>
                      )}
                    </div>
                  )}

                  {preview && csvTable && csvTable.records.length > 0 && (
                    <div className="dim-enter">
                      <SpeciesEditor
                        key={editorKey}
                        table={csvTable}
                        draft={speciesDraft}
                        dirtyCount={speciesDirtyCount}
                        busy={isBusy}
                        onDraft={setSpeciesDraft}
                        onApply={applySpeciesEdits}
                      />
                    </div>
                  )}

                  {preview && !csvTable && (
                    <p className="dim-muted" style={{ margin: "0 4px" }}>
                      Edit spesies tersedia untuk berkas Excel atau CSV.
                    </p>
                  )}
                </>
              )}

              {tab === "multispectral" && (
                <>
                  <Dropzone
                    icon={Layers}
                    title={
                      tifFile ? tifFile.name : "Pilih atau seret berkas GeoTIFF"
                    }
                    meta={tifFile ? formatBytes(tifFile.size) : undefined}
                    hint={
                      tifFile
                        ? "Klik atau seret untuk mengganti berkas"
                        : "Format .tif atau .tiff, maksimal 5 GiB"
                    }
                    filled={Boolean(tifFile)}
                    dragging={dragActive}
                    disabled={isBusy}
                    dragHandlers={dropHandlers(pickTif)}
                  >
                    <input
                      className="dim-sr"
                      type="file"
                      accept=".tif,.tiff,image/tiff"
                      disabled={isBusy}
                      onChange={(e) => {
                        const f = e.target.files?.[0] ?? null;
                        e.currentTarget.value = "";
                        pickTif(f);
                      }}
                    />
                  </Dropzone>

                  <div className="dim-card dim-pad">
                    <div className="dim-fields">
                      <Field label="Nama Layer">
                        <input
                          className="dim-input"
                          value={layerName}
                          disabled={isBusy}
                          onChange={(e) => setLayerName(e.target.value)}
                          placeholder="Ortomosaik Multispektral"
                        />
                      </Field>

                      <Field label="Komposit Band">
                        <select
                          className="dim-input"
                          value={composite}
                          disabled={isBusy}
                          onChange={(e) => setComposite(e.target.value)}
                        >
                          <option value="auto">
                            Otomatis (deteksi band GeoTIFF)
                          </option>
                          <option value="rgb">True Color (RGB: R-G-B)</option>
                          <option value="false_color">
                            False Color (Red-Green-Red Edge)
                          </option>
                          <option value="cir">Color Infrared (NIR-R-G)</option>
                          <option value="ndvi">Indeks Vegetasi (NDVI)</option>
                          <option value="ndre">Red-Edge (NDRE)</option>
                          <option value="gray">Grayscale (Band 1)</option>
                        </select>
                      </Field>
                      <p className="dim-muted" style={{ marginTop: -6 }}>
                        Mode otomatis membaca deskripsi band GeoTIFF. Pilih
                        komposit lain jika ingin mengubah tampilan secara
                        manual.
                      </p>

                      <Field label="CRS Sumber" optional>
                        <input
                          className="dim-input"
                          value={crs}
                          disabled={isBusy}
                          onChange={(e) => setCrs(e.target.value)}
                          placeholder="Otomatis dari tag GeoTIFF / EPSG:32749"
                        />
                      </Field>
                    </div>
                  </div>

                  {tifError && <Alert>{tifError}</Alert>}
                </>
              )}

              {tab === "lidar" && (
                <>
                  <Dropzone
                    icon={Box}
                    title={
                      lidarFile
                        ? lidarFile.name
                        : "Pilih atau seret berkas LiDAR"
                    }
                    meta={lidarFile ? formatBytes(lidarFile.size) : undefined}
                    hint={
                      lidarFile
                        ? "Klik atau seret untuk mengganti berkas"
                        : "Format .las, .laz, atau .csv, maksimal 5 GiB"
                    }
                    filled={Boolean(lidarFile)}
                    dragging={dragActive}
                    disabled={isBusy}
                    dragHandlers={dropHandlers(pickLidar)}
                  >
                    <input
                      className="dim-sr"
                      type="file"
                      accept=".las,.laz,.csv"
                      disabled={isBusy}
                      onChange={(e) => {
                        const f = e.target.files?.[0] ?? null;
                        e.currentTarget.value = "";
                        pickLidar(f);
                      }}
                    />
                  </Dropzone>

                  <div className="dim-card dim-pad">
                    <div className="dim-fields">
                      <Field label="Nama Pemindaian">
                        <input
                          className="dim-input"
                          value={scanName}
                          disabled={isBusy}
                          onChange={(e) => setScanName(e.target.value)}
                          placeholder="Contoh: LiDAR Blok A"
                        />
                      </Field>

                      <div className="dim-row2">
                        <Field label="Sistem Koordinat">
                          <select
                            className="dim-input"
                            value={coordState}
                            disabled={isBusy}
                            onChange={(e) =>
                              setCoordState(
                                e.target.value as "referenced" | "local"
                              )
                            }
                          >
                            <option value="referenced">
                              Tereferensi (CRS)
                            </option>
                            <option value="local">Koordinat Lokal</option>
                          </select>
                        </Field>

                        <Field label="Satuan">
                          <select
                            className="dim-input"
                            value={lidarUnits}
                            disabled={isBusy}
                            onChange={(e) => setLidarUnits(e.target.value)}
                          >
                            <option value="m">Meter (m)</option>
                            <option value="ft">Feet (ft)</option>
                          </select>
                        </Field>
                      </div>

                      {coordState === "referenced" && (
                        <Field label="Kode CRS">
                          <input
                            className="dim-input"
                            value={lidarCrs}
                            disabled={isBusy}
                            onChange={(e) => setLidarCrs(e.target.value)}
                            placeholder="EPSG:32749"
                          />
                        </Field>
                      )}
                    </div>
                  </div>

                  {lidarError && <Alert>{lidarError}</Alert>}
                </>
              )}
            </div>
          </div>

          {stage && (
            <LoadingStage
              stage={stage}
              state={uploadState}
              tips={tips}
              doneMessage={doneMessage}
              processIcon={processIcon}
              canCancel={!csvCommitBusy}
              onCancel={() => activeXhrRef.current?.abort()}
            />
          )}
        </div>

        {/* Footer */}
        <div className="dim-foot">
          {tab === "csv" && speciesDirtyCount > 0 && !isBusy && (
            <div className="dim-foot-note">
              <AlertCircle size={14} />
              Terapkan perubahan spesies dulu sebelum menyimpan
            </div>
          )}
          <div className="dim-foot-row">
            <Button variant="secondary" disabled={isBusy} onClick={onClose}>
              Batal
            </Button>
            <Button
              variant="primary"
              grow
              disabled={!canSubmit || isBusy}
              onClick={
                tab === "csv"
                  ? commitCsvImport
                  : tab === "multispectral"
                  ? commitMultispectralUpload
                  : commitLidarUpload
              }
            >
              {importDone
                ? "Selesai"
                : isBusy
                ? "Memproses"
                : tab === "csv"
                ? "Simpan ke Peta"
                : tab === "multispectral"
                ? "Pasang ke Peta"
                : "Unggah LiDAR"}
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}
