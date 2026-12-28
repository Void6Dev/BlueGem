import { useSyncExternalStore } from "react";

/** Вид блокнота. Помнится на этом устройстве: ширина и кегль — дело экрана. */

const KEY = "bluegem:notebook";
const DEFAULTS = { numbers: true, rules: false, wide: false, size: 17, left: true, right: true };
export const SIZE = { min: 14, max: 22 };

const listeners = new Set();
let current = null;

function read() {
  if (current) return current;
  try {
    current = { ...DEFAULTS, ...JSON.parse(localStorage.getItem(KEY) || "{}") };
  } catch {
    current = DEFAULTS;
  }
  return current;
}

export function setNotebookPrefs(patch) {
  current = { ...read(), ...patch };
  try { localStorage.setItem(KEY, JSON.stringify(current)); } catch { /* приватный режим */ }
  listeners.forEach((fn) => fn());
}

const subscribe = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };

export const useNotebookPrefs = () => useSyncExternalStore(subscribe, read, read);
