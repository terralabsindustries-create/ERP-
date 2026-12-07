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
import { Captions } from "./Captions";
import { Stage, ShotDef } from "./Stage";
import { FeatureTitle } from "./Title";
import { FPS, INTRO, LEAD, OVERLAP, SCENES, sceneOf, fr, wT } from "./timeline";

const paperBg: React.CSSProperties = {
  background:
    "radial-gradient(1300px 650px at 88% -12%, rgba(245,160,0,0.14), transparent 70%), radial-gradient(900px 500px at -5% 105%, rgba(112,74,0,0.07), transparent 70%), #fbf7f0",
};

const Shell: React.FC<{ children: React.ReactNode; dark?: boolean; bg?: React.CSSProperties }> = ({
  children,
  dark,
  bg,
}) => {
  const frame = useCurrentFrame();
  const o = interpolate(frame, [0, OVERLAP], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });
  return (
    <AbsoluteFill style={{ opacity: o, background: dark ? C.night : undefined, ...(bg ?? paperBg) }}>
      {children}
    </AbsoluteFill>
  );
};

const STEPS = ["ENQUIRY", "QUOTE", "CONFIRM", "PRODUCE", "DELIVER", "INVOICE", "GET PAID", "PROFIT"];
const STEP_OF: Record<number, number> = { 11: 0, 12: 1, 5: 1, 13: 2, 14: 3, 6: 3, 3: 3, 15: 4, 16: 5, 7: 6, 17: 6, 8: 7 };

const Stepper: React.FC<{ n: number }> = ({ n }) => {
  const frame = useCurrentFrame();
  const step = STEP_OF[n];
  if (step === undefined) return null;
  const o = interpolate(frame, [4, 16], [0, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp" });
  return (
    <div style={{ position: "absolute", right: 240, top: 40, display: "flex", alignItems: "center", gap: 10, opacity: o }}>
      {STEPS.map((l, i) => (
        <React.Fragment key={l}>
          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: 8,
              padding: i === step ? "7px 16px" : "0",
              borderRadius: 99,
              background: i === step ? C.ink : "transparent",
              color: i === step ? C.cream : C.brand,
              fontFamily: F.mono,
              fontWeight: 600,
              fontSize: 16,
              letterSpacing: "0.12em",
            }}
          >
            <span style={{ width: 11, height: 11, borderRadius: 99, background: i <= step ? C.amber : "rgba(31,22,9,0.18)" }} />
            {i === step ? l : null}
          </div>
          {i < STEPS.length - 1 ? <div style={{ width: 14, height: 2, background: "rgba(31,22,9,0.18)" }} /> : null}
        </React.Fragment>
      ))}
    </div>
  );
};

const ProductScene: React.FC<{
  n: number;
  eyebrow: string;
  title: string;
  shots: ShotDef[];
}> = ({ n, eyebrow, title, shots }) => (
  <Shell>
    <FeatureTitle eyebrow={eyebrow} text={title} />
    <Stepper n={n} />
    <Stage shots={shots} sceneLen={sceneOf(n).len} />
    <Captions scene={n} />
  </Shell>
);

/* ---------- Scene 0: logo intro (no voice) ---------- */
export const Intro: React.FC = () => {
  const frame = useCurrentFrame();
  const p = interpolate(frame, [0, 26], [0, 1], {
    easing: Easing.bezier(0.16, 1, 0.3, 1),
    extrapolateRight: "clamp",
  });
  const wipe = interpolate(frame, [4, 34], [0, 100], {
    easing: Easing.bezier(0.65, 0, 0.35, 1),
    extrapolateRight: "clamp",
  });
  return (
    <AbsoluteFill style={{ ...paperBg, alignItems: "center", justifyContent: "center" }}>
      <Img
        src={staticFile("brand/carbon-logo.png")}
        style={{
          width: 520,
          clipPath: `inset(0 ${100 - wipe}% 0 0)`,
          opacity: p,
          scale: String(interpolate(p, [0, 1], [0.92, 1])),
        }}
      />
    </AbsoluteFill>
  );
};

