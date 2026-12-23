import { useCallback, useEffect, useRef, useState } from "react";
import apiClient from "@/lib/apiClient";

/** Which language the person wants: Malayalam first, English, or work it out from what they say. */
export type VoiceLang = "ml" | "en" | "auto";

const PREFS_KEY = "terra.ai.prefs";
export interface AIPrefs { lang: VoiceLang; muted: boolean; handsFree: boolean }
const DEFAULT_PREFS: AIPrefs = { lang: "ml", muted: false, handsFree: true };

export function usePrefs() {
  const [prefs, setPrefs] = useState<AIPrefs>(() => {
    try { return { ...DEFAULT_PREFS, ...JSON.parse(localStorage.getItem(PREFS_KEY) || "{}") }; } catch { return DEFAULT_PREFS; }
  });
  const update = useCallback((patch: Partial<AIPrefs>) => {
    setPrefs((p) => {
      const next = { ...p, ...patch };
      try { localStorage.setItem(PREFS_KEY, JSON.stringify(next)); } catch { /* storage blocked */ }
      return next;
    });
  }, []);
  return [prefs, update] as const;
}

/** What this server has set up: the assistant (LLM) and server-side voice (Sarvam). */
export function useAIStatus() {
  const [status, setStatus] = useState<{ assistant: boolean; voice: boolean } | null>(null);
  useEffect(() => {
    let alive = true;
    apiClient.get<{ assistant: boolean; voice: boolean }>("/ai/status").then((s) => alive && setStatus(s)).catch(() => alive && setStatus({ assistant: false, voice: false }));
    return () => { alive = false; };
  }, []);
  return status;
}

export const hasMalayalam = (text: string) => /[ഀ-ൿ]/.test(text);

/* ── Speaking ───────────────────────────────────────────────────────── */

