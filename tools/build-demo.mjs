#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

export const repositoryRoot = path.resolve(fileURLToPath(new URL("../", import.meta.url)));
export const DEFAULT_OUTPUT_DIR = path.join(repositoryRoot, "video", "jobs", "demo-before-after");
export const PUBLISHED_ASSETS_DIR = path.join(repositoryRoot, "docs", "assets");

const WIDTH = 960;
const HEIGHT = 540;
const FPS = 24;
const TOTAL_DURATION_SECONDS = 20;
const POSTER_TIMESTAMP_SECONDS = 12.95;

export const MAX_GIF_BYTES = Math.floor(1.5 * 1024 * 1024);
export const MAX_POSTER_BYTES = 250 * 1024;

const FONT_CANDIDATES = Object.freeze({
  regular: [
    "/System/Library/Fonts/Supplemental/Arial.ttf",
    "/System/Library/Fonts/Helvetica.ttc",
    "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
    "/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf",
    "/usr/share/fonts/truetype/freefont/FreeSans.ttf",
  ],
  bold: [
    "/System/Library/Fonts/Supplemental/Arial Bold.ttf",
    "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
    "/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf",
    "/usr/share/fonts/truetype/freefont/FreeSansBold.ttf",
  ],
  mono: [
    "/System/Library/Fonts/Menlo.ttc",
    "/System/Library/Fonts/Supplemental/Courier New.ttf",
    "/usr/share/fonts/truetype/dejavu/DejaVuSansMono.ttf",
    "/usr/share/fonts/truetype/liberation/LiberationMono-Regular.ttf",
    "/usr/share/fonts/truetype/freefont/FreeMono.ttf",
  ],
});

function firstExistingPath(candidates) {
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate;
  }
  return null;
}

export function detectFonts() {
  const regular = firstExistingPath(FONT_CANDIDATES.regular);
  const bold = firstExistingPath(FONT_CANDIDATES.bold) ?? regular;
  const mono = firstExistingPath(FONT_CANDIDATES.mono) ?? regular;
  return { regular, bold, mono };
}

function assertAscii(value, label) {
  if (!/^[\x20-\x7E]*$/.test(value)) {
    throw new Error(`${label} must contain only printable ASCII characters: ${value}`);
  }
}

function quoteFilterValue(value) {
  // Single-quoted FFmpeg lavfi tokens treat colons, commas, brackets, and spaces literally.
  return `'${String(value).replaceAll("'", "'\\''")}'`;
}

function escapeDrawtext(text) {
  assertAscii(text, "drawtext string");
  return quoteFilterValue(text.replaceAll("\\", "\\\\").replaceAll(":", "\\:"));
}

function drawbox({ x, y, w, h, color, t = "fill", enable }) {
  const parts = [
    `drawbox=x=${x}`,
    `y=${y}`,
    `w=${w}`,
    `h=${h}`,
    `color=${color}`,
    `t=${t}`,
  ];
  if (enable) parts.push(`enable=${quoteFilterValue(enable)}`);
  return parts.join(":");
}

function borderedBox({ x, y, w, h, fill, border, borderWidth = 1, enable }) {
  return [
    drawbox({ x, y, w, h, color: fill, t: "fill", enable }),
    drawbox({ x, y, w, h, color: border, t: borderWidth, enable }),
  ];
}

function drawtext({ text, font, size, color, x, y, enable }) {
  const parts = ["drawtext=expansion=none"];
  if (font) parts.push(`fontfile=${quoteFilterValue(font)}`);
  parts.push(
    `text=${escapeDrawtext(text)}`,
    `fontsize=${size}`,
    `fontcolor=${color}`,
    `x=${x}`,
    `y=${y}`,
  );
  if (enable) parts.push(`enable=${quoteFilterValue(enable)}`);
  return parts.join(":");
}

function centeredX(boxX, boxW) {
  return `${boxX}+(${boxW}-text_w)/2`;
}

