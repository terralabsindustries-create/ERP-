import { useCallback, useEffect, useRef, useState } from "react";
import { BASE_URL } from "@/lib/apiClient";
import type { VoiceLang } from "@/lib/aiVoice";

/** Same shape as useSpeechRecognition, so the assistant can use either. */
export interface VoiceInput {
  supported: boolean;
  listening: boolean;
  /** Recording has stopped and the audio is being turned into text. */
  processing: boolean;
  transcript: string;
  error: string | null;
  /** 0–1 loudness while listening, for the animation. */
  level: number;
  start: () => void;
  stop: () => void;
}

const WAIT_FOR_SPEECH_MS = 8_000;
const END_OF_SPEECH_MS = 1_600;
const MAX_RECORDING_MS = 30_000;
const MIN_SPEECH_RMS = 0.015;

const pickMime = () => {
  const options = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg;codecs=opus"];
  return options.find((m) => typeof MediaRecorder !== "undefined" && MediaRecorder.isTypeSupported?.(m)) ?? "";
};

/**
 * Records the microphone, decides by loudness when the person has finished
 * speaking, and sends the audio to the server to be turned into text
 * (Sarvam Saaras: Malayalam, English and the two mixed). Used when the
 * server has voice set up; the browser's own recogniser is the fallback.
 */
export function useServerRecorder(onFinal: (text: string, lang: "ml" | "en") => void, lang: VoiceLang): VoiceInput {
  const [listening, setListening] = useState(false);
  const [processing, setProcessing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [level, setLevel] = useState(0);
  const finalRef = useRef(onFinal);
  finalRef.current = onFinal;
  const langRef = useRef(lang);
  langRef.current = lang;
  const stopRef = useRef<(() => void) | null>(null);
  const supported = typeof navigator !== "undefined" && !!navigator.mediaDevices?.getUserMedia && typeof MediaRecorder !== "undefined";

  const stop = useCallback(() => stopRef.current?.(), []);

  const start = useCallback(async () => {
    if (!supported) { setError("Voice isn't supported in this browser. Type instead."); return; }
    if (stopRef.current) return;
    setError(null);

    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
    } catch (e: any) {
      setError(e?.name === "NotFoundError" ? "No microphone found. Plug one in, or type instead." : "Microphone access is blocked. Allow it in the browser, or type instead.");
      return;
    }

    const mimeType = pickMime();
    const recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
    const chunks: Blob[] = [];
    recorder.ondataavailable = (e) => e.data.size && chunks.push(e.data);

    const ctx = new AudioContext();
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 1024;
    ctx.createMediaStreamSource(stream).connect(analyser);
    const buf = new Float32Array(analyser.fftSize);

    const startedAt = Date.now();
    let heardSpeech = false;
    let lastVoice = 0;
    let finished = false;
    let noiseFloor = 0;
    let samples = 0;

    const finish = () => {
      if (finished) return;
      finished = true;
      clearInterval(timer);
      if (recorder.state !== "inactive") recorder.stop();
    };
    stopRef.current = finish;

    const timer = setInterval(() => {
      analyser.getFloatTimeDomainData(buf);
      let sum = 0;
      for (let i = 0; i < buf.length; i++) sum += buf[i] * buf[i];
      const rms = Math.sqrt(sum / buf.length);
      setLevel(Math.min(1, rms * 8));
      const now = Date.now();
      // The first moments set the room's background level; speech must clearly rise above it.
      if (now - startedAt < 400) { noiseFloor = Math.max(noiseFloor, rms); samples += 1; return; }
      if (rms > Math.max(MIN_SPEECH_RMS, noiseFloor * 2.5)) { heardSpeech = true; lastVoice = now; }
      if (heardSpeech && now - lastVoice > END_OF_SPEECH_MS) finish();
      else if (!heardSpeech && now - startedAt > WAIT_FOR_SPEECH_MS) finish();
      else if (now - startedAt > MAX_RECORDING_MS) finish();
    }, 100);

    recorder.onstop = async () => {
      stopRef.current = null;
      stream.getTracks().forEach((t) => t.stop());
      void ctx.close();
      setListening(false);
      setLevel(0);
      if (!heardSpeech || !chunks.length) { setError("I didn't hear anything. Tap the mic and try again."); return; }
      setProcessing(true);
      try {
        const blob = new Blob(chunks, { type: recorder.mimeType || mimeType || "audio/webm" });
        const res = await fetch(`${BASE_URL}/ai/transcribe?lang=${langRef.current}`, {
          method: "POST",
          headers: { "Content-Type": blob.type, Authorization: `Bearer ${localStorage.getItem("token") || ""}` },
          body: blob,
        });
        const json = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(json.message || "Could not understand the audio.");
        const text = String(json.data?.text || "").trim();
        if (!text) setError("I couldn't make out any words. Try again a little closer to the mic.");
        else finalRef.current(text, json.data?.lang === "ml" ? "ml" : "en");
      } catch (e: any) {
        setError(e?.message || "Could not understand the audio. Please try again.");
      } finally {
        setProcessing(false);
      }
    };

    recorder.start();
    setListening(true);
  }, [supported]);

  useEffect(() => () => stopRef.current?.(), []);

  return { supported, listening, processing, transcript: "", error, level, start, stop };
}
