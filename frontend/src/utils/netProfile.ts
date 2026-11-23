import { useCallback, useSyncExternalStore } from "react";

/**
 * Deteksi koneksi lambat / perangkat lemah -> "Mode hemat data".
 * Bisa dipaksa manual (on/off) lewat toggle di panel; pilihan disimpan di localStorage.
 */
const KEY = "primestep:lite-mode";
export type LiteOverride = "auto" | "on" | "off";
const listeners = new Set<() => void>();

function conn(): any {
  if (typeof navigator === "undefined") return undefined;
  const n: any = navigator;
  return n.connection || n.mozConnection || n.webkitConnection;
}

function detectLite(): boolean {
  if (typeof navigator === "undefined") return false;
  const n: any = navigator;
  const c = conn();
  const slowNet =
    !!c &&
    (c.saveData === true ||
      ["slow-2g", "2g", "3g"].includes(c.effectiveType) ||
      (typeof c.downlink === "number" && c.downlink > 0 && c.downlink < 1.5));
  const weakDevice =
    (typeof n.deviceMemory === "number" && n.deviceMemory <= 2) ||
    (typeof n.hardwareConcurrency === "number" && n.hardwareConcurrency <= 2);
  return slowNet || weakDevice;
}

export function getOverride(): LiteOverride {
  try {
    const v = window.localStorage.getItem(KEY);
    return v === "on" || v === "off" ? v : "auto";
  } catch {
    return "auto";
  }
}

export function setLiteOverride(v: LiteOverride) {
  try {
    if (v === "auto") window.localStorage.removeItem(KEY);
    else window.localStorage.setItem(KEY, v);
  } catch {
    /* storage diblokir: abaikan */
  }
  listeners.forEach((fn) => fn());
}

export function isLite(): boolean {
  const o = getOverride();
  return o === "auto" ? detectLite() : o === "on";
}

export function useLiteMode() {
  const subscribe = useCallback((cb: () => void) => {
    listeners.add(cb);
    const c = conn();
    c?.addEventListener?.("change", cb);
    return () => {
      listeners.delete(cb);
      c?.removeEventListener?.("change", cb);
    };
  }, []);
  const lite = useSyncExternalStore(subscribe, isLite, () => false);
  const override = useSyncExternalStore<LiteOverride>(
    subscribe,
    getOverride,
    () => "auto"
  );
  return { lite, override, setOverride: setLiteOverride };
}
