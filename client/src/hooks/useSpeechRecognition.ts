import { useCallback, useEffect, useRef, useState } from "react";

/** Minimal typing for the browser's speech recogniser (Chrome, Edge, Safari). */
interface Recognition {
  lang: string; interimResults: boolean; continuous: boolean;
  start(): void; stop(): void; abort(): void;
  onresult: ((e: any) => void) | null; onerror: ((e: any) => void) | null; onend: (() => void) | null;
}

const getCtor = (): (new () => Recognition) | null =>
  typeof window === "undefined" ? null : (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition || null;

/**
 * Press-to-talk dictation. `onFinal` gets the finished sentence; `transcript`
 * shows the words as they are heard.
 */
export function useSpeechRecognition(onFinal: (text: string) => void, lang = "en-IN") {
  const [listening, setListening] = useState(false);
  const [transcript, setTranscript] = useState("");
  const [error, setError] = useState<string | null>(null);
  const recRef = useRef<Recognition | null>(null);
  const finalRef = useRef(onFinal);
  finalRef.current = onFinal;
  const supported = !!getCtor();

  const stop = useCallback(() => recRef.current?.stop(), []);

  const start = useCallback(() => {
    const Ctor = getCtor();
    if (!Ctor) { setError("Voice is not supported in this browser. Type instead."); return; }
    setError(null);
    setTranscript("");
    const rec = new Ctor();
    rec.lang = lang;
    rec.interimResults = true;
    rec.continuous = false;
    let heard = "";
    rec.onresult = (e: any) => {
      let text = "";
      for (let i = 0; i < e.results.length; i++) text += e.results[i][0].transcript;
      heard = text;
      setTranscript(text);
    };
    rec.onerror = (e: any) => {
      const code = e?.error;
      if (code === "not-allowed" || code === "service-not-allowed") setError("Microphone access is blocked. Allow it in the browser, or type instead.");
      else if (code === "no-speech") setError("I didn't hear anything. Try again.");
      else if (code !== "aborted") setError("Voice input failed. Try again or type.");
    };
    rec.onend = () => {
      setListening(false);
      recRef.current = null;
      if (heard.trim()) finalRef.current(heard.trim());
      setTranscript("");
    };
    recRef.current = rec;
    try { rec.start(); setListening(true); } catch { setListening(false); }
  }, [lang]);

  useEffect(() => () => recRef.current?.abort(), []);

  return { supported, listening, transcript, error, start, stop };
}
