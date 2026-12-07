import { NewComposition } from "./NewComposition";
import React, { useEffect, useState } from "react";
import {
  AbsoluteFill,
  Composition,
  Sequence,
  continueRender,
  delayRender,
  interpolate,
  staticFile,
} from "remotion";
import { Audio } from "@remotion/media";
import { C, loadBrandFonts } from "./brand";
import { Scenes } from "./Scenes";
import { FPS, LEAD, SCENES, TOTAL_FRAMES } from "./timeline";

/**
 * Background music: drop the track at public/music/bg.mp3 and set MUSIC_SRC = "music/bg.mp3".
 * It is ducked about 20 dB (x0.1) under the voice.
 */
const MUSIC_SRC: string | null = null;
const MUSIC_VOLUME = 0.35;

const voiceRanges = SCENES.map((s) => [s.start + LEAD, s.start + LEAD + s.voiceFrames] as const);

const musicVolume = (f: number) => {
  let d = Infinity;
  for (const [a, b] of voiceRanges) {
    d = Math.min(d, f < a ? a - f : f > b ? f - b : 0);
  }
  const duck = interpolate(d, [0, 15], [0.1, 1], { extrapolateRight: "clamp" });
  const fade = interpolate(f, [0, 30, TOTAL_FRAMES - 45, TOTAL_FRAMES], [0, 1, 1, 0], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });
  return MUSIC_VOLUME * duck * fade;
};

const Explainer: React.FC = () => {
  const [handle] = useState(() => delayRender("Loading brand fonts"));
  useEffect(() => {
    loadBrandFonts().then(() => continueRender(handle));
  }, [handle]);
  return (
    <AbsoluteFill style={{ background: C.paper }}>
      <Scenes />
      {SCENES.map((s) => (
        <Sequence
          key={s.n}
          from={s.start + LEAD}
          durationInFrames={s.voiceFrames}
          name={`Voice ${s.n}`}
        >
          <Audio src={staticFile(`voice/scene-${String(s.n).padStart(2, "0")}.mp3`)} />
        </Sequence>
      ))}
      {MUSIC_SRC ? <Audio src={staticFile(MUSIC_SRC)} loop volume={musicVolume} /> : null}
    </AbsoluteFill>
  );
};

export const RemotionRoot: React.FC = () => (
  <>
    <Composition
      id="Carbon-Explainer-16x9"
      component={Explainer}
      durationInFrames={TOTAL_FRAMES}
      fps={FPS}
      width={1920}
      height={1080}
    />
    <Composition
      id="NewComposition"
      component={NewComposition}
      durationInFrames={150}
      fps={30}
      width={1920}
      height={1080}
    />
  </>
);
