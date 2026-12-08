import { useQuery } from "@tanstack/react-query";
import { Building2 } from "lucide-react";
import { DataCard, MetricBar, StatusPill, Tag } from "@/components/data";
import { EmptyState } from "@/components/common/EmptyState";
import { ErrorState } from "@/components/common/LoadState";
import apiClient from "@/lib/apiClient";
import { fmtDate, fmtNumber, humanize } from "@/lib/format";
import { SUBSCRIPTION_TONE, When, planLabel } from "./shared";

export function Overview({ onOpenBusiness, onNavigate }: { onOpenBusiness: (id: string) => void; onNavigate: (tab: string) => void }) {
  const q = useQuery({ queryKey: ["owner", "overview"], queryFn: () => apiClient.getOwnerOverview(), refetchInterval: 60_000 });
  const d = q.data;
  const t = d?.totals;

  if (q.error && !d) return <ErrorState error={q.error} onRetry={() => q.refetch()} retrying={q.isFetching} what="the platform overview" />;

  return (
    <div className="space-y-6">
      <MetricBar
        loading={!d}
        metrics={[
          { label: "Businesses", value: fmtNumber(t?.businesses), hint: `${t?.activeBusinesses30d ?? 0} active in 30 days`, onClick: () => onNavigate("businesses") },
          { label: "Users", value: fmtNumber(t?.users), hint: `${t?.enabledUsers ?? 0} enabled · ${t?.invitedUsers ?? 0} invited · ${t?.disabledUsers ?? 0} disabled`, onClick: () => onNavigate("users") },
          { label: "Active users · 7 days", value: fmtNumber(t?.activeUsers7d), hint: `${t?.activeBusinesses7d ?? 0} businesses`, tone: "success" },
          { label: "Active users · 30 days", value: fmtNumber(t?.activeUsers30d), hint: `${t?.activeBusinesses30d ?? 0} businesses`, tone: "success" }
        ]}
      />
      <MetricBar
        loading={!d}
        metrics={[
          { label: "Audit actions · 24 h", value: fmtNumber(t?.actions1d), onClick: () => onNavigate("activity") },
          { label: "Audit actions · 7 days", value: fmtNumber(t?.actions7d), onClick: () => onNavigate("activity") },
          { label: "Audit actions · 30 days", value: fmtNumber(t?.actions30d), onClick: () => onNavigate("activity") },
          { label: "New businesses · 30 days", value: fmtNumber(t?.newBusinesses30d), hint: `${t?.newBusinesses7d ?? 0} in the last 7 days` },
          { label: "Plans ending soon", value: fmtNumber(d?.subscriptions.expiringSoon), hint: `${d?.subscriptions.expired ?? 0} expired`, tone: d?.subscriptions.expiringSoon ? "warning" : "default", onClick: () => onNavigate("subscriptions") }
        ]}
      />

      <div className="grid gap-6 xl:grid-cols-2">
        <DataCard toolbar={<h2 className="text-sm font-semibold">Recent sign-ups</h2>}>
          {!d ? <div className="skeleton m-4 h-32 rounded" /> : d.recentSignups.length === 0 ? (
            <EmptyState compact icon={Building2} title="No businesses yet" description="New businesses appear here as soon as they register." />
          ) : (
            <ul className="divide-y">
              {d.recentSignups.map((b) => (
                <li key={b.id}>
                  <button type="button" onClick={() => onOpenBusiness(b.id)} className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring">
                    <span className="min-w-0">
                      <span className="block truncate text-sm font-medium">{b.name}</span>
                      <span className="block truncate text-xs text-muted-foreground">{b.ownerEmail || "No admin email"} · joined {fmtDate(b.createdAt)}</span>
                    </span>
                    <span className="flex shrink-0 items-center gap-2">
                      <Tag>{planLabel(b.plan)}</Tag>
                      <StatusPill tone={SUBSCRIPTION_TONE[b.status].tone}>{SUBSCRIPTION_TONE[b.status].label}</StatusPill>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </DataCard>

        <DataCard toolbar={<h2 className="text-sm font-semibold">Latest audit activity</h2>} footer={<button type="button" className="font-medium text-primary hover:underline" onClick={() => onNavigate("activity")}>See all activity</button>}>
          {!d ? <div className="skeleton m-4 h-32 rounded" /> : d.recentAudit.length === 0 ? (
            <EmptyState compact title="No audit events yet" description="Recorded actions across all businesses show up here." />
          ) : (
            <ul className="divide-y">
              {d.recentAudit.map((e) => (
                <li key={e.id} className="flex items-start justify-between gap-3 px-4 py-3">
                  <div className="min-w-0">
                    <div className="truncate text-sm font-medium">{e.action}</div>
                    <div className="truncate text-xs text-muted-foreground">{e.business.name} · {e.actor || "Unknown"} · {humanize(e.entityType)}</div>
                  </div>
                  <span className="shrink-0 text-xs text-muted-foreground"><When value={e.createdAt} /></span>
                </li>
              ))}
            </ul>
          )}
        </DataCard>
      </div>

      {d && (
        <details className="rounded-xl border bg-card p-4 text-sm shadow-card">
          <summary className="cursor-pointer font-medium">How these numbers are defined</summary>
          <dl className="mt-3 grid gap-x-6 gap-y-2 text-muted-foreground sm:grid-cols-[180px_1fr]">
            {Object.entries(d.definitions).map(([k, v]) => (
              <div key={k} className="contents">
                <dt className="font-medium text-foreground">{humanize(k.replace(/([A-Z])/g, " $1").toLowerCase())}</dt>
                <dd>{v}</dd>
              </div>
            ))}
          </dl>
          <p className="mt-3 text-xs text-muted-foreground">Figures are read live from the database. Updated {new Date(d.generatedAt).toLocaleTimeString()}.</p>
        </details>
      )}
    </div>
  );
}