/* ---------- Scene 1: hook (Higgsfield shot) ---------- */
const S1: React.FC = () => {
  const frame = useCurrentFrame();
  const push = interpolate(frame, [0, sceneOf(1).len], [1.0, 1.08]);
  const words = ["Where's", "my", "job?"];
  const t0 = fr(wT(1, "where's")) - 4;
  return (
    <Shell dark>
      <AbsoluteFill style={{ scale: String(push) }}>
        <Video
          src={staticFile("ai/scene-01.mp4")}
          muted
          playbackRate={0.58}
          objectFit="cover"
          style={{ width: 1920, height: 1080 }}
        />
      </AbsoluteFill>
      <AbsoluteFill
        style={{
          background:
            "linear-gradient(180deg, rgba(23,17,10,0.30) 0%, rgba(23,17,10,0) 30%, rgba(23,17,10,0) 50%, rgba(23,17,10,0.80) 100%)",
        }}
      />
      <div
        style={{
          position: "absolute",
          left: 0,
          right: 0,
          top: 690,
          display: "flex",
          justifyContent: "center",
          gap: 34,
          fontFamily: F.head,
          fontWeight: 700,
          fontSize: 150,
          letterSpacing: "-0.03em",
          color: C.paper,
          textShadow: "0 6px 40px rgba(0,0,0,0.55)",
        }}
      >
        {words.map((w, i) => {
          const p = interpolate(frame, [t0 + i * 4, t0 + 16 + i * 4], [0, 1], {
            easing: Easing.bezier(0.16, 1, 0.3, 1),
            extrapolateLeft: "clamp",
            extrapolateRight: "clamp",
          });
          return (
            <span
              key={i}
              style={{
                opacity: p,
                translate: `0px ${interpolate(p, [0, 1], [40, 0])}px`,
                color: i === 2 ? C.amber : C.paper,
              }}
            >
              {w}
            </span>
          );
        })}
      </div>
      <Captions scene={1} dark />
    </Shell>
  );
};

/* ---------- Scene 2: intro on the dashboard ---------- */
const S2: React.FC = () => (
  <ProductScene
    n={2}
    eyebrow="MEET CARBON"
    title="Enquiry to delivery, in one place"
    shots={[
      {
        kind: "image",
        src: "screens/01-dashboard.png",
        from: 0,
        cam: [
          { t: -0.2, z: 1.0, x: 960, y: 540 },
          { t: 1.3, z: 1.4, x: 1000, y: 330 },
          { t: 4.4, z: 1.4, x: 960, y: 340 },
          { t: 5.6, z: 1.3, x: 1000, y: 700 },
        ],
        hl: [
          { x: 312, y: 232, w: 1552, h: 153, at: 1.6, until: 4.6, label: "Your shop at a glance" },
          {
            x: 313,
            y: 1012,
            w: 1550,
            h: 60,
            at: wT(2, "final") - 0.2,
            label: "Every job by stage, enquiry to delivery",
            side: "top",
          },
        ],
      },
    ]}
  />
);

/* ---------- Scene 3: live board ---------- */
const S3: React.FC = () => (
  <ProductScene
    n={3}
    eyebrow="4 · PRODUCTION BOARD"
    title="Every job on one live board"
    shots={[
      {
        kind: "video",
        src: "screens/clip-board-drag.mp4",
        from: 0,
        cam: [
          { t: -0.2, z: 1.0, x: 960, y: 540 },
          { t: 6.4, z: 1.1, x: 930, y: 520 },
        ],
      },
      {
        kind: "image",
        src: "screens/02b-board-wide.png",
        from: 6.4,
        cam: [
          { t: 6.4, z: 1.0, x: 960, y: 540 },
          { t: 7.3, z: 1.55, x: 1280, y: 360 },
        ],
        hl: [
          {
            x: 1579,
            y: 175,
            w: 318,
            h: 30,
            at: wT(3, "spot") + 0.3,
            label: "Due today, urgent, overdue",
            side: "bottom",
          },
        ],
      },
    ]}
  />
);

