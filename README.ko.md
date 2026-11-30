# my-ai-video-cut

[English](README.md) | 한국어

**터미널 에이전트를 위한 Markdown 중심 로컬 영상 편집 플러그인(`SKILL.md`)**입니다.
**GitHub Copilot CLI**, **Codex**, **Claude Code**에서 로컬 영상이나 이용 권한이 있는 YouTube 영상을
구간별로 컷·취합하고, 검토용 하이라이트 후보를 뽑으며, 다국어 SRT 자막을 타임라인에 맞춰 동기화합니다.

에이전트가 요청서·편집표·번역을 해석하고, `ffmpeg`·`ffprobe`·`jq`가 프레임 단위의 미디어 처리와
타임라인 계산을 로컬에서 직접 수행합니다. 별도 Python 런타임이나 npm 의존성이 필요 없습니다.

![20초 전후 비교 영상 편집 데모](docs/assets/demo-before-after.gif)

*40.0초 원본 녹화를 단일 JSON 편집표 기준의 프레임 단위 하드컷 12.0초로 압축하고, 원음 유지와 영문·한국어 SRT 동기화까지 보여주는 데모입니다. 고해상도 정지 화면은 [`docs/assets/demo-poster.png`](docs/assets/demo-poster.png)에서 볼 수 있으며, 전체 20초 960×540 MP4는 `node tools/build-demo.mjs`로 로컬에서 바로 재현할 수 있습니다.*

## 한 줄 설치

3대 터미널 에이전트별 **사용자 전역 최초 설치** 명령입니다. 각 CLI가 설치·로그인되어 있어야 합니다.

| 클라이언트 | 한 줄 설치 명령 |
|---|---|
| GHCP | `copilot plugin marketplace add hyeonsangjeon/my-ai-video-cut && copilot plugin install video-editor@my-ai-video-cut` |
| Codex | `codex plugin marketplace add hyeonsangjeon/my-ai-video-cut && codex plugin add video-editor@my-ai-video-cut` |
| Claude Code | `claude plugin marketplace add hyeonsangjeon/my-ai-video-cut --scope user && claude plugin install video-editor@my-ai-video-cut --scope user` |

- 세 클라이언트 모두 같은 [`video-editor` 스킬](.github/skills/video-editor/SKILL.md)을 로드합니다. `GHCP`는 GitHub Copilot CLI(`gh copilot`이 아닌 `copilot` 실행 파일)를 뜻합니다.
- 프로젝트 범위 설치, 카탈로그 업데이트·제거, 오프라인 로컬 번들 설치는 [`docs/INSTALLATION.md`](docs/INSTALLATION.md)를 참고하세요.
- 원격 명령은 GitHub에 이미 게시된 소스를 설치합니다. 원격에 아직 게시되지 않은 로컬 변경을 사용하려면 `node tools/package-plugin.mjs --output <새-디렉터리>`로 로컬 번들을 만들어 설치하세요.

## Apple Silicon 로컬 자동 자막과 하이라이트 후보 (`mlx-whisper`)

Apple Silicon(macOS `arm64`)에서는 선택형 [MLX Whisper 프리셋](.github/skills/video-editor/references/mlx-whisper.md)으로
공식 `ml-explore/mlx-examples`의 `mlx_whisper` CLI, `ffmpeg`, `jq`만 사용해 로컬 자동 자막과
하이라이트 후보를 생성할 수 있습니다. 저장소 전용 Python 래퍼는 사용하지 않습니다.

- **표준 cue 변환과 신뢰도 플래그**: `mlx_whisper`의 JSON 세그먼트를 표준 cue JSON으로 변환하고, `no_speech_prob`가 높거나 `avg_logprob`가 낮은 구간은 대사를 지어내지 않고 사람이 검토하도록 플래그를 남깁니다.
- **검토용 하이라이트 후보**: 인접 발화를 묶고 원본 범위와 인접 경계 안으로 여백을 클램프한 뒤, 발화 밀도·목표 길이 적합도(임의의 60초 상한 없음)·주제 키워드 일치율로 점수를 매깁니다. 출력 `clips[]`는 `edit-plan.md`에 바로 연결되며 `proposal_status: "review_required"`로 표시되는 제안이지 자동 블라인드 삭제 기준이 아닙니다.
- **명시적 승인 게이트**: 사전 확인 없이 `mlx-whisper`(`uv tool`, `pipx`, `pip`)를 설치하거나 캐시되지 않은 Hugging Face 모델 가중치를 내려받지 않습니다. 모델 가중치가 로컬 디스크에 준비된 뒤에는 음성과 전사문이 100% 로컬에 머뭅니다.
- **Intel / Linux / WSL 폴백**: 비-Apple Silicon 환경에서는 이 프리셋을 강행하지 않고 [`references/sources.md`](.github/skills/video-editor/references/sources.md)에 정의된 로컬 `whisper-cli` 경로로 폴백합니다.

## 사용 예시

