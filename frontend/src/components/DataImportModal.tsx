import { useEffect, useRef, useState } from "react";
import type { CSSProperties, DragEvent, ReactNode } from "react";
import { Check, X } from "lucide-react";
import type { Site, Survey } from "../types";
import { post } from "../api";
import { t } from "../theme";
import {
  formatBytes,
  INITIAL_UPLOAD_STATE,
  UploadProgressBar,
  uploadFileStreamWithProgress,
  uploadWithProgress,
} from "./UploadProgress";
import type { UploadProgressState } from "./UploadProgress";
import type { StepState } from "./ImportStepper";
import { Btn, IconButton, P, Pill, card } from "./panelUi";

type ImportTab = "csv" | "multispectral" | "lidar";

const EXPLICIT_TAG_KEYS = new Set([
  "tag",
  "no_pohon",
  "nomor_pohon",
  "kode_pohon",
  "id_pohon",
  "tree_id",
  "tree_tag",
  "tree_no",
  "tree_number",
  "no_individu",
  "nomor_individu",
  "id_individu",
]);

const HEADER_ALIASES: Record<string, string> = {
  // Identitas / Tag pohon
  tag: "tag",
  no_pohon: "tag",
  nomor_pohon: "tag",
  kode_pohon: "tag",
  id_pohon: "tag",
  no: "__row_no__",
  nomor: "__row_no__",
  row: "__row_no__",
  row_no: "__row_no__",
  tree: "tag",
  tree_id: "tag",
  tree_tag: "tag",
  tree_no: "tag",
  tree_number: "tag",
  no_individu: "tag",
  nomor_individu: "tag",
  id_individu: "tag",
  // Identitas batang/cabang; tag yang sama dalam plot yang sama digabung menjadi satu pohon.
  batang: "stem_no",
  no_batang: "stem_no",
  nomor_batang: "stem_no",
  kode_batang: "stem_no",
  batang_ke: "stem_no",
  stem: "stem_no",
  stem_no: "stem_no",
  stem_number: "stem_no",
  stem_id: "stem_no",
  branch_no: "stem_no",
  branch_number: "stem_no",
  branch_id: "stem_no",
  no_cabang: "stem_no",
  nomor_cabang: "stem_no",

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
  species_name: "species",
  spesies: "species",
  nama_spesies: "species",
  jenis: "species",
  jenis_pohon: "species",
  nama_jenis: "species",
  nama_ilmiah: "species",
  nama_lokal: "species",
  plot: "plot",
  plot_code: "plot",
  kode_plot: "plot",
  nomor_plot: "plot",
  plot_number: "plot",
  no_plot: "plot",
  petak: "plot",
  blok: "plot",
  plot_id: "plot",
  // Posisi lokal pohon dalam plot (meter), tidak sama dengan X/Y GPS.
  x_m: "x_m",
  posisi_x_m: "x_m",
  offset_x_m: "x_m",
  jarak_x_m: "x_m",
  y_m: "y_m",
  posisi_y_m: "y_m",
  offset_y_m: "y_m",
  jarak_y_m: "y_m",
  // Titik origin plot, dapat berupa WGS84 atau X/Y dengan CRS terpisah.
  plot_longitude: "plot_longitude",
  plot_lon: "plot_longitude",
  bujur_plot: "plot_longitude",
  plot_latitude: "plot_latitude",
  plot_lat: "plot_latitude",
  lintang_plot: "plot_latitude",
  plot_coordinate_x: "plot_coordinate_x",
  plot_x: "plot_coordinate_x",
  easting_plot: "plot_coordinate_x",
  plot_coordinate_y: "plot_coordinate_y",
  plot_y: "plot_coordinate_y",
  northing_plot: "plot_coordinate_y",
  plot_coordinate_crs: "plot_coordinate_crs",
  plot_crs: "plot_coordinate_crs",
  crs_plot: "plot_coordinate_crs",
  plot_bearing_deg: "plot_bearing_deg",
  bearing_deg: "plot_bearing_deg",
  azimuth_plot: "plot_bearing_deg",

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
  "x_m",
  "y_m",
  "plot_longitude",
  "plot_latitude",
  "plot_coordinate_x",
  "plot_coordinate_y",
  "plot_bearing_deg",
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

async function normalizeSpreadsheetFile(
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
    // Nomor urut dari kolom NO hanya metadata sumber; jangan kirim sebagai
    // kolom inventaris internal (__row_no__ -> row_no) ke backend.
    if (!h || h === "__row_no__") continue;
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
  // Every preview row receives a stable tag below. Include it in the converted
  // CSV even when the researcher's original sheet only had a row-number column.
  if (!outputHeaders.includes("tag")) outputHeaders.push("tag");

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
      // __row_no__ tidak disimpan ke tabel hasil konversi maupun CSV upload.
      if (!col || col === "__row_no__") return;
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

  // Nomor baris (No/nomor) bukan identitas pohon. Tag yang berulang dalam
  // plot yang sama dipertahankan untuk merepresentasikan beberapa batang dari
  // pohon yang sama. Hanya tag yang muncul pada plot berbeda yang diberi prefix plot.
  const plotByTag = new Map<string, Set<string>>();
  records.forEach((rec) => {
    const tag = (rec["tag"] || "").trim().toLowerCase();
    const plot = (rec["plot"] || "").trim();
    if (!tag || !plot) return;
    const set = plotByTag.get(tag) || new Set<string>();
    set.add(plot.toLowerCase());
    plotByTag.set(tag, set);
  });

  records.forEach((rec, idx) => {
    let tag = (rec["tag"] || "").trim();
    const plot = (rec["plot"] || "").trim();
    if (!tag)
      tag = plot
        ? `${plot}-P${String(idx + 1).padStart(3, "0")}`
        : `P-${String(idx + 1).padStart(3, "0")}`;
    const plotCount = plotByTag.get(tag.toLowerCase())?.size || 0;
    if (plotCount > 1 && plot) {
      const safePlot = plot.replace(/[^A-Za-z0-9._-]+/g, "-").slice(0, 30);
      tag = `${safePlot}-${tag}`.slice(0, 80);
    }
    rec["tag"] = tag;
  });

  const stemCount = records.filter((rec) =>
    Boolean((rec["stem_no"] || "").trim())
  ).length;
  if (stemCount)
    notes.push("kolom nomor batang dipertahankan untuk identifikasi batang");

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

/* ---------- Komponen tampilan (gaya sama dengan panel kanan) ---------- */

const FOCUS_RING = "0 0 0 3px #d5e8dc";

const inputBase: CSSProperties = {
  width: "100%",
  height: 36,
  padding: "0 12px",
  boxSizing: "border-box",
  borderRadius: 8,
  border: `1px solid ${P.hairline}`,
  background: P.surface,
  color: P.text,
  fontFamily: "inherit",
  fontSize: 13.5,
  outline: "none",
  transition: "border-color 0.15s ease, box-shadow 0.15s ease",
};

const focusStyle = (on: boolean): CSSProperties =>
  on ? { borderColor: P.accent, boxShadow: FOCUS_RING } : {};

const th: CSSProperties = {
  textAlign: "left",
  padding: "8px 14px",
  background: P.canvas,
  color: P.text2,
  fontSize: 12,
  fontWeight: 600,
};

const td: CSSProperties = {
  padding: "9px 14px",
  borderTop: `1px solid ${P.hairline}`,
  fontSize: 13,
  color: P.text,
};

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
    <label style={{ display: "flex", flexDirection: "column", gap: 6 }}>
      <span style={{ fontSize: 12.5, fontWeight: 600, color: P.text }}>
        {label}
        {optional && (
          <span style={{ fontWeight: 400, color: P.text2 }}> (opsional)</span>
        )}
      </span>
      {children}
    </label>
  );
}

