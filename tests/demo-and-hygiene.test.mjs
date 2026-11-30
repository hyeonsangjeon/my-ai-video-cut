import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
} from "node:fs";
import path from "node:path";
import test from "node:test";
import { collectPackage, packageFiles, repositoryRoot } from "../tools/plugin-package.mjs";

const FORBIDDEN_MEDIA_EXTENSIONS = new Set([
  ".mp4", ".mov", ".mkv", ".webm", ".avi", ".m4v",
  ".wav", ".mp3", ".m4a", ".flac", ".ogg", ".aac",
]);
const IMAGE_EXTENSIONS = new Set([".png", ".jpg", ".jpeg", ".webp"]);
const MAX_GIF_COMMIT_BYTES = 2 * 1024 * 1024;
const MAX_IMAGE_COMMIT_BYTES = 512 * 1024;
const MAX_REPO_FILE_BYTES = 2 * 1024 * 1024;
const MAX_DEMO_GIF_BYTES = Math.floor(1.5 * 1024 * 1024);
const MAX_DEMO_POSTER_BYTES = 250 * 1024;
const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function listRepositoryFiles() {
  return execFileSync("git", [
    "-c", "core.fsmonitor=false", "ls-files", "--cached", "--others", "--exclude-standard", "-z",
  ], {
    cwd: repositoryRoot,
    encoding: "utf8",
    env: { ...process.env, GIT_OPTIONAL_LOCKS: "0" },
  }).split("\0").filter(Boolean);
}

function assertValidGif(filePath, maxBytes) {
  assert(existsSync(filePath), `Missing GIF file: ${filePath}`);
  const stat = lstatSync(filePath);
  assert(stat.isFile(), `Expected regular file for GIF: ${filePath}`);
  assert(stat.size > 0, `GIF must not be empty: ${filePath}`);
  assert(stat.size <= maxBytes, `GIF exceeds ${maxBytes} bytes (${stat.size} bytes): ${filePath}`);
  const header = readFileSync(filePath).subarray(0, 6).toString("ascii");
  assert(header === "GIF89a" || header === "GIF87a", `Invalid GIF magic header (${header}): ${filePath}`);
}

function assertValidPng(filePath, maxBytes) {
  assert(existsSync(filePath), `Missing PNG file: ${filePath}`);
  const stat = lstatSync(filePath);
  assert(stat.isFile(), `Expected regular file for PNG: ${filePath}`);
  assert(stat.size > 0, `PNG must not be empty: ${filePath}`);
  assert(stat.size <= maxBytes, `PNG exceeds ${maxBytes} bytes (${stat.size} bytes): ${filePath}`);
  const header = readFileSync(filePath).subarray(0, 8);
  assert(header.equals(PNG_MAGIC), `Invalid PNG magic header: ${filePath}`);
}

function runProcess(program, args, options = {}) {
  const result = spawnSync(program, args, {
    cwd: repositoryRoot,
    encoding: "utf8",
    maxBuffer: 16 * 1024 * 1024,
    timeout: 120000,
    ...options,
  });
  assert(!result.error, `${program}: ${result.error?.message}`);
  assert.equal(result.status, 0, `${program} failed:\n${result.stderr}\n${result.stdout}`);
  return result;
}

test("large-binary & media commit guard rejects video/audio files and oversized assets", () => {
  const violations = [];
  for (const relativePath of listRepositoryFiles()) {
    const ext = path.extname(relativePath).toLowerCase();
    if (FORBIDDEN_MEDIA_EXTENSIONS.has(ext)) {
      violations.push(`Forbidden video/audio file: ${relativePath}`);
      continue;
    }
    const fullPath = path.join(repositoryRoot, relativePath);
    if (!existsSync(fullPath)) continue;
    const stat = lstatSync(fullPath);
    if (!stat.isFile()) continue;

    if (ext === ".gif" && stat.size > MAX_GIF_COMMIT_BYTES) {
      violations.push(`GIF exceeds 2 MiB (${stat.size} bytes): ${relativePath}`);
    }
    if (IMAGE_EXTENSIONS.has(ext) && stat.size > MAX_IMAGE_COMMIT_BYTES) {
      violations.push(`Image exceeds 512 KiB (${stat.size} bytes): ${relativePath}`);
    }
    if (stat.size > MAX_REPO_FILE_BYTES) {
      violations.push(`File exceeds 2 MiB (${stat.size} bytes): ${relativePath}`);
    }
  }
  assert.deepEqual(violations, [], `Repository hygiene violations:\n${violations.join("\n")}`);
});

