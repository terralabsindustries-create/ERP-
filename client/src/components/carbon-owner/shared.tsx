import { StatusPill, type PillTone } from "@/components/data";
import { fmtDate, fmtDateTime, fmtRelative, humanize } from "@/lib/format";
import type { OwnerSubscription, OwnerSubscriptionStatus, OwnerUser } from "@/lib/apiClient";

export const PAGE_SIZE = 20;

export const SUBSCRIPTION_TONE: Record<OwnerSubscriptionStatus, { tone: PillTone; label: string }> = {
  paid: { tone: "success", label: "Paid" },
  trial: { tone: "info", label: "Trial" },
  legacy: { tone: "primary", label: "Legacy plan" },
  expired: { tone: "danger", label: "Expired" }
};

export function SubscriptionPill({ subscription }: { subscription: Pick<OwnerSubscription, "status" | "expiringSoon"> }) {
  const s = SUBSCRIPTION_TONE[subscription.status];
  return (
    <span className="inline-flex flex-wrap items-center gap-1">
      <StatusPill tone={s.tone}>{s.label}</StatusPill>
      {subscription.expiringSoon && <StatusPill tone="warning">Ending soon</StatusPill>}
    </span>
  );
}

export const USER_STATUS: Record<OwnerUser["status"], { tone: PillTone; label: string }> = {
  active: { tone: "success", label: "Active" },
  invited: { tone: "warning", label: "Invited" },
  disabled: { tone: "neutral", label: "Disabled" }
};

export const planLabel = (plan: string) => (plan === "none" ? "No plan" : humanize(plan));

/** A date with how long ago it was, or the empty-state wording the owner screens share. */
export function When({ value, never = "Never" }: { value?: string | null; never?: string }) {
  if (!value) return <span className="text-muted-foreground">{never}</span>;
  return (
    <span title={fmtDateTime(value)} className="whitespace-nowrap">
      {fmtRelative(value)}
    </span>
  );
}

export const expiryText = (s: Pick<OwnerSubscription, "endDate" | "daysLeft">) => {
  if (!s.endDate) return "No expiry on record";
  const d = s.daysLeft ?? 0;
  if (d < 0) return `Ended ${fmtDate(s.endDate)}`;
  return `${fmtDate(s.endDate)} · ${d === 0 ? "today" : `${d} day${d === 1 ? "" : "s"} left`}`;
};

export const today = () => new Date().toISOString().slice(0, 10);
