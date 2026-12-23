import { LayoutDashboard, Sparkles, Mic } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useAuth } from "@/contexts/AuthContext";
import { useAppMode, type AppMode } from "@/lib/appMode";
import { cn } from "@/lib/utils";

const OPTIONS: { mode: AppMode; title: string; blurb: string; icon: typeof Sparkles; tag?: string }[] = [
  {
    mode: "normal",
    title: "Normal mode",
    blurb: "The full ERP you know: sidebar, pages, tables and forms.",
    icon: LayoutDashboard,
  },
  {
    mode: "ai",
    title: "AI mode",
    blurb: "Just a mic and a box. Say or type what you need and the page or data appears.",
    icon: Sparkles,
    tag: "New",
  },
];

/**
 * Shown once after sign-up. Closing it without choosing keeps Normal mode;
 * the choice can be changed any time from the header.
 */
export function ModeChooser() {
  const { user } = useAuth();
  const { choosePending, choose } = useAppMode(user?.id);

  return (
    <Dialog open={choosePending} onOpenChange={(open) => !open && choose("normal")}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>How do you want to work?</DialogTitle>
          <DialogDescription>
            Pick a starting point. You can switch between the two at any time.
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-3 sm:grid-cols-2">
          {OPTIONS.map(({ mode, title, blurb, icon: Icon, tag }) => (
            <button
              key={mode}
              type="button"
              onClick={() => choose(mode)}
              className={cn(
                "group relative flex flex-col items-start gap-3 rounded-xl border border-border bg-card p-5 text-left transition",
                "hover:border-primary hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
              )}
            >
              {tag && (
                <span className="absolute right-3 top-3 rounded-full bg-primary px-2 py-0.5 text-[11px] font-semibold text-primary-foreground">{tag}</span>
              )}
              <span className="flex h-11 w-11 items-center justify-center rounded-lg bg-primary/10 text-primary">
                <Icon className="h-5 w-5" />
              </span>
              <span className="text-base font-semibold text-foreground">{title}</span>
              <span className="text-sm text-muted-foreground">{blurb}</span>
              {mode === "ai" && (
                <span className="flex items-center gap-1.5 text-xs text-muted-foreground"><Mic className="h-3.5 w-3.5" /> Voice or typing</span>
              )}
            </button>
          ))}
        </div>
      </DialogContent>
    </Dialog>
  );
}
