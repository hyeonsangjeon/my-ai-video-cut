import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { repositoryRoot, skillRoot } from "../tools/plugin-package.mjs";

const references = path.join(repositoryRoot, skillRoot, "references");
const recipes = new Map();
for (const filename of readdirSync(references).filter((name) => name.endsWith(".md"))) {
  const text = readFileSync(path.join(references, filename), "utf8");
  for (const match of text.matchAll(/<!-- recipe: ([a-z-]+) -->\n```bash\n([\s\S]*?)\n```/g)) {
    assert(!recipes.has(match[1]), `Duplicate recipe ID: ${match[1]}`);
    recipes.set(match[1], match[2]);
  }
}

function workspace(t) {
  const directory = mkdtempSync(path.join(os.tmpdir(), "video-plugin-mlx-whisper-"));
  for (const folder of ["bin", "sources", "clips", "captions", "exports", "logs"]) {
    mkdirSync(path.join(directory, folder), { recursive: true });
  }
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  return directory;
}

function command(directory, program, args, { env = {}, fail = false, expectedStatus } = {}) {
  const result = spawnSync(program, args, {
    cwd: directory,
    env: { ...process.env, ...env },
    encoding: "utf8",
    maxBuffer: 16 * 1024 * 1024,
    timeout: 120000,
  });
  assert(!result.error, `${program}: ${result.error?.message}`);
  if (expectedStatus !== undefined) {
    assert.equal(result.status, expectedStatus, `${program} unexpected status:\n${result.stderr}\n${result.stdout}`);
  } else if (fail) {
    assert.notEqual(result.status, 0, `${program} unexpectedly succeeded`);
  } else {
    assert.equal(result.status, 0, `${program} failed:\n${result.stderr}\n${result.stdout}`);
  }
  return result;
}

function recipe(directory, name, options = {}) {
  assert(recipes.has(name), `Missing documented recipe: ${name}`);
  return command(directory, "bash", ["-euo", "pipefail", "-c", recipes.get(name)], options);
}

function makeVideo(directory, { output, duration = 6, fps = "30", size = "320x180" }) {
  command(directory, "ffmpeg", [
    "-hide_banner", "-loglevel", "error", "-n", "-nostdin",
    "-f", "lavfi", "-i", `testsrc2=size=${size}:rate=${fps}:duration=${duration}`,
    "-f", "lavfi", "-i", `sine=frequency=440:sample_rate=48000:duration=${duration}`,
    "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p",
    "-c:a", "aac", output,
  ]);
}

function readJson(directory, filename) {
  return JSON.parse(readFileSync(path.join(directory, filename), "utf8"));
}

function writeJson(directory, filename, value) {
  writeFileSync(path.join(directory, filename), JSON.stringify(value, null, 2));
}

