import { useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { Users as UsersIcon, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DataCard, DataTable, EntityCell, FilterSelect, Pagination, SearchField, StatusPill, Tag, Toolbar, type Column } from "@/components/data";
import { EmptyState } from "@/components/common/EmptyState";
import { useDebounced } from "@/hooks/useDebounced";
import apiClient, { type OwnerUser } from "@/lib/apiClient";
import { humanize } from "@/lib/format";
import { PAGE_SIZE, USER_STATUS, When } from "./shared";

const ROLES = ["admin", "manager", "accountant", "designer", "operator", "staff"];

export function Users({ onOpenBusiness }: { onOpenBusiness: (id: string) => void }) {
  const [search, setSearch] = useState("");
  const [role, setRole] = useState("all");
  const [status, setStatus] = useState("all");
  const [page, setPage] = useState(1);
  const term = useDebounced(search.trim(), 300);
  const q = useQuery({
    queryKey: ["owner", "users", term, role, status, page],
    queryFn: () => apiClient.getOwnerUsers({ search: term, role: role === "all" ? undefined : role, status: status === "all" ? undefined : status, page, limit: PAGE_SIZE }),
    placeholderData: keepPreviousData
  });
  const filtered = !!term || role !== "all" || status !== "all";
  const reset = (set: (v: string) => void) => (v: string) => { set(v); setPage(1); };
  const clear = () => { setSearch(""); setRole("all"); setStatus("all"); setPage(1); };

  const columns: Column<OwnerUser>[] = [
    { id: "user", header: "User", cell: (u) => <EntityCell title={u.fullName} subtitle={u.email} /> },
    { id: "business", header: "Business", hideBelow: "md", cell: (u) => <button type="button" className="text-left hover:underline" onClick={(e) => { e.stopPropagation(); onOpenBusiness(u.business.id); }}>{u.business.name}</button> },
    { id: "role", header: "Role", hideBelow: "sm", cell: (u) => <Tag>{humanize(u.role)}</Tag> },
    { id: "status", header: "Status", cell: (u) => <StatusPill tone={USER_STATUS[u.status].tone}>{USER_STATUS[u.status].label}</StatusPill> },
    { id: "signin", header: "Last sign-in", hideBelow: "lg", cell: (u) => <When value={u.lastSignInAt} /> },
    { id: "used", header: "Last used", hideBelow: "lg", cell: (u) => <When value={u.lastUsedAt} /> }
  ];

  return (
    <DataCard
      toolbar={
        <Toolbar search={<SearchField value={search} onChange={reset(setSearch)} placeholder="Search name, email or business" />}>
          <FilterSelect label="Role" value={role} onChange={reset(setRole)} options={ROLES.map((r) => ({ value: r, label: humanize(r) }))} />
          <FilterSelect label="Status" value={status} onChange={reset(setStatus)} options={[{ value: "active", label: "Active" }, { value: "invited", label: "Invited" }, { value: "disabled", label: "Disabled" }]} />
          {filtered && <Button variant="ghost" size="sm" onClick={clear}><X />Clear</Button>}
        </Toolbar>
      }
      footer={q.data && q.data.pagination.total > 0 && <Pagination page={page} pageSize={PAGE_SIZE} total={q.data.pagination.total} onPageChange={setPage} noun="users" />}
    >
      <DataTable
        columns={columns}
        rows={q.data?.items || []}
        rowKey={(u) => u.id}
        loading={q.isLoading}
        error={q.error}
        onRetry={() => q.refetch()}
        errorWhat="users"
        onRowClick={(u) => onOpenBusiness(u.business.id)}
        minWidth={720}
        mobile={(u) => (
          <div className="space-y-1">
            <div className="flex items-start justify-between gap-2"><EntityCell title={u.fullName} subtitle={u.email} /><StatusPill tone={USER_STATUS[u.status].tone}>{USER_STATUS[u.status].label}</StatusPill></div>
            <div className="text-xs text-muted-foreground">{u.business.name} · {humanize(u.role)} · last used <When value={u.lastUsedAt} /></div>
          </div>
        )}
        empty={<EmptyState compact={filtered} icon={UsersIcon} title={filtered ? "No users match" : "No users yet"} description={filtered ? "Try a different search or clear the filters." : "Users appear here once businesses sign up."} action={filtered ? <Button variant="outline" size="sm" onClick={clear}>Clear filters</Button> : undefined} />}
      />
    </DataCard>
  );
}
