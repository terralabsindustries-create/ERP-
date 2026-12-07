import React from "react";
import {
  AbsoluteFill,
  Easing,
  Img,
  Sequence,
  interpolate,
  staticFile,
  useCurrentFrame,
} from "remotion";
import { Video } from "@remotion/media";
import { C, F } from "./brand";
import { FPS, LEAD, fr } from "./timeline";

/** The product frame: a 1440x810 window showing a 1920x1080 capture. */
export const FRAME = { x: 240, y: 130, w: 1440, h: 810 };
const K = FRAME.w / 1920;
const XFADE = 8;

export type Cam = { t: number; z: number; x: number; y: number };
export type Hl = {
  x: number;
  y: number;
  w: number;
  h: number;
  at: number;
  until?: number;
  label?: string;
  side?: "top" | "bottom";
};
export type Cur = { t: number; x: number; y: number; click?: boolean };

export type ShotDef = {
  kind: "image" | "video";
  src: string;
  /** seconds after voice start; the first shot always starts at the scene start */
  from: number;
  /** seconds after voice start; omit for "until the scene ends" */
  to?: number;
  cam?: Cam[];
  hl?: Hl[];
  cursor?: Cur[];
  /** video only: source in-point and speed */
  startFromSec?: number;
  rate?: number;
};

const ease = Easing.bezier(0.45, 0, 0.2, 1);

const camAt = (ts: number, cams?: Cam[]) => {
  if (!cams || cams.length === 0) return { z: 1, x: 960, y: 540 };
  const ts_ = cams.map((c) => c.t);
  const pick = (k: "z" | "x" | "y") =>
    cams.length === 1
      ? cams[0][k]
      : interpolate(ts, ts_, cams.map((c) => c[k]), {
          easing: ease,
          extrapolateLeft: "clamp",
          extrapolateRight: "clamp",
        });
  const z = pick("z");
  const hw = 960 / z;
  const hh = 540 / z;
  return {
    z,
    x: Math.min(1920 - hw, Math.max(hw, pick("x"))),
    y: Math.min(1080 - hh, Math.max(hh, pick("y"))),
  };
};

type Cam1 = ReturnType<typeof camAt>;
const pt = (x: number, y: number, c: Cam1) => ({
  left: FRAME.w / 2 + (x - c.x) * K * c.z,
  top: FRAME.h / 2 + (y - c.y) * K * c.z,
});

const Highlight: React.FC<{ h: Hl; cam: Cam1; frame: number; shotFrom: number }> = ({
  h,
  cam,
  frame,
}) => {
  const a = Math.round(h.at * FPS);
  const b = h.until !== undefined ? Math.round(h.until * FPS) : Infinity;
  const inP = interpolate(frame, [a, a + 12], [0, 1], {
    easing: Easing.bezier(0.16, 1, 0.3, 1),
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });
  const outP = b === Infinity ? 1 : interpolate(frame, [b, b + 8], [1, 0], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });
  const o = inP * outP;
  if (o <= 0.001) return null;
  const p = pt(h.x, h.y, cam);
  const w = h.w * K * cam.z;
  const hh = h.h * K * cam.z;
  const pad = 6;
  const labelW = h.label ? h.label.length * 14 + 54 : 0;
  const below = (h.side ?? "bottom") === "bottom";
  let ly = below ? p.top + hh + pad + 12 : p.top - pad - 12 - 46;
  if (ly + 46 > FRAME.h - 12) ly = p.top - pad - 12 - 46;
  if (ly < 12) ly = p.top + hh + pad + 12;
  const lx = Math.min(FRAME.w - labelW - 16, Math.max(16, p.left - pad));
  return (
    <>
      <div
        style={{
          position: "absolute",
          left: p.left - pad,
          top: p.top - pad,
          width: w + pad * 2,
          height: hh + pad * 2,
          borderRadius: 12,
          border: `3px solid ${C.amber}`,
          background: "rgba(245,160,0,0.10)",
          boxShadow: "0 0 0 5px rgba(245,160,0,0.20)",
          opacity: o,
          scale: String(interpolate(inP, [0, 1], [1.04, 1])),
        }}
      />
      {h.label ? (
        <div
          style={{
            position: "absolute",
            left: lx,
            top: ly,
            display: "flex",
            alignItems: "center",
            gap: 10,
            padding: "9px 18px 9px 14px",
            borderRadius: 999,
            background: C.ink,
            color: C.cream,
            fontFamily: F.head,
            fontWeight: 600,
            fontSize: 25,
            whiteSpace: "nowrap",
            boxShadow: "0 10px 30px rgba(31,22,9,0.35)",
            opacity: o,
            translate: `0px ${interpolate(inP, [0, 1], [8, 0])}px`,
          }}
        >
          <span
            style={{
              width: 10,
              height: 10,
              borderRadius: 99,
              background: C.amber,
              display: "inline-block",
            }}
          />
          {h.label}
        </div>
      ) : null}
    </>
  );
};

