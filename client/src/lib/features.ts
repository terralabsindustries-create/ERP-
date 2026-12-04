/**
 * Paid plans / "Plan & billing" are switched off for now.
 * Set VITE_PLANS_ENABLED=true (and PLANS_ENABLED=true on the API) to turn them back on.
 */
export const PLANS_ENABLED = import.meta.env.VITE_PLANS_ENABLED === 'true';
