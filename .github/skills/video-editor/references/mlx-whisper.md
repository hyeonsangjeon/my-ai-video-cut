# Apple Silicon 로컬 ASR과 하이라이트 후보 (mlx-whisper)

Apple Silicon(macOS `arm64`)에서 공식 Apple `ml-explore/mlx-examples`의
`mlx_whisper` CLI로 로컬 자동 자막과 검토용 하이라이트 후보를 생성하는 프리셋이다.
별도 Python 실행 스크립트 없이 Bash, FFmpeg, `mlx_whisper`, `jq`만으로 실행한다.

이 프리셋으로 추출한 후보 구간은 **사람이 검토·수정하는 제안(`review_required`)**이며
자동 블라인드 삭제 기준이 아니다. 원음 유지(`audio_mode: original`), 하드컷,
묵시적 60초 제한 없음이라는 스킬 기본값은 그대로 유지된다.

## 환경 확인과 승인 경계

먼저 운영체제·아키텍처와 기존 실행 파일을 확인한다. PATH만 보고 미설치라고
단정하지 않으며, brief에 기록된 `MLX_WHISPER_BIN` 경로와 `uvx` 등 관련 환경도
함께 확인한다.

```bash
uname -s
uname -m
MLX_WHISPER_BIN="${MLX_WHISPER_BIN:-mlx_whisper}"
command -v "$MLX_WHISPER_BIN" || true
command -v uvx || true
```

- **Apple Silicon(`Darwin` + `arm64`)만 대상**: Intel Mac(`x86_64`), Linux, WSL에서는
  이 프리셋을 강행하지 않고 [소스 수집](sources.md)의 `whisper-cli` 로컬 ASR 경로로
  자연스럽게 폴백한다.
- **설치 승인 게이트**: `mlx_whisper`가 없을 때 `uv tool install mlx-whisper`,
  `pipx install mlx-whisper`, `pip install mlx-whisper` 등을 묵시적으로 실행하지 않는다.
  [요청 양식](../assets/brief.template.md)에 설치 승인이 기록된 경우에만 설치하고,
  미승인 상태면 설치 여부만 질문한다.
- **모델 가중치 다운로드 승인 게이트**: `--model`에 로컬에 이미 준비된 MLX 모델
  디렉터리를 넘기면 네트워크 전송 없이 실행된다. 아직 캐시되지 않은 Hugging Face
  저장소 ID(예: `mlx-community/whisper-large-v3-turbo`)를 지정하면 첫 실행 시 모델
  가중치를 내려받으므로, 가중치 다운로드 전에 사용자의 명시적 승인을 받는다.
  동의 없이 자동 다운로드하지 않는다.

## 검증된 공식 CLI 옵션

`ml-explore/mlx-examples`의 `mlx_whisper` CLI에서 확인된 옵션만 사용한다.
지원 여부를 확인하지 않은 옵션을 추측해 추가하지 않는다.

| 옵션 | 용도와 제약 |
|---|---|
| `--model <path-or-hf-repo>` | 로컬 모델 디렉터리 또는 승인된 Hugging Face MLX Whisper 저장소 |
| `--output-dir <dir>` | 결과 파일 출력 디렉터리(기본 작업 경로 `work/asr`) |
| `--output-name <name>` | 확장자 앞의 출력 파일명(소스 ID 사용 권장) |
| `--output-format all` | 한 번의 전사로 `.json`과 `.srt` 등을 함께 생성(`srt`/`json` 단독 선택도 가능) |
| `--task transcribe` | 원어 전사 고정(`--task translate`는 영어 번역 전용이므로 다국어 경로에 쓰지 않음) |
| `--word-timestamps True` | 단어 타임스탬프 추출(대문자 `True`/`False` 필수) |
| `--condition-on-previous-text False` | 긴 구간 반복 루프 방지(대문자 `True`/`False` 필수) |
| `--language <code>` | 선택 항목. 원어가 확정된 경우 지정하고, 미지정 시 생략해 자동 감지 |