function installMockMlxWhisper(directory) {
  const scriptPath = path.join(directory, "bin", "mlx_whisper");
  const code = `#!${process.execPath}
const fs = require("node:fs");
const path = require("node:path");

const allowedFlags = new Set([
  "--model",
  "--output-dir",
  "--output-name",
  "--output-format",
  "--task",
  "--word-timestamps",
  "--condition-on-previous-text",
  "--language",
]);

const args = process.argv.slice(2);
const options = {};
const positionals = [];
for (let i = 0; i < args.length; i++) {
  const token = args[i];
  if (token.startsWith("--")) {
    if (!allowedFlags.has(token)) {
      console.error("Unsupported or unverified mlx_whisper flag: " + token);
      process.exit(64);
    }
    if (i + 1 >= args.length) {
      console.error("Missing value for flag: " + token);
      process.exit(64);
    }
    options[token] = args[++i];
  } else {
    positionals.push(token);
  }
}

if (positionals.length !== 1 || !fs.existsSync(positionals[0]) || fs.statSync(positionals[0]).size === 0) {
  console.error("Expected one non-empty audio input file");
  process.exit(2);
}
if (options["--task"] !== "transcribe"
    || options["--word-timestamps"] !== "True"
    || options["--condition-on-previous-text"] !== "False"
    || options["--output-format"] !== "all"
    || !options["--model"]
    || !options["--output-dir"]
    || !options["--output-name"]) {
  console.error("Missing required verified CLI options: " + JSON.stringify(options));
  process.exit(65);
}

if (process.env.MOCK_MLX_LOG) {
  fs.writeFileSync(process.env.MOCK_MLX_LOG, JSON.stringify({ options, audio: positionals[0] }));
}

const fixture = JSON.parse(fs.readFileSync(process.env.MOCK_ASR_FIXTURE, "utf8"));
const outDir = options["--output-dir"];
const outName = options["--output-name"];
fs.mkdirSync(outDir, { recursive: true });
fs.writeFileSync(path.join(outDir, outName + ".json"), JSON.stringify(fixture, null, 2));

function formatSrtTime(seconds) {
  const totalMs = Math.round(seconds * 1000);
  const h = String(Math.floor(totalMs / 3600000)).padStart(2, "0");
  const m = String(Math.floor((totalMs % 3600000) / 60000)).padStart(2, "0");
  const s = String(Math.floor((totalMs % 60000) / 1000)).padStart(2, "0");
  const ms = String(totalMs % 1000).padStart(3, "0");
  return h + ":" + m + ":" + s + "," + ms;
}

const srt = fixture.segments.map((seg, index) =>
  (index + 1) + "\\n" + formatSrtTime(seg.start) + " --> " + formatSrtTime(seg.end) + "\\n" + seg.text.trim()
).join("\\n\\n") + "\\n";
fs.writeFileSync(path.join(outDir, outName + ".srt"), srt);
`;
  writeFileSync(scriptPath, code, { mode: 0o755 });
  chmodSync(scriptPath, 0o755);
  return scriptPath;
}

test("missing mlx_whisper fails explicitly and leaves no fabricated SRT or JSON", (t) => {
  const directory = workspace(t);
  makeVideo(directory, { output: "sources/source-a.mp4", duration: 2 });
  const missingBin = path.join(directory, "missing-bin", "mlx_whisper");
  const result = recipe(directory, "mlx-whisper-transcribe", {
    expectedStatus: 127,
    env: {
      MLX_WHISPER_BIN: missingBin,
      SOURCE_ID: "source-a",
      MEDIA_INPUT: "sources/source-a.mp4",
      MLX_WHISPER_MODEL: "local-models/whisper-large-v3-turbo",
    },
  });
  assert.match(result.stderr, /Missing mlx_whisper executable/);
  assert.equal(existsSync(path.join(directory, "work/asr/source-a.srt")), false);
  assert.equal(existsSync(path.join(directory, "work/asr/source-a.json")), false);
  assert.equal(existsSync(path.join(directory, "work/asr/source-a.asr.wav")), false);
});

