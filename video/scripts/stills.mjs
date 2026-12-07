// Render a set of preview stills: node scripts/stills.mjs 30 280 ...
import { bundle } from "@remotion/bundler";
import { renderStill, selectComposition } from "@remotion/renderer";
import path from "node:path";
import fs from "node:fs";

const root = path.resolve(import.meta.dirname, "..");
const out = path.join(root, ".work", "stills");
fs.mkdirSync(out, { recursive: true });
const frames = process.argv.slice(2).map(Number);
const serveUrl = await bundle({ entryPoint: path.join(root, "src/index.ts") });
const comp = await selectComposition({ serveUrl, id: "Carbon-Explainer-16x9" });
for (const f of frames) {
  await renderStill({
    composition: comp,
    serveUrl,
    frame: f,
    output: path.join(out, `f${String(f).padStart(4, "0")}.png`),
    scale: 0.5,
  });
  console.log("frame", f);
}