## 1. 로컬 오디오 추출과 전사

오디오 스트림이 있는 소스만 전사한다. 무음 소스에는 실행하지 않는다.
`mlx_whisper` 실행 파일이 없으면 빈 파일이나 가짜 SRT를 만들지 않고 즉시
비영 종료(`127`)한다. 또한 `mlx_whisper`가 내부 예외를 삼키고 종료 코드 `0`을
돌려주는 경우를 막기 위해 비어 있지 않은 JSON·SRT 생성과 JSON 구조까지 검증한다.

예시 변수: `SOURCE_ID=source-a`, `MEDIA_INPUT=sources/source-a.mp4`,
`MLX_WHISPER_MODEL=models/whisper-large-v3-turbo`(또는 승인된 HF 저장소),
선택 `SOURCE_LANGUAGE=ko`, 선택 `ASR_DIR=work/asr`, 선택 `MLX_WHISPER_BIN=mlx_whisper`.

<!-- recipe: mlx-whisper-transcribe -->
```bash
MLX_WHISPER_BIN="${MLX_WHISPER_BIN:-mlx_whisper}"
resolved_bin=$(command -v "$MLX_WHISPER_BIN" 2>/dev/null || true)
if [ -z "$resolved_bin" ] || [ ! -f "$resolved_bin" ] || [ ! -x "$resolved_bin" ]; then
  printf 'Missing mlx_whisper executable: %s\n' "$MLX_WHISPER_BIN" >&2
  exit 127
fi
ASR_DIR="${ASR_DIR:-work/asr}"
jq -en --arg id "${SOURCE_ID:-}" \
  '$id | test("^[a-z0-9]+([_-][a-z0-9]+)*$")' >/dev/null
if [ ! -f "${MEDIA_INPUT:-}" ]; then
  printf 'Missing media input: %s\n' "${MEDIA_INPUT:-}" >&2
  exit 1
fi
if [ -z "${MLX_WHISPER_MODEL:-}" ]; then
  printf 'Set MLX_WHISPER_MODEL to an approved local model path or Hugging Face repo\n' >&2
  exit 1
fi
audio_stream=$(ffprobe -v error -select_streams a:0 \
  -show_entries stream=index -of csv=p=0 "$MEDIA_INPUT")
if [ -z "$audio_stream" ]; then
  printf 'No audio stream found in %s; do not transcribe silent media\n' "$MEDIA_INPUT" >&2
  exit 1
fi
wav_file="$ASR_DIR/$SOURCE_ID.asr.wav"
json_file="$ASR_DIR/$SOURCE_ID.json"
srt_file="$ASR_DIR/$SOURCE_ID.srt"
test ! -e "$wav_file"
test ! -e "$json_file"
test ! -e "$srt_file"
mkdir -p "$ASR_DIR"
ffmpeg -hide_banner -loglevel error -n -nostdin -i "$MEDIA_INPUT" \
  -map 0:a:0 -ac 1 -ar 16000 -c:a pcm_s16le "$wav_file"
mlx_args=(
  --model "$MLX_WHISPER_MODEL"
  --output-dir "$ASR_DIR"
  --output-name "$SOURCE_ID"
  --output-format all
  --task transcribe
  --word-timestamps True
  --condition-on-previous-text False
)
if [ -n "${SOURCE_LANGUAGE:-}" ]; then
  mlx_args+=(--language "$SOURCE_LANGUAGE")
fi
"$MLX_WHISPER_BIN" "${mlx_args[@]}" "$wav_file"
if [ ! -s "$json_file" ] || [ ! -s "$srt_file" ]; then
  printf 'mlx_whisper did not produce non-empty JSON and SRT in %s\n' "$ASR_DIR" >&2
  exit 1
fi
jq -e 'type == "object" and (.segments | type) == "array"' "$json_file" >/dev/null
```

