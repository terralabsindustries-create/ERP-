import { useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { CreditCard } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DataCard, DataTable, EntityCell, MetricBar, Pagination, SearchField, Tag, ViewTabs, type Column } from "@/components/data";
import { EmptyState } from "@/components/common/EmptyState";
import { useDebounced } from "@/hooks/useDebounced";
import apiClient, { type OwnerSubscriptionRow } from "@/lib/apiClient";
import { fmtDate } from "@/lib/format";
import { PAGE_SIZE, SubscriptionPill, expiryText, planLabel } from "./shared";

const VIEWS = ["all", "paid", "trial", "legacy", "expired", "expiring"] as const;
type View = (typeof VIEWS)[number];

export function Subscriptions({ onOpenBusiness }: { onOpenBusiness: (id: string) => void }) {
  const [view, setView] = useState<View>("all");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const term = useDebounced(search.trim(), 300);
  const q = useQuery({
    queryKey: ["owner", "subscriptions", view, term, page],
    queryFn: () => apiClient.getOwnerSubscriptions({ status: view === "all" ? undefined : view, search: term, page, limit: PAGE_SIZE }),
    placeholderData: keepPreviousData
  });
  const s = q.data?.summary;
  const count = (v: View) => (s ? (v === "all" ? undefined : v === "expiring" ? s.expiringSoon : s[v]) : undefined);
  const columns: Column<OwnerSubscriptionRow>[] = [
    { id: "name", header: "Business", cell: (r) => <EntityCell title={r.name} subtitle={r.ownerEmail || "No admin email"} /> },
    { id: "plan", header: "Plan", cell: (r) => <Tag>{planLabel(r.plan)}{r.months ? ` · ${r.months} mo` : ""}</Tag> },
    { id: "status", header: "Status", cell: (r) => <SubscriptionPill subscription={r} /> },
    { id: "start", header: "Period start", hideBelow: "lg", cell: (r) => fmtDate(r.startDate) },
    { id: "expiry", header: "Expires", cell: (r) => <span className={r.expiringSoon ? "font-medium text-warning-strong" : !r.isActive ? "text-destructive-strong" : undefined}>{expiryText(r)}</span> },
    { id: "users", header: "Users", align: "right", hideBelow: "md", cell: (r) => <span className="num">{r.users}</span> }
  ];

  return (
    <div className="space-y-4">
      <MetricBar
        loading={!s}
        metrics={[
          { label: "Paid", value: s?.paid ?? 0, tone: "success", onClick: () => { setView("paid"); setPage(1); }, active: view === "paid" },
          { label: "Trial", value: s?.trial ?? 0, tone: "info", onClick: () => { setView("trial"); setPage(1); }, active: view === "trial" },
          { label: "Legacy plans", value: s?.legacy ?? 0, onClick: () => { setView("legacy"); setPage(1); }, active: view === "legacy" },
          { label: "Expired", value: s?.expired ?? 0, tone: s?.expired ? "danger" : "default", onClick: () => { setView("expired"); setPage(1); }, active: view === "expired" },
          { label: `Ending in ${s?.expiringSoonDays ?? 14} days`, value: s?.expiringSoon ?? 0, tone: s?.expiringSoon ? "warning" : "default", onClick: () => { setView("expiring"); setPage(1); }, active: view === "expiring" }
        ]}
      />
      <ViewTabs
        value={view}
        onChange={(v) => { setView(v); setPage(1); }}
        tabs={VIEWS.map((v) => ({ value: v, label: v === "all" ? "All" : v === "expiring" ? "Ending soon" : planLabel(v), count: count(v) }))}
      />
      <DataCard
        toolbar={<SearchField value={search} onChange={(v) => { setSearch(v); setPage(1); }} placeholder="Search business or owner email" />}
        footer={q.data && q.data.pagination.total > 0 && <Pagination page={page} pageSize={PAGE_SIZE} total={q.data.pagination.total} onPageChange={setPage} noun="businesses" />}
      >
        <DataTable
          columns={columns}
          rows={q.data?.items || []}
          rowKey={(r) => r.id}
          loading={q.isLoading}
          error={q.error}
          onRetry={() => q.refetch()}
          errorWhat="subscriptions"
          onRowClick={(r) => onOpenBusiness(r.id)}
          minWidth={720}
          mobile={(r) => (
            <div className="space-y-1"><div className="flex items-start justify-between gap-2"><EntityCell title={r.name} subtitle={planLabel(r.plan)} /><SubscriptionPill subscription={r} /></div><div className="text-xs text-muted-foreground">{expiryText(r)}</div></div>
          )}
          empty={<EmptyState compact icon={CreditCard} title="No businesses in this view" description={term || view !== "all" ? "Try another view or search." : "Subscriptions appear once businesses sign up."} action={view !== "all" || term ? <Button variant="outline" size="sm" onClick={() => { setView("all"); setSearch(""); setPage(1); }}>Show all</Button> : undefined} />}
        />
      </DataCard>
    </div>
  );
}