/* ---------- Scene 4: estimator ---------- */
const S4: React.FC = () => (
  <ProductScene
    n={4}
    eyebrow="2 · ESTIMATOR"
    title="Price any job in minutes"
    shots={[
      {
        kind: "video",
        src: "screens/clip-estimator-edit.mp4",
        startFromSec: 1.6,
        from: 0,
        hl: [
          { x: 333, y: 363, w: 261, h: 36, at: 0.3, until: 1.4, label: "Change the quantity" },
          { x: 1485, y: 304, w: 358, h: 112, at: 1.5, label: "Price updates live" },
        ],
      },
      {
        kind: "image",
        src: "screens/03-estimator.png",
        from: wT(4, "carbon") - 0.1,
        cam: [
          { t: 2.7, z: 1.0, x: 960, y: 540 },
          { t: 3.4, z: 1.9, x: 1300, y: 690 },
          { t: 4.6, z: 1.9, x: 1300, y: 690 },
          { t: 5.4, z: 1.8, x: 1400, y: 580 },
        ],
        hl: [
          {
            x: 1164,
            y: 527,
            w: 258,
            h: 325,
            at: wT(4, "lays") + 0.2,
            until: wT(4, "works") + 0.2,
            label: "48-up on the press sheet",
            side: "top",
          },
          {
            x: 1485,
            y: 435,
            w: 358,
            h: 270,
            at: wT(4, "works") + 0.5,
            label: "Paper, plates, printing, finishing",
            side: "bottom",
          },
        ],
      },
      {
        kind: "image",
        src: "screens/11-estimator-design-charge.png",
        from: wT(4, "shows") - 0.2,
        cam: [
          { t: 8.6, z: 1.0, x: 960, y: 540 },
          { t: 9.3, z: 1.8, x: 1400, y: 790 },
        ],
        hl: [
          {
            x: 1465,
            y: 868,
            w: 398,
            h: 190,
            at: wT(4, "shows") + 0.5,
            label: "Price breaks by quantity",
            side: "top",
          },
        ],
      },
    ]}
  />
);

/* ---------- Scene 5: design charge ---------- */
const S5: React.FC = () => (
  <ProductScene
    n={5}
    eyebrow="2 · DESIGN CHARGE"
    title="Bill your design work too"
    shots={[
      {
        kind: "image",
        src: "screens/11b-estimator-design-charge-filled.png",
        from: 0,
        cam: [
          { t: -0.2, z: 1.1, x: 960, y: 540 },
          { t: 2.5, z: 1.7, x: 700, y: 850 },
        ],
        hl: [
          {
            x: 333,
            y: 997,
            w: 261,
            h: 38,
            at: wT(5, "add") + 0.3,
            label: "Design & pre-press charge",
            side: "top",
          },
        ],
      },
      {
        kind: "image",
        src: "screens/19b-quotation-design-charge.png",
        from: wT(5, "quote") - 0.2,
        cam: [
          { t: 5.0, z: 1.0, x: 960, y: 540 },
          { t: 5.6, z: 1.6, x: 1000, y: 800 },
        ],
        hl: [
          {
            x: 1226,
            y: 886,
            w: 208,
            h: 38,
            at: wT(5, "quote") + 0.5,
            label: "Design charge on the quotation",
            side: "top",
          },
        ],
      },
      {
        kind: "image",
        src: "screens/14-design-time.png",
        from: wT(5, "track") - 0.2,
        cam: [
          { t: 6.8, z: 1.0, x: 960, y: 540 },
          { t: 7.4, z: 1.5, x: 1080, y: 400 },
        ],
        hl: [
          {
            x: 473,
            y: 314,
            w: 1231,
            h: 157,
            at: wT(5, "track") + 0.3,
            until: wT(5, "on") - 0.1,
            label: "Start a timer on any job",
            side: "bottom",
          },
          {
            x: 1443,
            y: 414,
            w: 102,
            h: 38,
            at: wT(5, "on") + 0.1,
            label: "Mark time billable",
            side: "bottom",
          },
        ],
      },
    ]}
  />
);

