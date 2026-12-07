import React, { useMemo } from "react";
import { interpolate, useCurrentFrame } from "remotion";
import { C, F } from "./brand";
import { FPS, LEAD, sceneOf, Word } from "./timeline";

type Page = { words: Word[]; start: number; end: number };

const buildPages = (words: Word[]): Page[] => {
  const pages: Page[] = [];
  let cur: Word[] = [];
  const flush = () => {
    if (cur.length) {
      pages.push({ words: cur, start: cur[0].start, end: cur[cur.length - 1].end });
      cur = [];
    }
  };
  for (const w of words) {
    cur.push(w);
    const chars = cur.map((x) => x.text).join(" ").length;
    const sentenceEnd = /[.?!]["”]?$/.test(w.text);
    const comma = /,$/.test(w.text) && cur.length >= 4;
    if (sentenceEnd || comma || cur.length >= 8 || chars > 52) flush();
  }
  flush();
  return pages;
};

/** Word-timed captions, bottom of frame. Times come from whisper-cli on the voice clips. */
export const Captions: React.FC<{ scene: number; darkAfter?: number; dark?: boolean }> = ({
  scene,
  darkAfter,
  dark,
}) => {
  const frame = useCurrentFrame();
  const info = sceneOf(scene);
  const pages = useMemo(() => buildPages(info.words), [info.words]);
  const t = (frame - LEAD) / FPS;
  let idx = -1;
  for (let i = 0; i < pages.length; i++) {
    if (t >= pages[i].start - 0.08) idx = i;
  }
  if (idx < 0) return null;
  const page = pages[idx];
  const nextStart = idx < pages.length - 1 ? pages[idx + 1].start - 0.08 : info.voiceSec + 0.3;
  if (t > nextStart + 0.0 && idx === pages.length - 1) return null;
  const pageFrame = frame - (LEAD + Math.round((page.start - 0.08) * FPS));
  const enter = interpolate(pageFrame, [0, 6], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });
  const isDark = dark || (darkAfter !== undefined && t >= darkAfter);
  const spoken = isDark ? C.paper : C.ink;
  const upcoming = isDark ? "rgba(251,247,240,0.42)" : "rgba(31,22,9,0.34)";
  return (
    <div
      style={{
        position: "absolute",
        left: 160,
        right: 160,
        bottom: 34,
        display: "flex",
        justifyContent: "center",
        flexWrap: "wrap",
        gap: "0 14px",
        fontFamily: F.body,
        fontWeight: 600,
        fontSize: 42,
        lineHeight: "60px",
        textAlign: "center",
        opacity: enter,
        translate: `0px ${interpolate(enter, [0, 1], [8, 0])}px`,
        textShadow: isDark ? "0 2px 18px rgba(0,0,0,0.55)" : "none",
      }}
    >
      {page.words.map((w, i) => {
        const active = t >= w.start && t < w.end + 0.02 && !(i < page.words.length - 1 && t >= page.words[i + 1].start);
        const done = t >= w.start;
        return (
          <span
            key={i}
            style={{
              color: active ? (isDark ? C.amber : C.brand) : done ? spoken : upcoming,
              background: active && !isDark ? "rgba(245,160,0,0.22)" : "transparent",
              borderRadius: 10,
              padding: "0 8px",
              margin: "0 -8px",
            }}
          >
            {w.text}
          </span>
        );
      })}
    </div>
  );
};