function buildScene1(fonts) {
  const filters = [
    // Header bar
    drawbox({ x: 0, y: 0, w: WIDTH, h: 64, color: "0x161b22" }),
    drawbox({ x: 0, y: 63, w: WIDTH, h: 1, color: "0x30363d" }),
    ...borderedBox({ x: 40, y: 16, w: 94, h: 32, fill: "0x3d1a1d", border: "0xf85149" }),
    drawtext({ text: "BEFORE", font: fonts.bold, size: 15, color: "0xff7b72", x: centeredX(40, 94), y: 25 }),
    drawtext({
      text: "RAW FOOTAGE | 40.0s | Dead air & pauses",
      font: fonts.bold, size: 20, color: "0xf0f6fc", x: 150, y: 22,
    }),
    ...borderedBox({ x: 786, y: 18, w: 134, h: 28, fill: "0x21262d", border: "0x30363d" }),
    drawtext({ text: "00:00 / 00:40", font: fonts.mono, size: 13, color: "0x8b949e", x: centeredX(786, 134), y: 26 }),

    // Main raw recording viewport card
    ...borderedBox({ x: 40, y: 82, w: 880, h: 250, fill: "0x161b22", border: "0x30363d" }),
    ...borderedBox({ x: 56, y: 98, w: 848, h: 218, fill: "0x0d1117", border: "0x21262d" }),
    drawbox({ x: 56, y: 98, w: 848, h: 30, color: "0x161b22" }),
    drawbox({ x: 70, y: 109, w: 8, h: 8, color: "0xf85149" }),
    drawbox({ x: 84, y: 109, w: 8, h: 8, color: "0xd29922" }),
    drawbox({ x: 98, y: 109, w: 8, h: 8, color: "0x3fb950" }),
    drawtext({
      text: "raw-screen-recording.mov  |  1920x1080  |  Unedited take (40.0s)",
      font: fonts.mono, size: 12, color: "0x8b949e", x: 122, y: 107,
    }),

    // Audio waveform baseline & bars showing dead air vs speech vs filler
    drawbox({ x: 78, y: 222, w: 804, h: 1, color: "0x30363d" }),
  ];

  // Synthetic audio-energy bars mapped across 40s raw footage
  const bars = [
    // 0-9s dead air (low amber)
    8, 6, 10, 6, 8, 6, 8, 6, 10, 6, 8,
    // 9-16s clip 1 speech (strong blue)
    44, 68, 56, 74, 62, 50, 72, 60, 46,
    // 16-28s filler & pauses (low/erratic red)
    12, 8, 22, 8, 6, 18, 8, 10, 20, 6, 8, 16, 8, 6, 10,
    // 28-33s clip 2 speech (strong blue)
    52, 70, 64, 58, 72, 48,
    // 33-40s trailing dead air (low amber)
    8, 6, 8, 6, 10, 6, 8, 6, 8,
  ];
  for (let i = 0; i < bars.length; i++) {
    const h = bars[i];
    const x = 82 + i * 16;
    const y = Math.round(222 - h / 2);
    let color = "0xd29922";
    if (i >= 11 && i <= 19) color = "0x58a6ff";
    else if (i >= 20 && i <= 34) color = "0xf85149";
    else if (i >= 35 && i <= 40) color = "0x58a6ff";
    filters.push(drawbox({ x, y, w: 10, h, color }));
  }

  // Dynamic status banners synced to moving playhead position
  filters.push(
    ...borderedBox({
      x: 200, y: 266, w: 560, h: 34, fill: "0x2b1d14", border: "0xd29922",
      enable: "between(t,0,1.12)",
    }),
    drawtext({
      text: "DEAD AIR  00:00 - 00:09  |  9.0s silence before speaking",
      font: fonts.bold, size: 14, color: "0xe3b341", x: centeredX(200, 560), y: 276,
      enable: "between(t,0,1.12)",
    }),

    ...borderedBox({
      x: 200, y: 266, w: 560, h: 34, fill: "0x13263d", border: "0x58a6ff",
      enable: "between(t,1.12,2.0)",
    }),
    drawtext({
      text: "KEEP #1   00:09 - 00:16  |  7.0s core walkthrough moment",
      font: fonts.bold, size: 14, color: "0x79c0ff", x: centeredX(200, 560), y: 276,
      enable: "between(t,1.12,2.0)",
    }),

    ...borderedBox({
      x: 200, y: 266, w: 560, h: 34, fill: "0x36171a", border: "0xf85149",
      enable: "between(t,2.0,3.5)",
    }),
    drawtext({
      text: "FILLER & RETRIES  00:16 - 00:28  |  12.0s pauses & ums",
      font: fonts.bold, size: 14, color: "0xff7b72", x: centeredX(200, 560), y: 276,
      enable: "between(t,2.0,3.5)",
    }),

    ...borderedBox({
      x: 200, y: 266, w: 560, h: 34, fill: "0x13263d", border: "0x58a6ff",
      enable: "between(t,3.5,4.12)",
    }),
    drawtext({
      text: "KEEP #2   00:28 - 00:33  |  5.0s final demo result",
      font: fonts.bold, size: 14, color: "0x79c0ff", x: centeredX(200, 560), y: 276,
      enable: "between(t,3.5,4.12)",
    }),

    ...borderedBox({
      x: 200, y: 266, w: 560, h: 34, fill: "0x2b1d14", border: "0xd29922",
      enable: "gte(t,4.12)",
    }),
    drawtext({
      text: "DEAD AIR  00:33 - 00:40  |  7.0s trailing silence",
      font: fonts.bold, size: 14, color: "0xe3b341", x: centeredX(200, 560), y: 276,
      enable: "gte(t,4.12)",
    }),

    // Timeline bar panel
    ...borderedBox({ x: 40, y: 348, w: 880, h: 160, fill: "0x161b22", border: "0x30363d" }),
    drawtext({
      text: "RAW TIMELINE (40.0s)",
      font: fonts.bold, size: 13, color: "0x8b949e", x: 60, y: 364,
    }),
    drawbox({ x: 520, y: 365, w: 10, h: 10, color: "0xd29922" }),
    drawtext({ text: "Dead air", font: fonts.regular, size: 12, color: "0x8b949e", x: 536, y: 364 }),
    drawbox({ x: 604, y: 365, w: 10, h: 10, color: "0xf85149" }),
    drawtext({ text: "Filler/pause", font: fonts.regular, size: 12, color: "0x8b949e", x: 620, y: 364 }),
    drawbox({ x: 708, y: 365, w: 10, h: 10, color: "0x58a6ff" }),
    drawtext({ text: "Keep (12.0s)", font: fonts.regular, size: 12, color: "0x8b949e", x: 724, y: 364 }),

    // Track container (width 840 = 40.0s -> 21px per second)
    ...borderedBox({ x: 60, y: 392, w: 840, h: 56, fill: "0x0d1117", border: "0x30363d" }),
    // 0-9s Dead air (189px)
    drawbox({ x: 60, y: 393, w: 189, h: 54, color: "0x422d12" }),
    drawbox({ x: 60, y: 393, w: 189, h: 4, color: "0xd29922" }),
    drawtext({ text: "DEAD AIR 9s", font: fonts.bold, size: 12, color: "0xe3b341", x: centeredX(60, 189), y: 416 }),
    // 9-16s Keep clip 1 (147px)
    drawbox({ x: 249, y: 393, w: 147, h: 54, color: "0x183454" }),
    drawbox({ x: 249, y: 393, w: 147, h: 4, color: "0x58a6ff" }),
    drawtext({ text: "CLIP 1 (7s)", font: fonts.bold, size: 12, color: "0x79c0ff", x: centeredX(249, 147), y: 416 }),
    // 16-28s Filler & pauses (252px)
    drawbox({ x: 396, y: 393, w: 252, h: 54, color: "0x4a1c20" }),
    drawbox({ x: 396, y: 393, w: 252, h: 4, color: "0xf85149" }),
    drawtext({ text: "FILLER & PAUSES 12s", font: fonts.bold, size: 12, color: "0xff7b72", x: centeredX(396, 252), y: 416 }),
    // 28-33s Keep clip 2 (105px)
    drawbox({ x: 648, y: 393, w: 105, h: 54, color: "0x183454" }),
    drawbox({ x: 648, y: 393, w: 105, h: 4, color: "0x58a6ff" }),
    drawtext({ text: "CLIP 2 (5s)", font: fonts.bold, size: 12, color: "0x79c0ff", x: centeredX(648, 105), y: 416 }),
    // 33-40s Trailing dead air (147px)
    drawbox({ x: 753, y: 393, w: 147, h: 54, color: "0x422d12" }),
    drawbox({ x: 753, y: 393, w: 147, h: 4, color: "0xd29922" }),
    drawtext({ text: "SILENCE 7s", font: fonts.bold, size: 12, color: "0xe3b341", x: centeredX(753, 147), y: 416 }),

    // Time ticks & footer
    drawtext({ text: "00:00", font: fonts.mono, size: 11, color: "0x8b949e", x: 60, y: 456 }),
    drawtext({ text: "00:10", font: fonts.mono, size: 11, color: "0x8b949e", x: 258, y: 456 }),
    drawtext({ text: "00:20", font: fonts.mono, size: 11, color: "0x8b949e", x: 468, y: 456 }),
    drawtext({ text: "00:30", font: fonts.mono, size: 11, color: "0x8b949e", x: 678, y: 456 }),
    drawtext({ text: "00:40", font: fonts.mono, size: 11, color: "0x8b949e", x: 862, y: 456 }),
    drawtext({
      text: "70% wasted runtime (28.0s dead air & filler)  |  No synced subtitles",
      font: fonts.regular, size: 13, color: "0xff7b72", x: 60, y: 480,
    }),
  );

  return [
    `color=c=0x0d1117:s=${WIDTH}x${HEIGHT}:r=${FPS}:d=5,${filters.join(",")}[s1_base]`,
    `color=c=0xf0f6fc:s=3x68:r=${FPS}:d=5[s1_head]`,
    `[s1_base][s1_head]overlay=x='60+837*(t/5)':y=386:shortest=1[s1]`,
  ];
}

