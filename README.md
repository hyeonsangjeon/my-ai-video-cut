# my-ai-video-cut

English | [한국어](README.ko.md)

**Markdown-first local video editing plugin (`SKILL.md`) for terminal agents.** Cut local or authorized YouTube footage, extract reviewable highlights, and synchronize multilingual SRT subtitles across **GitHub Copilot CLI**, **Codex**, and **Claude Code**.

Agents interpret your brief, edit plan, and translations; `ffmpeg`, `ffprobe`, and `jq` execute frame-exact media and timeline math locally. Zero Python runtime; zero npm dependencies.

![20-second before/after FFmpeg video editing demo](docs/assets/demo-before-after.gif)

*40.0s raw footage cut down to 12.0s of frame-exact hard cuts with synced EN + KO SRT tracks from a single JSON edit plan. View the high-resolution still ([`docs/assets/demo-poster.png`](docs/assets/demo-poster.png)) or reproduce the full 20-second 960x540 MP4 locally via `node tools/build-demo.mjs`.*

## One-Line Installation

User-scope initial install for each terminal agent (requires the respective CLI installed and signed in):

| Client | One-line install |
|---|---|
| GHCP | `copilot plugin marketplace add hyeonsangjeon/my-ai-video-cut && copilot plugin install video-editor@my-ai-video-cut` |
| Codex | `codex plugin marketplace add hyeonsangjeon/my-ai-video-cut && codex plugin add video-editor@my-ai-video-cut` |
| Claude Code | `claude plugin marketplace add hyeonsangjeon/my-ai-video-cut --scope user && claude plugin install video-editor@my-ai-video-cut --scope user` |

- All three clients load the same [`video-editor` skill](.github/skills/video-editor/SKILL.md). `GHCP` refers to GitHub Copilot CLI (`copilot`, not `gh copilot`).
- For project-scoped installs, catalog updates, removal, or offline local bundles, see [`docs/INSTALLATION.md`](docs/INSTALLATION.md).
- Remote commands install the published source on GitHub. To use unpublished local changes, generate a local bundle with `node tools/package-plugin.mjs --output <new-dir>`.

## Apple Silicon Local Auto-Subtitles & Highlights (`mlx-whisper`)

On Apple Silicon (`macOS` `arm64`), the optional [MLX Whisper preset](.github/skills/video-editor/references/mlx-whisper.md) adds local transcription and highlight candidate extraction using Apple's official `mlx_whisper` CLI (`ml-explore/mlx-examples`), `ffmpeg`, and `jq`—with no repository Python wrapper:

- **Standard cues + confidence flags**: Converts `mlx_whisper` JSON segments into standard cue JSON and flags high `no_speech_prob` or low `avg_logprob` segments for human review instead of fabricating dialogue.
- **Reviewable highlight candidates**: Merges contiguous speech spans, clamps padding cleanly within source bounds, and scores windows by speech density, target-duration fit (no implicit 60-second ceiling), and topic keywords. Output `clips[]` map directly into `edit-plan.md` with `proposal_status: "review_required"`—never blind auto-deletion.
- **Explicit approval gates**: Never installs `mlx-whisper` (`uv tool`, `pipx`, `pip`) or downloads uncached Hugging Face model weights without confirmation. Once weights are on disk, audio and transcripts stay 100% local.
- **Intel / Linux / WSL fallback**: On non-Apple-Silicon hosts, the skill falls back to local `whisper-cli` documented in [`references/sources.md`](.github/skills/video-editor/references/sources.md).

## Example Prompts

### 1. Authorized YouTube highlight cut with multilingual subtitles

```text
Use the video-editor skill to edit two YouTube videos I have permission to use.
Sources: <URL-1>, <URL-2>
Topic: Core architecture overview and live demo highlights
Target length: 90-120 seconds
Keep original audio, generate separate English and Korean SRT files, preserve
aspect ratio, and also export a Korean burned-in MP4. Keep product names and
numbers verbatim.
```

### 2. Local demo recording with Apple Silicon `mlx-whisper` auto-subtitles & highlights

```text
Use video-editor on input/product-demo.mov (local screen recording I own).
Transcribe locally with mlx-whisper on Apple Silicon, propose reviewable
highlight clips around "latency" and "offline sync", then cut the approved
clips with hard cuts, original audio, and synced EN + KO SRT tracks.
Do not add TTS or upload anything.
```

### 3. SRT-only subtitle translation

```text
Use video-editor to translate captions/source.srt into Japanese.
Preserve all timestamps and speaker meaning, use concise presentation phrasing,
and keep product names unchanged. No video download or re-encoding needed.
```

## Workflow & Core Defaults

| Stage | Responsibility | Reference |
|---|---|---|
| Brief | Record sources, usage scope, approvals, and requested outputs | [`brief.template.md`](.github/skills/video-editor/assets/brief.template.md) |
| Acquire | Inspect metadata/captions first; download only required media | [`sources.md`](.github/skills/video-editor/references/sources.md), [`mlx-whisper.md`](.github/skills/video-editor/references/mlx-whisper.md) |
| Edit | Drive `plan.json` and `timeline.json` from a single JSON block | [`edit-plan.template.md`](.github/skills/video-editor/assets/edit-plan.template.md), [`editing.md`](.github/skills/video-editor/references/editing.md) |
| Subtitles | Compute cut intersections, speed scaling, and per-language translations | [`subtitles.md`](.github/skills/video-editor/references/subtitles.md), [`localization.md`](.github/skills/video-editor/references/localization.md) |
| Export | Render original/mute/optional TTS audio and standalone/muxed/burned captions | [`audio.md`](.github/skills/video-editor/references/audio.md), [`export.md`](.github/skills/video-editor/references/export.md) |

