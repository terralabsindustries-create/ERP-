/**
 * Tells mounted screens that data was changed, so they re-read it instead of
 * showing a stale copy (account balances, invoice balances, payment history,
 * dashboard cards, dispatch counts...). apiClient emits one after every
 * successful create/update/delete; useLoader listens (debounced) and reloads.
 */
const EVENT = "app:data-changed";

export function emitDataChanged(endpoint: string) {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent(EVENT, { detail: { endpoint } }));
}

export function onDataChanged(handler: (endpoint: string) => void) {
  const listener = (e: Event) => handler(String((e as CustomEvent).detail?.endpoint || ""));
  window.addEventListener(EVENT, listener);
  return () => window.removeEventListener(EVENT, listener);
}