function Alert({ children }: { children: ReactNode }) {
  return (
    <div
      role="alert"
      style={{
        padding: "10px 14px",
        borderRadius: 10,
        background: "#fbe4e1",
        color: "#a12a1f",
        fontSize: 13,
        lineHeight: 1.45,
      }}
    >
      {children}
    </div>
  );
}

function Dropzone({
  title,
  hint,
  filled,
  dragging,
  disabled,
  dragHandlers,
  children,
}: {
  title: string;
  hint: string;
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
  return (
    <label
      {...dragHandlers}
      style={{
        ...card,
        display: "block",
        padding: "20px 16px",
        textAlign: "center",
        borderColor: filled || dragging ? P.accent : P.hairline,
        background: dragging ? "#eef5f0" : P.surface,
        cursor: disabled ? "not-allowed" : "pointer",
        transition: "border-color 0.15s ease, background-color 0.15s ease",
      }}
    >
      <span
        style={{
          display: "block",
          fontSize: 14,
          fontWeight: 600,
          color: disabled ? P.text2 : P.text,
          wordBreak: "break-all",
        }}
      >
        {title}
      </span>
      <span
        style={{
          display: "block",
          marginTop: 3,
          fontSize: 12.5,
          lineHeight: 1.45,
          color: P.text2,
        }}
      >
        {hint}
      </span>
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
  items: [string, string][];
  value: string;
  disabled: boolean;
  onChange: (key: string) => void;
}) {
  const [hoverKey, setHoverKey] = useState<string | null>(null);
  return (
    <div
      role="tablist"
      style={{
        display: "flex",
        gap: 2,
        padding: 2,
        borderRadius: 10,
        background: P.track,
      }}
    >
      {items.map(([key, label]) => {
        const selected = value === key;
        return (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={selected}
            disabled={disabled}
            onClick={() => onChange(key)}
            onMouseEnter={() => setHoverKey(key)}
            onMouseLeave={() => setHoverKey(null)}
            style={{
              flex: 1,
              minWidth: 0,
              height: 32,
              border: 0,
              borderRadius: 8,
              background: selected
                ? P.surface
                : hoverKey === key && !disabled
                ? P.press
                : P.track,
              boxShadow: selected ? "0 1px 2px rgba(0, 0, 0, 0.14)" : "none",
              color: selected ? P.text : P.text2,
              fontFamily: "inherit",
              fontSize: 12.5,
              fontWeight: selected ? 600 : 500,
              whiteSpace: "nowrap",
              cursor: disabled ? "not-allowed" : "pointer",
              transition: "background-color 0.15s ease",
            }}
          >
            {label}
          </button>
        );
      })}
    </div>
  );
}

/** Tahap impor berupa label status, tanpa lingkaran atau titik. */
function Steps({ labels, states }: { labels: string[]; states: StepState[] }) {
  return (
    <div
      role="list"
      aria-label="Tahap impor"
      style={{ display: "flex", flexWrap: "wrap", gap: 6 }}
    >
      {labels.map((label, i) => {
        const done = states[i] === "done";
        const active = states[i] === "active";
        return (
          <span
            key={label}
            role="listitem"
            aria-current={active ? "step" : undefined}
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 5,
              height: 26,
              padding: "0 11px",
              borderRadius: 999,
              background: active ? P.accent : done ? "#e3f1e8" : "#ececf0",
              color: active ? "#ffffff" : done ? "#1e5631" : P.text2,
              fontSize: 12.5,
              fontWeight: 600,
              whiteSpace: "nowrap",
            }}
          >
            {done && <Check size={13} strokeWidth={2.4} />}
            {label}
          </span>
        );
      })}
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
  const [focused, setFocused] = useState<string | null>(null);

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

  const treeGroupByRow = table.records.map(
    (record) =>
      `${(record.plot || "").trim().toLowerCase()}::${(record.tag || "")
        .trim()
        .toLowerCase()}`
  );
  const setMany = (indices: number[]) => {
    const groups = new Set(indices.map((i) => treeGroupByRow[i]));
    const next = draft.slice();
    treeGroupByRow.forEach((group, i) => {
      if (groups.has(group)) next[i] = value;
    });
    onDraft(next);
  };
  const setOneTreeSpecies = (rowIndex: number, species: string) => {
    const group = treeGroupByRow[rowIndex];
    const next = draft.slice();
    treeGroupByRow.forEach((candidate, i) => {
      if (candidate === group) next[i] = species;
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
    <div style={card}>
      <div style={{ padding: "12px 14px 0" }}>
        <div style={{ fontSize: 14, fontWeight: 600, color: P.text }}>
          Edit spesies
        </div>
        <div
          style={{
            marginTop: 2,
            fontSize: 12.5,
            lineHeight: 1.45,
            color: P.text2,
          }}
        >
          Atur satu spesies untuk semua baris, atau centang beberapa baris
          (misalnya semua batang dari satu tanaman). Setiap baris juga bisa
          diubah sendiri.
        </div>
      </div>

      <div
        style={{
          display: "flex",
          flexDirection: "column",
          gap: 8,
          padding: "12px 14px",
        }}
      >
        <input
          list="import-species-options"
          value={bulk}
          disabled={busy}
          onChange={(e) => setBulk(e.target.value)}
          onFocus={() => setFocused("bulk")}
          onBlur={() => setFocused(null)}
          placeholder="Nama spesies, contoh: Calophyllum inophyllum"
          aria-label="Nama spesies yang diterapkan"
          style={{ ...inputBase, ...focusStyle(focused === "bulk") }}
        />
        <datalist id="import-species-options">
          {knownSpecies.map((s) => (
            <option key={s} value={s} />
          ))}
        </datalist>
        <div
          style={{
            display: "flex",
            flexWrap: "wrap",
            alignItems: "center",
            gap: 8,
          }}
        >
          <Btn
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
          </Btn>
          <Btn
            size="sm"
            variant="secondary"
            disabled={!value || selected.size === 0 || busy}
            onClick={() => setMany(Array.from(selected))}
          >
            Terapkan ke {selected.size} dipilih
          </Btn>
          <label
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 6,
              fontSize: 12.5,
              color: P.text2,
              cursor: "pointer",
            }}
          >
            <input
              type="checkbox"
              checked={onlyEmpty}
              disabled={busy}
              onChange={(e) => setOnlyEmpty(e.target.checked)}
              style={{ margin: 0, accentColor: P.accent }}
            />
            Hanya yang masih kosong
          </label>
        </div>
        <input
          value={filter}
          disabled={busy}
          onChange={(e) => {
            setFilter(e.target.value);
            setLimit(50);
          }}
          onFocus={() => setFocused("filter")}
          onBlur={() => setFocused(null)}
          placeholder="Cari tag, plot, atau spesies"
          aria-label="Cari baris"
          style={{ ...inputBase, ...focusStyle(focused === "filter") }}
        />
      </div>

      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 8,
          padding: "8px 14px",
          background: P.canvas,
          borderTop: `1px solid ${P.hairline}`,
          fontSize: 12.5,
          color: P.text2,
        }}
      >
        <label
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: 8,
            cursor: "pointer",
          }}
        >
          <input
            type="checkbox"
            checked={allMatchedSelected}
            disabled={busy || matches.length === 0}
            onChange={toggleMatches}
            style={{ margin: 0, accentColor: P.accent }}
          />
          Pilih semua yang cocok
        </label>
        <span>
          {matches.length} dari {total} baris
        </span>
      </div>

      <div
        style={{
          maxHeight: 260,
          overflowY: "auto",
          overscrollBehavior: "contain",
        }}
      >
        {shown.length === 0 && (
          <div style={{ padding: "16px 14px", fontSize: 13, color: P.text2 }}>
            Tidak ada baris yang cocok.
          </div>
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
              style={{
                display: "grid",
                gridTemplateColumns: "auto minmax(0, 1fr) minmax(0, 1.5fr)",
                alignItems: "center",
                gap: 10,
                padding: "8px 14px",
                borderTop: `1px solid ${P.hairline}`,
                background: P.surface,
              }}
            >
              <input
                type="checkbox"
                checked={selected.has(i)}
                disabled={busy}
                onChange={() => toggleOne(i)}
                aria-label={`Pilih ${rec.tag}`}
                style={{ margin: 0, accentColor: P.accent }}
              />
              <div style={{ minWidth: 0 }}>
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
                      fontSize: 13,
                      fontWeight: 600,
                      color: P.text,
                      whiteSpace: "nowrap",
                      overflow: "hidden",
                      textOverflow: "ellipsis",
                    }}
                  >
                    {rec.tag}
                  </span>
                  {changed && <Pill tone="amber">Diubah</Pill>}
                </div>
                {meta && (
                  <div style={{ fontSize: 12, color: P.text2 }}>{meta}</div>
                )}
              </div>
              <input
                list="import-species-options"
                value={draft[i] || ""}
                disabled={busy}
                onChange={(e) => {
                  const next = draft.slice();
                  next[i] = e.target.value;
                  onDraft(next);
                }}
                onFocus={() => setFocused(`row-${i}`)}
                onBlur={() => setFocused(null)}
                placeholder="Belum ada spesies"
                aria-label={`Spesies ${rec.tag}`}
                style={{
                  ...inputBase,
                  height: 32,
                  fontSize: 13,
                  ...focusStyle(focused === `row-${i}`),
                }}
              />
            </div>
          );
        })}
        {matches.length > shown.length && (
          <div
            style={{
              padding: "10px 14px",
              borderTop: `1px solid ${P.hairline}`,
              textAlign: "center",
            }}
          >
            <Btn
              size="sm"
              variant="secondary"
              onClick={() => setLimit((n) => n + 50)}
            >
              Tampilkan 50 baris lagi
            </Btn>
          </div>
        )}
      </div>

      {dirtyCount > 0 && (
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            flexWrap: "wrap",
            gap: 8,
            padding: "10px 14px",
            background: P.canvas,
            borderTop: `1px solid ${P.hairline}`,
          }}
        >
          <span style={{ fontSize: 12.5, color: P.text }}>
            {dirtyCount} baris diubah, belum diterapkan
          </span>
          <span style={{ display: "inline-flex", gap: 8 }}>
            <Btn
              size="sm"
              variant="secondary"
              disabled={busy}
              onClick={() => onDraft(table.records.map((r) => r.species || ""))}
            >
              Batalkan
            </Btn>
            <Btn size="sm" variant="primary" disabled={busy} onClick={onApply}>
              Terapkan perubahan
            </Btn>
          </span>
        </div>
      )}
    </div>
  );
}