test("committed demo preview assets exist, are unignored, valid, and within size caps", () => {
  const gifRel = "docs/assets/demo-before-after.gif";
  const posterRel = "docs/assets/demo-poster.png";
  assertValidGif(path.join(repositoryRoot, gifRel), MAX_DEMO_GIF_BYTES);
  assertValidPng(path.join(repositoryRoot, posterRel), MAX_DEMO_POSTER_BYTES);

  for (const assetRel of [gifRel, posterRel]) {
    const check = spawnSync("git", ["-c", "core.fsmonitor=false", "check-ignore", assetRel], {
      cwd: repositoryRoot,
      encoding: "utf8",
      env: { ...process.env, GIT_OPTIONAL_LOCKS: "0" },
    });
    assert.equal(check.status, 1, `Published demo asset must not be gitignored: ${assetRel}`);
  }
});

test("reproducible demo builder creates a 20s 960x540 MP4 plus valid GIF and poster PNG", (t) => {
  const scratchParent = path.join(repositoryRoot, "video", "jobs");
  mkdirSync(scratchParent, { recursive: true });
  const outputDir = mkdtempSync(path.join(scratchParent, "demo-builder-test-"));
  t.after(() => rmSync(outputDir, { recursive: true, force: true }));

  const build = runProcess(process.execPath, [
    path.join(repositoryRoot, "tools", "build-demo.mjs"),
    "--output", outputDir,
  ]);
  const summary = JSON.parse(build.stdout);
  assert.equal(summary.publishedAssets, null);

  const mp4Path = path.join(outputDir, "demo-before-after.mp4");
  const gifPath = path.join(outputDir, "demo-before-after.gif");
  const posterPath = path.join(outputDir, "demo-poster.png");
  assert.equal(summary.mp4.path, mp4Path);
  assert.equal(summary.gif.path, gifPath);
  assert.equal(summary.poster.path, posterPath);

  const probe = JSON.parse(runProcess("ffprobe", [
    "-v", "error",
    "-show_entries", "format=duration:stream=codec_type,codec_name,width,height,pix_fmt",
    "-of", "json",
    mp4Path,
  ]).stdout);
  const duration = Number(probe.format?.duration);
  assert(
    duration >= 19.0 && duration <= 21.0,
    `Expected MP4 duration between 19.0s and 21.0s, got ${duration}s`,
  );
  const videoStream = probe.streams?.find((stream) => stream.codec_type === "video");
  const audioStream = probe.streams?.find((stream) => stream.codec_type === "audio");
  assert(videoStream, "Missing video stream in generated MP4");
  assert(audioStream, "Missing audio stream in generated MP4");
  assert.equal(videoStream.width, 960);
  assert.equal(videoStream.height, 540);
  assert.equal(videoStream.codec_name, "h264");
  assert.equal(videoStream.pix_fmt, "yuv420p");
  assert.equal(audioStream.codec_name, "aac");

  assertValidGif(gifPath, MAX_DEMO_GIF_BYTES);
  assertValidPng(posterPath, MAX_DEMO_POSTER_BYTES);

  const posterProbe = JSON.parse(runProcess("ffprobe", [
    "-v", "error",
    "-show_entries", "stream=width,height",
    "-of", "json",
    posterPath,
  ]).stdout);
  assert.equal(posterProbe.streams?.[0]?.width, 960);
  assert.equal(posterProbe.streams?.[0]?.height, 540);
});

test("packaged plugin bundle excludes tools/build-demo.mjs and docs/assets/*", () => {
  const { entries } = collectPackage(repositoryRoot);
  const allBundled = new Set([...packageFiles, ...entries.keys()]);
  assert.equal(allBundled.has("tools/build-demo.mjs"), false);
  for (const bundledPath of allBundled) {
    assert(!bundledPath.startsWith("tools/"), `Bundle must not include tools/: ${bundledPath}`);
    assert(!bundledPath.startsWith("docs/assets/"), `Bundle must not include docs/assets/: ${bundledPath}`);
    assert(!bundledPath.startsWith("docs/"), `Bundle must not include docs/: ${bundledPath}`);
  }
});
