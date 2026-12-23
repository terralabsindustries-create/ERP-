import { useCallback, useEffect, useRef, useState } from "react";

/** Minimal typing for the browser's speech recogniser (Chrome, Edge, Safari). */
interface Recognition {
  lang: string; interimResults: boolean; continuous: boolean;
  start(): void; stop(): void; abort(): void;
  onresult: ((e: any) => void) | null; onerror: ((e: any) => void) | null; onend: (() => void) | null;
}

const getCtor = (): (new () => Recognition) | null =>
  typeof window === "undefined" ? null : (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition || null;

/** How long to wait for the first word before giving up. */
const WAIT_FOR_SPEECH_MS = 10_000;
/** How long a pause after speaking counts as "finished". Natural pauses mid-sentence are shorter. */
const END_OF_SPEECH_MS = 2_000;
/** Browsers end a session on their own now and then; resume this many times before giving up. */
const MAX_RESUMES = 5;

/**
 * Press-to-talk dictation. `onFinal` gets the finished sentence; `transcript`
 * shows the words as they are heard.
 *
 * The browser's own "one phrase" mode cuts off at the first short pause, so
 * this keeps listening (continuous) and decides the sentence is done itself:
 * after a pause of END_OF_SPEECH_MS, or when the person taps stop.
 */
export function useSpeechRecognition(onFinal: (text: string, lang: "ml" | "en") => void, lang = "en-IN") {
  const [listening, setListening] = useState(false);
  const [transcript, setTranscript] = useState("");
  const [error, setError] = useState<string | null>(null);
  const recRef = useRef<Recognition | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const finalRef = useRef(onFinal);
  finalRef.current = onFinal;
  const supported = !!getCtor();

  const clearTimer = () => { if (timerRef.current) { clearTimeout(timerRef.current); timerRef.current = null; } };

  const stop = useCallback(() => { clearTimer(); recRef.current?.stop(); }, []);

  const start = useCallback(() => {
    const Ctor = getCtor();
    if (!Ctor) { setError("Voice is not supported in this browser. Type instead."); return; }
    if (recRef.current) return;
    setError(null);
    setTranscript("");

    let heard = "";          // everything recognised so far in this press
    let stopping = false;    // we (or the user) asked it to end
    let fatal = false;       // an error that resuming can't fix
    let resumes = 0;
    let rec: Recognition;

    const arm = (ms: number, onTimeout: () => void) => { clearTimer(); timerRef.current = setTimeout(onTimeout, ms); };
    const finish = () => { stopping = true; clearTimer(); try { rec.stop(); } catch { /* already stopped */ } };

    const launch = () => {
      rec = new Ctor();
      rec.lang = lang;
      rec.interimResults = true;
      rec.continuous = true;
      // A resumed session starts its results list from zero, so keep what we had.
      const before = heard;
      rec.onresult = (e: any) => {
        let text = "";
        for (let i = 0; i < e.results.length; i++) text += e.results[i][0].transcript;
        heard = `${before} ${text}`.trim();
        setTranscript(heard);
        arm(END_OF_SPEECH_MS, finish);
      };
      rec.onerror = (e: any) => {
        const code = e?.error;
        if (code === "not-allowed" || code === "service-not-allowed") {
          fatal = true; setError("Microphone access is blocked. Allow it in the browser, or type instead.");
        } else if (code === "audio-capture") {
          fatal = true; setError("No microphone found. Plug one in, or type instead.");
        } else if (code === "network") {
          fatal = true; setError("Voice needs an internet connection. Try again or type.");
        }
        // "no-speech" and "aborted" are normal: onend decides whether to resume.
      };
      rec.onend = () => {
        // Ended by itself before the person was done: pick up where it left off.
        if (!stopping && !fatal && resumes < MAX_RESUMES) {
          resumes += 1;
          try { launch(); return; } catch { /* fall through and finish */ }
        }
        clearTimer();
        recRef.current = null;
        setListening(false);
        const sentence = heard.trim();
        setTranscript("");
        if (sentence) finalRef.current(sentence, /[\u0D00-\u0D7F]/.test(sentence) ? "ml" : "en");
        else if (!fatal) setError("I didn't hear anything. Tap the mic and try again.");
      };
      recRef.current = rec;
      rec.start();
    };

    try {
      launch();
      setListening(true);
      arm(WAIT_FOR_SPEECH_MS, finish);
    } catch {
      recRef.current = null;
      setListening(false);
    }
  }, [lang]);

  useEffect(() => () => { clearTimer(); recRef.current?.abort(); }, []);

  return { supported, listening, processing: false, transcript, error, level: 0, start, stop };
}
