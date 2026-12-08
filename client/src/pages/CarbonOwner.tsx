import { useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useIsFetching, useQueryClient } from "@tanstack/react-query";
import { RefreshCw } from "lucide-react";
import { useAuth } from "@/contexts/AuthContext";
import { PageHeader } from "@/components/layout/PageHeader";
import { PageShell } from "@/components/layout/PageShell";
import { ViewTabs } from "@/components/data";
import { Button } from "@/components/ui/button";
import { Overview } from "@/components/carbon-owner/Overview";
import { Businesses } from "@/components/carbon-owner/Businesses";
import { BusinessDetail } from "@/components/carbon-owner/BusinessDetail";
import { Users } from "@/components/carbon-owner/Users";
import { Subscriptions } from "@/components/carbon-owner/Subscriptions";
import { Activity } from "@/components/carbon-owner/Activity";

const TABS = [
  { value: "overview", label: "Overview" },
  { value: "businesses", label: "Businesses" },
  { value: "users", label: "Users" },
  { value: "subscriptions", label: "Subscriptions" },
  { value: "activity", label: "Activity" }
] as const;
type Tab = (typeof TABS)[number]["value"];

/** Platform-owner console. The API enforces owner access on every call; this page only hides itself from everyone else. */
export default function CarbonOwner() {
  const { user } = useAuth();
  const [params, setParams] = useSearchParams();
  const [businessId, setBusinessId] = useState<string | null>(null);
  const queryClient = useQueryClient();
  const fetching = useIsFetching({ queryKey: ["owner"] }) > 0;
  const requested = params.get("tab") as Tab | null;
  const tab: Tab = TABS.some((t) => t.value === requested) ? (requested as Tab) : "overview";
  const setTab = (t: string) => setParams(t === "overview" ? {} : { tab: t }, { replace: true });

  if (!user?.isCarbonOwner) {
    return <PageShell><PageHeader title="Carbon Owner" description="This page requires Carbon owner access." /></PageShell>;
  }

  return (
    <PageShell className="space-y-5">
      <PageHeader
        eyebrow="Platform"
        title="Carbon Owner"
        description="Businesses, people, plans and activity across all of Carbon. Read-only, from live data."
        actions={<Button variant="outline" onClick={() => queryClient.invalidateQueries({ queryKey: ["owner"] })} disabled={fetching}><RefreshCw className={fetching ? "animate-spin" : undefined} />Refresh</Button>}
      />
      <ViewTabs value={tab} onChange={setTab} tabs={[...TABS]} />
      {tab === "overview" && <Overview onOpenBusiness={setBusinessId} onNavigate={setTab} />}
      {tab === "businesses" && <Businesses onOpen={setBusinessId} />}
      {tab === "users" && <Users onOpenBusiness={setBusinessId} />}
      {tab === "subscriptions" && <Subscriptions onOpenBusiness={setBusinessId} />}
      {tab === "activity" && <Activity />}
      <BusinessDetail id={businessId} onClose={() => setBusinessId(null)} />
    </PageShell>
  );
}
