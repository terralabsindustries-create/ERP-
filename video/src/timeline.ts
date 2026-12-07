import captions from "./captions.json";

export const FPS = 30;
/** frames of silence before a scene's voice starts */
export const LEAD = 6;
/** frames of breathing room after the voice ends */
export const TAIL = 14;
/** frames a scene overlaps the previous one (cross-fade) */
export const OVERLAP = 10;
/** 2s logo intro with no voice */
export const INTRO = 60;

export type Word = { text: string; start: number; end: number };
export type SceneInfo = {
  n: number;
  voiceSec: number;
  voiceFrames: number;
  len: number;
  start: number;
  words: Word[];
};

const raw = captions as Record<string, { duration: number; words: Word[] }>;

let cursor = INTRO - OVERLAP;
/** playback order; the number is the scene key (voice file scene-NN.mp3, captions key) */
export const ORDER = [1, 2, 11, 12, 5, 13, 14, 6, 3, 15, 16, 7, 17, 8, 9, 10];
export const SCENES: SceneInfo[] = ORDER.map((n) => {
  const c = raw[String(n)];
  const voiceFrames = Math.ceil(c.duration * FPS);
  const len = LEAD + voiceFrames + TAIL;
  const info: SceneInfo = {
    n,
    voiceSec: c.duration,
    voiceFrames,
    len,
    start: cursor,
    words: c.words,
  };
  cursor += len - OVERLAP;
  return info;
});

const last = SCENES[SCENES.length - 1];
export const sceneOf = (n: number): SceneInfo => SCENES.find((s) => s.n === n)!;
export const TOTAL_FRAMES = last.start + last.len;

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9-]/g, "");

/** start time (seconds after voice start) of the nth occurrence of a word in a scene */
export const wT = (scene: number, text: string, occurrence = 0): number => {
  const words = sceneOf(scene).words;
  let seen = 0;
  for (const w of words) {
    if (norm(w.text) === norm(text)) {
      if (seen === occurrence) return w.start;
      seen++;
    }
  }
  throw new Error(`word "${text}" not found in scene ${scene}`);
};

/** scene-local frame for a time in seconds after voice start */
export const fr = (sec: number) => LEAD + Math.round(sec * FPS);