function buildScene2(fonts) {
  const filters = [
    // Header bar
    drawbox({ x: 0, y: 0, w: WIDTH, h: 64, color: "0x161b22" }),
    drawbox({ x: 0, y: 63, w: WIDTH, h: 1, color: "0x30363d" }),
    ...borderedBox({ x: 40, y: 16, w: 122, h: 32, fill: "0x251e42", border: "0xa371f7" }),
    drawtext({ text: "WORKFLOW", font: fonts.bold, size: 14, color: "0xd2a8ff", x: centeredX(40, 122), y: 25 }),
    drawtext({
      text: "1-LINE INSTALL + EDIT PROMPT",
      font: fonts.bold, size: 20, color: "0xf0f6fc", x: 178, y: 22,
    }),
    ...borderedBox({ x: 778, y: 18, w: 142, h: 28, fill: "0x21262d", border: "0x30363d" }),
    drawtext({ text: "NO PYTHON VENV", font: fonts.mono, size: 12, color: "0x79c0ff", x: centeredX(778, 142), y: 26 }),

    // Terminal card
    ...borderedBox({ x: 40, y: 82, w: 880, h: 172, fill: "0x161b22", border: "0x30363d" }),
    drawbox({ x: 41, y: 83, w: 878, h: 30, color: "0x21262d" }),
    drawbox({ x: 56, y: 94, w: 8, h: 8, color: "0xf85149" }),
    drawbox({ x: 70, y: 94, w: 8, h: 8, color: "0xd29922" }),
    drawbox({ x: 84, y: 94, w: 8, h: 8, color: "0x3fb950" }),
    drawtext({
      text: "Terminal  |  Install once, invoke in Copilot CLI, Codex, or Claude Code",
      font: fonts.mono, size: 12, color: "0x8b949e", x: 108, y: 92,
    }),

    // Step 1: 1-line install
    drawtext({
      text: "$", font: fonts.mono, size: 15, color: "0x3fb950", x: 60, y: 128,
      enable: "gte(t,0.1)",
    }),
    drawtext({
      text: "copilot plugin install video-editor@my-ai-video-cut  # or codex add / claude",
      font: fonts.mono, size: 14, color: "0xf0f6fc", x: 80, y: 128,
      enable: "gte(t,0.1)",
    }),
    drawtext({
      text: "[ok] Installed video-editor skill (Markdown + FFmpeg + jq)",
      font: fonts.mono, size: 13, color: "0x3fb950", x: 80, y: 156,
      enable: "gte(t,0.6)",
    }),

    // Step 2: Edit prompt
    drawtext({
      text: ">", font: fonts.mono, size: 15, color: "0xa371f7", x: 60, y: 190,
      enable: "gte(t,1.1)",
    }),
    drawtext({
      text: "\"Extract highlights with MLX Whisper + EN/KO subtitles\"",
      font: fonts.mono, size: 16, color: "0x79c0ff", x: 80, y: 189,
      enable: "gte(t,1.1)",
    }),
    drawtext({
      text: "[plan] Computing deterministic timeline -> edit-plan.md (single JSON)",
      font: fonts.mono, size: 13, color: "0xe3b341", x: 80, y: 222,
      enable: "gte(t,1.6)",
    }),

    // Deterministic edit-plan.md card
    ...borderedBox({ x: 40, y: 272, w: 880, h: 236, fill: "0x161b22", border: "0x30363d" }),
    drawbox({ x: 41, y: 273, w: 878, h: 32, color: "0x21262d" }),
    drawtext({
      text: "edit-plan.md  (Single JSON Source of Truth)",
      font: fonts.bold, size: 13, color: "0xf0f6fc", x: 60, y: 282,
    }),
    ...borderedBox({ x: 794, y: 278, w: 112, h: 22, fill: "0x12261e", border: "0x3fb950" }),
    drawtext({ text: "FRAME-EXACT", font: fonts.mono, size: 11, color: "0x3fb950", x: centeredX(794, 112), y: 284 }),

    // Explicit x offsets ensure consistent JSON indentation across FFmpeg versions
    drawtext({
      text: "{", font: fonts.mono, size: 13, color: "0x8b949e", x: 62, y: 318,
      enable: "gte(t,1.8)",
    }),
    drawtext({
      text: "\"fps_num\": 24, \"fps_den\": 1, \"width\": 960, \"height\": 540,",
      font: fonts.mono, size: 13, color: "0xa5d6ff", x: 80, y: 340,
      enable: "gte(t,1.95)",
    }),
    drawtext({
      text: "\"sources\": [{ \"id\": \"raw\", \"media\": \"sources/raw.mov\", \"captions\": \"mlx.srt\" }],",
      font: fonts.mono, size: 13, color: "0xa5d6ff", x: 80, y: 362,
      enable: "gte(t,2.1)",
    }),
    drawtext({
      text: "\"clips\": [",
      font: fonts.mono, size: 13, color: "0x79c0ff", x: 80, y: 384,
      enable: "gte(t,2.25)",
    }),
    drawtext({
      text: "{ \"id\": \"c01\", \"in_ms\":  9000, \"out_ms\": 16000, \"reason\": \"Demo point #1\" },",
      font: fonts.mono, size: 13, color: "0x3fb950", x: 98, y: 406,
      enable: "gte(t,2.4)",
    }),
    drawtext({
      text: "{ \"id\": \"c02\", \"in_ms\": 28000, \"out_ms\": 33000, \"reason\": \"Demo point #2\" }",
      font: fonts.mono, size: 13, color: "0x3fb950", x: 98, y: 428,
      enable: "gte(t,2.55)",
    }),
    drawtext({
      text: "]",
      font: fonts.mono, size: 13, color: "0x79c0ff", x: 80, y: 450,
      enable: "gte(t,2.65)",
    }),
    drawtext({
      text: "}",
      font: fonts.mono, size: 13, color: "0x8b949e", x: 62, y: 472,
      enable: "gte(t,2.65)",
    }),

    // Progress bar rail
    drawbox({ x: 40, y: 502, w: 880, h: 6, color: "0x21262d" }),
  ];

  return [
    `color=c=0x0d1117:s=${WIDTH}x${HEIGHT}:r=${FPS}:d=4,${filters.join(",")}[s2_base]`,
    `color=c=0x3fb950:s=160x6:r=${FPS}:d=4[s2_pulse]`,
    `[s2_base][s2_pulse]overlay=x='40+720*(t/4)':y=502:shortest=1[s2]`,
  ];
}