/* ---------- Scene 6: proofing ---------- */
const S6: React.FC = () => (
  <ProductScene
    n={6}
    eyebrow="4 · PROOF SIGN-OFF"
    title="Sign-off before it goes to press"
    shots={[
      {
        kind: "image",
        src: "screens/04-proofing.png",
        from: 0,
        cam: [
          { t: -0.2, z: 1.0, x: 960, y: 540 },
          { t: 1.0, z: 1.35, x: 1300, y: 300 },
        ],
        hl: [
          { x: 1738, y: 101, w: 126, h: 36, at: 0.5, label: "Send a proof", side: "bottom" },
        ],
      },
      {
        kind: "image",
        src: "screens/04b-proof-detail.png",
        from: wT(6, "record") - 0.2,
        cam: [
          { t: 2.1, z: 1.0, x: 960, y: 540 },
          { t: 2.8, z: 1.6, x: 1300, y: 420 },
        ],
        hl: [
          {
            x: 1269,
            y: 204,
            w: 631,
            h: 92,
            at: wT(6, "approval") - 0.2,
            label: "Approval recorded: who, when, how",
            side: "bottom",
          },
        ],
      },
      {
        kind: "image",
        src: "screens/04-proofing.png",
        from: wT(6, "no") - 0.3,
        cam: [
          { t: 6.4, z: 1.0, x: 960, y: 540 },
          { t: 7.1, z: 1.5, x: 1150, y: 540 },
        ],
        hl: [
          {
            x: 1495,
            y: 478,
            w: 215,
            h: 165,
            at: wT(6, "guessing") - 0.1,
            label: "A clear status on every proof",
            side: "top",
          },
        ],
      },
    ]}
  />
);

/* ---------- Scene 7: WhatsApp invoices + reminders ---------- */
const S7: React.FC = () => (
  <ProductScene
    n={7}
    eyebrow="7 · WHATSAPP & REMINDERS"
    title="Invoices and follow-ups on WhatsApp"
    shots={[
      {
        kind: "video",
        src: "screens/clip-invoice-menu.mp4",
        rate: 1.6,
        from: 0,
        cam: [
          { t: -0.2, z: 1.0, x: 960, y: 540 },
          { t: 1.2, z: 1.5, x: 1280, y: 520 },
        ],
        hl: [
          { x: 1655, y: 787, w: 200, h: 36, at: 2.7, label: "Send on WhatsApp", side: "top" },
        ],
      },
      {
        kind: "image",
        src: "screens/12-reminders-settings.png",
        from: wT(7, "then") - 0.1,
        cam: [
          { t: 3.3, z: 1.0, x: 960, y: 540 },
          { t: 4.2, z: 1.5, x: 700, y: 760 },
        ],
        hl: [
          {
            x: 333,
            y: 652,
            w: 722,
            h: 38,
            at: wT(7, "days") - 0.3,
            until: wT(7, "how", 1) - 0.1,
            label: "Days after the due date",
            side: "bottom",
          },
          {
            x: 333,
            y: 768,
            w: 722,
            h: 38,
            at: wT(7, "how", 1),
            until: wT(7, "let") - 0.2,
            label: "Reminder interval",
            side: "bottom",
          },
          {
            x: 333,
            y: 527,
            w: 722,
            h: 54,
            at: wT(7, "let") - 0.1,
            label: "Auto-send",
            side: "bottom",
          },
        ],
      },
      {
        kind: "image",
        src: "screens/06-payment-reminders.png",
        from: wT(7, "overdue") - 0.2,
        cam: [
          { t: 10.2, z: 1.0, x: 960, y: 540 },
          { t: 10.9, z: 1.4, x: 1000, y: 430 },
        ],
        hl: [
          {
            x: 313,
            y: 431,
            w: 1550,
            h: 210,
            at: wT(7, "overdue") + 0.3,
            label: "Overdue invoices and reminders sent",
            side: "bottom",
          },
        ],
      },
    ]}
  />
);

/* ---------- Scene 8: profit and stock ---------- */
const S8: React.FC = () => (
  <ProductScene
    n={8}
    eyebrow="8 · PROFIT & STOCK"
    title="Real cost. Reorder in time."
    shots={[
      {
        kind: "image",
        src: "screens/07-costs.png",
        from: 0,
        cam: [
          { t: -0.2, z: 1.0, x: 960, y: 540 },
          { t: 0.8, z: 1.35, x: 1000, y: 420 },
        ],
        hl: [
          {
            x: 313,
            y: 182,
            w: 1550,
            h: 107,
            at: 1.0,
            until: wT(8, "billed") - 0.1,
            label: "Billed, costs, profit, margin",
            side: "bottom",
          },
          {
            x: 1590,
            y: 431,
            w: 275,
            h: 380,
            at: wT(8, "billed") + 0.1,
            label: "Profit per job",
            side: "bottom",
          },
        ],
      },
      {
        kind: "image",
        src: "screens/08b-inventory-reorder.png",
        from: wT(8, "stock") - 0.2,
        cam: [
          { t: 3.8, z: 1.0, x: 960, y: 540 },
          { t: 4.5, z: 1.4, x: 1000, y: 420 },
        ],
        hl: [
          {
            x: 1089,
            y: 182,
            w: 387,
            h: 107,
            at: wT(8, "stock") + 0.3,
            until: wT(8, "reorder") - 0.6,
            label: "Items to reorder",
            side: "bottom",
          },
          {
            x: 1585,
            y: 440,
            w: 120,
            h: 235,
            at: wT(8, "reorder") - 0.3,
            label: "Low and out-of-stock flags",
            side: "bottom",
          },
        ],
      },
    ]}
  />
);