const speakable = (t: string) => t.replace(/https?:\/\/\S+/g, "").replace(/[*_`#>|~]/g, "").replace(/\s+/g, " ").trim();

function browserVoice(lang: "ml" | "en"): SpeechSynthesisVoice | null {
  const voices = window.speechSynthesis?.getVoices?.() ?? [];
  const want = lang === "ml" ? ["ml-IN", "ml"] : ["en-IN", "en-GB", "en-US", "en"];
  for (const code of want) {
    const v = voices.find((x) => x.lang.replace("_", "-").toLowerCase().startsWith(code.toLowerCase()));
    if (v) return v;
  }
  return null;
}

/**
 * Reads replies aloud. With server voice (Sarvam Bulbul) Malayalam sounds
 * natural; otherwise the browser's own voices are used, and a reply is skipped
 * quietly if the device has no voice for its language.
 */
export function useSpeaker(serverVoice: boolean, muted: boolean) {
  const [speaking, setSpeaking] = useState(false);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const runRef = useRef(0);

  const stop = useCallback(() => {
    runRef.current += 1;
    audioRef.current?.pause();
    audioRef.current = null;
    window.speechSynthesis?.cancel();
    setSpeaking(false);
  }, []);

  /** Resolves when speech has finished (or was skipped, cut off, or failed). */
  const speak = useCallback(async (text: string, lang?: "ml" | "en") => {
    stop();
    const clean = speakable(text);
    if (muted || !clean) return;
    const language = lang ?? (hasMalayalam(clean) ? "ml" : "en");
    const run = runRef.current;
    setSpeaking(true);
    try {
      if (serverVoice) {
        const out = await apiClient.post<{ audio: string; mime: string }>("/ai/speak", { text: clean, lang: language });
        if (run !== runRef.current) return;
        const audio = new Audio(`data:${out.mime};base64,${out.audio}`);
        audioRef.current = audio;
        await new Promise<void>((resolve) => {
          audio.onended = () => resolve();
          audio.onerror = () => resolve();
          audio.play().catch(() => resolve());
        });
      } else if (window.speechSynthesis) {
        const voice = browserVoice(language);
        if (!voice) return;
        await new Promise<void>((resolve) => {
          const u = new SpeechSynthesisUtterance(clean);
          u.voice = voice; u.lang = voice.lang;
          u.onend = () => resolve(); u.onerror = () => resolve();
          window.speechSynthesis.speak(u);
        });
      }
    } catch { /* no voice reply: the text is on screen */ } finally {
      if (run === runRef.current) setSpeaking(false);
    }
  }, [serverVoice, muted, stop]);

  useEffect(() => { if (muted) stop(); }, [muted, stop]);
  useEffect(() => stop, [stop]);
  return { speaking, speak, stop };
}

/* ── Words ──────────────────────────────────────────────────────────── */

export const isYes = (t: string) => /^\s*(yes|yeah|yep|yup|ok|okay|sure|confirm|do it|go ahead|proceed|correct|അതെ|ശരി|ഉവ്വ്|ആം|ചെയ്യൂ|ചെയ്തോളൂ|ശരിയാണ്|കൺഫേം|ഓക്കെ)\b/i.test(t) || /^\s*(അതെ|ശരി|ഉവ്വ്|ചെയ്യൂ|ചെയ്തോളൂ|ഓക്കെ|കൺഫേം)/.test(t);
export const isNo = (t: string) => /^\s*(no|nope|cancel|stop|don't|do not|never mind|വേണ്ട|അല്ല|ഇല്ല|റദ്ദാക്കൂ|നിർത്തൂ)/i.test(t);

export interface Strings {
  greeting: (name: string) => string; subtitle: string; placeholder: string; listening: string; transcribing: string; thinking: string; speaking: string;
  suggestions: string[]; confirm: string; cancel: string; dismiss: string; openPage: string; home: string; normalMode: string; aiMode: string;
  opened: (title: string) => string; which: string; notFound: string; cancelled: string; done: Record<string, string>; failed: string; noVoice: string;
}

const EN: Strings = {
  greeting: (n) => (n ? `Hi ${n}, what do you need?` : "What do you need?"),
  subtitle: "Tap the mic (or press Space) and speak, or type below.",
  placeholder: "Ask for anything — “show unpaid invoices”",
  listening: "Listening…", transcribing: "Understanding…", thinking: "Thinking…", speaking: "Speaking…",
  suggestions: ["Show me invoices", "How much is overdue?", "Open the production board", "Which paper stock is low?", "Add a customer", "GST returns"],
  confirm: "Confirm", cancel: "Cancel", dismiss: "Dismiss", openPage: "Open page", home: "Home", normalMode: "Normal mode", aiMode: "AI mode",
  opened: (t) => `Opened ${t}.`, which: "Which one did you mean?",
  notFound: "I couldn't find a page for that. Try a name like “invoices”, “paper stock” or “customers”.",
  cancelled: "Okay, cancelled.",
  done: { create_customer: "Done, the customer has been added.", update_job_status: "Done, the job has been updated." },
  failed: "That didn't go through.", noVoice: "This device has no voice for that language, so I'll reply in text.",
};

const ML: Strings = {
  greeting: (n) => (n ? `നമസ്കാരം ${n}, എന്താണ് വേണ്ടത്?` : "എന്താണ് വേണ്ടത്?"),
  subtitle: "മൈക്കിൽ അമർത്തി (അല്ലെങ്കിൽ Space) സംസാരിക്കൂ, അല്ലെങ്കിൽ താഴെ ടൈപ്പ് ചെയ്യൂ.",
  placeholder: "എന്തും ചോദിക്കൂ — “ബാക്കിയുള്ള ഇൻവോയ്സുകൾ കാണിക്കൂ”",
  listening: "കേൾക്കുന്നു…", transcribing: "മനസ്സിലാക്കുന്നു…", thinking: "ആലോചിക്കുന്നു…", speaking: "പറയുന്നു…",
  suggestions: ["ഇൻവോയ്സുകൾ കാണിക്കൂ", "എത്ര രൂപ ബാക്കിയുണ്ട്?", "പ്രൊഡക്ഷൻ ബോർഡ് തുറക്കൂ", "ഏത് പേപ്പർ സ്റ്റോക്ക് കുറവാണ്?", "ഒരു കസ്റ്റമറെ ചേർക്കൂ", "Show me invoices"],
  confirm: "ശരി, ചെയ്യൂ", cancel: "വേണ്ട", dismiss: "അടയ്ക്കുക", openPage: "പേജ് തുറക്കുക", home: "ഹോം", normalMode: "സാധാരണ മോഡ്", aiMode: "AI മോഡ്",
  opened: (t) => `${t} തുറന്നു.`, which: "ഏതാണ് ഉദ്ദേശിച്ചത്?",
  notFound: "അതിനുള്ള പേജ് കണ്ടെത്താനായില്ല. “ഇൻവോയ്സ്”, “സ്റ്റോക്ക്”, “കസ്റ്റമർ” പോലെ പറഞ്ഞുനോക്കൂ.",
  cancelled: "ശരി, റദ്ദാക്കി.",
  done: { create_customer: "ശരി, കസ്റ്റമറെ ചേർത്തു.", update_job_status: "ശരി, ജോബ് അപ്ഡേറ്റ് ചെയ്തു." },
  failed: "അത് നടന്നില്ല.", noVoice: "ഈ ഉപകരണത്തിൽ ആ ഭാഷയ്ക്ക് ശബ്ദമില്ല, അതിനാൽ എഴുത്തായി മറുപടി നൽകാം.",
};

export const stringsFor = (lang: VoiceLang): Strings => (lang === "ml" ? ML : EN);