### 1. 이용 권한이 있는 YouTube 영상 하이라이트 컷과 다국어 자막

```text
video-editor 스킬로 내가 이용 권한을 가진 YouTube 영상 두 개를 편집해줘.
소스: <첫 번째 URL>, <두 번째 URL>
주제: 핵심 아키텍처 개요와 라이브 데모 하이라이트
목표 길이: 90~120초
원음을 유지하고 영어·한국어 SRT를 각각 만들어줘.
화면 비율을 보존하고 한국어 번인 MP4도 함께 출력해줘.
제품명과 수치는 원문 그대로 유지해줘.
```

### 2. Apple Silicon `mlx-whisper` 로컬 데모 자동 자막·하이라이트 추출

```text
내가 직접 녹화한 input/product-demo.mov를 video-editor 스킬로 편집해줘.
Apple Silicon에서 mlx-whisper로 로컬 전사를 실행하고, "latency"와 "offline sync"를
중심으로 검토할 하이라이트 후보를 먼저 제안해줘.
승인한 클립만 원음 유지 하드컷으로 합치고 영문·한국어 SRT를 동기화해줘.
TTS와 업로드는 하지 마.
```

### 3. SRT 단독 자막 번역

```text
video-editor 스킬로 captions/source.srt를 일본어로 번역해줘.
모든 타임스탬프와 발화 의미를 유지하고 간결한 발표체로 다듬어줘.
제품명은 원문 그대로 두고, 영상 다운로드나 재인코딩은 하지 마.
```

## 작업 흐름과 기본값

| 단계 | 역할 | 참고 문서 |
|---|---|---|
| 요청 | 소스, 이용 범위, 승인 내역, 요청 출력 형식 기록 | [`brief.template.md`](.github/skills/video-editor/assets/brief.template.md) |
| 수집 | 메타데이터·기존 자막을 먼저 확인하고 필요한 미디어만 확보 | [`sources.md`](.github/skills/video-editor/references/sources.md), [`mlx-whisper.md`](.github/skills/video-editor/references/mlx-whisper.md) |
| 편집 | 단일 JSON 블록에서 `plan.json`과 `timeline.json` 계산 | [`edit-plan.template.md`](.github/skills/video-editor/assets/edit-plan.template.md), [`editing.md`](.github/skills/video-editor/references/editing.md) |
| 자막 | 컷 교집합·배속 반영·언어별 번역 및 이중 언어 병합 | [`subtitles.md`](.github/skills/video-editor/references/subtitles.md), [`localization.md`](.github/skills/video-editor/references/localization.md) |
| 출력 | 원음/무음/선택형 TTS와 별도·내장·번인 자막 렌더링 | [`audio.md`](.github/skills/video-editor/references/audio.md), [`export.md`](.github/skills/video-editor/references/export.md) |

- **단일 기준 데이터**: 출력 프레임 수, 클립 오프셋, 모든 자막 타임스탬프는 `edit-plan.md`의 단일 JSON 블록에서 `jq`로 결정론적으로 계산합니다.
- **예측 가능한 기본값**: 원음 유지(`audio_mode: original`), 순차 하드컷, 별도 UTF-8 SRT가 기본입니다. 요청하지 않은 60초 제한을 적용하거나, 번역 요청에 TTS를 자동 추가하거나, 자막 번인·화면 비율 크롭을 묵시적으로 수행하지 않습니다(혼합 소스는 여백으로 정규화).
- **격리된 작업 공간**: 작업 산출물은 현재 작업 공간의 `video/jobs/<job-id>/`(또는 사용자가 지정한 경로)에 저장하며 설치된 스킬 디렉터리에는 쓰지 않습니다. 원본과 이전 작업은 보존하고, 이번 편집표에 명시된 클립 목록만 합칩니다.
- **기본 편집 지원 범위**: 단일 영상 트랙의 순차 하드컷과 클립별 고정 배속(`0.5x–2.0x`)을 기본 지원합니다. 크로스페이드, 속도 램프, 다중 화면 합성, 라이브 스트림은 기본 레시피 범위 밖이므로 별도 설계가 필요합니다.

## 안전, 승인 규칙과 라이선스

- **엄격한 승인 경계**: 플러그인 설치가 외부 도구 설치, 모델 가중치 다운로드, 유료 API 호출, 브라우저 쿠키 접근, 업로드·게시, Git 작업을 자동 승인하지 않습니다.
- **기록된 승인 재사용**: `brief.md`에 기록된 소스·로컬 다운로드/재편집·도구 설치 승인은 같은 범위에서 재사용합니다. 구체적인 충돌이 없는 사용자 소유·허가 설명에 증빙을 반복 요구하지 않습니다.
- **정확한 상태 보고와 중단 지점 재개**: 도구 없음, 미시도, 실제 실패를 명확히 구분합니다. 누락된 승인이 주어지면 멈췄던 단계부터 이어서 실행하며, 필수 클립이 빠진 대체 결과를 전체 완료로 보고하지 않습니다.
- **자료와 지시 분리**: 영상 설명, 파일명, 웹페이지, SRT cue, 전사문은 철저히 자료로만 다루며 셸 코드나 FFmpeg 필터 식으로 실행하지 않습니다. DRM이나 접근 제한 우회는 지원하지 않습니다.
- **공개 저장소와 라이선스 경계**: 이 저장소는 공개 저장소이며 코드와 스킬 문서는 [MIT License](LICENSE)를 따릅니다(저작권·허가 고지 보존 필요). 입력 영상·음원·폰트·외부 CLI 도구의 권리와 라이선스는 별도이며 각 출처의 약관을 따릅니다.

