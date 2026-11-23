import * as maplibregl from "maplibre-gl";

/**
 * Protokol tile "msalpha://" untuk layer GeoTIFF:
 *  1. Piksel hitam (nodata / area kosong di luar foto drone) dijadikan TRANSPARAN.
 *  2. Retry otomatis dengan backoff -> tahan internet putus-nyambung di lapangan.
 *  3. Cache tile hasil olahan (LRU) -> geser/zoom ulang tidak mengunduh & memproses lagi.
 *  4. Request dibatalkan otomatis saat tile keluar layar (AbortController dari MapLibre).
 *
 * Ini perbaikan sisi klien. Perbaikan paling bersih tetap di backend (tile RGBA + Cache-Control),
 * lihat catatan di jawaban.
 */
const PROTOCOL = "msalpha";
/** Piksel dianggap "kosong" bila R,G,B semuanya <= nilai ini. Naikkan jika masih ada tepi gelap. */
const NODATA_MAX = 6;
const CACHE_MAX = 160;
const RETRIES = 3;

const cache = new Map<string, Blob>();
let registered = false;

const TRANSPARENT_PNG =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";

function emptyTile(): ArrayBuffer {
  const bin = atob(TRANSPARENT_PNG);
  const buf = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) buf[i] = bin.charCodeAt(i);
  return buf.buffer;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function fetchTile(
  url: string,
  signal: AbortSignal
): Promise<Blob | null> {
  let lastErr: unknown;
  for (let i = 0; i < RETRIES; i++) {
    try {
      const res = await fetch(url, { signal });
      if (res.status === 404 || res.status === 204) return null; // tile kosong
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await res.blob();
    } catch (err) {
      if (signal.aborted) throw err;
      lastErr = err;
      await sleep(400 * 2 ** i);
    }
  }
  throw lastErr;
}

async function blackToTransparent(blob: Blob): Promise<Blob> {
  if (
    typeof OffscreenCanvas === "undefined" ||
    typeof createImageBitmap === "undefined"
  ) {
    return blob;
  }
  const bmp = await createImageBitmap(blob);
  const canvas = new OffscreenCanvas(bmp.width, bmp.height);
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) {
    bmp.close();
    return blob;
  }
  ctx.drawImage(bmp, 0, 0);
  bmp.close();
  const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const d = img.data;
  let changed = false;
  for (let i = 0; i < d.length; i += 4) {
    if (
      d[i + 3] !== 0 &&
      d[i] <= NODATA_MAX &&
      d[i + 1] <= NODATA_MAX &&
      d[i + 2] <= NODATA_MAX
    ) {
      d[i + 3] = 0;
      changed = true;
    }
  }
  if (!changed) return blob; // tile tanpa area hitam: tidak perlu encode ulang
  ctx.putImageData(img, 0, 0);
  return canvas.convertToBlob({ type: "image/png" });
}

export function registerMsAlphaProtocol() {
  if (registered) return;
  registered = true;
  maplibregl.addProtocol(
    PROTOCOL,
    async (params: any, abortController: AbortController) => {
      const url = String(params.url).slice(PROTOCOL.length + 3); // buang "msalpha://"
      let blob = cache.get(url);
      if (blob) {
        cache.delete(url); // refresh posisi LRU
        cache.set(url, blob);
      } else {
        const raw = await fetchTile(url, abortController.signal);
        if (!raw) return { data: emptyTile() };
        blob = await blackToTransparent(raw);
        cache.set(url, blob);
        if (cache.size > CACHE_MAX)
          cache.delete(cache.keys().next().value as string);
      }
      // ArrayBuffer baru tiap kali: buffer ditransfer ke worker MapLibre sehingga tidak bisa dipakai ulang
      return { data: await blob.arrayBuffer() };
    }
  );
}

export const msAlphaUrl = (httpUrl: string) => `${PROTOCOL}://${httpUrl}`;
