import React from "react";
import { Easing, interpolate, useCurrentFrame } from "remotion";
import { C, F } from "./brand";
import { FPS, fr } from "./timeline";

/** Kinetic feature title above the product window. `at`/`hideAt` are seconds after voice start. */
export const FeatureTitle: React.FC<{
  eyebrow: string;
  text: string;
  at?: number;
  hideAt?: number;
}> = ({ eyebrow, text, at = 0, hideAt }) => {
  const frame = useCurrentFrame();
  const start = fr(at) - 6;
  const words = text.split(" ");
  const out =
    hideAt === undefined
      ? 1
      : interpolate(frame, [fr(hideAt), fr(hideAt) + 8], [1, 0], {
          extrapolateLeft: "clamp",
          extrapolateRight: "clamp",
        });
  return (
    <div style={{ position: "absolute", left: 240, top: 22, opacity: out }}>
      <div
        style={{
          fontFamily: F.mono,
          fontWeight: 600,
          fontSize: 19,
          letterSpacing: "0.22em",
          color: C.brand,
          opacity: interpolate(frame, [start, start + 10], [0, 1], {
            extrapolateLeft: "clamp",
            extrapolateRight: "clamp",
          }),
        }}
      >
        {eyebrow}
      </div>
      <div
        style={{
          display: "flex",
          gap: 16,
          marginTop: 4,
          fontFamily: F.head,
          fontWeight: 700,
          fontSize: 54,
          lineHeight: "62px",
          letterSpacing: "-0.02em",
          color: C.ink,
        }}
      >
        {words.map((w, i) => {
          const p = interpolate(frame, [start + 3 + i * 3, start + 17 + i * 3], [0, 1], {
            easing: Easing.bezier(0.16, 1, 0.3, 1),
            extrapolateLeft: "clamp",
            extrapolateRight: "clamp",
          });
          return (
            <span
              key={i}
              style={{
                display: "inline-block",
                opacity: p,
                translate: `0px ${interpolate(p, [0, 1], [26, 0])}px`,
              }}
            >
              {w}
            </span>
          );
        })}
      </div>
    </div>
  );
};

export const _fps = FPS;