test("mock mlx_whisper transcription and cue conversion preserve timestamps, origin offset, and confidence flags", (t) => {
  const directory = workspace(t);
  makeVideo(directory, { output: "sources/source-a.mp4", duration: 6 });
  const mockBin = installMockMlxWhisper(directory);
  const fixturePath = path.join(directory, "fixture-asr.json");
  const logPath = path.join(directory, "mock-mlx-call.json");
  writeJson(directory, "fixture-asr.json", {
    text: "Welcome to the local workflow. [background noise] Unclear mumbled technical phrase. Very uncertain static.",
    language: "en",
    segments: [
      { id: 0, start: 0.25, end: 1.8, text: " Welcome to the local workflow. ", avg_logprob: -0.18, no_speech_prob: 0.04 },
      { id: 1, start: 2.1, end: 3.6, text: "[background noise]", avg_logprob: -0.45, no_speech_prob: 0.82 },
      { id: 2, start: 3.8, end: 5.25, text: "Unclear mumbled technical phrase.", avg_logprob: -1.35, no_speech_prob: 0.12 },
      { id: 3, start: 5.3, end: 5.9, text: "Very uncertain static.", avg_logprob: -1.6, no_speech_prob: 0.91 },
    ],
  });

  recipe(directory, "mlx-whisper-transcribe", {
    env: {
      MLX_WHISPER_BIN: mockBin,
      MOCK_ASR_FIXTURE: fixturePath,
      MOCK_MLX_LOG: logPath,
      SOURCE_ID: "source-a",
      MEDIA_INPUT: "sources/source-a.mp4",
      MLX_WHISPER_MODEL: "local-models/whisper-large-v3-turbo",
      SOURCE_LANGUAGE: "en",
    },
  });

  const invocation = readJson(directory, "mock-mlx-call.json");
  assert.equal(invocation.options["--language"], "en");
  assert.equal(invocation.options["--task"], "transcribe");
  assert.equal(invocation.options["--word-timestamps"], "True");
  assert.equal(invocation.options["--condition-on-previous-text"], "False");

  const wavProbe = JSON.parse(command(directory, "ffprobe", [
    "-v", "error", "-select_streams", "a:0",
    "-show_entries", "stream=codec_name,sample_rate,channels",
    "-of", "json", "work/asr/source-a.asr.wav",
  ]).stdout).streams[0];
  assert.equal(wavProbe.codec_name, "pcm_s16le");
  assert.equal(Number(wavProbe.sample_rate), 16000);
  assert.equal(wavProbe.channels, 1);
  assert(existsSync(path.join(directory, "work/asr/source-a.json")));
  assert(existsSync(path.join(directory, "work/asr/source-a.srt")));

  recipe(directory, "mlx-whisper-to-cues", {
    env: {
      SOURCE_ID: "source-a",
      ASR_JSON: "work/asr/source-a.json",
      CUES_FILE: "captions/source-a.cues.json",
    },
  });

  const cues = readJson(directory, "captions/source-a.cues.json");
  assert.equal(cues.length, 4);
  assert.deepEqual(cues.map((cue) => [cue.id, cue.source_id, cue.start_ms, cue.end_ms]), [
    ["source-a:1", "source-a", 250, 1800],
    ["source-a:2", "source-a", 2100, 3600],
    ["source-a:3", "source-a", 3800, 5250],
    ["source-a:4", "source-a", 5300, 5900],
  ]);
  assert.equal(cues[0].text, "Welcome to the local workflow.");
  assert.deepEqual(cues[0].confidence_flags, []);
  assert.deepEqual(cues[1].confidence_flags, ["high_no_speech_prob"]);
  assert.deepEqual(cues[2].confidence_flags, ["low_avg_logprob"]);
  assert.deepEqual(cues[3].confidence_flags, ["high_no_speech_prob", "low_avg_logprob"]);
  assert.equal(cues[2].avg_logprob, -1.35);
  assert.equal(cues[1].no_speech_prob, 0.82);

  recipe(directory, "mlx-whisper-to-cues", {
    env: {
      SOURCE_ID: "source-a",
      ASR_JSON: "work/asr/source-a.json",
      CUES_FILE: "captions/source-a-offset.cues.json",
      SOURCE_ORIGIN_MS: "10000",
    },
  });
  const shifted = readJson(directory, "captions/source-a-offset.cues.json");
  assert.deepEqual(shifted.map((cue) => [cue.start_ms, cue.end_ms]), [
    [10250, 11800],
    [12100, 13600],
    [13800, 15250],
    [15300, 15900],
  ]);

  const invalidCases = [
    { name: "negative-start", data: { segments: [{ start: -0.5, end: 1.0, text: "Negative start" }] } },
    { name: "reversed-times", data: { segments: [{ start: 2.0, end: 1.5, text: "Backwards" }] } },
    { name: "blank-text", data: { segments: [{ start: 0.5, end: 1.5, text: "   " }] } },
  ];
  for (const invalid of invalidCases) {
    const badJson = `work/asr/${invalid.name}.json`;
    writeJson(directory, badJson, invalid.data);
    recipe(directory, "mlx-whisper-to-cues", {
      fail: true,
      env: {
        SOURCE_ID: "source-a",
        ASR_JSON: badJson,
        CUES_FILE: `captions/${invalid.name}.cues.json`,
      },
    });
  }
  recipe(directory, "mlx-whisper-to-cues", {
    fail: true,
    env: {
      SOURCE_ID: "source-a",
      ASR_JSON: "work/asr/source-a.json",
      CUES_FILE: "captions/negative-origin.cues.json",
      SOURCE_ORIGIN_MS: "-100",
    },
  });
});