/* ---------- Scene 9: result (cutaways, then Higgsfield shot) ---------- */
const S9: React.FC = () => {
  const frame = useCurrentFrame();
  const len = sceneOf(9).len;
  const aiAt = 3.5;
  const aiFrom = fr(aiAt);
  const aiFade = interpolate(frame, [aiFrom, aiFrom + 12], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });
  const tc = fr(wT(9, "control")) - 4;
  const words = ["In", "control."];
  return (
    <Shell>
      <FeatureTitle
        eyebrow="EVERYDAY WORK"
        text="Counter jobs and rush orders"
        hideAt={aiAt - 0.1}
      />
      <Stage
        sceneLen={aiFrom + 14}
        shots={[
          {
            kind: "image",
            src: "screens/09-counter-jobs.png",
            from: 0,
            cam: [
              { t: -0.2, z: 1.0, x: 960, y: 540 },
              { t: 0.8, z: 1.3, x: 1000, y: 430 },
            ],
            hl: [
              { x: 313, y: 203, w: 1550, h: 106, at: 0.1, label: "Walk-in counter jobs", side: "bottom" },
            ],
          },
          {
            kind: "image",
            src: "screens/10-rush-orders.png",
            from: wT(9, "rush") - 0.2,
            cam: [
              { t: 1.2, z: 1.0, x: 960, y: 540 },
              { t: 1.9, z: 1.3, x: 1000, y: 340 },
            ],
            hl: [
              { x: 313, y: 182, w: 1550, h: 107, at: wT(9, "rush") + 0.2, label: "Same-day, urgent orders", side: "bottom" },
            ],
          },
        ]}
      />
      <Sequence from={aiFrom} layout="none">
        <AbsoluteFill style={{ opacity: aiFade, background: C.night }}>
          <Video
            src={staticFile("ai/scene-09.mp4")}
            muted
            playbackRate={0.74}
            objectFit="cover"
          style={{ width: 1920, height: 1080 }}
          />
          <AbsoluteFill
            style={{
              background:
                "linear-gradient(180deg, rgba(23,17,10,0.15) 0%, rgba(23,17,10,0) 40%, rgba(23,17,10,0.78) 100%)",
            }}
          />
        </AbsoluteFill>
      </Sequence>
      <div
        style={{
          position: "absolute",
          left: 130,
          width: 900,
          top: 380,
          display: "flex",
          justifyContent: "flex-start",
          gap: 30,
          fontFamily: F.head,
          fontWeight: 700,
          fontSize: 140,
          letterSpacing: "-0.03em",
          color: C.paper,
          textShadow: "0 6px 40px rgba(0,0,0,0.55)",
        }}
      >
        {words.map((w, i) => {
          const p = interpolate(frame, [tc + i * 5, tc + 18 + i * 5], [0, 1], {
            easing: Easing.bezier(0.16, 1, 0.3, 1),
            extrapolateLeft: "clamp",
            extrapolateRight: "clamp",
          });
          return (
            <span
              key={i}
              style={{
                opacity: p,
                translate: `0px ${interpolate(p, [0, 1], [36, 0])}px`,
                color: i === 1 ? C.amber : C.paper,
              }}
            >
              {w}
            </span>
          );
        })}
      </div>
      <Captions scene={9} darkAfter={aiAt} />
      <span style={{ display: "none" }}>{len}</span>
    </Shell>
  );
};