## 2. 전사 JSON을 표준 cue JSON으로 변환

`mlx_whisper`의 `segments[]`를 [자막 처리](subtitles.md)와 호환되는 표준 cue JSON
(`{id, source_id, start_ms, end_ms, text, confidence_flags, avg_logprob, no_speech_prob}`)으로
변환한다.

- 음수·역전(`end <= start`)·비수치 타임스탬프와 빈 텍스트 세그먼트는 오류로 거부한다.
- 부분 다운로드 미디어를 전사한 경우에만 `SOURCE_ORIGIN_MS`(정수 밀리초, 기본 `0`)를
  한 번 더해 원본 시각 기준으로 정규화한다. 이미 원본 기준이면 `0`을 유지한다.
- `no_speech_prob >= 0.6`(`NO_SPEECH_FLAG_THRESHOLD`)이면 `high_no_speech_prob`,
  `avg_logprob <= -1.0`(`LOW_LOGPROB_FLAG_THRESHOLD`)이면 `low_avg_logprob`를
  `confidence_flags`에 기록한다. 플래그가 붙은 구간은 대사를 지어내지 말고 오디오를
  확인해 사람이 검토한다.

예시 변수: `SOURCE_ID=source-a`, `ASR_JSON=work/asr/source-a.json`,
`CUES_FILE=captions/source-a.cues.json`, 선택 `SOURCE_ORIGIN_MS=0`.

<!-- recipe: mlx-whisper-to-cues -->
```bash
test ! -e "$CUES_FILE"
mkdir -p "$(dirname "$CUES_FILE")"
jq -e \
  --arg source_id "$SOURCE_ID" \
  --argjson source_origin_ms "${SOURCE_ORIGIN_MS:-0}" \
  --argjson no_speech_threshold "${NO_SPEECH_FLAG_THRESHOLD:-0.6}" \
  --argjson low_logprob_threshold "${LOW_LOGPROB_FLAG_THRESHOLD:--1.0}" '
  def require($ok; $msg): if $ok then . else error($msg) end;
  def uint: if type == "number" then isfinite and . >= 0 and floor == . else false end;
  def finnum: if type == "number" then isfinite else false end;
  def trim_ws: gsub("\r\n"; "\n") | gsub("\r"; "\n") | sub("^[ \t\n]+"; "") | sub("[ \t\n]+$"; "");
  require(($source_id | type) == "string" and ($source_id | test("^[a-z0-9]+([_-][a-z0-9]+)*$"));
          "Invalid source ID")
  | require($source_origin_ms | uint; "source_origin_ms must be a non-negative integer")
  | require(($no_speech_threshold | finnum) and ($low_logprob_threshold | finnum);
            "Invalid confidence threshold")
  | require(type == "object" and (.segments | type) == "array" and (.segments | length) > 0;
            "mlx_whisper JSON must contain a nonempty segments array")
  | .segments
  | reduce to_entries[] as $item (
      {prev_end_ms: 0, cues: []};
      ($item.key + 1) as $idx
      | $item.value as $seg
      | require(($seg | type) == "object"; "Segment \($idx) must be an object")
      | require(($seg.start | finnum) and ($seg.end | finnum);
                "Segment \($idx) has non-numeric or non-finite timestamp")
      | require($seg.start >= 0 and $seg.end > $seg.start;
                "Segment \($idx) has negative or non-positive interval")
      | ((($seg.start * 1000) | round) + $source_origin_ms) as $start_ms
      | ((($seg.end * 1000) | round) + $source_origin_ms) as $end_ms
      | require($end_ms > $start_ms;
                "Segment \($idx) became sub-millisecond after rounding")
      | require(($seg.text | type) == "string"; "Segment \($idx) text must be a string")
      | ($seg.text | trim_ws | gsub("\n[ \t]*\n+"; "\n")) as $text
      | require(($text | test("\\S")) and ($text | test("\\u0000") | not);
                "Segment \($idx) has empty or invalid text")
      | (if ($seg | has("avg_logprob")) then $seg.avg_logprob else null end) as $avg_logprob
      | (if ($seg | has("no_speech_prob")) then $seg.no_speech_prob else null end) as $no_speech_prob
      | (if ($seg | has("compression_ratio")) then $seg.compression_ratio else null end) as $compression_ratio
      | require($avg_logprob == null or ($avg_logprob | finnum);
                "Segment \($idx) has invalid avg_logprob")
      | require($no_speech_prob == null or (($no_speech_prob | finnum) and $no_speech_prob >= 0 and $no_speech_prob <= 1);
                "Segment \($idx) has invalid no_speech_prob")
      | require($compression_ratio == null or ($compression_ratio | finnum);
                "Segment \($idx) has invalid compression_ratio")
      | ([
          (if $no_speech_prob != null and $no_speech_prob >= $no_speech_threshold
           then "high_no_speech_prob" else empty end),
          (if $avg_logprob != null and $avg_logprob <= $low_logprob_threshold
           then "low_avg_logprob" else empty end),
          (if $compression_ratio != null and $compression_ratio > 2.4
           then "high_compression_ratio" else empty end),
          (if $idx > 1 and $start_ms < .prev_end_ms
           then "overlap_review" else empty end)
        ]) as $flags
      | .cues += [{
          id: ($source_id + ":" + ($idx | tostring)),
          source_id: $source_id,
          start_ms: $start_ms,
          end_ms: $end_ms,
          text: $text,
          confidence_flags: $flags,
          avg_logprob: $avg_logprob,
          no_speech_prob: $no_speech_prob
        }]
      | .prev_end_ms = ([.prev_end_ms, $end_ms] | max)
    )
  | .cues
' "$ASR_JSON" > "$CUES_FILE"
```

