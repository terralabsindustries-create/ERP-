import { useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { Activity as ActivityIcon, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { DataCard, DataTable, EntityCell, FilterSelect, Pagination, StatusPill, Tag, ViewTabs, type Column, type PillTone } from "@/components/data";
import { EmptyState } from "@/components/common/EmptyState";
import apiClient, { type OwnerAuditEvent, type OwnerUser } from "@/lib/apiClient";
import { fmtDateTime, humanize } from "@/lib/format";
import { PAGE_SIZE, When } from "./shared";

const SEVERITY: Record<OwnerAuditEvent["severity"], PillTone> = { low: "neutral", medium: "info", high: "warning", critical: "danger" };

export function Activity({ businessId: initialBusiness }: { businessId?: string }) {
  const [kind, setKind] = useState<"audit" | "usage">("audit");
  const [businessId, setBusinessId] = useState(initialBusiness || "all");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [page, setPage] = useState(1);
  const businesses = useQuery({ queryKey: ["owner", "business-options"], queryFn: () => apiClient.getOwnerBusinesses({ sort: "name", limit: 100 }), staleTime: 5 * 60_000 });
  const q = useQuery({
    queryKey: ["owner", "activity", kind, businessId, from, to, page],
    queryFn: () => apiClient.getOwnerActivity({ kind, businessId: businessId === "all" ? undefined : businessId, from, to, page, limit: PAGE_SIZE }),
    placeholderData: keepPreviousData
  });
  const filtered = businessId !== "all" || !!from || !!to;
  const clear = () => { setBusinessId("all"); setFrom(""); setTo(""); setPage(1); };
  const options = (businesses.data?.items || []).map((b) => ({ value: b.id, label: b.name }));
  const daily = q.data?.daily || [];
  const maxDaily = Math.max(1, ...daily.map((d) => d.actions));

  const auditColumns: Column<OwnerAuditEvent>[] = [
    { id: "when", header: "When", cell: (e) => <span className="whitespace-nowrap text-xs" title={fmtDateTime(e.createdAt)}>{fmtDateTime(e.createdAt)}</span> },
    { id: "action", header: "Action", cell: (e) => <EntityCell title={e.action} subtitle={e.description} /> },
    { id: "business", header: "Business", hideBelow: "md", cell: (e) => e.business.name },
    { id: "who", header: "By", hideBelow: "lg", cell: (e) => e.actor || "—" },
    { id: "type", header: "Record", hideBelow: "lg", cell: (e) => <Tag>{humanize(e.entityType)}</Tag> },
    { id: "sev", header: "Severity", hideBelow: "sm", cell: (e) => <StatusPill tone={SEVERITY[e.severity]}>{humanize(e.severity)}</StatusPill> }
  ];
  const usageColumns: Column<OwnerUser>[] = [
    { id: "user", header: "User", cell: (u) => <EntityCell title={u.fullName} subtitle={u.email} /> },
    { id: "business", header: "Business", hideBelow: "sm", cell: (u) => u.business.name },
    { id: "event", header: "Latest", cell: (u) => <Tag>{u.event === "sign_in" ? "Signed in" : "Used the app"}</Tag> },
    { id: "when", header: "When", cell: (u) => <span title={fmtDateTime(u.lastActiveAt)}><When value={u.lastActiveAt} /></span> }
  ];

  const empty = (
    <EmptyState compact={filtered} icon={ActivityIcon} title={filtered ? "Nothing in this range" : "No activity yet"}
      description={filtered ? "Try a wider date range or another business." : kind === "audit" ? "Recorded actions across businesses appear here." : "Sign-ins and app use appear here."}
      action={filtered ? <Button variant="outline" size="sm" onClick={clear}>Clear filters</Button> : undefined} />
  );

  return (
    <div className="space-y-4">
      <ViewTabs value={kind} onChange={(k) => { setKind(k); setPage(1); }} tabs={[{ value: "audit", label: "Audit events" }, { value: "usage", label: "Platform usage" }]} />
      <DataCard
        toolbar={
          <div className="flex flex-wrap items-center gap-2 text-[13px]">
            <FilterSelect label="Business" value={businessId} onChange={(v) => { setBusinessId(v); setPage(1); }} options={options} allLabel="All businesses" />
            <span className="text-muted-foreground">From</span>
            <Input type="date" value={from} max={to || undefined} onChange={(e) => { setFrom(e.target.value); setPage(1); }} className="h-9 w-[150px]" aria-label="From date" />
            <span className="text-muted-foreground">to</span>
            <Input type="date" value={to} min={from || undefined} onChange={(e) => { setTo(e.target.value); setPage(1); }} className="h-9 w-[150px]" aria-label="To date" />
            {filtered && <Button variant="ghost" size="sm" onClick={clear}><X />Clear</Button>}
            <span className="text-xs text-muted-foreground sm:ml-auto">{from || to ? "" : "Showing the last 14 days"}</span>
          </div>
        }
        footer={q.data && q.data.pagination.total > 0 && <Pagination page={page} pageSize={PAGE_SIZE} total={q.data.pagination.total} onPageChange={setPage} noun={kind === "audit" ? "events" : "users"} />}
      >
        {kind === "audit" && daily.length > 0 && (
          <div className="border-b px-4 py-3" aria-label="Audit actions per day">
            <div className="mb-1 text-xs text-muted-foreground">Actions per day (people active that day on hover)</div>
            <div className="flex h-14 items-end gap-1">
              {daily.map((d) => (
                <div key={d.date} title={`${d.date}: ${d.actions} actions by ${d.people} people`} className="min-w-[4px] flex-1 rounded-t bg-primary/70" style={{ height: `${Math.max(6, (d.actions / maxDaily) * 100)}%` }} />
              ))}
            </div>
          </div>
        )}
        {kind === "audit" ? (
          <DataTable columns={auditColumns} rows={(q.data?.items || []) as OwnerAuditEvent[]} rowKey={(e) => e.id} loading={q.isLoading} error={q.error} onRetry={() => q.refetch()} errorWhat="activity" minWidth={720} empty={empty}
            mobile={(e) => <div className="space-y-0.5"><div className="text-sm font-medium">{e.action}</div><div className="text-xs text-muted-foreground">{e.business.name} · {e.actor || "Unknown"} · <When value={e.createdAt} /></div></div>} />
        ) : (
          <DataTable columns={usageColumns} rows={(q.data?.items || []) as OwnerUser[]} rowKey={(u) => u.id} loading={q.isLoading} error={q.error} onRetry={() => q.refetch()} errorWhat="usage" minWidth={560} empty={empty}
            mobile={(u) => <div className="space-y-0.5"><div className="text-sm font-medium">{u.fullName}</div><div className="text-xs text-muted-foreground">{u.business.name} · <When value={u.lastActiveAt} /></div></div>} />
        )}
      </DataCard>
    </div>
  );
}
