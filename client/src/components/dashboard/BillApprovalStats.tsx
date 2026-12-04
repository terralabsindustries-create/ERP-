import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { ArrowRight } from "lucide-react";
import { MetricBar } from "@/components/data";
import apiClient, { type ApprovalCounts } from "@/lib/apiClient";
import { istToday } from "@/lib/api/paymentAccounts";

/** Base roles that see the business's bill approval figures; the API enforces the same list. */
export const APPROVAL_STATS_ROLES = ["admin", "manager", "accountant"];

/**
 * Total bills generated, approved and awaiting approval this month (India
 * calendar), for accounts, managers and the admin only
 * (GET /api/invoice-approvals/stats refuses everyone else).
 */
export function BillApprovalStats() {
  const [counts, setCounts] = useState<ApprovalCounts | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    let cancelled = false;
    const today = istToday();
    apiClient
      .getApprovalStats({ from: `${today.slice(0, 8)}01`, to: today })
      .then((c) => !cancelled && setCounts(c))
      .catch((e) => !cancelled && setError(e instanceof Error ? e.message : "Bill figures could not be loaded"));
    return () => {
      cancelled = true;
    };
  }, []);
  if (error) return <p className="text-sm text-muted-foreground">Bill approval figures: {error}</p>;
  return (
    <section aria-label="Bills this month" className="space-y-2">
      <div className="flex items-center justify-between gap-3">
        <h2 className="font-display text-base font-semibold">Bills this month</h2>
        <Link to="/bill-review" className="inline-flex items-center gap-1 rounded-md px-1.5 py-1 text-xs font-semibold text-primary hover:bg-primary/[0.07]">
          Review bills <ArrowRight className="h-3.5 w-3.5" />
        </Link>
      </div>
      <MetricBar
        loading={!counts}
        metrics={[
          { label: "Total bills generated", value: String(counts?.generated ?? 0), hint: "Not counting cancelled" },
          { label: "Bills approved", value: String(counts?.approved ?? 0), tone: "success" },
          { label: "Approval pending", value: String(counts?.pending ?? 0), tone: counts?.pending ? "warning" : "default", hint: counts?.rejected ? `${counts.rejected} rejected` : undefined }
        ]}
      />
    </section>
  );
}