## 3. 검토용 하이라이트 후보 추출

표준 cue JSON에서 높은 `no_speech_prob`의 무음·소음 블록을 제외하고,
간격이 `MAX_GAP_MS` 이하인 인접 발화를 하나의 구간으로 묶는다. 원 구간 길이가
`MIN_DURATION_MS` 미만인 짧은 파편은 제외한 뒤, 앞뒤 여백(`PRE_PAD_MS`,
`POST_PAD_MS`)을 `[MEDIA_ORIGIN_MS, SOURCE_DURATION_MS]`(기본 `[0, SOURCE_DURATION_MS]`)
범위와 인접 후보 경계 안으로 클램프한다.

각 후보 창은 발화 밀도(`speech_density`), 목표 길이 적합도(`duration_fit`,
임의의 60초 상한을 두지 않음), 사용자 지정 주제 키워드(`KEYWORDS_JSON`) 일치율로
점수를 매긴다. 출력 JSON의 `clips[]`는 [편집표 양식](../assets/edit-plan.template.md)과
직접 호환되는 `{id, source_id, in_ms, out_ms, speed: 1, reason}` 배열이며,
`candidates[]`는 점수 순위와 검토 메타데이터를 담는다.

이 결과는 **검토용 제안**이다. 문장 중간 절단, 화면 맥락 누락, 저신뢰 구간 여부를
확인해 필요한 클립만 선별·조정한 뒤 `edit-plan.md`에 반영한다.

예시 변수: `SOURCE_ID=source-a`, `CUES_FILE=captions/source-a.cues.json`,
`CANDIDATES_FILE=work/asr/source-a.candidates.json`, `SOURCE_DURATION_MS=180000`,
선택 `MAX_GAP_MS=1500`, `MIN_DURATION_MS=2000`, `PRE_PAD_MS=300`, `POST_PAD_MS=300`,
`MAX_NO_SPEECH_PROB=0.6`, `TARGET_DURATION_MS=15000`, `KEYWORDS_JSON='["benchmark"]'`.

