import { useSyncExternalStore } from "react";

/**
 * Two ways to use the ERP:
 *  - "normal": the sidebar-and-pages app.
 *  - "ai":     a voice / typed assistant that pulls up the page or data asked for.
 * The choice is kept per login in this browser. New sign-ups are asked once.
 */
export type AppMode = "normal" | "ai";

const MODE_KEY = "terra.appMode";
const PENDING_KEY = "terra.appMode.choose";
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

const read = (key: string) => {
  try { return localStorage.getItem(key); } catch { return null; }
};
const write = (key: string, value: string | null) => {
  try { value === null ? localStorage.removeItem(key) : localStorage.setItem(key, value); } catch { /* storage blocked: stay in memory-less default */ }
  emit();
};

const modeKey = (userId?: string) => `${MODE_KEY}.${userId ?? "anon"}`;

export const getAppMode = (userId?: string): AppMode => (read(modeKey(userId)) === "ai" ? "ai" : "normal");
export const setAppMode = (userId: string | undefined, mode: AppMode) => write(modeKey(userId), mode);

/** Called right after a new account is created, so the next screen asks which mode. */
export const markModeChoicePending = () => write(PENDING_KEY, "1");
export const clearModeChoicePending = () => write(PENDING_KEY, null);

const subscribe = (cb: () => void) => {
  listeners.add(cb);
  window.addEventListener("storage", cb);
  return () => { listeners.delete(cb); window.removeEventListener("storage", cb); };
};

export function useAppMode(userId?: string) {
  const mode = useSyncExternalStore(subscribe, () => getAppMode(userId), () => "normal" as AppMode);
  const choosePending = useSyncExternalStore(subscribe, () => read(PENDING_KEY) === "1", () => false);
  return {
    mode,
    choosePending,
    setMode: (m: AppMode) => setAppMode(userId, m),
    choose: (m: AppMode) => { setAppMode(userId, m); clearModeChoicePending(); },
  };
}
