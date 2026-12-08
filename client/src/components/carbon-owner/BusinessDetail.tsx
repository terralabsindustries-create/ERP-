import { useQuery } from "@tanstack/react-query";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { StatusPill, Tag } from "@/components/data";
import { ErrorState } from "@/components/common/LoadState";
import apiClient from "@/lib/apiClient";
import { fmtDate, fmtDateTime, fmtNumber, humanize } from "@/lib/format";
import { SubscriptionPill, USER_STATUS, When, expiryText, planLabel } from "./shared";

const Section = ({ title, children }: { title: string; children: React.ReactNode }) => (
  <section className="space-y-2"><h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">{title}</h3>{children}</section>
);

/** One business, read-only: plan, people, billing history and recent recorded activity. */
export function BusinessDetail({ id, onClose }: { id: string | null; onClose: () => void }) {
  const q = useQuery({ queryKey: ["owner", "business", id], queryFn: () => apiClient.getOwnerBusiness(id!), enabled: !!id });
  const d = q.data;
  const b = d?.business;

  return (
    <Sheet open={!!id} onOpenChange={(o) => !o && onClose()}>
      <SheetContent side="right" className="flex w-full flex-col gap-0 p-0 sm:max-w-2xl">
        <SheetHeader className="border-b px-5 py-4 text-left">
          <SheetTitle>{b?.name || "Business"}</SheetTitle>
          <SheetDescription>{b ? `${b.ownerName || "No admin"} · ${b.ownerEmail || "no email"} · joined ${fmtDate(b.createdAt)}` : "Loading details…"}</SheetDescription>
        </SheetHeader>
        <div className="min-h-0 flex-1 space-y-6 overflow-y-auto px-5 py-5 text-sm">
          {q.isLoading && <div className="space-y-3"><div className="skeleton h-20 rounded" /><div className="skeleton h-40 rounded" /></div>}
          {q.error && <ErrorState compact error={q.error} onRetry={() => q.refetch()} what="this business" />}
          {d && b && (
            <>
              <div className="grid grid-cols-2 gap-px overflow-hidden rounded-lg border bg-border sm:grid-cols-4">
                {[["Users", b.users], ["Active 7 days", b.activeUsers7d], ["Active 30 days", b.activeUsers30d], ["Actions 30 days", b.actions30d]].map(([label, value]) => (
                  <div key={label as string} className="bg-card p-3"><div className="text-xs text-muted-foreground">{label}</div><div className="num text-xl font-semibold">{fmtNumber(value as number)}</div></div>
                ))}
              </div>

              <Section title="Subscription">
                <div className="flex flex-wrap items-center gap-2"><Tag>{planLabel(b.plan)}</Tag><SubscriptionPill subscription={b.subscription} /><span className="text-muted-foreground">{expiryText(b.subscription)}</span></div>
                {b.subscription.startDate && <div className="text-xs text-muted-foreground">Current period started {fmtDate(b.subscription.startDate)}</div>}
                {d.purchases.length > 0 && (
                  <ul className="divide-y rounded-lg border">
                    {d.purchases.map((p) => (
                      <li key={p.id} className="flex items-center justify-between gap-3 px-3 py-2">
                        <span>{humanize(p.packId)} · {p.months} mo · {(p.amountPaise / 100).toLocaleString("en-IN", { style: "currency", currency: p.currency || "INR" })}</span>
                        <span className="flex items-center gap-2 text-xs text-muted-foreground">{fmtDate(p.paidAt || p.createdAt)}<StatusPill tone={p.status === "paid" ? "success" : p.status === "created" ? "neutral" : "warning"}>{humanize(p.status)}</StatusPill></span>
                      </li>
                    ))}
                  </ul>
                )}
              </Section>

              <Section title={`People · ${Object.entries(d.usersByRole).map(([r, n]) => `${n} ${r}`).join(", ")}`}>
                <ul className="divide-y rounded-lg border">
                  {d.users.map((u) => (
                    <li key={u.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                      <div className="min-w-0"><div className="truncate font-medium">{u.fullName}</div><div className="truncate text-xs text-muted-foreground">{u.email} · {humanize(u.role)}</div></div>
                      <div className="flex items-center gap-3 text-xs text-muted-foreground"><span title={u.lastUsedAt ? fmtDateTime(u.lastUsedAt) : undefined}>Used <When value={u.lastUsedAt} /></span><StatusPill tone={USER_STATUS[u.status].tone}>{USER_STATUS[u.status].label}</StatusPill></div>
                    </li>
                  ))}
                </ul>
              </Section>

              {d.topEntities30d.length > 0 && (
                <Section title="What they work on · 30 days">
                  <div className="flex flex-wrap gap-1.5">{d.topEntities30d.map((t) => <Tag key={t.entityType}>{humanize(t.entityType)} · {fmtNumber(t.count)}</Tag>)}</div>
                </Section>
              )}

              <Section title="Recent audit events">
                {d.recentAudit.length === 0 ? <p className="text-muted-foreground">No recorded activity yet.</p> : (
                  <ul className="divide-y rounded-lg border">
                    {d.recentAudit.map((e) => (
                      <li key={e.id} className="flex items-start justify-between gap-3 px-3 py-2"><div className="min-w-0"><div className="truncate font-medium">{e.action}</div><div className="truncate text-xs text-muted-foreground">{e.actor || "Unknown"} · {humanize(e.entityType)}</div></div><span className="shrink-0 text-xs text-muted-foreground"><When value={e.createdAt} /></span></li>
                    ))}
                  </ul>
                )}
              </Section>
            </>
          )}
        </div>
      </SheetContent>
    </Sheet>
  );
}