<!-- recipe: mlx-whisper-highlight-candidates -->
```bash
test ! -e "$CANDIDATES_FILE"
mkdir -p "$(dirname "$CANDIDATES_FILE")"
jq -e \
  --arg source_id "$SOURCE_ID" \
  --arg clip_prefix "${CLIP_ID_PREFIX:-c}" \
  --argjson source_duration_ms "$SOURCE_DURATION_MS" \
  --argjson media_origin_ms "${MEDIA_ORIGIN_MS:-0}" \
  --argjson max_gap_ms "${MAX_GAP_MS:-1500}" \
  --argjson min_duration_ms "${MIN_DURATION_MS:-2000}" \
  --argjson pre_pad_ms "${PRE_PAD_MS:-300}" \
  --argjson post_pad_ms "${POST_PAD_MS:-300}" \
  --argjson max_no_speech_prob "${MAX_NO_SPEECH_PROB:-0.6}" \
  --argjson target_duration_ms "${TARGET_DURATION_MS:-15000}" \
  --argjson keywords "${KEYWORDS_JSON:-[]}" '
  def require($ok; $msg): if $ok then . else error($msg) end;
  def uint: if type == "number" then isfinite and . >= 0 and floor == . else false end;
  def finnum: if type == "number" then isfinite else false end;
  def abs_num: if . < 0 then -. else . end;
  def round4: (. * 10000 | round) / 10000;
  def pad2: tostring | if length < 2 then "0" + . else . end;
  def clean_excerpt: gsub("[ \t\r\n]+"; " ") | sub("^ "; "") | sub(" $"; "");
  def clip_text($max): if length > $max then .[0:($max - 3)] + "..." else . end;
  require(($source_id | type) == "string" and ($source_id | test("^[a-z0-9]+([_-][a-z0-9]+)*$"));
          "Invalid source ID")
  | require(($clip_prefix | type) == "string" and (($clip_prefix + "01") | test("^[a-z0-9]+([_-][a-z0-9]+)*$"));
            "Invalid CLIP_ID_PREFIX")
  | require(($source_duration_ms | uint) and $source_duration_ms > 0;
            "source_duration_ms must be a positive integer")
  | require(($media_origin_ms | uint) and $media_origin_ms < $source_duration_ms;
            "media_origin_ms must be a non-negative integer less than source_duration_ms")
  | require(($max_gap_ms | uint) and ($min_duration_ms | uint) and $min_duration_ms > 0
            and ($pre_pad_ms | uint) and ($post_pad_ms | uint)
            and ($target_duration_ms | uint) and $target_duration_ms > 0;
            "Timing parameters must be valid integers")
  | require(($max_no_speech_prob | finnum) and $max_no_speech_prob > 0 and $max_no_speech_prob <= 1;
            "max_no_speech_prob must be in (0, 1]")
  | require(($keywords | type) == "array"
            and all($keywords[]; type == "string" and test("\\S"));
            "keywords must be an array of non-empty strings")
  | require(type == "array"; "Cue input must be an array")
  | [.[] | select(.source_id == $source_id)] as $source_cues
  | require(all($source_cues[];
      (.id | type) == "string"
      and (.start_ms | uint) and (.end_ms | uint) and .end_ms > .start_ms
      and (.text | type) == "string" and (.text | test("\\S")));
      "Invalid cue object in input")
  | ($source_cues | sort_by(.start_ms, .end_ms, .id)) as $sorted
  | [$sorted[] | select((has("no_speech_prob") | not) or .no_speech_prob == null or .no_speech_prob < $max_no_speech_prob)] as $speech_cues
  | (($sorted | length) - ($speech_cues | length)) as $skipped_noise
  | (reduce $speech_cues[] as $cue (
      [];
      if length == 0 or ($cue.start_ms - .[-1].raw_end_ms) > $max_gap_ms then
        . + [{
          raw_start_ms: $cue.start_ms,
          raw_end_ms: $cue.end_ms,
          speech_ms: ($cue.end_ms - $cue.start_ms),
          cue_ids: [$cue.id],
          texts: [$cue.text],
          confidence_flags: ($cue.confidence_flags // [])
        }]
      else
        .[-1] |= (
          .raw_end_ms as $prev_end
          | .speech_ms += ([0, ($cue.end_ms - ([$cue.start_ms, $prev_end] | max))] | max)
          | .raw_end_ms = ([$prev_end, $cue.end_ms] | max)
          | .cue_ids += [$cue.id]
          | .texts += [$cue.text]
          | .confidence_flags = ((.confidence_flags + ($cue.confidence_flags // [])) | unique)
        )
      end
    )) as $merged_groups
  | [$merged_groups[] | select((.raw_end_ms - .raw_start_ms) >= $min_duration_ms)] as $kept_groups
  | (($merged_groups | length) - ($kept_groups | length)) as $dropped_short
  | ($kept_groups | length) as $group_count
  | ($keywords | map(clean_excerpt) | unique) as $norm_keywords
  | ([
      range(0; $group_count) as $i
      | $kept_groups[$i] as $g
      | (if $i > 0
         then (($kept_groups[$i - 1].raw_end_ms + $g.raw_start_ms) / 2 | floor)
         else $media_origin_ms end) as $min_bound
      | (if ($i + 1) < $group_count
         then (($g.raw_end_ms + $kept_groups[$i + 1].raw_start_ms) / 2 | floor)
         else $source_duration_ms end) as $max_bound
      | ([$media_origin_ms, $min_bound, ($g.raw_start_ms - $pre_pad_ms)] | max) as $in_ms
      | ([$source_duration_ms, $max_bound, ($g.raw_end_ms + $post_pad_ms)] | min) as $out_ms
      | select($out_ms > $in_ms)
      | ($out_ms - $in_ms) as $duration_ms
      | (([$g.speech_ms / $duration_ms, 1] | min) | round4) as $speech_density
      | ((1 / (1 + ((($duration_ms - $target_duration_ms) | abs_num) / $target_duration_ms))) | round4) as $duration_fit
      | ($g.texts | join(" ") | clean_excerpt) as $excerpt
      | ($excerpt | ascii_downcase) as $haystack
      | [$norm_keywords[] | select($haystack | contains(. | ascii_downcase))] as $matched
      | (if ($norm_keywords | length) == 0 then 0
         else (($matched | length) / ($norm_keywords | length) | round4) end) as $keyword_score
      | ((0.45 * $speech_density + 0.25 * $duration_fit + 0.30 * $keyword_score) | round4) as $score
      | {
          source_id: $source_id,
          in_ms: $in_ms,
          out_ms: $out_ms,
          raw_start_ms: $g.raw_start_ms,
          raw_end_ms: $g.raw_end_ms,
          duration_ms: $duration_ms,
          speech_ms: $g.speech_ms,
          speech_density: $speech_density,
          duration_fit: $duration_fit,
          keyword_score: $keyword_score,
          score: $score,
          matched_keywords: $matched,
          cue_ids: $g.cue_ids,
          confidence_flags: $g.confidence_flags,
          excerpt: $excerpt
        }
    ] | to_entries | map(.value + {clip_id: ($clip_prefix + ((.key + 1) | pad2))})) as $chronological
  | ($chronological | sort_by(-.score, .in_ms) | to_entries | map(.value + {rank: (.key + 1)})) as $ranked
  | {
      version: 1,
      proposal_status: "review_required",
      timing_basis: "media",
      source_id: $source_id,
      source_duration_ms: $source_duration_ms,
      parameters: {
        media_origin_ms: $media_origin_ms,
        max_gap_ms: $max_gap_ms,
        min_duration_ms: $min_duration_ms,
        pre_pad_ms: $pre_pad_ms,
        post_pad_ms: $post_pad_ms,
        max_no_speech_prob: $max_no_speech_prob,
        target_duration_ms: $target_duration_ms,
        keywords: $norm_keywords
      },
      summary: {
        input_cues: ($sorted | length),
        skipped_no_speech_cues: $skipped_noise,
        dropped_short_groups: $dropped_short,
        candidate_count: ($chronological | length)
      },
      clips: ($chronological | map({
        id: .clip_id,
        source_id: .source_id,
        in_ms: .in_ms,
        out_ms: .out_ms,
        speed: 1,
        reason: (
          "Highlight candidate (score=\(.score), density=\(.speech_density)"
          + (if (.matched_keywords | length) > 0
             then ", keywords=" + (.matched_keywords | join("/"))
             else "" end)
          + "): " + (.excerpt | clip_text(80))
        )
      })),
      candidates: $ranked
    }
' "$CUES_FILE" > "$CANDIDATES_FILE"
```