function buildScene3(fonts) {
  const filters = [
    // Header bar
    drawbox({ x: 0, y: 0, w: WIDTH, h: 64, color: "0x161b22" }),
    drawbox({ x: 0, y: 63, w: WIDTH, h: 1, color: "0x30363d" }),
    ...borderedBox({ x: 40, y: 16, w: 86, h: 32, fill: "0x12261e", border: "0x3fb950" }),
    drawtext({ text: "AFTER", font: fonts.bold, size: 15, color: "0x3fb950", x: centeredX(40, 86), y: 25 }),
    drawtext({
      text: "HARD-CUT HIGHLIGHTS + SYNCED SUBTITLES",
      font: fonts.bold, size: 20, color: "0xf0f6fc", x: 142, y: 22,
    }),
    ...borderedBox({ x: 724, y: 16, w: 196, h: 32, fill: "0x12261e", border: "0x3fb950" }),
    drawtext({
      text: "70% SHORTER | 0 DRIFT",
      font: fonts.bold, size: 13, color: "0x3fb950", x: centeredX(724, 196), y: 26,
    }),

    // Clean output video viewport frame
    ...borderedBox({ x: 40, y: 78, w: 880, h: 306, fill: "0x0f1722", border: "0x3fb950", borderWidth: 2 }),

    // Top-left live frame-exact badge
    ...borderedBox({ x: 58, y: 94, w: 424, h: 30, fill: "0x0d1117@0.9", border: "0x3fb950" }),
    drawtext({
      text: "12.0s Highlights | 0 Frame Drift | Original Audio",
      font: fonts.bold, size: 14, color: "0x3fb950", x: centeredX(58, 424), y: 102,
    }),

    // Top-right live clip badge
    ...borderedBox({ x: 724, y: 94, w: 178, h: 30, fill: "0x0d1117@0.9", border: "0x30363d" }),
    drawtext({
      text: "CLIP c01 | 00:00-00:07",
      font: fonts.mono, size: 12, color: "0x79c0ff", x: centeredX(724, 178), y: 103,
      enable: "lt(t,4.67)",
    }),
    drawtext({
      text: "CLIP c02 | 00:07-00:12",
      font: fonts.mono, size: 12, color: "0x79c0ff", x: centeredX(724, 178), y: 103,
      enable: "gte(t,4.67)",
    }),

    // Left output summary card inside viewport
    ...borderedBox({ x: 58, y: 138, w: 506, h: 158, fill: "0x161b22", border: "0x30363d" }),
    drawtext({
      text: "RENDERED DELIVERABLES",
      font: fonts.bold, size: 12, color: "0x8b949e", x: 76, y: 154,
    }),
    drawtext({
      text: "exports/final.mp4      12.0s | 288 frames | H.264",
      font: fonts.mono, size: 13, color: "0xf0f6fc", x: 76, y: 180,
    }),
    drawtext({
      text: "captions/final.en.srt  Retimed to 00:00 - 00:12",
      font: fonts.mono, size: 13, color: "0x79c0ff", x: 76, y: 206,
    }),
    drawtext({
      text: "captions/final.ko.srt  Localized + frame-aligned",
      font: fonts.mono, size: 13, color: "0x79c0ff", x: 76, y: 232,
    }),
    drawtext({
      text: "audio track            Original 48kHz AAC (hard cut)",
      font: fonts.mono, size: 13, color: "0x3fb950", x: 76, y: 258,
    }),

    // Right before-vs-after visual bar chart card inside viewport
    ...borderedBox({ x: 582, y: 138, w: 320, h: 158, fill: "0x161b22", border: "0x30363d" }),
    drawtext({
      text: "BEFORE vs AFTER",
      font: fonts.bold, size: 12, color: "0x8b949e", x: 600, y: 154,
    }),
    drawtext({ text: "RAW", font: fonts.mono, size: 12, color: "0xff7b72", x: 600, y: 184 }),
    drawbox({ x: 650, y: 182, w: 180, h: 16, color: "0x6e2226" }),
    drawbox({ x: 650, y: 182, w: 180, h: 3, color: "0xf85149" }),
    drawtext({ text: "40.0s", font: fonts.mono, size: 12, color: "0xff7b72", x: 840, y: 184 }),

    drawtext({ text: "CUT", font: fonts.mono, size: 12, color: "0x3fb950", x: 600, y: 216 }),
    drawbox({ x: 650, y: 214, w: 54, h: 16, color: "0x143d2b" }),
    drawbox({ x: 650, y: 214, w: 54, h: 3, color: "0x3fb950" }),
    drawtext({ text: "12.0s (-70%)", font: fonts.mono, size: 12, color: "0x3fb950", x: 714, y: 216 }),

    drawbox({ x: 600, y: 246, w: 284, h: 1, color: "0x30363d" }),
    drawtext({
      text: "SRT Tracks: EN + KO   |   Drift: 0 frames",
      font: fonts.bold, size: 12, color: "0xa5d6ff", x: 600, y: 262,
    }),

    // Crisp burned subtitle bar at bottom of output frame
    ...borderedBox({ x: 58, y: 310, w: 844, h: 58, fill: "0x000000@0.86", border: "0x30363d" }),
    drawtext({
      text: "EN + KO SRT Tracks | Frame-Exact Timeline",
      font: fonts.bold, size: 16, color: "0xf0f6fc", x: "(w-text_w)/2", y: 318,
    }),
    drawtext({
      text: "[EN] \"Single JSON edit plan keeps video & captions locked.\"  |  [KO Track Synced]",
      font: fonts.regular, size: 13, color: "0xa5d6ff", x: "(w-text_w)/2", y: 344,
      enable: "lt(t,4.67)",
    }),
    drawtext({
      text: "[EN] \"Hard cuts preserve original audio with zero drift.\"  |  [KO Track Synced]",
      font: fonts.regular, size: 13, color: "0xa5d6ff", x: "(w-text_w)/2", y: 344,
      enable: "gte(t,4.67)",
    }),

    // Trimmed output timeline panel
    ...borderedBox({ x: 40, y: 398, w: 880, h: 112, fill: "0x161b22", border: "0x30363d" }),
    drawtext({
      text: "OUTPUT TIMELINE (12.0s | 288 FRAMES @ 24FPS)",
      font: fonts.bold, size: 12, color: "0x3fb950", x: 60, y: 412,
    }),
    drawtext({
      text: "Hard Cut  |  Original Audio  |  EN + KO SRT",
      font: fonts.regular, size: 12, color: "0x8b949e", x: 644, y: 412,
    }),

    // Video clips track (840px total: c01 = 7/12 = 490px, c02 = 5/12 = 350px)
    ...borderedBox({ x: 60, y: 434, w: 488, h: 30, fill: "0x143d2b", border: "0x3fb950" }),
    drawtext({
      text: "c01  00:00 - 00:07  (Key demo point #1)",
      font: fonts.bold, size: 12, color: "0x3fb950", x: 74, y: 443,
    }),
    ...borderedBox({ x: 552, y: 434, w: 348, h: 30, fill: "0x163a4a", border: "0x58a6ff" }),
    drawtext({
      text: "c02  00:07 - 00:12  (Key demo point #2)",
      font: fonts.bold, size: 12, color: "0x79c0ff", x: 566, y: 443,
    }),

    // Synced subtitle track directly underneath
    ...borderedBox({ x: 60, y: 470, w: 840, h: 24, fill: "0x1b2434", border: "0x58a6ff" }),
    drawtext({
      text: "SUBTITLES:  captions/final.en.srt  +  captions/final.ko.srt   (Retimed from single JSON timeline)",
      font: fonts.mono, size: 11, color: "0xa5d6ff", x: 74, y: 477,
    }),
  ];

  return [
    `color=c=0x0d1117:s=${WIDTH}x${HEIGHT}:r=${FPS}:d=8,${filters.join(",")}[s3_base]`,
    `color=c=0xf0f6fc:s=3x68:r=${FPS}:d=8[s3_head]`,
    `[s3_base][s3_head]overlay=x='60+837*(t/8)':y=430:shortest=1[s3]`,
  ];
}

