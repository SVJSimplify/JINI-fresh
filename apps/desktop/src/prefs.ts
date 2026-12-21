import { useSyncExternalStore } from "react";

export interface Prefs {
  address: string;
}

const KEY = "jini.prefs";
const DEFAULTS: Prefs = { address: "sir" };

function load(): Prefs {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return DEFAULTS;
    const o = JSON.parse(raw) as Partial<Prefs>;
    return {
      address: typeof o.address === "string" && o.address.trim() ? o.address.trim().slice(0, 24) : DEFAULTS.address
    };
  } catch {
    return DEFAULTS;
  }
}

let snap: Prefs = load();
const subs = new Set<() => void>();

export function getPrefs(): Prefs {
  return snap;
}

export function setPrefs(p: Partial<Prefs>) {
  snap = { ...snap, ...p };
  try {
    localStorage.setItem(KEY, JSON.stringify(snap));
  } catch {}
  subs.forEach((f) => f());
}

function subscribe(f: () => void) {
  subs.add(f);
  return () => {
    subs.delete(f);
  };
}

export function usePrefs(): Prefs {
  return useSyncExternalStore(subscribe, getPrefs);
}
