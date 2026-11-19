const HEADER_ALIASES: Record<string, string> = {
  // Identitas / Tag pohon
  tag: "tag",
  pohon: "tag",
  no_pohon: "tag",
  nomor_pohon: "tag",
  kode_pohon: "tag",
  id_pohon: "tag",
  tree: "tag",
  tree_id: "tag",
  tree_tag: "tag",

  // Diameter & Keliling (keliling otomatis dikonversi ke dbh_cm)
  dbh_cm: "dbh_cm",
  dbh: "dbh_cm",
  diameter: "dbh_cm",
  diameter_cm: "dbh_cm",
  keliling_cm: "__keliling_cm__",
  keliling: "__keliling_cm__",
  cbh_cm: "__keliling_cm__",
  cbh: "__keliling_cm__",
  girth_cm: "__keliling_cm__",
  girth: "__keliling_cm__",

  // Tinggi
  height_m: "height_m",
  height: "height_m",
  tinggi_m: "height_m",
  tinggi: "height_m",
  tinggi_pohon: "height_m",

  // Spesies & Plot
  species: "species",
  spesies: "species",
  jenis: "species",
  jenis_pohon: "species",
  nama_jenis: "species",
  nama_ilmiah: "species",
  plot: "plot",
  petak: "plot",
  blok: "plot",

  // Kondisi
  condition: "condition",
  kondisi: "condition",
  status_pohon: "condition",
  kesehatan: "condition",

  // Koordinat
  latitude: "latitude",
  lat: "latitude",
  lintang: "latitude",
  longitude: "longitude",
  lon: "longitude",
  lng: "longitude",
  long: "longitude",
  bujur: "longitude",

  // Catatan
  notes: "notes",
  catatan: "notes",
  keterangan: "notes",
};

const CONDITION_ALIASES: Record<string, string> = {
  hidup: "alive",
  sehat: "alive",
  baik: "alive",
  alive: "alive",
  healthy: "alive",
  rusak: "damaged",
  sakit: "damaged",
  cacat: "damaged",
  damaged: "damaged",
  mati: "dead",
  tumbang: "dead",
  dead: "dead",
};

const NUMERIC_COLUMNS = new Set([
  "dbh_cm",
  "__keliling_cm__",
  "height_m",
  "latitude",
  "longitude",
]);

function detectDelimiter(headerLine: string): string {
  const candidates = [",", ";", "\t"];
  let best = ",";
  let bestCount = -1;
  for (const delim of candidates) {
    const count = headerLine.split(delim).length - 1;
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

function escapeCsvCell(value: string): string {
  if (/[",\n\r]/.test(value)) {
    return `"${value.replace(/"/g, '""')}"`;
  }
  return value;
}

function parseLocalizedNumber(raw: string): number | null {
  const cleaned = raw.replace(/\s+/g, "").replace(",", ".");
  if (!cleaned) return null;
  const num = Number(cleaned);
  return Number.isFinite(num) ? num : null;
}

export async function normalizeTreeCsvFile(file: File): Promise<File> {
  const rawText = (await file.text()).replace(/^\uFEFF/, "");
  const firstLine = rawText.split(/\r?\n/)[0] || "";
  const delimiter = detectDelimiter(firstLine);
  const rows = parseCsvRows(rawText, delimiter);

  if (rows.length < 2) return file;

  const rawHeaders = rows[0];
  const mappedHeaders = rawHeaders.map((h) => {
    const key = h
      .toLowerCase()
      .trim()
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^_|_$/g, "");
    return HEADER_ALIASES[key] || key;
  });

  const hasKeliling = mappedHeaders.includes("__keliling_cm__");
  const hasDbh = mappedHeaders.includes("dbh_cm");

  // Susun header output: ganti __keliling_cm__ menjadi dbh_cm jika dbh_cm belum ada
  const outputHeaders: string[] = [];
  for (const h of mappedHeaders) {
    if (h === "__keliling_cm__") {
      if (!hasDbh && !outputHeaders.includes("dbh_cm")) {
        outputHeaders.push("dbh_cm");
      }
    } else if (!outputHeaders.includes(h)) {
      outputHeaders.push(h);
    }
  }

  const normalizedLines: string[] = [
    outputHeaders.map(escapeCsvCell).join(","),
  ];

  for (let r = 1; r < rows.length; r++) {
    const cells = rows[r];
    const record: Record<string, string> = {};

    mappedHeaders.forEach((col, idx) => {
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

    // Konversi otomatis keliling_cm -> dbh_cm (keliling / π)
    if (hasKeliling) {
      const keliling = parseLocalizedNumber(record["__keliling_cm__"] || "");
      const existingDbh = parseLocalizedNumber(record["dbh_cm"] || "");
      if (existingDbh === null && keliling !== null && keliling > 0) {
        record["dbh_cm"] = String(Number((keliling / Math.PI).toFixed(2)));
      }
      delete record["__keliling_cm__"];
    }

    const line = outputHeaders
      .map((col) => escapeCsvCell(record[col] ?? ""))
      .join(",");
    normalizedLines.push(line);
  }

  return new File([normalizedLines.join("\n")], file.name, {
    type: "text/csv;charset=utf-8",
  });
}