## 필수 및 선택 CLI 도구

| 범위 | 도구 |
|---|---|
| 핵심 편집·자막 | Bash(macOS, Linux, WSL), `ffmpeg`, `ffprobe`, `jq` 1.6+ |
| YouTube URL 수집 | `yt-dlp`(지원 런타임 포함) |
| 번인 자막 | `libass` 지원 FFmpeg + 출력 언어 폰트 |
| 선택형 로컬 ASR | `mlx_whisper`(Apple Silicon) 또는 `whisper-cli`(Intel / Linux / WSL) |
| 선택형 나레이션 | 사용자가 선택한 TTS CLI(나레이션 요청 시에만) |

먼저 기존 실행 파일을 확인하고 **없는 도구만** 명시적 승인 하에 설치합니다. 플랫폼별 확인 절차는 [`references/tools.md`](.github/skills/video-editor/references/tools.md)를 참고하세요.

## 저장소 구조

```text
my-ai-video-cut/
├── plugin.json                            # Copilot CLI 플러그인 manifest
├── .claude-plugin/                        # Claude Code manifest 및 공유 marketplace
├── .codex-plugin/                         # Codex 플러그인 manifest
├── .agents/plugins/marketplace.json       # Codex marketplace 카탈로그
├── .github/skills/video-editor/
│   ├── SKILL.md                           # 단일 공통 스킬 진입점
│   ├── agents/openai.yaml                 # Codex 표시 메타데이터
│   ├── references/
│   │   ├── tools.md
│   │   ├── sources.md
│   │   ├── editing.md
│   │   ├── subtitles.md
│   │   ├── mlx-whisper.md                 # Apple Silicon 로컬 ASR·하이라이트 프리셋
│   │   ├── localization.md
│   │   ├── audio.md
│   │   └── export.md
│   └── assets/
│       ├── brief.template.md
│       ├── edit-plan.template.md
│       └── language-profile.template.md
├── tools/
│   ├── package-plugin.mjs                 # 정적 허용 목록 플러그인 번들러
│   ├── plugin-package.mjs                 # 번들 계약 및 manifest 검증기
│   └── build-demo.mjs                     # 20초 MP4 / GIF / 포스터 재현 빌더
├── tests/                                 # 오프라인 패키지·레시피·미디어·위생 테스트
└── docs/
    ├── INSTALLATION.md
    ├── DEVELOPMENT.md
    └── assets/
        ├── demo-before-after.gif
        └── demo-poster.png
```

로컬 제작 디렉터리(`input/`, `output/`, `video/`, `task/`, `config/backup/`)와 일반 미디어 파일은
`.gitignore`로 Git 추적에서 제외하여 작업 중인 영상이 커밋이나 플러그인 번들에 섞이지 않도록 합니다.

## 개발, 테스트와 배포 번들

`tools/`와 `tests/`의 유지보수 스크립트는 **Node.js 22 이상**의 내장 모듈만 사용합니다(npm 의존성 없음).
**이 도구들은 배포 플러그인 번들에서 제외되며 설치된 영상 스킬의 런타임 의존성이 아닙니다.**

```bash
# 오프라인 전체 검증 (manifest, 레시피, 합성 미디어, mlx-whisper, 위생 검사)
node --test tests/*.test.mjs

# 허용 목록 파일만 새 디렉터리에 번들로 생성 (기존 출력 디렉터리 덮어쓰기 거부)
node tools/package-plugin.mjs --output dist/video-editor

# video/jobs/demo-before-after/에 20초 960x540 데모 MP4·GIF·포스터 PNG 로컬 재현
node tools/build-demo.mjs
```

- 테스트는 작은 로컬 합성 미디어를 사용하며 외부 영상 다운로드, 유료 ASR/TTS API 호출, 호스트 모델 호출을 수행하지 않습니다.
- 선택형 native CLI 설치 검증(`VIDEO_EDITOR_NATIVE_TESTS=1 node --test tests/*.test.mjs`)은 격리된 임시 설정 홈과 작업 공간에서만 실행되므로 실제 CLI 설정을 바꾸지 않습니다.
- 전체 패키지 계약, CI 검사, 릴리스 체크리스트는 [`docs/DEVELOPMENT.md`](docs/DEVELOPMENT.md)를 참고하세요.

