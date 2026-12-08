import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Activity, Building2, RefreshCw, Search, Users } from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { PageHeader } from '@/components/layout/PageHeader';
import { PageShell } from '@/components/layout/PageShell';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import apiClient from '@/lib/apiClient';

const number = (value: number) => value.toLocaleString();
const dateTime = (value: string | null) => value ? new Date(value).toLocaleString() : 'No activity yet';

export default function CarbonOwner() {
  const { user } = useAuth();
  const [search, setSearch] = useState('');
  const { data, error, isLoading, isFetching, refetch } = useQuery({
    queryKey: ['carbon-owner-overview'],
    queryFn: () => apiClient.getCarbonOwnerOverview(),
    enabled: user?.isCarbonOwner === true,
    refetchInterval: 60_000,
  });
  const businesses = useMemo(() => data?.businesses.filter((business) =>
    `${business.name} ${business.ownerEmail || ''} ${business.plan}`.toLowerCase().includes(search.toLowerCase().trim())
  ) || [], [data, search]);

  if (!user?.isCarbonOwner) {
    return <PageShell><PageHeader title="Carbon Owner" description="This page requires Carbon owner access." /></PageShell>;
  }

  const cards = data ? [
    { label: 'Businesses', value: data.totals.businesses, detail: `${data.totals.activeBusinesses30d} active in 30 days`, icon: Building2 },
    { label: 'Users', value: data.totals.users, detail: `${data.totals.enabledUsers} enabled`, icon: Users },
    { label: 'Active users · 7 days', value: data.totals.activeUsers7d, detail: 'Signed in or used the app', icon: Activity },
    { label: 'Active users · 30 days', value: data.totals.activeUsers30d, detail: `${number(data.totals.actions30d)} recorded actions`, icon: Activity },
  ] : [];

  return (
    <PageShell className="space-y-6">
      <PageHeader
        eyebrow="Platform overview"
        title="Carbon Owner"
        description="See how many businesses and people are using Carbon. Activity is measured from authenticated app requests and sign-ins."
        actions={<Button variant="outline" onClick={() => refetch()} disabled={isFetching}><RefreshCw className={`mr-2 h-4 w-4 ${isFetching ? 'animate-spin' : ''}`} />Refresh</Button>}
      />

      {error && <div role="alert" className="rounded-lg border border-destructive/30 bg-destructive/5 p-4 text-sm text-destructive">Could not load the overview: {(error as Error).message}</div>}
      {isLoading && <div className="rounded-lg border bg-card p-8 text-sm text-muted-foreground">Loading platform usage…</div>}

      {data && <>
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {cards.map(({ label, value, detail, icon: Icon }) => (
            <div key={label} className="rounded-xl border bg-card p-5 shadow-sm">
              <div className="flex items-center justify-between text-sm text-muted-foreground"><span>{label}</span><Icon className="h-4 w-4" /></div>
              <div className="mt-3 text-3xl font-semibold tracking-tight">{number(value)}</div>
              <div className="mt-1 text-xs text-muted-foreground">{detail}</div>
            </div>
          ))}
        </div>

        <div className="rounded-xl border bg-card shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b p-5">
            <div>
              <h2 className="text-lg font-semibold">Businesses</h2>
              <p className="text-xs text-muted-foreground">Active users are enabled accounts with a sign-in or app request in the selected period. Actions come from the audit log.</p>
            </div>
            <div className="relative w-full sm:w-64"><Search className="absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" /><Input aria-label="Search businesses" placeholder="Search business or owner" className="pl-9" value={search} onChange={(event) => setSearch(event.target.value)} /></div>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[850px] text-left text-sm">
              <thead className="border-b bg-muted/40 text-xs text-muted-foreground"><tr>
                <th className="px-5 py-3 font-medium">Business</th><th className="px-4 py-3 font-medium">Plan</th><th className="px-4 py-3 text-right font-medium">Users</th><th className="px-4 py-3 text-right font-medium">Active 7d</th><th className="px-4 py-3 text-right font-medium">Active 30d</th><th className="px-4 py-3 text-right font-medium">Actions 30d</th><th className="px-5 py-3 font-medium">Last used</th>
              </tr></thead>
              <tbody className="divide-y">
                {businesses.map((business) => <tr key={business.id} className="hover:bg-muted/30">
                  <td className="px-5 py-3"><div className="font-medium">{business.name}</div><div className="text-xs text-muted-foreground">{business.ownerEmail || 'No admin email'}</div></td>
                  <td className="px-4 py-3 capitalize">{business.plan}</td>
                  <td className="px-4 py-3 text-right">{business.users}<span className="text-muted-foreground"> / {business.enabledUsers} enabled</span></td>
                  <td className="px-4 py-3 text-right">{business.activeUsers7d}</td>
                  <td className="px-4 py-3 text-right">{business.activeUsers30d}</td>
                  <td className="px-4 py-3 text-right">{number(business.actions30d)}</td>
                  <td className="px-5 py-3 text-xs text-muted-foreground">{dateTime(business.lastUsedAt)}</td>
                </tr>)}
              </tbody>
            </table>
            {businesses.length === 0 && <div className="p-8 text-center text-sm text-muted-foreground">{search ? 'No matching businesses.' : 'No businesses yet.'}</div>}
          </div>
        </div>
        <p className="text-xs text-muted-foreground">Updated {dateTime(data.generatedAt)}. Usage before request tracking was added is based on last sign-in; audit action counts only include recorded events.</p>
      </>}
    </PageShell>
  );
}