function buildScene4(fonts) {
  const filters = [
    // Subtle top accent bar
    drawbox({ x: 380, y: 62, w: 200, h: 4, color: "0x3fb950" }),
    drawtext({
      text: "PORTABLE ACROSS 3 AGENTS",
      font: fonts.bold, size: 16, color: "0x3fb950", x: "(w-text_w)/2", y: 86,
    }),
    drawtext({
      text: "my-ai-video-cut",
      font: fonts.bold, size: 42, color: "0xf0f6fc", x: "(w-text_w)/2", y: 120,
    }),
    drawtext({
      text: "Copilot CLI | Codex | Claude Code",
      font: fonts.bold, size: 22, color: "0x79c0ff", x: "(w-text_w)/2", y: 180,
    }),

    // 3 Agent cards
    ...borderedBox({ x: 60, y: 236, w: 260, h: 116, fill: "0x161b22", border: "0x58a6ff" }),
    drawbox({ x: 60, y: 236, w: 260, h: 4, color: "0x58a6ff" }),
    drawtext({ text: "Copilot CLI", font: fonts.bold, size: 18, color: "0xf0f6fc", x: 84, y: 260 }),
    drawtext({ text: "copilot plugin install", font: fonts.mono, size: 12, color: "0x79c0ff", x: 84, y: 292 }),
    drawtext({ text: "Shared SKILL.md entry", font: fonts.regular, size: 13, color: "0x8b949e", x: 84, y: 318 }),

    ...borderedBox({ x: 350, y: 236, w: 260, h: 116, fill: "0x161b22", border: "0x3fb950" }),
    drawbox({ x: 350, y: 236, w: 260, h: 4, color: "0x3fb950" }),
    drawtext({ text: "Codex", font: fonts.bold, size: 18, color: "0xf0f6fc", x: 374, y: 260 }),
    drawtext({ text: "codex plugin add", font: fonts.mono, size: 12, color: "0x3fb950", x: 374, y: 292 }),
    drawtext({ text: "Shared SKILL.md entry", font: fonts.regular, size: 13, color: "0x8b949e", x: 374, y: 318 }),

    ...borderedBox({ x: 640, y: 236, w: 260, h: 116, fill: "0x161b22", border: "0xa371f7" }),
    drawbox({ x: 640, y: 236, w: 260, h: 4, color: "0xa371f7" }),
    drawtext({ text: "Claude Code", font: fonts.bold, size: 18, color: "0xf0f6fc", x: 664, y: 260 }),
    drawtext({ text: "claude plugin install", font: fonts.mono, size: 12, color: "0xd2a8ff", x: 664, y: 292 }),
    drawtext({ text: "Shared SKILL.md entry", font: fonts.regular, size: 13, color: "0x8b949e", x: 664, y: 318 }),

    // Stack & license banner
    ...borderedBox({ x: 60, y: 384, w: 840, h: 52, fill: "0x161b22", border: "0x30363d" }),
    drawtext({
      text: "FFmpeg + jq + Apple Silicon MLX Whisper | 100% Local | MIT",
      font: fonts.bold, size: 16, color: "0xf0f6fc", x: "(w-text_w)/2", y: 402,
    }),

    drawtext({
      text: "Markdown-first workflow  |  Frame-exact hard cuts  |  EN + KO SRT tracks",
      font: fonts.regular, size: 14, color: "0x8b949e", x: "(w-text_w)/2", y: 462,
    }),
  ];

  return [
    `color=c=0x0d1117:s=${WIDTH}x${HEIGHT}:r=${FPS}:d=3,${filters.join(",")}[s4]`,
  ];
}

