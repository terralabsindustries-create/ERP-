import { useCallback, useEffect, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { ArrowRight, Home, LayoutDashboard, Loader2, Mic, Send, Sparkles, Square } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/contexts/AuthContext";
import { useAppMode } from "@/lib/appMode";
import { resolveIntent, SUGGESTIONS, type IntentMatch, type IntentPage } from "@/lib/aiIntents";
import { useSpeechRecognition } from "@/hooks/useSpeechRecognition";
import { findPage } from "@/components/layout/navigation";
import apiClient, { type ApiError } from "@/lib/apiClient";
import { AIBlocks, type AIBlock } from "./AIBlocks";
import { cn } from "@/lib/utils";

interface Reply { text: string; options: IntentMatch[]; blocks?: AIBlock[] }
interface AskResponse { reply: string; navigate?: { href: string; title: string } | null; blocks?: AIBlock[] }

/**
 * AI mode: no sidebar. The home screen is an orb and a box; whatever is asked
 * opens the matching page full-width, and the same bar stays at the bottom so
 * the next question is one breath away.
 */
export function AIShell({ children }: { children: React.ReactNode }) {
  const { user, hasPermission } = useAuth();
  const { setMode } = useAppMode(user?.id);
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const [text, setText] = useState("");
  const [reply, setReply] = useState<Reply | null>(null);
  const [busy, setBusy] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const history = useRef<{ role: "user" | "assistant"; text: string }[]>([]);
  const atHome = pathname === "/";
  const first = (user?.fullName || "").split(" ")[0];

  const canOpen = useCallback(
    (p: IntentPage) =>
      (!p.ownerOnly || user?.isCarbonOwner === true) &&
      (!p.permission || (Array.isArray(p.permission) ? p.permission.some(hasPermission) : hasPermission(p.permission))) &&
      (!p.orgViewOnly || user?.role === "admin" || user?.canViewAllData === true),
    [user, hasPermission],
  );

  const open = useCallback((m: IntentMatch) => {
    navigate(m.page.href);
    setReply({ text: `Opened ${m.page.title}.`, options: [] });
  }, [navigate]);

  // Built-in page matching: used when the server assistant is off or down.
  const askLocally = useCallback((q: string) => {
    const result = resolveIntent(q, canOpen);
    if (result.best) open(result.best);
    else if (result.alternatives.length) setReply({ text: "Which one did you mean?", options: result.alternatives });
    else setReply({ text: "I couldn't find a page for that. Try a name like “invoices”, “paper stock” or “customers”.", options: [] });
  }, [canOpen, open]);

  const ask = useCallback(async (raw: string) => {
    const q = raw.trim();
    if (!q) return;
    setText("");
    setReply(null);
    setBusy(true);
    try {
      const data = await apiClient.post<AskResponse>("/ai/ask", { message: q, history: history.current.slice(-6) });
      history.current.push({ role: "user", text: q }, { role: "assistant", text: data.reply });
      if (data.navigate?.href) navigate(data.navigate.href);
      setReply({ text: data.reply, options: [], blocks: data.blocks ?? [] });
    } catch (e) {
      const err = e as ApiError;
      if (err.code === "AI_RATE_LIMITED") setReply({ text: err.message, options: [] });
      else askLocally(q); // not set up, offline or failing: still get to the right page
    } finally {
      setBusy(false);
    }
  }, [navigate, askLocally]);

  const speech = useSpeechRecognition(ask);

  // Space bar toggles the mic when nothing is being typed.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (["INPUT", "TEXTAREA", "SELECT"].includes(t.tagName) || t.isContentEditable) return;
      if (e.code === "Space" && !e.repeat) { e.preventDefault(); speech.listening ? speech.stop() : speech.start(); }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [speech]);

  const hint = speech.error || (speech.listening ? speech.transcript || "Listening…" : null);
  const page = findPage(pathname);

  const bar = (
    <form
      onSubmit={(e) => { e.preventDefault(); void ask(text); }}
      className={cn(
        "mx-auto flex w-full max-w-2xl items-center gap-2 rounded-full border border-border bg-card p-1.5 shadow-lg",
        speech.listening && "border-primary ring-2 ring-primary/30",
      )}
    >
      <button
        type="button"
        onClick={() => (speech.listening ? speech.stop() : speech.start())}
        disabled={!speech.supported}
        aria-label={speech.listening ? "Stop listening" : "Speak"}
        aria-pressed={speech.listening}
        title={speech.supported ? "Speak (Space)" : "Voice isn't supported in this browser"}
        className={cn(
          "relative flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground transition",
          "hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-40",
        )}
      >
        {speech.listening && <span className="absolute inset-0 animate-ping rounded-full bg-primary/40" />}
        {speech.listening ? <Square className="relative h-4 w-4 fill-current" /> : <Mic className="relative h-5 w-5" />}
      </button>
      <input
        ref={inputRef}
        value={speech.listening ? speech.transcript : text}
        onChange={(e) => setText(e.target.value)}
        readOnly={speech.listening}
        placeholder="Ask for anything — “show unpaid invoices”"
        aria-label="Ask the assistant"
        className="h-11 min-w-0 flex-1 bg-transparent px-2 text-sm text-foreground outline-none placeholder:text-muted-foreground"
        autoFocus={atHome}
      />
      <Button type="submit" size="icon" className="h-11 w-11 shrink-0 rounded-full" disabled={!text.trim() || busy} aria-label="Send">
        {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
      </Button>
    </form>
  );

  return (
    <div className="flex h-dvh w-full flex-col bg-background print:block print:h-auto">
      <header data-app-chrome className="flex h-14 shrink-0 items-center gap-3 border-b border-border px-4 md:px-6">
        <div className="flex items-center gap-2 text-sm font-semibold text-foreground">
          <Sparkles className="h-4 w-4 text-primary" /> AI mode
        </div>
        {!atHome && page && <span className="hidden truncate text-sm text-muted-foreground sm:inline">/ {page.title}</span>}
        <div className="ml-auto flex items-center gap-2">
          {!atHome && (
            <Button variant="ghost" size="sm" onClick={() => navigate("/")}><Home className="mr-1.5 h-4 w-4" />Home</Button>
          )}
          <Button variant="outline" size="sm" onClick={() => { setMode("normal"); }}>
            <LayoutDashboard className="mr-1.5 h-4 w-4" />Normal mode
          </Button>
        </div>
      </header>

      {atHome ? (
        <main id="main-content" className="flex min-h-0 flex-1 flex-col items-center justify-center gap-6 overflow-auto px-4 pb-10">
          <div className="relative flex h-28 w-28 items-center justify-center">
            <span className={cn("absolute inset-0 rounded-full bg-primary/15", speech.listening ? "animate-ping" : "animate-pulse")} />
            <span className="absolute inset-3 rounded-full bg-primary/25" />
            <button
              type="button"
              onClick={() => (speech.listening ? speech.stop() : speech.start())}
              disabled={!speech.supported}
              aria-label={speech.listening ? "Stop listening" : "Speak"}
              className="relative flex h-16 w-16 items-center justify-center rounded-full bg-primary text-primary-foreground shadow-lg transition hover:scale-105 disabled:opacity-40"
            >
              <Mic className="h-7 w-7" />
            </button>
          </div>
          <div className="text-center">
            <h1 className="text-2xl font-semibold tracking-tight text-foreground">
              {first ? `Hi ${first}, what do you need?` : "What do you need?"}
            </h1>
            <p className="mt-1 text-sm text-muted-foreground">Tap the mic (or press Space) and speak, or type below.</p>
          </div>
          <div className="w-full">{bar}</div>
          <p className="min-h-5 text-sm text-muted-foreground" aria-live="polite">{hint}</p>
          {reply && <div className="w-full max-w-2xl"><ReplyView reply={reply} onPick={(m) => open(m)} onOpen={navigate} /></div>}
          <div className="flex max-w-2xl flex-wrap justify-center gap-2">
            {SUGGESTIONS.map((s) => (
              <button key={s} type="button" onClick={() => void ask(s)}
                className="rounded-full border border-border bg-card px-3 py-1.5 text-xs text-muted-foreground transition hover:border-primary hover:text-foreground">
                {s}
              </button>
            ))}
          </div>
        </main>
      ) : (
        <>
          <main id="main-content" tabIndex={-1} className="min-h-0 min-w-0 flex-1 overflow-auto focus:outline-none print:overflow-visible">{children}</main>
          <div data-app-chrome className="shrink-0 border-t border-border bg-background/90 px-4 py-3 backdrop-blur print:hidden">
            {(reply || hint) ? (
              <div className="mx-auto mb-3 flex max-h-[50vh] max-w-2xl flex-col items-center gap-2 overflow-auto" aria-live="polite">
                {hint && <p className="text-sm text-muted-foreground">{hint}</p>}
                {reply && (
                  <div className="relative w-full">
                    <button type="button" onClick={() => setReply(null)} className="absolute right-0 top-0 text-xs text-muted-foreground hover:text-foreground" aria-label="Dismiss answer">Dismiss</button>
                    <ReplyView reply={reply} onPick={(m) => open(m)} onOpen={navigate} />
                  </div>
                )}
              </div>
            ) : null}
            {bar}
          </div>
        </>
      )}
    </div>
  );
}

function ReplyView({ reply, onPick, onOpen }: { reply: Reply; onPick: (m: IntentMatch) => void; onOpen: (href: string) => void }) {
  return (
    <div className="flex w-full flex-col items-center gap-3 text-center" aria-live="polite">
      <p className="max-w-xl text-sm text-foreground">{reply.text}</p>
      {reply.blocks && reply.blocks.length > 0 && <AIBlocks blocks={reply.blocks} onOpen={onOpen} />}
      {reply.options.length > 0 && (
        <div className="flex flex-wrap justify-center gap-2">
          {reply.options.map((m) => (
            <Button key={m.page.href} variant="outline" size="sm" onClick={() => onPick(m)}>
              {m.page.title}<ArrowRight className="ml-1.5 h-3.5 w-3.5" />
            </Button>
          ))}
        </div>
      )}
    </div>
  );
}
