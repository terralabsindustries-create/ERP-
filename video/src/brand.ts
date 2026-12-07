import { loadFont } from "@remotion/fonts";
import { staticFile } from "remotion";

export const C = {
  paper: "#fbf7f0",
  card: "#ffffff",
  ink: "#1f1609",
  ink2: "#5b4b36",
  brand: "#704a00",
  amber: "#f5a000",
  cream: "#f7dca6",
  night: "#17110a",
  cyan: "#0a87bb",
  magenta: "#c0157a",
  yellow: "#e2a200",
  green: "#13855c",
} as const;

export const F = {
  head: "Sora, sans-serif",
  body: "Inter, sans-serif",
  mono: '"JetBrains Mono", monospace',
} as const;

const faces: Array<[string, string, string]> = [
  ["Sora", "sora-latin-500-normal.woff2", "500"],
  ["Sora", "sora-latin-600-normal.woff2", "600"],
  ["Sora", "sora-latin-700-normal.woff2", "700"],
  ["Inter", "inter-latin-400-normal.woff2", "400"],
  ["Inter", "inter-latin-500-normal.woff2", "500"],
  ["Inter", "inter-latin-600-normal.woff2", "600"],
  ["JetBrains Mono", "jetbrains-mono-latin-500-normal.woff2", "500"],
  ["JetBrains Mono", "jetbrains-mono-latin-600-normal.woff2", "600"],
];

export const loadBrandFonts = () =>
  Promise.all(
    faces.map(([family, file, weight]) =>
      loadFont({ family, url: staticFile(`fonts/${file}`), weight }),
    ),
  );