/* ---------- Scene 10: CTA end card ---------- */
const S10: React.FC = () => {
  const frame = useCurrentFrame();
  const rise = (sec: number, dist = 30) => {
    const p = interpolate(frame, [fr(sec) - 6, fr(sec) + 14], [0, 1], {
      easing: Easing.bezier(0.16, 1, 0.3, 1),
      extrapolateLeft: "clamp",
      extrapolateRight: "clamp",
    });
    return { opacity: p, translate: `0px ${interpolate(p, [0, 1], [dist, 0])}px` };
  };
  return (
    <Shell
      dark
      bg={{
        background:
          "radial-gradient(1100px 600px at 50% 38%, rgba(245,160,0,0.20), transparent 70%), #17110a",
      }}
    >
      <div
        style={{
          position: "absolute",
          top: 96,
          left: 0,
          right: 0,
          display: "flex",
          justifyContent: "center",
          alignItems: "center",
          gap: 22,
          ...rise(0.0, 16),
        }}
      >
        <Img src={staticFile("brand/carbon-mark.png")} style={{ width: 84, height: 84 }} />
        <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
          <span
            style={{
              fontFamily: F.head,
              fontWeight: 700,
              fontSize: 54,
              letterSpacing: "0.1em",
              color: C.cream,
              lineHeight: 1,
            }}
          >
            CARBON
          </span>
          <span
            style={{
              fontFamily: F.mono,
              fontWeight: 500,
              fontSize: 17,
              letterSpacing: "0.28em",
              color: "rgba(247,220,166,0.7)",
            }}
          >
            PRINT FLOW ENGINE
          </span>
        </div>
      </div>
      <div
        style={{
          position: "absolute",
          top: 300,
          left: 0,
          right: 0,
          textAlign: "center",
          fontFamily: F.head,
          fontWeight: 700,
          fontSize: 150,
          letterSpacing: "-0.035em",
          color: C.paper,
          ...rise(wT(10, "free") - 0.4),
        }}
      >
        2–3 months <span style={{ color: C.amber }}>free.</span>
      </div>
      <div
        style={{
          position: "absolute",
          top: 520,
          left: 0,
          right: 0,
          textAlign: "center",
          fontFamily: F.head,
          fontWeight: 600,
          fontSize: 58,
          color: C.cream,
          ...rise(wT(10, "pay") - 0.1),
        }}
      >
        Pay only if you love it.
      </div>
      <div
        style={{
          position: "absolute",
          top: 680,
          left: 0,
          right: 0,
          display: "flex",
          justifyContent: "center",
          ...rise(wT(10, "start") - 0.1, 20),
        }}
      >
        <div
          style={{
            padding: "20px 48px",
            borderRadius: 999,
            background: C.amber,
            color: C.ink,
            fontFamily: F.mono,
            fontWeight: 600,
            fontSize: 44,
            letterSpacing: "0.01em",
            boxShadow: "0 20px 60px rgba(245,160,0,0.35)",
          }}
        >
          app.carbonprintflow.com
        </div>
      </div>
      <Captions scene={10} dark />
    </Shell>
  );
};


/* ---------- Flow scenes (11-17) ---------- */
const S11: React.FC = () => (
  <ProductScene
    n={11}
    eyebrow="1 · ENQUIRY"
    title="From a phone call to a price"
    shots={[
      { kind: "image", src: "screens/flow-customers.png", from: 0,
        cam: [{ t: -0.2, z: 1, x: 960, y: 540 }, { t: 2.4, z: 1.25, x: 900, y: 400 }] },
      { kind: "image", src: "screens/03-estimator.png", from: 2.6,
        cam: [{ t: 2.6, z: 1, x: 960, y: 540 }, { t: 3.6, z: 1.5, x: 1500, y: 470 }, { t: 6.2, z: 1.5, x: 1500, y: 470 }, { t: 7.0, z: 1.7, x: 1270, y: 690 }],
        hl: [{ x: 1480, y: 180, w: 380, h: 560, at: 4.0, until: 6.3, label: "Paper, plates, press time, finishing" },
             { x: 1150, y: 540, w: 240, h: 290, at: 6.9, until: 9.4, label: "Layout on the press sheet", side: "top" }] },
      { kind: "video", src: "screens/clip-estimator-edit.mp4", from: 9.6, rate: 0.75,
        cam: [{ t: 9.6, z: 1, x: 960, y: 540 }] },
    ]}
  />
);