function buildFilterGraph(fonts) {
  return [
    ...buildScene1(fonts),
    ...buildScene2(fonts),
    ...buildScene3(fonts),
    ...buildScene4(fonts),
    "[s1][s2][s3][s4]concat=n=4:v=1:a=0,format=yuv420p[vout]",
    `anullsrc=channel_layout=stereo:sample_rate=48000,atrim=0:${TOTAL_DURATION_SECONDS},asetpts=PTS-STARTPTS[aout]`,
  ].join(";\n");
}

function runCommand(program, args) {
  const result = spawnSync(program, args, {
    encoding: "utf8",
    maxBuffer: 16 * 1024 * 1024,
    timeout: 120000,
  });
  if (result.error) {
    throw new Error(`Failed to run ${program}: ${result.error.message}`);
  }
  if (result.status !== 0) {
    throw new Error(`${program} exited with code ${result.status}:\n${result.stderr || result.stdout}`);
  }
  return result;
}

function probeVideo(mp4Path) {
  const result = runCommand("ffprobe", [
    "-v", "error",
    "-show_entries", "format=duration:stream=codec_type,codec_name,width,height,r_frame_rate,pix_fmt",
    "-of", "json",
    mp4Path,
  ]);
  const parsed = JSON.parse(result.stdout);
  const videoStream = parsed.streams?.find((stream) => stream.codec_type === "video");
  const audioStream = parsed.streams?.find((stream) => stream.codec_type === "audio");
  if (!videoStream || !audioStream) {
    throw new Error(`Expected both video and audio streams in ${mp4Path}`);
  }
  return {
    durationSeconds: Number(parsed.format?.duration ?? 0),
    width: Number(videoStream.width),
    height: Number(videoStream.height),
    videoCodec: videoStream.codec_name,
    audioCodec: audioStream.codec_name,
    pixFmt: videoStream.pix_fmt,
  };
}

