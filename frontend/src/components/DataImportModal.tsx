import { useEffect, useRef, useState } from "react";
import type { CSSProperties } from "react";
import {
  X,
  FileSpreadsheet,
  Layers,
  ScanLine,
  Upload,
  CheckCircle2,
  AlertCircle,
  Sparkles,
} from "lucide-react";
import type { Site, Survey } from "../types";
import { post } from "../api";
import { t } from "../theme";
import { DARK_GREEN, DARK_GREEN_HOVER, DARK_GREEN_TINT } from "./Navbar";
import {
  formatBytes,
  INITIAL_UPLOAD_STATE,
  UploadProgressBar,
  uploadFileStreamWithProgress,
  uploadWithProgress,
} from "./UploadProgress";
import type { UploadProgressState } from "./UploadProgress";
import ImportStepper from "./ImportStepper";
import type { StepState } from "./ImportStepper";

type ImportTab = "csv" | "multispectral" | "lidar";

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

async function normalizeSpreadsheetFile(
  file: File,
  site: Site
): Promise<{ file: File; notes: string[] }> {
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

  const mappedHeaders = normalizedKeys.map((key) => {
    if (!key) return "";
    if (key === "pohon" || key === "nama_pohon") {
      return hasExplicitTag && !hasExplicitSpecies ? "species" : "tag";
    }
    return HEADER_ALIASES[key] || key;
  });

  normalizedKeys.forEach((rawKey, idx) => {
    const mapped = mappedHeaders[idx];
    if (!rawKey || !mapped) return;
    if (mapped === "__keliling_cm__") {
      notes.push(`${rawKey} → dbh_cm (÷ π)`);
    } else if (mapped === "__keliling_m__") {
      notes.push(`${rawKey} → dbh_cm (× 100 ÷ π)`);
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
    } else if (!outputHeaders.includes(h)) {
      outputHeaders.push(h);
    }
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
          record["dbh_cm"] = String(Number((kelilingCm / Math.PI).toFixed(2)));
        } else if (kelilingM !== null && kelilingM > 0) {
          record["dbh_cm"] = String(
            Number(((kelilingM * 100) / Math.PI).toFixed(2))
          );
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

    records.push(record);
  }

  // Penanganan otomatis tag duplikat (misalnya P1 berulang di tiap plot/transek)
  const rawTagFrequency = new Map<string, number>();
  for (const rec of records) {
    const key = (rec["tag"] || "").trim().toLowerCase();
    if (key) rawTagFrequency.set(key, (rawTagFrequency.get(key) || 0) + 1);
  }

  const usedTags = new Set<string>();
  let deduplicatedCount = 0;

  records.forEach((rec, idx) => {
    let baseTag = (rec["tag"] || "").trim() || `P${idx + 1}`;
    const plotVal = (rec["plot"] || "").trim();
    const isDuplicateBase =
      (rawTagFrequency.get(baseTag.toLowerCase()) || 0) > 1;

    if (isDuplicateBase && plotVal) {
      const prefixed = `${plotVal}-${baseTag}`;
      if (!usedTags.has(prefixed.toLowerCase())) {
        baseTag = prefixed;
        deduplicatedCount++;
      }
    }

    let finalTag = baseTag;
    let suffix = 2;
    while (usedTags.has(finalTag.toLowerCase())) {
      finalTag = `${baseTag}-${suffix}`;
      suffix++;
    }
    if (finalTag !== (rec["tag"] || "").trim()) {
      deduplicatedCount++;
    }
    usedTags.add(finalTag.toLowerCase());
    rec["tag"] = finalTag;
  });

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

  const normalizedLines: string[] = [
    outputHeaders.map(escapeCsvCell).join(","),
    ...records.map((rec) =>
      outputHeaders.map((col) => escapeCsvCell(rec[col] ?? "")).join(",")
    ),
  ];

  const csvFileName = file.name.replace(/\.(xlsx|xls|ods)$/i, ".csv");
  const normalizedFile = new File([normalizedLines.join("\n")], csvFileName, {
    type: "text/csv;charset=utf-8",
  });

  return { file: normalizedFile, notes: [...new Set(notes)] };
}

const inputStyle: CSSProperties = {
  width: "100%",
  height: 34,
  padding: "0 10px",
  boxSizing: "border-box",
  borderRadius: 7,
  borderWidth: 1,
  borderStyle: "solid",
  borderColor: "#dce0e3",
  background: "#ffffff",
  color: "#252b31",
  fontFamily: "inherit",
  fontSize: 12.5,
  outline: "none",
};

const thStyle: CSSProperties = {
  textAlign: "left",
  padding: "7px 8px",
  background: "#f4f5f6",
  color: "#68717a",
  fontSize: 10,
  fontWeight: 700,
  letterSpacing: 0.6,
  textTransform: "uppercase",
  borderBottom: "1px solid #eceff2",
};

const tdStyle: CSSProperties = {
  padding: "7px 8px",
  fontSize: 11.5,
  color: "#252b31",
  borderBottom: "1px solid #eceff2",
};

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
  const [closeHover, setCloseHover] = useState(false);
  const [cancelHover, setCancelHover] = useState(false);
  const [submitHover, setSubmitHover] = useState(false);
  const [focusedField, setFocusedField] = useState<string | null>(null);
  const [dragActive, setDragActive] = useState(false);
  const [importDone, setImportDone] = useState(false);

  const activeXhrRef = useRef<XMLHttpRequest | null>(null);
  const [uploadState, setUploadState] =
    useState<UploadProgressState>(INITIAL_UPLOAD_STATE);

  // State Excel / CSV Pohon & Karbon
  const [csvFile, setCsvFile] = useState<File | null>(null);
  const [conversionNotes, setConversionNotes] = useState<string[]>([]);
  const [preview, setPreview] = useState<any | null>(null);
  const [csvCommitBusy, setCsvCommitBusy] = useState(false);
  const [csvError, setCsvError] = useState("");

  // State Citra GeoTIFF (.tiff)
  const [tifFile, setTifFile] = useState<File | null>(null);
  const [layerName, setLayerName] = useState("");
  const [composite, setComposite] = useState("rgb");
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

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !isBusy) onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isBusy, onClose]);

  // Tampilkan tahap "Selesai" sebentar sebelum modal ditutup
  function finishImport(message: string) {
    setImportDone(true);
    window.setTimeout(() => onSaved(message), 900);
  }

  async function handleCsvSelected(selected: File | null) {
    setCsvError("");
    setPreview(null);
    setConversionNotes([]);
    setCsvFile(selected);
    if (!selected) return;

    try {
      const { file: normalizedFile, notes } = await normalizeSpreadsheetFile(
        selected,
        site
      );
      setConversionNotes(notes);

      const fd = new FormData();
      fd.append("site_id", site.id);
      fd.append("survey_id", survey.id);
      fd.append("file", normalizedFile);

      const res = await uploadWithProgress<any>({
        url: "/imports/preview",
        formData: fd,
        processingLabel: "Memvalidasi koordinat & kolom data…",
        onProgress: setUploadState,
        onXhrReady: (xhr) => {
          activeXhrRef.current = xhr;
        },
      });
      setPreview(res);
    } catch (e: any) {
      setCsvError(e?.message || "Gagal membaca berkas Excel / CSV.");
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
      const count = res?.trees_created ?? preview.valid_rows ?? 0;
      setUploadState(INITIAL_UPLOAD_STATE);
      finishImport(`${count} data pohon berhasil disimpan ke ${survey.name}.`);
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

  const previewErrors: any[] = Array.isArray(preview?.errors)
    ? preview.errors
    : [];
  const previewRows: any[] = Array.isArray(preview?.preview)
    ? preview.preview
    : [];
  const canCommitCsv =
    Boolean(preview?.id) &&
    previewRows.length > 0 &&
    previewErrors.length === 0;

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

  const fieldFocusStyle = (name: string): CSSProperties =>
    focusedField === name
      ? {
          borderColor: DARK_GREEN,
          boxShadow: "0 0 0 3px rgba(30, 86, 49, 0.12)",
        }
      : {};

  return (
    <div
      style={{
        position: "fixed",
        inset: 0,
        background: "rgba(25, 25, 25, 0.42)",
        backdropFilter: "blur(2px)",
        display: "grid",
        placeItems: "center",
        padding: 16,
        zIndex: 60,
        fontFamily: t.font,
      }}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !isBusy) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="import-modal-title"
        style={{
          width: "100%",
          maxWidth: 440,
          maxHeight: "88vh",
          display: "flex",
          flexDirection: "column",
          background: "#ffffff",
          borderRadius: 10,
          border: "1px solid #dfe3e7",
          boxShadow: "0 12px 32px rgba(25, 25, 25, 0.16)",
          overflow: "hidden",
        }}
      >
        {/* Header Putih Selaras */}
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 12,
            padding: "13px 16px",
            background: "#ffffff",
            borderBottom: "1px solid #eceff2",
          }}
        >
          <div style={{ minWidth: 0 }}>
            <h2
              id="import-modal-title"
              style={{
                margin: 0,
                fontSize: 14,
                fontWeight: 700,
                color: "#191919",
              }}
            >
              Impor Data
            </h2>
            <div
              style={{
                fontSize: 11.5,
                color: "#68717a",
                marginTop: 2,
                whiteSpace: "nowrap",
                overflow: "hidden",
                textOverflow: "ellipsis",
              }}
            >
              {site.name} · {survey.name}
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            disabled={isBusy}
            aria-label="Tutup"
            onMouseEnter={() => setCloseHover(true)}
            onMouseLeave={() => setCloseHover(false)}
            style={{
              width: 28,
              height: 28,
              flex: "none",
              display: "grid",
              placeItems: "center",
              border: 0,
              borderRadius: 6,
              background: closeHover ? "#f4f6f5" : "transparent",
              color: closeHover ? "#191919" : "#68717a",
              cursor: isBusy ? "not-allowed" : "pointer",
            }}
          >
            <X size={16} />
          </button>
        </div>

        {/* Tab Navigasi */}
        <div
          style={{
            display: "flex",
            gap: 14,
            padding: "0 16px",
            background: "#f7f8f9",
            borderBottom: "1px solid #eceff2",
          }}
        >
          {(
            [
              ["csv", "Excel / CSV Pohon", FileSpreadsheet],
              ["multispectral", "GeoTIFF (.tiff)", Layers],
              ["lidar", "LiDAR 3D", ScanLine],
            ] as const
          ).map(([key, label, Icon]) => {
            const active = tab === key;
            return (
              <button
                key={key}
                type="button"
                onClick={() => setTab(key)}
                disabled={isBusy}
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 6,
                  padding: "9px 2px",
                  border: 0,
                  borderBottom: `2px solid ${
                    active ? DARK_GREEN : "transparent"
                  }`,
                  background: "transparent",
                  color: active ? DARK_GREEN : "#68717a",
                  fontFamily: "inherit",
                  fontSize: 12.5,
                  fontWeight: active ? 700 : 500,
                  cursor: isBusy ? "not-allowed" : "pointer",
                }}
              >
                <Icon size={14} />
                <span>{label}</span>
              </button>
            );
          })}
        </div>

        {/* Konten */}
        <div
          style={{
            padding: 16,
            overflowY: "auto",
            display: "flex",
            flexDirection: "column",
            gap: 12,
          }}
        >
          <UploadProgressBar
            state={uploadState}
            onCancel={() => activeXhrRef.current?.abort()}
          />

          {stepStates && (
            <ImportStepper labels={stepLabels} states={stepStates} />
          )}

          {tab === "csv" && (
            <>
              <label
                onDragOver={(e) => {
                  e.preventDefault();
                  if (!isBusy) setDragActive(true);
                }}
                onDragLeave={() => setDragActive(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setDragActive(false);
                  if (isBusy) return;
                  const dropped = e.dataTransfer.files?.[0] ?? null;
                  if (dropped) handleCsvSelected(dropped);
                }}
                style={{
                  display: "flex",
                  flexDirection: "column",
                  alignItems: "center",
                  justifyContent: "center",
                  gap: 5,
                  padding: "16px 12px",
                  borderRadius: 8,
                  border: `1.5px dashed ${
                    csvFile || dragActive ? DARK_GREEN : "#d0d6dc"
                  }`,
                  background:
                    csvFile || dragActive ? DARK_GREEN_TINT : "#fafbfb",
                  cursor: isBusy ? "not-allowed" : "pointer",
                  textAlign: "center",
                  opacity: isBusy ? 0.65 : 1,
                  transition:
                    "border-color 0.15s ease, background-color 0.15s ease",
                }}
              >
                <Upload size={18} style={{ color: DARK_GREEN }} />
                <span
                  style={{
                    fontSize: 12.5,
                    fontWeight: 600,
                    color: "#191919",
                    wordBreak: "break-all",
                  }}
                >
                  {csvFile
                    ? `${csvFile.name} (${formatBytes(csvFile.size)})`
                    : "Pilih atau seret berkas Excel (.xlsx), CSV, atau GeoJSON"}
                </span>
                <span style={{ fontSize: 11, color: "#68717a" }}>
                  Otomatis konversi Excel, UTM → Lat/Lon, keliling → DBH & tag
                  duplikat
                </span>
                <input
                  type="file"
                  accept=".xlsx,.xls,.ods,.csv,.geojson,.json"
                  disabled={isBusy}
                  onChange={(e) =>
                    handleCsvSelected(e.target.files?.[0] ?? null)
                  }
                  style={{ display: "none" }}
                />
              </label>

              {conversionNotes.length > 0 && (
                <div
                  style={{
                    display: "flex",
                    alignItems: "flex-start",
                    gap: 7,
                    padding: "8px 10px",
                    borderRadius: 7,
                    background: DARK_GREEN_TINT,
                    border: "1px solid #cce3d4",
                    color: DARK_GREEN,
                    fontSize: 11.5,
                  }}
                >
                  <Sparkles
                    size={14}
                    style={{ flex: "none", marginTop: 1.5 }}
                  />
                  <span>
                    <strong>Konversi otomatis:</strong>{" "}
                    {conversionNotes.join(", ")}
                  </span>
                </div>
              )}

              {csvError && (
                <div
                  style={{
                    display: "flex",
                    alignItems: "flex-start",
                    gap: 7,
                    padding: "8px 10px",
                    borderRadius: 7,
                    background: "#fef2f2",
                    border: "1px solid #fecaca",
                    color: "#991b1b",
                    fontSize: 12,
                  }}
                >
                  <AlertCircle
                    size={14}
                    style={{ flex: "none", marginTop: 2 }}
                  />
                  <span>{csvError}</span>
                </div>
              )}

              {preview && (
                <div
                  style={{
                    display: "flex",
                    flexDirection: "column",
                    gap: 8,
                    borderRadius: 8,
                    border: "1px solid #eceff2",
                    overflow: "hidden",
                  }}
                >
                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: 6,
                      padding: "8px 10px",
                      background: "#fafbfb",
                      borderBottom: "1px solid #eceff2",
                      fontSize: 12,
                      fontWeight: 600,
                      color: previewErrors.length ? "#991b1b" : DARK_GREEN,
                    }}
                  >
                    {previewErrors.length ? (
                      <AlertCircle size={14} />
                    ) : (
                      <CheckCircle2 size={14} />
                    )}
                    <span>
                      {preview.valid_rows ?? previewRows.length} baris valid
                      {previewErrors.length > 0
                        ? ` · ${previewErrors.length} galat`
                        : ""}
                    </span>
                  </div>

                  {previewErrors.length > 0 && (
                    <div
                      style={{
                        maxHeight: 90,
                        overflowY: "auto",
                        padding: "6px 10px",
                        background: "#fef2f2",
                        color: "#991b1b",
                        fontSize: 11,
                      }}
                    >
                      {previewErrors.slice(0, 10).map((err: any, i: number) => (
                        <div key={i}>
                          Baris {err.row}: {err.message}
                        </div>
                      ))}
                    </div>
                  )}

                  {previewRows.length > 0 && (
                    <div style={{ maxHeight: 145, overflow: "auto" }}>
                      <table
                        style={{
                          width: "100%",
                          borderCollapse: "collapse",
                        }}
                      >
                        <thead>
                          <tr>
                            <th style={thStyle}>Tag</th>
                            <th style={thStyle}>Spesies</th>
                            <th style={thStyle}>DBH</th>
                            <th style={thStyle}>Karbon</th>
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
                                  <td style={{ ...tdStyle, fontWeight: 600 }}>
                                    {tree.tag}
                                  </td>
                                  <td style={tdStyle}>{tree.species || "—"}</td>
                                  <td style={tdStyle}>{obs.dbh_cm ?? "—"}</td>
                                  <td style={tdStyle}>
                                    {r.carbon_kg != null
                                      ? `${r.carbon_kg} kg`
                                      : "—"}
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
            </>
          )}

          {tab === "multispectral" && (
            <>
              <label
                style={{
                  display: "flex",
                  flexDirection: "column",
                  alignItems: "center",
                  justifyContent: "center",
                  gap: 5,
                  padding: "16px 12px",
                  borderRadius: 8,
                  border: `1.5px dashed ${tifFile ? DARK_GREEN : "#d0d6dc"}`,
                  background: tifFile ? DARK_GREEN_TINT : "#fafbfb",
                  cursor: isBusy ? "not-allowed" : "pointer",
                  textAlign: "center",
                  opacity: isBusy ? 0.65 : 1,
                }}
              >
                <Layers size={18} style={{ color: DARK_GREEN }} />
                <span
                  style={{
                    fontSize: 12.5,
                    fontWeight: 600,
                    color: "#191919",
                    wordBreak: "break-all",
                  }}
                >
                  {tifFile
                    ? `${tifFile.name} (${formatBytes(tifFile.size)})`
                    : "Pilih berkas GeoTIFF (.tif / .tiff)"}
                </span>
                <span style={{ fontSize: 11, color: "#68717a" }}>
                  Maks. 3 GB
                </span>
                <input
                  type="file"
                  accept=".tif,.tiff,image/tiff"
                  disabled={isBusy}
                  onChange={(e) => {
                    const f = e.target.files?.[0] ?? null;
                    setTifFile(f);
                    setTifError("");
                    if (f && !layerName) {
                      setLayerName(f.name.replace(/\.[^.]+$/, ""));
                    }
                  }}
                  style={{ display: "none" }}
                />
              </label>

              <div
                style={{
                  display: "flex",
                  flexDirection: "column",
                  gap: 10,
                }}
              >
                <label
                  style={{ display: "flex", flexDirection: "column", gap: 4 }}
                >
                  <span
                    style={{
                      fontSize: 11.5,
                      fontWeight: 600,
                      color: "#3e454c",
                    }}
                  >
                    Nama Layer
                  </span>
                  <input
                    value={layerName}
                    disabled={isBusy}
                    onChange={(e) => setLayerName(e.target.value)}
                    onFocus={() => setFocusedField("layerName")}
                    onBlur={() => setFocusedField(null)}
                    placeholder="Ortomosaik Multispektral"
                    style={{ ...inputStyle, ...fieldFocusStyle("layerName") }}
                  />
                </label>

                <label
                  style={{ display: "flex", flexDirection: "column", gap: 4 }}
                >
                  <span
                    style={{
                      fontSize: 11.5,
                      fontWeight: 600,
                      color: "#3e454c",
                    }}
                  >
                    Komposit Band
                  </span>
                  <select
                    value={composite}
                    disabled={isBusy}
                    onChange={(e) => setComposite(e.target.value)}
                    onFocus={() => setFocusedField("composite")}
                    onBlur={() => setFocusedField(null)}
                    style={{ ...inputStyle, ...fieldFocusStyle("composite") }}
                  >
                    <option value="rgb">True Color (RGB)</option>
                    <option value="cir">Color Infrared (NIR-R-G)</option>
                    <option value="ndvi">Indeks Vegetasi (NDVI)</option>
                    <option value="ndre">Red-Edge (NDRE)</option>
                  </select>
                </label>

                <label
                  style={{ display: "flex", flexDirection: "column", gap: 4 }}
                >
                  <span
                    style={{
                      fontSize: 11.5,
                      fontWeight: 600,
                      color: "#3e454c",
                    }}
                  >
                    CRS Sumber{" "}
                    <span style={{ fontWeight: 400, color: "#78818a" }}>
                      (opsional)
                    </span>
                  </span>
                  <input
                    value={crs}
                    disabled={isBusy}
                    onChange={(e) => setCrs(e.target.value)}
                    onFocus={() => setFocusedField("crs")}
                    onBlur={() => setFocusedField(null)}
                    placeholder="Otomatis dari tag GeoTIFF / EPSG:32749"
                    style={{ ...inputStyle, ...fieldFocusStyle("crs") }}
                  />
                </label>
              </div>

              {tifError && (
                <div
                  style={{
                    display: "flex",
                    alignItems: "flex-start",
                    gap: 7,
                    padding: "8px 10px",
                    borderRadius: 7,
                    background: "#fef2f2",
                    border: "1px solid #fecaca",
                    color: "#991b1b",
                    fontSize: 12,
                  }}
                >
                  <AlertCircle
                    size={14}
                    style={{ flex: "none", marginTop: 2 }}
                  />
                  <span>{tifError}</span>
                </div>
              )}
            </>
          )}

          {tab === "lidar" && (
            <>
              <label
                style={{
                  display: "flex",
                  flexDirection: "column",
                  alignItems: "center",
                  justifyContent: "center",
                  gap: 5,
                  padding: "16px 12px",
                  borderRadius: 8,
                  border: `1.5px dashed ${lidarFile ? DARK_GREEN : "#d0d6dc"}`,
                  background: lidarFile ? DARK_GREEN_TINT : "#fafbfb",
                  cursor: isBusy ? "not-allowed" : "pointer",
                  textAlign: "center",
                  opacity: isBusy ? 0.65 : 1,
                }}
              >
                <ScanLine size={18} style={{ color: DARK_GREEN }} />
                <span
                  style={{
                    fontSize: 12.5,
                    fontWeight: 600,
                    color: "#191919",
                    wordBreak: "break-all",
                  }}
                >
                  {lidarFile
                    ? `${lidarFile.name} (${formatBytes(lidarFile.size)})`
                    : "Pilih berkas LiDAR (.las, .laz, .csv)"}
                </span>
                <span style={{ fontSize: 11, color: "#68717a" }}>
                  Maks. 3 GB
                </span>
                <input
                  type="file"
                  accept=".las,.laz,.csv"
                  disabled={isBusy}
                  onChange={(e) => {
                    const f = e.target.files?.[0] ?? null;
                    setLidarFile(f);
                    setLidarError("");
                    if (f && !scanName) {
                      setScanName(f.name.replace(/\.[^.]+$/, ""));
                    }
                  }}
                  style={{ display: "none" }}
                />
              </label>

              <div
                style={{
                  display: "flex",
                  flexDirection: "column",
                  gap: 10,
                }}
              >
                <label
                  style={{ display: "flex", flexDirection: "column", gap: 4 }}
                >
                  <span
                    style={{
                      fontSize: 11.5,
                      fontWeight: 600,
                      color: "#3e454c",
                    }}
                  >
                    Nama Pemindaian
                  </span>
                  <input
                    value={scanName}
                    disabled={isBusy}
                    onChange={(e) => setScanName(e.target.value)}
                    onFocus={() => setFocusedField("scanName")}
                    onBlur={() => setFocusedField(null)}
                    placeholder="Contoh: LiDAR Blok A"
                    style={{ ...inputStyle, ...fieldFocusStyle("scanName") }}
                  />
                </label>

                <div
                  style={{
                    display: "grid",
                    gridTemplateColumns: "1fr 90px",
                    gap: 8,
                  }}
                >
                  <label
                    style={{ display: "flex", flexDirection: "column", gap: 4 }}
                  >
                    <span
                      style={{
                        fontSize: 11.5,
                        fontWeight: 600,
                        color: "#3e454c",
                      }}
                    >
                      Sistem Koordinat
                    </span>
                    <select
                      value={coordState}
                      disabled={isBusy}
                      onChange={(e) =>
                        setCoordState(e.target.value as "referenced" | "local")
                      }
                      style={inputStyle}
                    >
                      <option value="referenced">Tereferensi (CRS)</option>
                      <option value="local">Koordinat Lokal</option>
                    </select>
                  </label>

                  <label
                    style={{ display: "flex", flexDirection: "column", gap: 4 }}
                  >
                    <span
                      style={{
                        fontSize: 11.5,
                        fontWeight: 600,
                        color: "#3e454c",
                      }}
                    >
                      Satuan
                    </span>
                    <select
                      value={lidarUnits}
                      disabled={isBusy}
                      onChange={(e) => setLidarUnits(e.target.value)}
                      style={inputStyle}
                    >
                      <option value="m">Meter (m)</option>
                      <option value="ft">Feet (ft)</option>
                    </select>
                  </label>
                </div>

                {coordState === "referenced" && (
                  <label
                    style={{ display: "flex", flexDirection: "column", gap: 4 }}
                  >
                    <span
                      style={{
                        fontSize: 11.5,
                        fontWeight: 600,
                        color: "#3e454c",
                      }}
                    >
                      Kode CRS
                    </span>
                    <input
                      value={lidarCrs}
                      disabled={isBusy}
                      onChange={(e) => setLidarCrs(e.target.value)}
                      onFocus={() => setFocusedField("lidarCrs")}
                      onBlur={() => setFocusedField(null)}
                      placeholder="EPSG:32749"
                      style={{ ...inputStyle, ...fieldFocusStyle("lidarCrs") }}
                    />
                  </label>
                )}
              </div>

              {lidarError && (
                <div
                  style={{
                    display: "flex",
                    alignItems: "flex-start",
                    gap: 7,
                    padding: "8px 10px",
                    borderRadius: 7,
                    background: "#fef2f2",
                    border: "1px solid #fecaca",
                    color: "#991b1b",
                    fontSize: 12,
                  }}
                >
                  <AlertCircle
                    size={14}
                    style={{ flex: "none", marginTop: 2 }}
                  />
                  <span>{lidarError}</span>
                </div>
              )}
            </>
          )}
        </div>

        {/* Footer */}
        <div
          style={{
            display: "flex",
            justifyContent: "flex-end",
            gap: 8,
            padding: "11px 16px",
            background: "#fafbfb",
            borderTop: "1px solid #eceff2",
          }}
        >
          <button
            type="button"
            onClick={onClose}
            disabled={isBusy}
            onMouseEnter={() => setCancelHover(true)}
            onMouseLeave={() => setCancelHover(false)}
            style={{
              height: 34,
              padding: "0 14px",
              borderRadius: 7,
              border: "1px solid #d5dbe0",
              background: cancelHover ? "#f4f6f5" : "#ffffff",
              color: "#252b31",
              fontFamily: "inherit",
              fontSize: 12,
              fontWeight: 600,
              cursor: isBusy ? "not-allowed" : "pointer",
            }}
          >
            Batal
          </button>

          <button
            type="button"
            disabled={!canSubmit || isBusy}
            onClick={
              tab === "csv"
                ? commitCsvImport
                : tab === "multispectral"
                ? commitMultispectralUpload
                : commitLidarUpload
            }
            onMouseEnter={() => setSubmitHover(true)}
            onMouseLeave={() => setSubmitHover(false)}
            style={{
              height: 34,
              padding: "0 14px",
              borderRadius: 7,
              border: `1px solid ${canSubmit ? "#2a7543" : "#d5dbe0"}`,
              background: !canSubmit
                ? "#d1d5db"
                : submitHover
                ? DARK_GREEN_HOVER
                : DARK_GREEN,
              color: "#ffffff",
              fontFamily: "inherit",
              fontSize: 12,
              fontWeight: 600,
              cursor: canSubmit && !isBusy ? "pointer" : "not-allowed",
            }}
          >
            {isBusy
              ? "Memproses…"
              : tab === "csv"
              ? "Simpan ke Peta"
              : tab === "multispectral"
              ? "Pasang ke Peta"
              : "Unggah LiDAR"}
          </button>
        </div>
      </div>
    </div>
  );
}