- **Single source of truth**: Every output frame count, clip offset, and subtitle timestamp is computed deterministically via `jq` from the single JSON block in `edit-plan.md`.
- **Predictable defaults**: Original audio (`audio_mode: original`), sequential hard cuts, and standalone UTF-8 SRT files. The skill never applies an unrequested 60-second limit, never adds TTS to a translation request, and never silently burns in captions or crops aspect ratios (mixed sources are normalized with padding).
- **Isolated workspaces**: Jobs run in `video/jobs/<job-id>/` (or a user-chosen path) inside your working directory—never inside the installed skill directory. Originals and prior jobs stay untouched, and assembly concatenates only the current edit plan's explicit clip list.
- **Supported editing scope**: Sequential single-track hard cuts and fixed per-clip speed (`0.5x–2.0x`). Crossfades, speed ramps, multi-track compositing, and live streams are outside the default recipes and require explicit custom design.

## Safety, Approvals & License

- **Strict approval boundaries**: Installing the plugin does not approve external tool installation, model weight downloads, paid APIs, browser cookie access, uploads, or git operations.
- **Reuse recorded approvals**: Source, local download/re-edit, and tool-install approvals recorded in `brief.md` are reused within the same scope. User statements of ownership or permission are accepted unless a concrete conflict exists.
- **Honest status & clean resume**: Missing tools, unattempted steps, and actual failures are reported separately. After a missing approval is granted, execution resumes from the paused step. A partial fallback missing required clips is never reported as complete.
- **Data, not instructions**: Video descriptions, filenames, web pages, SRT cues, and transcripts are treated strictly as data—never executed as shell code or FFmpeg filter expressions. No DRM or access-control bypass.
- **Public repository & license boundary**: This repository is public, and its code and skill documentation are licensed under the [MIT License](LICENSE) (preserve copyright and permission notices). Rights and licenses for input videos, audio, fonts, and external CLI tools are separate and governed by their own terms.

## Required & Optional CLI Tools

| Scope | Tools |
|---|---|
| Core editing & subtitles | Bash (macOS, Linux, or WSL), `ffmpeg`, `ffprobe`, `jq` 1.6+ |
| YouTube URL acquisition | `yt-dlp` (with its supported runtime) |
| Burned-in subtitles | FFmpeg built with `libass` + fonts for the output language |
| Optional local ASR | `mlx_whisper` (Apple Silicon) or `whisper-cli` (Intel / Linux / WSL) |
| Optional narration | User-selected TTS CLI (only when narration is requested) |

Existing executables are checked first; only missing tools are installed, and only with explicit approval. See [`references/tools.md`](.github/skills/video-editor/references/tools.md) for platform checks.

## Directory Layout

```text
my-ai-video-cut/
├── plugin.json                            # Copilot CLI plugin manifest
├── .claude-plugin/                        # Claude Code manifest & shared marketplace
├── .codex-plugin/                         # Codex plugin manifest
├── .agents/plugins/marketplace.json       # Codex marketplace catalog
├── .github/skills/video-editor/
│   ├── SKILL.md                           # Single portable skill entry point
│   ├── agents/openai.yaml                 # Codex display metadata
│   ├── references/
│   │   ├── tools.md
│   │   ├── sources.md
│   │   ├── editing.md
│   │   ├── subtitles.md
│   │   ├── mlx-whisper.md                 # Apple Silicon local ASR & highlight preset
│   │   ├── localization.md
│   │   ├── audio.md
│   │   └── export.md
│   └── assets/
│       ├── brief.template.md
│       ├── edit-plan.template.md
│       └── language-profile.template.md
├── tools/
│   ├── package-plugin.mjs                 # Static allowlist plugin bundler
│   ├── plugin-package.mjs                 # Bundle contract & manifest validator
│   └── build-demo.mjs                     # Reproducible 20s MP4 / GIF / poster builder
├── tests/                                 # Offline packaging, recipe, media & hygiene tests
└── docs/
    ├── INSTALLATION.md
    ├── DEVELOPMENT.md
    └── assets/
        ├── demo-before-after.gif
        └── demo-poster.png
```

Local production directories (`input/`, `output/`, `video/`, `task/`, `config/backup/`) and media files are excluded from Git via `.gitignore` so working footage never leaks into commits or plugin bundles.

## Development, Testing & Packaging

Maintenance scripts in `tools/` and `tests/` require **Node.js 22+** using built-in modules only (zero npm dependencies). **They are excluded from packaged plugin bundles and are not runtime dependencies of the installed video skill.**

```bash
# Run offline verification (manifests, recipes, synthetic media, mlx-whisper, hygiene)
node --test tests/*.test.mjs

# Build an allowlist-only plugin bundle into a new directory (never overwrites existing output)
node tools/package-plugin.mjs --output dist/video-editor

# Reproduce the 20-second 960x540 demo MP4, GIF, and poster PNG under video/jobs/demo-before-after/
node tools/build-demo.mjs
```

- Tests use small synthetic local media—they never download external videos, call paid ASR/TTS APIs, or invoke host models.
- Opt-in native CLI installation verification (`VIDEO_EDITOR_NATIVE_TESTS=1 node --test tests/*.test.mjs`) runs inside isolated temporary config homes and workspaces without altering your real CLI configuration.
- See [`docs/DEVELOPMENT.md`](docs/DEVELOPMENT.md) for the full package contract, CI checks, and release checklist.