test("highlight candidates merge speech, exclude dead air/noise, clamp padding, boost keywords, and render end-to-end", (t) => {
  const directory = workspace(t);
  makeVideo(directory, { output: "sources/source-a.mp4", duration: 12, fps: "30", size: "320x180" });
  const mockBin = installMockMlxWhisper(directory);
  const fixturePath = path.join(directory, "fixture-e2e.json");
  writeJson(directory, "fixture-e2e.json", {
    language: "en",
    segments: [
      { id: 0, start: 0.1, end: 1.4, text: "Opening overview of our setup.", avg_logprob: -0.15, no_speech_prob: 0.05 },
      { id: 1, start: 1.8, end: 3.1, text: "It runs completely offline on local hardware.", avg_logprob: -0.16, no_speech_prob: 0.04 },
      { id: 2, start: 3.4, end: 5.8, text: "[applause and room noise]", avg_logprob: -0.9, no_speech_prob: 0.88 },
      { id: 3, start: 6.2, end: 6.6, text: "Uh.", avg_logprob: -0.25, no_speech_prob: 0.08 },
      { id: 4, start: 8.5, end: 10.1, text: "Here is the key benchmark demo.", avg_logprob: -0.12, no_speech_prob: 0.03 },
      { id: 5, start: 10.4, end: 11.9, text: "Benchmark latency dropped dramatically.", avg_logprob: -0.14, no_speech_prob: 0.05 },
    ],
  });

  recipe(directory, "mlx-whisper-transcribe", {
    env: {
      MLX_WHISPER_BIN: mockBin,
      MOCK_ASR_FIXTURE: fixturePath,
      SOURCE_ID: "source-a",
      MEDIA_INPUT: "sources/source-a.mp4",
      MLX_WHISPER_MODEL: "local-models/whisper-large-v3-turbo",
    },
  });

  recipe(directory, "mlx-whisper-to-cues", {
    env: {
      SOURCE_ID: "source-a",
      ASR_JSON: "work/asr/source-a.json",
      CUES_FILE: "captions/source-a.cues.json",
    },
  });

  recipe(directory, "mlx-whisper-highlight-candidates", {
    env: {
      SOURCE_ID: "source-a",
      CUES_FILE: "captions/source-a.cues.json",
      CANDIDATES_FILE: "work/asr/source-a.candidates.json",
      SOURCE_DURATION_MS: "12000",
      MAX_GAP_MS: "1000",
      MIN_DURATION_MS: "1500",
      PRE_PAD_MS: "300",
      POST_PAD_MS: "300",
      KEYWORDS_JSON: JSON.stringify(["benchmark"]),
    },
  });

  recipe(directory, "mlx-whisper-highlight-candidates", {
    env: {
      SOURCE_ID: "source-a",
      CUES_FILE: "captions/source-a.cues.json",
      CANDIDATES_FILE: "work/asr/source-a.candidates-no-kw.json",
      SOURCE_DURATION_MS: "12000",
      MAX_GAP_MS: "1000",
      MIN_DURATION_MS: "1500",
      PRE_PAD_MS: "300",
      POST_PAD_MS: "300",
      KEYWORDS_JSON: "[]",
    },
  });

  const proposed = readJson(directory, "work/asr/source-a.candidates.json");
  const baseline = readJson(directory, "work/asr/source-a.candidates-no-kw.json");

  assert.equal(proposed.proposal_status, "review_required");
  assert.equal(proposed.timing_basis, "media");
  assert.equal(proposed.summary.skipped_no_speech_cues, 1);
  assert.equal(proposed.summary.dropped_short_groups, 1);
  assert.equal(proposed.summary.candidate_count, 2);
  assert.equal(proposed.clips.length, 2);

  // Verify merging, dead-air/noise exclusion, and padding clamped cleanly to [0, 12000].
  assert.deepEqual(proposed.clips.map((clip) => [clip.id, clip.source_id, clip.in_ms, clip.out_ms, clip.speed]), [
    ["c01", "source-a", 0, 3400, 1],
    ["c02", "source-a", 8200, 12000, 1],
  ]);
  for (const clip of proposed.clips) {
    assert(clip.in_ms >= 0 && clip.out_ms <= 12000 && clip.out_ms > clip.in_ms);
    assert.equal(typeof clip.reason, "string");
    assert(clip.reason.length > 0);
  }

  // Verify keyword boost ranks c02 first and strictly increases its score over the no-keyword baseline.
  assert.equal(proposed.candidates[0].clip_id, "c02");
  assert.equal(proposed.candidates[0].rank, 1);
  assert.deepEqual(proposed.candidates[0].matched_keywords, ["benchmark"]);
  const c01WithKw = proposed.candidates.find((c) => c.clip_id === "c01");
  const c02Baseline = baseline.candidates.find((c) => c.clip_id === "c02");
  assert(proposed.candidates[0].score > c01WithKw.score);
  assert(proposed.candidates[0].score > c02Baseline.score);

  // Plug proposed clips[] directly into editing.md -> export.md -> subtitles.md end-to-end.
  const editPlan = {
    version: 1,
    fps_num: 30,
    fps_den: 1,
    width: 320,
    height: 180,
    sources: [
      {
        id: "source-a",
        media: "sources/source-a.mp4",
        source_duration_ms: 12000,
        media_origin_ms: 0,
        media_duration_ms: 12000,
        captions: "work/asr/source-a.srt",
      },
    ],
    clips: proposed.clips,
  };
  writeFileSync(
    path.join(directory, "edit-plan.md"),
    `# Reviewed Highlight Plan\n\n\`\`\`json\n${JSON.stringify(editPlan, null, 2)}\n\`\`\`\n`,
  );

  recipe(directory, "extract-plan");
  recipe(directory, "resolve-timeline");
  const timeline = readJson(directory, "timeline.json");
  assert.equal(timeline.total_frames, 216);
  assert.equal(timeline.total_ms, 7200);

  recipe(directory, "render-clips");
  recipe(directory, "assemble");
  recipe(directory, "export-video");
  recipe(directory, "inspect-export", { env: { VIDEO_OUTPUT: "exports/final.mp4" } });

  const exportProbe = readJson(directory, "logs/export-probe.json");
  const videoStream = exportProbe.streams.find((stream) => stream.codec_type === "video");
  assert.equal(Number(videoStream.nb_read_frames), timeline.total_frames);
  assert.equal(videoStream.width, 320);
  assert.equal(videoStream.height, 180);

  // Retime the cues produced by mlx-whisper-to-cues through subtitles.md recipes.
  const combinedCues = command(directory, "jq", ["-s", "add", "captions/source-a.cues.json"]).stdout;
  writeFileSync(path.join(directory, "captions/sources.cues.json"), combinedCues);
  recipe(directory, "retime-cues");
  const retimed = readJson(directory, "captions/timeline.cues.json");
  assert.deepEqual(retimed.map((cue) => [cue.start_ms, cue.end_ms]), [
    [100, 1400],
    [1800, 3100],
    [3700, 5300],
    [5600, 7100],
  ]);
  assert(retimed.every((cue) => !cue.text.includes("applause") && cue.text !== "Uh."));

  recipe(directory, "export-srt", {
    env: {
      FINAL_CUES: "captions/timeline.cues.json",
      SRT_OUTPUT: "captions/final.en.srt",
    },
  });
  const finalSrt = readFileSync(path.join(directory, "captions/final.en.srt"), "utf8");
  assert.match(finalSrt, /00:00:00,100 --> 00:00:01,400\nOpening overview of our setup\./);
  assert.match(finalSrt, /00:00:05,600 --> 00:00:07,100\nBenchmark latency dropped dramatically\./);
});