## 파이프라인 연결 계약

| 항목 | 계약 |
|---|---|
| 입력 | 오디오가 있는 로컬 미디어(`sources/<source-id>.*`), `SOURCE_ID`, 로컬 모델 경로 또는 승인된 HF 모델 ID(`MLX_WHISPER_MODEL`), 선택 `SOURCE_LANGUAGE`·`SOURCE_ORIGIN_MS`·`KEYWORDS_JSON` |
| 출력 | `work/asr/<source-id>.asr.wav`, `work/asr/<source-id>.json`, `work/asr/<source-id>.srt`, `captions/<source-id>.cues.json`, `work/asr/<source-id>.candidates.json` |
| `timing_basis` | `"media"`(로컬 오디오 기준; 부분 다운로드 전사 시 `SOURCE_ORIGIN_MS`를 한 번 더해 원본 시각으로 맞춤) |
| 실패 조건 | 비-Apple Silicon 환경(`whisper-cli`로 폴백), `mlx_whisper` 미설치(`127` 종료·가짜 파일 금지), 무음 소스, 빈/손상된 JSON·SRT 출력, 음수·역전 타임스탬프 또는 빈 텍스트 세그먼트, 미승인 패키지 설치·가중치 다운로드 |
| 외부 전송 여부 | `"local after model weights present"`(가중치가 로컬에 있으면 음성·자막 외부 전송 없음; 최초 설치·미캐시 HF 모델 내려받기 전 승인 필수) |