const S12: React.FC = () => (
  <ProductScene
    n={12}
    eyebrow="2 · QUOTE"
    title="One click to a quotation"
    shots={[
      { kind: "video", src: "screens/clip-estimate-to-quote.mp4", from: 0, rate: 1.6, startFromSec: 2.0,
        cam: [{ t: 0, z: 1, x: 960, y: 540 }] },
      { kind: "video", src: "screens/clip-quotation-menu.mp4", from: 3.3, rate: 1.3, startFromSec: 3.0,
        cam: [{ t: 3.3, z: 1, x: 960, y: 540 }, { t: 4.4, z: 1.5, x: 1600, y: 560 }] },
    ]}
  />
);

const S13: React.FC = () => (
  <ProductScene
    n={13}
    eyebrow="3 · CONFIRM"
    title="Customer says yes. Carry on."
    shots={[
      { kind: "video", src: "screens/clip-quotation-menu.mp4", from: 0, rate: 0.75, startFromSec: 7.0,
        cam: [{ t: -0.2, z: 1.5, x: 1600, y: 560 }] },
    ]}
  />
);

const S14: React.FC = () => (
  <ProductScene
    n={14}
    eyebrow="4 · JOB TICKET"
    title="Every job gets a ticket"
    shots={[
      { kind: "video", src: "screens/clip-new-job.mp4", from: 0, rate: 2.65,
        cam: [{ t: -0.2, z: 1, x: 960, y: 540 }] },
    ]}
  />
);

const S15: React.FC = () => (
  <ProductScene
    n={15}
    eyebrow="5 · DELIVER"
    title="Schedule it. Track it. Share it."
    shots={[
      { kind: "video", src: "screens/clip-schedule-delivery.mp4", from: 0, rate: 2.8,
        cam: [{ t: -0.2, z: 1, x: 960, y: 540 }] },
      { kind: "image", src: "screens/flow-portal-public.png", from: 10.9,
        cam: [{ t: 10.9, z: 1, x: 960, y: 540 }, { t: 12.0, z: 1.35, x: 960, y: 300 }],
        hl: [{ x: 472, y: 157, w: 976, h: 280, at: 11.8, label: "What your customer sees", side: "bottom" }] },
    ]}
  />
);

const S16: React.FC = () => (
  <ProductScene
    n={16}
    eyebrow="6 · INVOICE"
    title="A clean GST invoice, ready to print"
    shots={[
      { kind: "image", src: "screens/05-invoices.png", from: 0,
        cam: [{ t: -0.2, z: 1, x: 960, y: 540 }, { t: 2.0, z: 1.2, x: 960, y: 380 }] },
      { kind: "image", src: "screens/doc-invoice.png", from: 2.4,
        cam: [{ t: 2.4, z: 1.15, x: 960, y: 330 }, { t: 3.6, z: 1.5, x: 960, y: 250 }, { t: 5.0, z: 1.9, x: 1200, y: 470 }, { t: 8.8, z: 1.9, x: 1200, y: 540 }, { t: 9.8, z: 1.5, x: 960, y: 300 }],
        hl: [{ x: 1040, y: 505, w: 320, h: 150, at: 5.2, until: 9.0, label: "CGST + SGST worked out", side: "top" },
             { x: 565, y: 402, w: 790, h: 92, at: 9.2, label: "HSN code and GST rate on each line", side: "bottom" }] },
    ]}
  />
);

const S17: React.FC = () => (
  <ProductScene
    n={17}
    eyebrow="7 · GET PAID"
    title="Record it against the invoice"
    shots={[
      { kind: "video", src: "screens/clip-record-payment.mp4", from: 0, rate: 1.7,
        cam: [{ t: -0.2, z: 1, x: 960, y: 540 }] },
    ]}
  />
);

/** Order matters: later scenes paint over earlier ones during the overlap. */
const SCENE_COMPONENTS: Record<number, React.FC> = { 1: S1, 2: S2, 3: S3, 4: S4, 5: S5, 6: S6, 7: S7, 8: S8, 9: S9, 10: S10, 11: S11, 12: S12, 13: S13, 14: S14, 15: S15, 16: S16, 17: S17 };

export const Scenes: React.FC = () => (
  <>
    <Sequence from={0} durationInFrames={INTRO} name="Intro">
      <Intro />
    </Sequence>
    {SCENES.map((s, i) => {
      const Comp = SCENE_COMPONENTS[s.n];
      return (
        <Sequence key={s.n} from={s.start} durationInFrames={s.len} name={`Scene ${s.n}`}>
          <Comp />
        </Sequence>
      );
    })}
  </>
);

export const _unused = [FPS, LEAD];
