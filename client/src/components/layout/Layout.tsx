import { SidebarProvider } from "@/components/ui/sidebar";
import { AppSidebar } from "./AppSidebar";
import { Header } from "./Header";
import { useAuth } from "@/contexts/AuthContext";
import { useAppMode } from "@/lib/appMode";
import { ModeChooser } from "@/components/mode/ModeChooser";
import { AIShell } from "@/components/ai/AIShell";
import { PLANS_ENABLED } from "@/lib/features";
import { PlanPromptDialog } from "@/components/subscription/PlanPromptDialog";

interface LayoutProps {
  children: React.ReactNode;
}

export function Layout({ children }: LayoutProps) {
  const { user } = useAuth();
  const { mode } = useAppMode(user?.id);

  if (mode === "ai") {
    return (
      <SidebarProvider>
        <AIShell>{children}</AIShell>
        <ModeChooser />
        {PLANS_ENABLED && <PlanPromptDialog />}
      </SidebarProvider>
    );
  }

  return (
    <SidebarProvider>
      <a
        href="#main-content"
        className="sr-only z-[60] rounded-md bg-primary px-3 py-2 text-sm font-medium text-primary-foreground focus:not-sr-only focus:fixed focus:left-3 focus:top-3"
      >
        Skip to content
      </a>
      <div className="flex h-dvh w-full bg-background print:block print:h-auto">
        <AppSidebar />
        <div className="flex min-w-0 flex-1 flex-col">
          <Header />
          <main id="main-content" tabIndex={-1} className="min-w-0 flex-1 overflow-auto focus:outline-none print:overflow-visible">
            {children}
          </main>
        </div>
      </div>
      <ModeChooser />
      {PLANS_ENABLED && <PlanPromptDialog />}
    </SidebarProvider>
  );
}