const Cursor: React.FC<{ keys: Cur[]; cam: Cam1; frame: number }> = ({ keys, cam, frame }) => {
  const ts = frame / FPS;
  const ks = keys.map((k) => k.t);
  const x = interpolate(ts, ks, keys.map((k) => k.x), {
    easing: ease,
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });
  const y = interpolate(ts, ks, keys.map((k) => k.y), {
    easing: ease,
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });
  const p = pt(x, y, cam);
  const appear = interpolate(ts, [ks[0] - 0.2, ks[0]], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });
  return (
    <>
      {keys
        .filter((k) => k.click)
        .map((k, i) => {
          const f0 = Math.round(k.t * FPS);
          const pr = interpolate(frame, [f0, f0 + 16], [0, 1], {
            extrapolateLeft: "clamp",
            extrapolateRight: "clamp",
          });
          if (pr <= 0 || pr >= 1) return null;
          const cp = pt(k.x, k.y, cam);
          return (
            <div
              key={i}
              style={{
                position: "absolute",
                left: cp.left - 34,
                top: cp.top - 34,
                width: 68,
                height: 68,
                borderRadius: 99,
                border: `3px solid ${C.amber}`,
                opacity: 1 - pr,
                scale: String(0.3 + pr * 0.9),
              }}
            />
          );
        })}
      <svg
        width="44"
        height="44"
        viewBox="0 0 24 24"
        style={{
          position: "absolute",
          left: p.left - 4,
          top: p.top - 3,
          opacity: appear,
          filter: "drop-shadow(0 4px 6px rgba(0,0,0,0.35))",
        }}
      >
        <path
          d="M4 2l15 9-6.5 1.6L9.4 19z"
          fill="#fff"
          stroke={C.ink}
          strokeWidth="1.4"
          strokeLinejoin="round"
        />
      </svg>
    </>
  );
};

const Shot: React.FC<{ def: ShotDef; fadeIn: boolean; startFrame: number }> = ({
  def,
  fadeIn,
  startFrame,
}) => {
  const local = useCurrentFrame();
  // all times in a ShotDef are seconds after the scene's voice starts
  const frame = local + startFrame - LEAD;
  const cam = camAt(frame / FPS, def.cam);
  const fade = fadeIn
    ? interpolate(local, [0, XFADE], [0, 1], {
        extrapolateLeft: "clamp",
        extrapolateRight: "clamp",
      })
    : 1;
  const style: React.CSSProperties = {
    position: "absolute",
    left: 0,
    top: 0,
    width: FRAME.w,
    height: FRAME.h,
    transformOrigin: "0 0",
    translate: `${FRAME.w / 2 - cam.x * K * cam.z}px ${FRAME.h / 2 - cam.y * K * cam.z}px`,
    scale: String(cam.z),
  };
  return (
    <AbsoluteFill style={{ opacity: fade }}>
      {def.kind === "image" ? (
        <Img src={staticFile(def.src)} style={style} />
      ) : (
        <Video
          src={staticFile(def.src)}
          muted
          playbackRate={def.rate ?? 1}
          trimBefore={Math.round((def.startFromSec ?? 0) * FPS)}
          objectFit="cover"
          style={style}
        />
      )}
      {def.hl?.map((h, i) => (
        <Highlight key={i} h={h} cam={cam} frame={frame} shotFrom={0} />
      ))}
      {def.cursor && def.cursor.length > 0 ? (
        <Cursor keys={def.cursor} cam={cam} frame={frame} />
      ) : null}
    </AbsoluteFill>
  );
};

/** Window with cross-fading shots. Shot times are seconds after the voice starts. */
export const Stage: React.FC<{ shots: ShotDef[]; sceneLen: number }> = ({ shots, sceneLen }) => {
  const frame = useCurrentFrame();
  const enter = interpolate(frame, [0, 14], [0, 1], {
    easing: Easing.bezier(0.16, 1, 0.3, 1),
    extrapolateRight: "clamp",
  });
  return (
    <div
      style={{
        position: "absolute",
        left: FRAME.x,
        top: FRAME.y,
        width: FRAME.w,
        height: FRAME.h,
        borderRadius: 16,
        overflow: "hidden",
        background: C.card,
        boxShadow: "0 40px 90px rgba(31,22,9,0.20), 0 0 0 1px rgba(31,22,9,0.10)",
        translate: `0px ${interpolate(enter, [0, 1], [18, 0])}px`,
      }}
    >
      {shots.map((s, i) => {
        const from = i === 0 ? 0 : fr(s.from);
        const nextFrom = i < shots.length - 1 ? fr(shots[i + 1].from) : sceneLen;
        const end = s.to !== undefined && i === shots.length - 1 ? fr(s.to) : nextFrom;
        const dur = Math.max(1, end - from + (i < shots.length - 1 ? XFADE : 0));
        return (
          <Sequence key={i} from={from} durationInFrames={Math.min(dur, sceneLen - from)} layout="none">
            <Shot def={s} fadeIn={i > 0} startFrame={from} />
          </Sequence>
        );
      })}
    </div>
  );
};

export { LEAD };