/** Nama survei/situs kadang memuat tanda "·"; di tampilan ini diganti koma agar tanpa titik. */
const plainName = (name: string) => name.replace(/\s*[·•]\s*/g, ", ");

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
  const [focusedField, setFocusedField] = useState<string | null>(null);
  const [dragActive, setDragActive] = useState(false);
  const [importDone, setImportDone] = useState(false);

  const activeXhrRef = useRef<XMLHttpRequest | null>(null);
  const [uploadState, setUploadState] =
    useState<UploadProgressState>(INITIAL_UPLOAD_STATE);

  // State inventaris Excel / CSV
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
    setImportDone(true);
    window.setTimeout(() => onSaved(message), 900);
  }

  function runPreview(
    file: File,
    label: string,
    sourceFilename = csvFile?.name || file.name
  ) {
    const fd = new FormData();
    fd.append("site_id", site.id);
    fd.append("survey_id", survey.id);
    fd.append("file", file);
    fd.append("source_filename", sourceFilename);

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
        "Membaca file dan menyiapkan pratinjau…",
        selected.name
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
        "Memperbarui pratinjau dengan spesies baru…",
        csvFile?.name || csvTable.fileName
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
      label: "Menyimpan inventaris pohon dan relasi plot…",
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
      ? ["Unggah & konversi", "Periksa & simpan"]
      : ["Mengunggah", "Memproses", "Selesai"];

  const stepStates: StepState[] | null = importDone
    ? tab === "csv"
      ? ["done", "done"]
      : ["done", "done", "done"]
    : tab === "csv"
    ? csvCommitBusy
      ? ["done", "active"]
      : isUploading
      ? ["active", "pending"]
      : preview
      ? ["done", "active"]
      : null
    : isUploading
    ? uploadState.phase === "processing"
      ? ["done", "active", "pending"]
      : ["active", "pending", "pending"]
    : null;

  const tabItems: [ImportTab, string][] = [
    ["csv", "Inventaris Excel / CSV"],
    ["multispectral", "GeoTIFF (.tiff)"],
    ["lidar", "LiDAR 3D"],
  ];

  const fieldFocus = (name: string) => focusStyle(focusedField === name);
  const focusProps = (name: string) => ({
    onFocus: () => setFocusedField(name),
    onBlur: () => setFocusedField(null),
  });

  return (
    <div
      style={{
        position: "fixed",
        inset: 0,
        background: "rgba(0, 0, 0, 0.4)",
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
          maxWidth: 520,
          maxHeight: "88vh",
          display: "flex",
          flexDirection: "column",
          background: P.canvas,
          borderRadius: 14,
          border: `1px solid ${P.hairline}`,
          boxShadow: "0 16px 40px rgba(0, 0, 0, 0.2)",
          overflow: "hidden",
        }}
      >
        {/* Header */}
        <div
          style={{
            display: "flex",
            alignItems: "flex-start",
            justifyContent: "space-between",
            gap: 12,
            flex: "none",
            padding: "16px 10px 12px 16px",
            background: P.canvas,
          }}
        >
          <div style={{ minWidth: 0 }}>
            <h2
              id="import-modal-title"
              style={{
                margin: 0,
                fontSize: 17,
                fontWeight: 600,
                letterSpacing: -0.2,
                color: P.text,
              }}
            >
              Impor Data
            </h2>
            <div
              style={{
                marginTop: 2,
                fontSize: 12.5,
                color: P.text2,
                whiteSpace: "nowrap",
                overflow: "hidden",
                textOverflow: "ellipsis",
              }}
            >
              Survei {plainName(survey.name)} di {plainName(site.name)}
            </div>
          </div>
          {isBusy ? (
            <span style={{ width: 36, flex: "none" }} />
          ) : (
            <IconButton title="Tutup" onClick={onClose}>
              <X size={16} />
            </IconButton>
          )}
        </div>

        {/* Tab */}
        <div
          style={{ flex: "none", padding: "0 16px 12px", background: P.canvas }}
        >
          <Segmented
            items={tabItems}
            value={tab}
            disabled={isBusy}
            onChange={(key) => setTab(key as ImportTab)}
          />
        </div>

        {/* Konten */}
        <div
          style={{
            flex: "1 1 auto",
            minHeight: 0,
            padding: "0 16px 16px",
            overflowY: "auto",
            overscrollBehavior: "contain",
            display: "grid",
            gridTemplateColumns: "minmax(0, 1fr)",
            gridAutoRows: "max-content",
            alignContent: "start",
            gap: 12,
          }}
        >
          <UploadProgressBar
            state={uploadState}
            onCancel={() => activeXhrRef.current?.abort()}
          />

          {stepStates && <Steps labels={stepLabels} states={stepStates} />}

          {tab === "csv" && (
            <>
              <Dropzone
                title={
                  csvFile
                    ? `${csvFile.name} (${formatBytes(csvFile.size)})`
                    : "Pilih atau seret berkas Excel (.xlsx), CSV, atau GeoJSON"
                }
                hint="Konversi Excel → CSV, normalisasi koordinat dan ukuran batang, lalu sinkronkan pohon dengan plot"
                filled={Boolean(csvFile)}
                dragging={dragActive}
                disabled={isBusy}
                dragHandlers={{
                  onDragOver: (e) => {
                    e.preventDefault();
                    if (!isBusy) setDragActive(true);
                  },
                  onDragLeave: () => setDragActive(false),
                  onDrop: (e) => {
                    e.preventDefault();
                    setDragActive(false);
                    if (isBusy) return;
                    const dropped = e.dataTransfer.files?.[0] ?? null;
                    if (dropped) handleCsvSelected(dropped);
                  },
                }}
              >
                <input
                  type="file"
                  accept=".xlsx,.xls,.ods,.csv,.geojson,.json"
                  disabled={isBusy}
                  onChange={(e) =>
                    handleCsvSelected(e.target.files?.[0] ?? null)
                  }
                  style={{ display: "none" }}
                />
              </Dropzone>

              {conversionNotes.length > 0 && (
                <div style={{ ...card, padding: "12px 14px" }}>
                  <div style={{ fontSize: 13, fontWeight: 600, color: P.text }}>
                    Konversi otomatis
                  </div>
                  <div
                    style={{
                      marginTop: 2,
                      fontSize: 12.5,
                      lineHeight: 1.5,
                      color: P.text2,
                    }}
                  >
                    {conversionNotes.join(", ")}
                  </div>
                </div>
              )}

              {csvError && <Alert>{csvError}</Alert>}

              {preview && (
                <div style={card}>
                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      gap: 8,
                      padding: "10px 14px",
                    }}
                  >
                    <span
                      style={{ fontSize: 13.5, fontWeight: 600, color: P.text }}
                    >
                      {preview.valid_rows ?? previewRows.length} pohon valid
                    </span>
                    {previewErrors.length > 0 ? (
                      <Pill tone="red">{previewErrors.length} galat</Pill>
                    ) : (
                      <Pill tone="green">Tidak ada galat</Pill>
                    )}
                    <span
                      style={{
                        fontSize: 11.5,
                        color: P.text2,
                        marginLeft: "auto",
                      }}
                    >
                      {preview.source_rows ?? preview.valid_rows} baris sumber ·{" "}
                      {preview.plots_count ?? 0} plot ·{" "}
                      {preview.stems_count ?? preview.valid_rows} batang
                    </span>
                  </div>

                  {previewErrors.length > 0 && (
                    <div
                      style={{
                        maxHeight: 96,
                        overflowY: "auto",
                        padding: "8px 14px",
                        background: "#fbe4e1",
                        color: "#a12a1f",
                        fontSize: 12.5,
                        lineHeight: 1.5,
                      }}
                    >
                      {previewErrors.slice(0, 10).map((err: any, i: number) => (
                        <div key={i}>
                          Baris {err.row}: {err.message}
                        </div>
                      ))}
                    </div>
                  )}

                  {previewRows[0]?.import_note && (
                    <p
                      style={{
                        margin: "8px 0",
                        fontSize: 11.5,
                        lineHeight: 1.5,
                        color: P.text2,
                      }}
                    >
                      {previewRows[0].import_note}
                    </p>
                  )}
                  <p
                    style={{
                      margin: "8px 0",
                      fontSize: 11.5,
                      lineHeight: 1.5,
                      color: P.text2,
                    }}
                  >
                    Data yang disimpan di tahap ini adalah inventaris, batang,
                    spesies, koordinat, dan relasi plot. Perhitungan karbon
                    dilakukan terpisah pada halaman Analisis Karbon.
                  </p>
                  {previewRows.length > 0 && (
                    <div style={{ overflowX: "auto" }}>
                      <table
                        style={{ width: "100%", borderCollapse: "collapse" }}
                      >
                        <thead>
                          <tr>
                            <th style={th}>Plot</th>
                            <th style={th}>Tag pohon</th>
                            <th style={th}>Spesies</th>
                            <th style={th}>Batang</th>
                            <th style={th}>DBH ekuivalen</th>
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
                                  <td style={td}>{r.plot?.code || "—"}</td>
                                  <td style={{ ...td, fontWeight: 600 }}>
                                    {tree.tag}
                                  </td>
                                  <td style={td}>
                                    {tree.species || "Belum ada"}
                                  </td>
                                  <td style={td}>{r.stems_count ?? 1}</td>
                                  <td style={td}>
                                    {obs.dbh_cm != null
                                      ? `${Number(obs.dbh_cm).toLocaleString(
                                          "id-ID",
                                          { maximumFractionDigits: 2 }
                                        )} cm`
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
                <SpeciesEditor
                  key={editorKey}
                  table={csvTable}
                  draft={speciesDraft}
                  dirtyCount={speciesDirtyCount}
                  busy={isBusy}
                  onDraft={setSpeciesDraft}
                  onApply={applySpeciesEdits}
                />
              )}

              {preview && !csvTable && (
                <p
                  style={{
                    margin: "0 4px",
                    fontSize: 12.5,
                    lineHeight: 1.5,
                    color: P.text2,
                  }}
                >
                  Edit spesies tersedia untuk berkas Excel atau CSV.
                </p>
              )}
            </>
          )}

          {tab === "multispectral" && (
            <>
              <Dropzone
                title={
                  tifFile
                    ? `${tifFile.name} (${formatBytes(tifFile.size)})`
                    : "Pilih berkas GeoTIFF (.tif / .tiff)"
                }
                hint="Maks. 3 GB"
                filled={Boolean(tifFile)}
                disabled={isBusy}
              >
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
              </Dropzone>

              <div style={{ ...card, padding: 14 }}>
                <div
                  style={{ display: "flex", flexDirection: "column", gap: 12 }}
                >
                  <Field label="Nama Layer">
                    <input
                      value={layerName}
                      disabled={isBusy}
                      onChange={(e) => setLayerName(e.target.value)}
                      {...focusProps("layerName")}
                      placeholder="Ortomosaik Multispektral"
                      style={{ ...inputBase, ...fieldFocus("layerName") }}
                    />
                  </Field>

                  <Field label="Komposit Band">
                    <select
                      value={composite}
                      disabled={isBusy}
                      onChange={(e) => setComposite(e.target.value)}
                      {...focusProps("composite")}
                      style={{ ...inputBase, ...fieldFocus("composite") }}
                    >
                      <option value="rgb">True Color (RGB)</option>
                      <option value="cir">Color Infrared (NIR-R-G)</option>
                      <option value="ndvi">Indeks Vegetasi (NDVI)</option>
                      <option value="ndre">Red-Edge (NDRE)</option>
                    </select>
                  </Field>

                  <Field label="CRS Sumber" optional>
                    <input
                      value={crs}
                      disabled={isBusy}
                      onChange={(e) => setCrs(e.target.value)}
                      {...focusProps("crs")}
                      placeholder="Otomatis dari tag GeoTIFF / EPSG:32749"
                      style={{ ...inputBase, ...fieldFocus("crs") }}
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
                title={
                  lidarFile
                    ? `${lidarFile.name} (${formatBytes(lidarFile.size)})`
                    : "Pilih berkas LiDAR (.las, .laz, .csv)"
                }
                hint="Maks. 3 GB"
                filled={Boolean(lidarFile)}
                disabled={isBusy}
              >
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
              </Dropzone>

              <div style={{ ...card, padding: 14 }}>
                <div
                  style={{ display: "flex", flexDirection: "column", gap: 12 }}
                >
                  <Field label="Nama Pemindaian">
                    <input
                      value={scanName}
                      disabled={isBusy}
                      onChange={(e) => setScanName(e.target.value)}
                      {...focusProps("scanName")}
                      placeholder="Contoh: LiDAR Blok A"
                      style={{ ...inputBase, ...fieldFocus("scanName") }}
                    />
                  </Field>

                  <div
                    style={{
                      display: "grid",
                      gridTemplateColumns: "1fr 120px",
                      gap: 10,
                    }}
                  >
                    <Field label="Sistem Koordinat">
                      <select
                        value={coordState}
                        disabled={isBusy}
                        onChange={(e) =>
                          setCoordState(
                            e.target.value as "referenced" | "local"
                          )
                        }
                        {...focusProps("coordState")}
                        style={{ ...inputBase, ...fieldFocus("coordState") }}
                      >
                        <option value="referenced">Tereferensi (CRS)</option>
                        <option value="local">Koordinat Lokal</option>
                      </select>
                    </Field>

                    <Field label="Satuan">
                      <select
                        value={lidarUnits}
                        disabled={isBusy}
                        onChange={(e) => setLidarUnits(e.target.value)}
                        {...focusProps("lidarUnits")}
                        style={{ ...inputBase, ...fieldFocus("lidarUnits") }}
                      >
                        <option value="m">Meter (m)</option>
                        <option value="ft">Feet (ft)</option>
                      </select>
                    </Field>
                  </div>

                  {coordState === "referenced" && (
                    <Field label="Kode CRS">
                      <input
                        value={lidarCrs}
                        disabled={isBusy}
                        onChange={(e) => setLidarCrs(e.target.value)}
                        {...focusProps("lidarCrs")}
                        placeholder="EPSG:32749"
                        style={{ ...inputBase, ...fieldFocus("lidarCrs") }}
                      />
                    </Field>
                  )}
                </div>
              </div>

              {lidarError && <Alert>{lidarError}</Alert>}
            </>
          )}
        </div>

        {/* Footer */}
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "flex-end",
            gap: 8,
            flex: "none",
            padding: "12px 16px",
            background: P.canvas,
            borderTop: `1px solid ${P.hairline}`,
          }}
        >
          {tab === "csv" && speciesDirtyCount > 0 && !isBusy && (
            <span
              style={{
                flex: 1,
                minWidth: 0,
                fontSize: 12.5,
                color: P.text2,
              }}
            >
              Terapkan perubahan spesies dulu sebelum menyimpan.
            </span>
          )}
          <Btn variant="secondary" disabled={isBusy} onClick={onClose}>
            Batal
          </Btn>
          <Btn
            variant="primary"
            disabled={!canSubmit || isBusy}
            onClick={
              tab === "csv"
                ? commitCsvImport
                : tab === "multispectral"
                ? commitMultispectralUpload
                : commitLidarUpload
            }
          >
            {isBusy
              ? "Memproses…"
              : tab === "csv"
              ? "Simpan ke Peta"
              : tab === "multispectral"
              ? "Pasang ke Peta"
              : "Unggah LiDAR"}
          </Btn>
        </div>
      </div>
    </div>
  );
}
