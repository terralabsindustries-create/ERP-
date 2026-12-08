import { useQuery } from '@tanstack/react-query';
import { Navigate, useNavigate } from 'react-router-dom';
import { LogOut, RefreshCw } from 'lucide-react';
import { BrandLogo } from '@/components/brand/BrandMark';
import { ErrorState } from '@/components/common/LoadState';
import { MetricBar } from '@/components/data';
import { PageShell } from '@/components/layout/PageShell';
import { Button } from '@/components/ui/button';
import { useAuth } from '@/contexts/AuthContext';
import apiClient from '@/lib/apiClient';

const count = (n?: number) => (n ?? 0).toLocaleString('en-IN');
const money = (paise?: number) => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2 }).format((paise ?? 0) / 100);
const monthLabel = (period: string) => new Date(`${period}-01T00:00:00Z`).toLocaleDateString('en-IN', { month: 'short', year: 'numeric', timeZone: 'UTC' });

/** Aggregate platform analytics only. This account has no ERP workspace navigation. */
export default function CarbonOwner() {
  const { user, signOut } = useAuth();
  const navigate = useNavigate();
  const q = useQuery({ queryKey: ['owner', 'overview'], queryFn: () => apiClient.getOwnerOverview(), enabled: !!user?.isCarbonOwner, refetchInterval: 60_000 });
  if (!user?.isCarbonOwner) return <Navigate to="/" replace />;
  const d = q.data;
  const t = d?.totals;
  const s = d?.subscriptions;

  return <div className="min-h-screen bg-background">
    <header className="flex flex-wrap items-center justify-between gap-3 border-b bg-card px-4 py-3 sm:px-8">
      <BrandLogo />
      <div className="flex items-center gap-2">
        <span className="hidden text-sm text-muted-foreground sm:inline">Platform analytics</span>
        <Button variant="outline" size="sm" onClick={() => q.refetch()} disabled={q.isFetching}><RefreshCw className={q.isFetching ? 'animate-spin' : ''} />Refresh</Button>
        <Button variant="ghost" size="sm" onClick={async () => { await signOut(); navigate('/auth', { replace: true }); }}><LogOut />Sign out</Button>
      </div>
    </header>
    <PageShell className="space-y-6 py-6">
      <div><p className="section-label">Carbon owner</p><h1 className="page-title">Usage & subscriptions</h1><p className="mt-1 text-sm text-muted-foreground">Platform totals from real sign-ins, app requests and subscription purchases.</p></div>
      {q.error && !d && <ErrorState error={q.error} onRetry={() => q.refetch()} retrying={q.isFetching} what="platform analytics" />}

      <section className="space-y-3" aria-label="ERP usage">
        <h2 className="text-lg font-semibold">ERP usage</h2>
        <MetricBar loading={!d} metrics={[
          { label: 'Businesses', value: count(t?.businesses), hint: `${count(t?.activeBusinesses30d)} used Carbon in 30 days` },
          { label: 'ERP users', value: count(t?.users), hint: `${count(t?.enabledUsers)} enabled accounts` },
          { label: 'Active users · 7 days', value: count(t?.activeUsers7d), tone: 'success' },
          { label: 'Active users · 30 days', value: count(t?.activeUsers30d), tone: 'success' }
        ]} />
      </section>
      <section className="space-y-3" aria-label="Subscriptions">
        <h2 className="text-lg font-semibold">Subscriptions</h2>
        <MetricBar loading={!d} metrics={[
          { label: 'Paying businesses', value: count(s?.payingBusinesses), hint: 'Currently on a paid plan', tone: 'success' },
          { label: 'Bought a plan', value: count(s?.everPurchasedBusinesses), hint: 'Businesses, all time' },
          { label: 'This month · purchases', value: count(s?.purchasesThisMonth) },
          { label: 'This month · revenue', value: money(s?.revenueThisMonthPaise), tone: 'success' }
        ]} />
        <MetricBar loading={!d} metrics={[
          { label: 'This year · purchases', value: count(s?.purchasesThisYear) },
          { label: 'This year · revenue', value: money(s?.revenueThisYearPaise), tone: 'success' },
          { label: 'All-time purchases', value: count(s?.purchasesAllTime) },
          { label: 'All-time revenue', value: money(s?.revenueAllTimePaise), tone: 'success' }
        ]} />
      </section>

      {s && <div className="grid gap-5 lg:grid-cols-2">
        <section className="overflow-hidden rounded-xl border bg-card shadow-card">
          <h2 className="border-b px-4 py-3 font-semibold">Monthly subscription sales</h2>
          <div className="max-h-96 overflow-y-auto"><table className="w-full text-sm"><thead className="sticky top-0 bg-muted text-left text-xs text-muted-foreground"><tr><th className="px-4 py-2">Month</th><th className="px-4 py-2 text-right">Purchases</th><th className="px-4 py-2 text-right">Revenue</th></tr></thead><tbody className="divide-y">{[...s.monthly].reverse().map((row) => <tr key={row.period}><td className="px-4 py-2">{monthLabel(row.period)}</td><td className="px-4 py-2 text-right">{count(row.purchases)}</td><td className="px-4 py-2 text-right">{money(row.revenuePaise)}</td></tr>)}</tbody></table></div>
        </section>
        <section className="space-y-5">
          <div className="overflow-hidden rounded-xl border bg-card shadow-card"><h2 className="border-b px-4 py-3 font-semibold">Yearly subscription sales</h2><table className="w-full text-sm"><thead className="bg-muted text-left text-xs text-muted-foreground"><tr><th className="px-4 py-2">Year</th><th className="px-4 py-2 text-right">Purchases</th><th className="px-4 py-2 text-right">Revenue</th></tr></thead><tbody className="divide-y">{[...s.yearly].reverse().map((row) => <tr key={row.year}><td className="px-4 py-2">{row.year}</td><td className="px-4 py-2 text-right">{count(row.purchases)}</td><td className="px-4 py-2 text-right">{money(row.revenuePaise)}</td></tr>)}</tbody></table></div>
          <div className="rounded-xl border bg-card p-4 shadow-card"><h2 className="font-semibold">Plan durations purchased · all time</h2><div className="mt-3 grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">{[['1 month', s.packs.monthly], ['3 months', s.packs.quarterly], ['6 months', s.packs.halfYearly], ['12 months', s.packs.yearly]].map(([label, value]) => <div key={label} className="rounded-lg bg-muted/50 p-3"><div className="text-xs text-muted-foreground">{label}</div><div className="mt-1 text-xl font-semibold">{count(Number(value))}</div></div>)}</div></div>
        </section>
      </div>}
      {d && <details className="rounded-xl border bg-card p-4 text-sm text-muted-foreground"><summary className="cursor-pointer font-medium text-foreground">How these numbers are counted</summary><dl className="mt-3 space-y-2">{Object.entries(d.definitions).map(([key, value]) => <div key={key}><dt className="font-medium capitalize text-foreground">{key.replace(/([A-Z])/g, ' $1')}</dt><dd>{value}</dd></div>)}</dl><p className="mt-3 text-xs">Updated {new Date(d.generatedAt).toLocaleString()}</p></details>}
    </PageShell>
  </div>;
}