export function buildDemo({
  outputDirectory = DEFAULT_OUTPUT_DIR,
  publishAssets = false,
} = {}) {
  const outputDir = path.resolve(outputDirectory);
  mkdirSync(outputDir, { recursive: true });

  const fonts = detectFonts();
  const mp4Path = path.join(outputDir, "demo-before-after.mp4");
  const gifPath = path.join(outputDir, "demo-before-after.gif");
  const posterPath = path.join(outputDir, "demo-poster.png");

  const filterGraph = buildFilterGraph(fonts);

  runCommand("ffmpeg", [
    "-hide_banner", "-loglevel", "error", "-y", "-nostdin",
    "-filter_complex", filterGraph,
    "-map", "[vout]",
    "-map", "[aout]",
    "-c:v", "libx264",
    "-preset", "medium",
    "-crf", "20",
    "-pix_fmt", "yuv420p",
    "-r", String(FPS),
    "-c:a", "aac",
    "-b:a", "64k",
    "-movflags", "+faststart",
    mp4Path,
  ]);

  runCommand("ffmpeg", [
    "-hide_banner", "-loglevel", "error", "-y", "-nostdin",
    "-i", mp4Path,
    "-vf", "fps=8,scale=640:-1:flags=lanczos,split[s0][s1];[s0]palettegen=max_colors=128:stats_mode=diff[p];[s1][p]paletteuse=dither=bayer:bayer_scale=3:diff_mode=rectangle",
    gifPath,
  ]);

  runCommand("ffmpeg", [
    "-hide_banner", "-loglevel", "error", "-y", "-nostdin",
    "-ss", String(POSTER_TIMESTAMP_SECONDS),
    "-i", mp4Path,
    "-vf", "split[s0][s1];[s0]palettegen=max_colors=256[p];[s1][p]paletteuse=dither=none",
    "-frames:v", "1",
    "-compression_level", "9",
    posterPath,
  ]);

  const probe = probeVideo(mp4Path);
  const mp4Bytes = statSync(mp4Path).size;
  const gifBytes = statSync(gifPath).size;
  const posterBytes = statSync(posterPath).size;

  if (gifBytes > MAX_GIF_BYTES) {
    throw new Error(
      `Generated GIF exceeds ${MAX_GIF_BYTES} bytes cap: ${gifBytes} bytes (${gifPath})`,
    );
  }
  if (posterBytes > MAX_POSTER_BYTES) {
    throw new Error(
      `Generated poster PNG exceeds ${MAX_POSTER_BYTES} bytes cap: ${posterBytes} bytes (${posterPath})`,
    );
  }

  let published = null;
  if (publishAssets) {
    mkdirSync(PUBLISHED_ASSETS_DIR, { recursive: true });
    const publishedGif = path.join(PUBLISHED_ASSETS_DIR, "demo-before-after.gif");
    const publishedPoster = path.join(PUBLISHED_ASSETS_DIR, "demo-poster.png");
    copyFileSync(gifPath, publishedGif);
    copyFileSync(posterPath, publishedPoster);
    published = { gif: publishedGif, poster: publishedPoster };
  }

  return {
    outputDirectory: outputDir,
    fonts,
    mp4: {
      path: mp4Path,
      durationSeconds: Number(probe.durationSeconds.toFixed(3)),
      width: probe.width,
      height: probe.height,
      fps: FPS,
      videoCodec: probe.videoCodec,
      audioCodec: probe.audioCodec,
      pixFmt: probe.pixFmt,
      bytes: mp4Bytes,
    },
    gif: {
      path: gifPath,
      bytes: gifBytes,
    },
    poster: {
      path: posterPath,
      bytes: posterBytes,
    },
    publishedAssets: published,
  };
}

function printUsage() {
  console.log([
    "Usage: node tools/build-demo.mjs [--output <dir>] [--publish-assets] [-h|--help]",
    "",
    "Options:",
    `  --output <dir>     Output directory (default: ${DEFAULT_OUTPUT_DIR})`,
    "  --publish-assets   Copy demo-before-after.gif and demo-poster.png into docs/assets/",
    "  -h, --help         Show this help message",
  ].join("\n"));
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  try {
    const { values } = parseArgs({
      options: {
        output: { type: "string" },
        "publish-assets": { type: "boolean", default: false },
        help: { type: "boolean", short: "h", default: false },
      },
      strict: true,
    });
    if (values.help) {
      printUsage();
    } else {
      const result = buildDemo({
        outputDirectory: values.output || DEFAULT_OUTPUT_DIR,
        publishAssets: values["publish-assets"],
      });
      console.log(JSON.stringify(result, null, 2));
    }
  } catch (error) {
    console.error(`Demo build failed: ${error.message}`);
    process.exitCode = 1;
  }
}
