import { useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { Building2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DataCard, DataTable, EntityCell, FilterSelect, Pagination, SearchField, Tag, Toolbar, type Column } from "@/components/data";
import { EmptyState } from "@/components/common/EmptyState";
import { useDebounced } from "@/hooks/useDebounced";
import apiClient, { type OwnerBusiness } from "@/lib/apiClient";
import { fmtNumber } from "@/lib/format";
import { PAGE_SIZE, SubscriptionPill, When, planLabel } from "./shared";

const SORT = [
  { value: "recent", label: "Last activity" }, { value: "newest", label: "Newest" }, { value: "name", label: "Name" },
  { value: "users", label: "Most users" }, { value: "actions", label: "Most actions" }
];

export function Businesses({ onOpen }: { onOpen: (id: string) => void }) {
  const [search, setSearch] = useState("");
  const [plan, setPlan] = useState("all");
  const [subscription, setSubscription] = useState("all");
  const [activity, setActivity] = useState("all");
  const [sort, setSort] = useState("recent");
  const [page, setPage] = useState(1);
  const term = useDebounced(search.trim(), 300);
  const reset = <T,>(set: (v: T) => void) => (v: T) => { set(v); setPage(1); };

  const q = useQuery({
    queryKey: ["owner", "businesses", term, plan, subscription, activity, sort, page],
    queryFn: () => apiClient.getOwnerBusinesses({ search: term, plan: plan === "all" ? undefined : plan, subscription: subscription === "all" ? undefined : subscription, activity: activity === "all" ? undefined : activity, sort, page, limit: PAGE_SIZE }),
    placeholderData: keepPreviousData
  });
  const filtered = !!term || plan !== "all" || subscription !== "all" || activity !== "all";
  const clear = () => { setSearch(""); setPlan("all"); setSubscription("all"); setActivity("all"); setPage(1); };

  const columns: Column<OwnerBusiness>[] = [
    { id: "name", header: "Business", cell: (b) => <EntityCell title={b.name} subtitle={b.ownerEmail || "No admin email"} /> },
    { id: "plan", header: "Plan", cell: (b) => <span className="flex flex-col items-start gap-1"><Tag>{planLabel(b.plan)}</Tag><SubscriptionPill subscription={b.subscription} /></span> },
    { id: "users", header: "Users", align: "right", cell: (b) => <span className="num">{b.users}<span className="text-muted-foreground"> · {b.enabledUsers} enabled</span></span> },
    { id: "active", header: "Active 7d / 30d", align: "right", hideBelow: "md", cell: (b) => <span className="num">{b.activeUsers7d} / {b.activeUsers30d}</span> },
    { id: "actions", header: "Actions 30d", align: "right", hideBelow: "lg", cell: (b) => <span className="num">{fmtNumber(b.actions30d)}</span> },
    { id: "last", header: "Last activity", hideBelow: "sm", cell: (b) => <When value={b.lastActivityAt} never="No activity yet" /> }
  ];

  return (
    <DataCard
      toolbar={
        <Toolbar search={<SearchField value={search} onChange={reset(setSearch)} placeholder="Search business, owner or email" />}>
          <FilterSelect label="Subscription" value={subscription} onChange={reset(setSubscription)} options={[{ value: "paid", label: "Paid" }, { value: "trial", label: "Trial" }, { value: "legacy", label: "Legacy plan" }, { value: "expired", label: "Expired" }]} />
          <FilterSelect label="Plan" value={plan} onChange={reset(setPlan)} options={(q.data?.filters.plans || []).map((p) => ({ value: p, label: planLabel(p) }))} />
          <FilterSelect label="Activity" value={activity} onChange={reset(setActivity)} options={[{ value: "active7d", label: "Active in 7 days" }, { value: "active30d", label: "Active in 30 days" }, { value: "inactive", label: "None in 30 days" }, { value: "never", label: "Never used" }]} />
          <FilterSelect label="Sort" value={sort} onChange={reset(setSort)} options={SORT} allLabel="Last activity" />
          {filtered && <Button variant="ghost" size="sm" onClick={clear}><X />Clear</Button>}
        </Toolbar>
      }
      footer={q.data && q.data.pagination.total > 0 && <Pagination page={page} pageSize={PAGE_SIZE} total={q.data.pagination.total} onPageChange={setPage} noun="businesses" />}
    >
      <DataTable
        columns={columns}
        rows={q.data?.items || []}
        rowKey={(b) => b.id}
        loading={q.isLoading}
        error={q.error}
        onRetry={() => q.refetch()}
        errorWhat="businesses"
        onRowClick={(b) => onOpen(b.id)}
        minWidth={760}
        mobile={(b) => (
          <div className="space-y-1.5">
            <div className="flex items-start justify-between gap-2"><EntityCell title={b.name} subtitle={b.ownerEmail || "No admin email"} /><SubscriptionPill subscription={b.subscription} /></div>
            <div className="text-xs text-muted-foreground">{b.users} users · {b.activeUsers30d} active in 30 days · <When value={b.lastActivityAt} never="No activity yet" /></div>
          </div>
        )}
        empty={<EmptyState compact={filtered} icon={Building2} title={filtered ? "No businesses match" : "No businesses yet"} description={filtered ? "Try a different search or clear the filters." : "Businesses appear here when they register."} action={filtered ? <Button variant="outline" size="sm" onClick={clear}>Clear filters</Button> : undefined} />}
      />
    </DataCard>
  );
}
