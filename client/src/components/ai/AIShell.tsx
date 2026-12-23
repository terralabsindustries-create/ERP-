import { useCallback, useEffect, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { ArrowRight, Home, LayoutDashboard, Loader2, Mic, Repeat, Send, Sparkles, Square, Volume2, VolumeX } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/contexts/AuthContext";
import { useAppMode } from "@/lib/appMode";
import { resolveIntent, type IntentMatch, type IntentPage } from "@/lib/aiIntents";
import { isNo, isYes, stringsFor, useAIStatus, usePrefs, useSpeaker, type VoiceLang } from "@/lib/aiVoice";
import { useSpeechRecognition } from "@/hooks/useSpeechRecognition";
import { useServerRecorder, type VoiceInput } from "@/hooks/useServerRecorder";
import { findPage } from "@/components/layout/navigation";
import apiClient, { type ApiError } from "@/lib/apiClient";
import { AIBlocks, type AIBlock } from "./AIBlocks";
import { cn } from "@/lib/utils";

interface Reply { text: string; options: IntentMatch[]; blocks?: AIBlock[] }
interface AskResponse { reply: string; lang?: "ml" | "en"; navigate?: { href: string; title: string } | null; blocks?: AIBlock[] }
interface ConfirmResponse { ok: boolean; message?: string; action?: string }

const AFTER_ACTION_PAGE: Record<string, string> = { create_customer: "/customers", update_job_status: "/jobs" };
const LANG_OPTIONS: { value: VoiceLang; label: string; title: string }[] = [
  { value: "ml", label: "മ", title: "മലയാളം" },
  { value: "en", label: "EN", title: "English" },
  { value: "auto", label: "Auto", title: "Malayalam or English, whichever I hear" },
];

/**
 * AI mode: no sidebar. The home screen is an orb and a box; whatever is asked
 * is answered aloud and on screen — figures and tables from the database, a
 * page opened, or a change proposed for the person to confirm. The same bar
 * stays at the bottom of every page so the next request is one breath away.
 */
export function AIShell({ children }: { children: React.ReactNode }) {
  const { user, hasPermission } = useAuth();
  const { setMode } = useAppMode(user?.id);
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const [prefs, setPrefs] = usePrefs();
  const S = stringsFor(prefs.lang);
  const status = useAIStatus();
  const serverVoice = !!status?.voice;

  const [text, setText] = useState("");
  const [reply, setReply] = useState<Reply | null>(null);
  const [busy, setBusy] = useState(false);
  const [resolved, setResolved] = useState<string[]>([]);
  const history = useRef<{ role: "user" | "assistant"; text: string }[]>([]);
  const pendingToken = useRef<string | null>(null);
  const viaVoice = useRef(false);
  const voiceRef = useRef<VoiceInput | null>(null);
  const atHome = pathname === "/";
  const first = (user?.fullName || "").split(" ")[0];

  const speaker = useSpeaker(serverVoice, prefs.muted);

  const canOpen = useCallback(
    (p: IntentPage) =>
      (!p.ownerOnly || user?.isCarbonOwner === true) &&
      (!p.permission || (Array.isArray(p.permission) ? p.permission.some(hasPermission) : hasPermission(p.permission))) &&
      (!p.orgViewOnly || user?.role === "admin" || user?.canViewAllData === true),
    [user, hasPermission],
  );

  /** Show a reply, read it aloud, and — in a voice conversation — start listening again. */
  const deliver = useCallback(async (next: Reply, lang?: "ml" | "en", listenAgain = true) => {
    setReply(next);
    const confirm = next.blocks?.find((b) => b.type === "confirm");
    pendingToken.current = confirm && confirm.type === "confirm" ? confirm.token : null;
    await speaker.speak(next.text, lang);
    if (listenAgain && prefs.handsFree && viaVoice.current && !prefs.muted) voiceRef.current?.start();
  }, [speaker, prefs.handsFree, prefs.muted]);

  const openMatch = useCallback((m: IntentMatch) => {
    navigate(m.page.href);
    void deliver({ text: S.opened(m.page.title), options: [] }, prefs.lang === "ml" ? "ml" : "en", false);
  }, [navigate, deliver, S, prefs.lang]);

  // Built-in page matching: used when the server assistant is off or down.
  const askLocally = useCallback((q: string) => {
    const result = resolveIntent(q, canOpen);
    if (result.best) openMatch(result.best);
    else if (result.alternatives.length) void deliver({ text: S.which, options: result.alternatives });
    else void deliver({ text: S.notFound, options: [] });
  }, [canOpen, openMatch, deliver, S]);

  const finishAction = useCallback(async (token: string, approve: boolean) => {
    setResolved((r) => [...r, token]);
    pendingToken.current = null;
    if (!approve) { await deliver({ text: S.cancelled, options: [] }, prefs.lang === "ml" ? "ml" : "en"); return; }
    setBusy(true);
    try {
      const out = await apiClient.post<ConfirmResponse>("/ai/confirm", { token });
      if (out.ok) {
        const target = out.action ? AFTER_ACTION_PAGE[out.action] : undefined;
        if (target) navigate(target);
        await deliver({ text: (out.action && S.done[out.action]) || S.done.create_customer, options: [] }, prefs.lang === "ml" ? "ml" : "en");
      } else {
        await deliver({ text: `${S.failed} ${out.message ?? ""}`.trim(), options: [] });
      }
    } catch (e) {
      await deliver({ text: `${S.failed} ${(e as ApiError).message ?? ""}`.trim(), options: [] });
    } finally {
      setBusy(false);
    }
  }, [deliver, navigate, S, prefs.lang]);

  const ask = useCallback(async (raw: string, spoken = false) => {
    const q = raw.trim();
    if (!q) return;
    viaVoice.current = spoken;
    setText("");
    speaker.stop();

    // "yes" / "no" answer a waiting confirmation without another round trip.
    if (pendingToken.current) {
      if (isYes(q)) { void finishAction(pendingToken.current, true); return; }
      if (isNo(q)) { void finishAction(pendingToken.current, false); return; }
      pendingToken.current = null;
    }

    setReply(null);
    setBusy(true);
    try {
      const data = await apiClient.post<AskResponse>("/ai/ask", { message: q, history: history.current.slice(-6), lang: prefs.lang });
      history.current.push({ role: "user", text: q }, { role: "assistant", text: data.reply });
      if (data.navigate?.href) navigate(data.navigate.href);
      setBusy(false);
      await deliver({ text: data.reply, options: [], blocks: data.blocks ?? [] }, data.lang);
    } catch (e) {
      setBusy(false);
      const err = e as ApiError;
      if (err.code === "AI_RATE_LIMITED") await deliver({ text: err.message, options: [] }, undefined, false);
      else askLocally(q); // not set up, offline or failing: still get to the right page
    }
  }, [speaker, finishAction, prefs.lang, navigate, deliver, askLocally]);

  const onHeard = useCallback((heard: string) => { void ask(heard, true); }, [ask]);
  const recorder = useServerRecorder(onHeard, prefs.lang);
  const browser = useSpeechRecognition(onHeard, prefs.lang === "en" ? "en-IN" : "ml-IN");
  // Server voice once we know it exists; until then (or without it) the browser's own.
  const voice: VoiceInput = serverVoice ? recorder : browser;
  voiceRef.current = voice;

  const toggleMic = useCallback(() => {
    if (voice.listening) { voice.stop(); return; }
    speaker.stop();
    viaVoice.current = true;
    voice.start();
  }, [voice, speaker]);

  // Space bar toggles the mic when nothing is being typed.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (["INPUT", "TEXTAREA", "SELECT", "BUTTON"].includes(t.tagName) || t.isContentEditable) return;
      if (e.code === "Space" && !e.repeat) { e.preventDefault(); toggleMic(); }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [toggleMic]);

  const state: "listening" | "understanding" | "thinking" | "speaking" | "idle" =
    voice.listening ? "listening" : voice.processing ? "understanding" : busy ? "thinking" : speaker.speaking ? "speaking" : "idle";
  const hint =
    voice.error ||
    (state === "listening" ? voice.transcript || S.listening : state === "understanding" ? S.transcribing : state === "thinking" ? S.thinking : state === "speaking" ? S.speaking : null);
  const page = findPage(pathname);

  const bar = (
    <form
      onSubmit={(e) => { e.preventDefault(); void ask(text, false); }}
      className={cn(
        "mx-auto flex w-full max-w-2xl items-center gap-2 rounded-full border border-border bg-card p-1.5 shadow-lg",
        state === "listening" && "border-primary ring-2 ring-primary/30",
      )}
    >
      <button
        type="button"
        onClick={toggleMic}
        disabled={!voice.supported || voice.processing}
        aria-label={voice.listening ? "Stop listening" : "Speak"}
        aria-pressed={voice.listening}
        title={voice.supported ? "Speak (Space)" : "Voice isn't supported in this browser"}
        className="relative flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground transition hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-40"
      >
        {voice.listening && <span className="absolute inset-0 animate-ping rounded-full bg-primary/40" />}
        {voice.processing ? <Loader2 className="relative h-5 w-5 animate-spin" /> : voice.listening ? <Square className="relative h-4 w-4 fill-current" /> : <Mic className="relative h-5 w-5" />}
      </button>
      <input
        value={voice.listening ? voice.transcript : text}
        onChange={(e) => setText(e.target.value)}
        readOnly={voice.listening}
        placeholder={S.placeholder}
        aria-label="Ask the assistant"
        className="h-11 min-w-0 flex-1 bg-transparent px-2 text-sm text-foreground outline-none placeholder:text-muted-foreground"
        autoFocus={atHome}
      />
      <Button type="submit" size="icon" className="h-11 w-11 shrink-0 rounded-full" disabled={!text.trim() || busy} aria-label="Send">
        {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
      </Button>
    </form>
  );

  const replyView = reply && (
    <ReplyView
      reply={reply}
      S={S}
      resolved={resolved}
      onPick={openMatch}
      onOpen={navigate}
      onConfirm={(t) => void finishAction(t, true)}
      onCancel={(t) => void finishAction(t, false)}
    />
  );

  return (
    <div className="flex h-dvh w-full flex-col bg-background print:block print:h-auto">
      <header data-app-chrome className="flex h-14 shrink-0 items-center gap-2 border-b border-border px-3 md:px-6">
        <div className="flex items-center gap-2 text-sm font-semibold text-foreground">
          <Sparkles className="h-4 w-4 text-primary" /> {S.aiMode}
        </div>
        {!atHome && page && <span className="hidden truncate text-sm text-muted-foreground md:inline">/ {page.title}</span>}
        <div className="ml-auto flex items-center gap-1.5">
          <div role="group" aria-label="Language" className="flex overflow-hidden rounded-md border border-border">
            {LANG_OPTIONS.map((o) => (
              <button
                key={o.value}
                type="button"
                title={o.title}
                aria-pressed={prefs.lang === o.value}
                onClick={() => setPrefs({ lang: o.value })}
                className={cn("h-8 px-2.5 text-xs font-medium transition", prefs.lang === o.value ? "bg-primary text-primary-foreground" : "bg-card text-muted-foreground hover:text-foreground")}
              >
                {o.label}
              </button>
            ))}
          </div>
          <Button variant="outline" size="icon" className="h-8 w-8" aria-pressed={prefs.muted} aria-label={prefs.muted ? "Unmute replies" : "Mute replies"} title={prefs.muted ? "Replies are silent" : "Replies are spoken"} onClick={() => setPrefs({ muted: !prefs.muted })}>
            {prefs.muted ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
          </Button>
          <Button variant="outline" size="icon" className={cn("h-8 w-8", prefs.handsFree && "border-primary text-primary")} aria-pressed={prefs.handsFree} aria-label="Hands-free conversation" title={prefs.handsFree ? "Hands-free: I listen again after I answer" : "Hands-free is off"} onClick={() => setPrefs({ handsFree: !prefs.handsFree })}>
            <Repeat className="h-4 w-4" />
          </Button>
          {!atHome && (
            <Button variant="ghost" size="sm" onClick={() => navigate("/")}><Home className="mr-1.5 h-4 w-4" /><span className="hidden sm:inline">{S.home}</span></Button>
          )}
          <Button variant="outline" size="sm" onClick={() => setMode("normal")}>
            <LayoutDashboard className="mr-1.5 h-4 w-4" /><span className="hidden sm:inline">{S.normalMode}</span>
          </Button>
        </div>
      </header>

      {atHome ? (
        <main id="main-content" className="flex min-h-0 flex-1 flex-col items-center justify-center gap-5 overflow-auto px-4 py-8">
          <Orb state={state} level={voice.level} onClick={toggleMic} disabled={!voice.supported || voice.processing} />
          <div className="text-center">
            <h1 className="text-2xl font-semibold tracking-tight text-foreground">{S.greeting(first)}</h1>
            <p className="mt-1 text-sm text-muted-foreground">{S.subtitle}</p>
          </div>
          <div className="w-full">{bar}</div>
          <p className="min-h-5 text-sm text-muted-foreground" aria-live="polite">{hint}</p>
          {replyView && <div className="w-full max-w-2xl">{replyView}</div>}
          {!reply && (
            <div className="flex max-w-2xl flex-wrap justify-center gap-2">
              {S.suggestions.map((s) => (
                <button key={s} type="button" onClick={() => void ask(s, false)}
                  className="rounded-full border border-border bg-card px-3 py-1.5 text-xs text-muted-foreground transition hover:border-primary hover:text-foreground">
                  {s}
                </button>
              ))}
            </div>
          )}
        </main>
      ) : (
        <>
          <main id="main-content" tabIndex={-1} className="min-h-0 min-w-0 flex-1 overflow-auto focus:outline-none print:overflow-visible">{children}</main>
          <div data-app-chrome className="shrink-0 border-t border-border bg-background/90 px-4 py-3 backdrop-blur print:hidden">
            {(reply || hint) ? (
              <div className="mx-auto mb-3 flex max-h-[50vh] max-w-2xl flex-col items-center gap-2 overflow-auto" aria-live="polite">
                {hint && <p className="text-sm text-muted-foreground">{hint}</p>}
                {replyView && (
                  <div className="relative w-full">
                    <button type="button" onClick={() => setReply(null)} className="absolute right-0 top-0 text-xs text-muted-foreground hover:text-foreground" aria-label={S.dismiss}>{S.dismiss}</button>
                    {replyView}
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

function Orb({ state, level, onClick, disabled }: { state: string; level: number; onClick: () => void; disabled: boolean }) {
  return (
    <div className="relative flex h-28 w-28 items-center justify-center">
      <span className={cn("absolute inset-0 rounded-full bg-primary/15 transition-transform", state === "idle" && "animate-pulse", state === "speaking" && "animate-pulse bg-primary/25")}
        style={state === "listening" ? { transform: `scale(${1 + level * 0.35})` } : undefined} />
      <span className="absolute inset-3 rounded-full bg-primary/25" />
      <button
        type="button"
        onClick={onClick}
        disabled={disabled}
        aria-label={state === "listening" ? "Stop listening" : "Speak"}
        className="relative flex h-16 w-16 items-center justify-center rounded-full bg-primary text-primary-foreground shadow-lg transition hover:scale-105 disabled:opacity-60"
      >
        {state === "understanding" || state === "thinking" ? <Loader2 className="h-7 w-7 animate-spin" /> : state === "listening" ? <Square className="h-6 w-6 fill-current" /> : state === "speaking" ? <Volume2 className="h-7 w-7" /> : <Mic className="h-7 w-7" />}
      </button>
    </div>
  );
}

function ReplyView({ reply, S, resolved, onPick, onOpen, onConfirm, onCancel }: {
  reply: Reply; S: ReturnType<typeof stringsFor>; resolved: string[];
  onPick: (m: IntentMatch) => void; onOpen: (href: string) => void; onConfirm: (t: string) => void; onCancel: (t: string) => void;
}) {
  return (
    <div className="flex w-full flex-col items-center gap-3 text-center" aria-live="polite">
      <p className="max-w-xl text-sm text-foreground">{reply.text}</p>
      {reply.blocks && reply.blocks.length > 0 && (
        <AIBlocks blocks={reply.blocks} onOpen={onOpen} labels={{ confirm: S.confirm, cancel: S.cancel, openPage: S.openPage }} onConfirm={onConfirm} onCancel={onCancel} resolved={resolved} />
      )}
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