후속 단계 연결:

1. **편집표와 렌더링**([편집과 타임라인](editing.md)): `work/asr/<source-id>.candidates.json`의
   `clips[]`를 검토·조정해 `edit-plan.md` 단일 JSON 블록에 반영한 뒤
   `extract-plan` → `resolve-timeline` → `render-clips` → `assemble`을 실행한다.
2. **자막 타임라인 동기화**([자막 처리](subtitles.md)): 검토된 `captions/<source-id>.cues.json`을
   명시적으로 합쳐 `captions/sources.cues.json`을 만들고 `retime-cues` → `export-srt`로
   출력 타임라인과 일치하는 원어 SRT를 생성한다.
3. **다국어 번역·이중 언어**([다국어 자막](localization.md)): `captions/timeline.cues.json`의
   cue ID를 기준으로 `merge-translations`, `bilingual-cues`를 실행한다.
   ASR의 `--task translate` 결과를 다국어 번역 파이프라인으로 대체하지 않는다.
4. **최종 출력과 검증**([출력과 완료 조건](export.md)): `export-video`,
   `mux-subtitles` 또는 `burn-subtitles`, `inspect-export`로 계획 프레임 수·자막 정렬·재생
   가능 여부를 확인한다.

공식 문서: [ml-explore/mlx-examples whisper](https://github.com/ml-explore/mlx-examples/tree/main/whisper).
