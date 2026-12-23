# Capability: Script & Narration

Terms in _italics_ are defined in `design.md → Definitions`.

## Requirements

### REQ-video-012: The script is written as a spoken script

- **v3 sources**: `[REQ-spoken-script]`, `[DES-voice-brief]`, `[DES-voice-checks]`, `[DES-voice-measures]`, `[DEF-spoken-text]`, `[REQ-lean-description]`
- **Description**: The `script` output (`episode.script.script`) is drafted from the episode idea (`title`, `question`, `pitch`), the lean channel brief, `givenTo` custom fields, and the `investigation` outputs (fact sheet's `focalPoint` and `facts`). Its content is `ScriptContent { chapters: { order, title, text, spokenText }[] }` with at least one chapter; `spokenText` spells out numbers, symbols, tickers, and acronyms without changing meaning. `measureScript` reports per chapter: numbers said and per minute (at 150 wpm), numbers repeated from an earlier chapter, dates said, mean and spread of sentence length, contractions and `"you"` per 100 words, report signposts and enumerations found (quoted), and first/last sentence. When the output type's checklist is empty, `SCRIPT_DEFAULT_CHECKLIST` applies.
- **MUST**:
  - M1. `measureScript` computes per-chapter voice measures (numbers said and per minute at 150 wpm, repeated numbers, dates, sentence-length mean/spread, contractions and `"you"` per 100 words, quoted report signposts and enumerations, first and last sentence) and feeds them into the review loop against `SCRIPT_DEFAULT_CHECKLIST` (or the channel's checklist).
  - M2. Every saved chapter stores both displayed `text` and _spoken text_ `spokenText` with numbers, `%`, `$`, tickers, and acronyms spelled out without changing meaning.
- **MUST NOT**:
  - N1. A draft containing report signposts or enumerations is never passed on round 1 without quoting them in the measure and failing the spoken-voice checklist item.
  - N2. Saved `spokenText` never contains raw digits (`0-9`), `%`, or `$`.

#### Scenario REQ-video-012.S1: Voice measures quote report signposts and enumerations and drive revision

Proves: M1, N1
Layers: ut

- **Given** the fake model's round-1 draft has a chapter starting `"First, the method."` and listing `"One. Check debt. Two. Check cash. Three. Check margins."`
- **When** `episode.script.script` runs `measureScript` and reviews against `SCRIPT_DEFAULT_CHECKLIST`
- **Then** the measure quotes `"First, the method."` and the enumeration for that chapter
- **And** round 1 leaves the spoken-voice item unticked and round 2 (revised) ticks every item

#### Scenario REQ-video-012.S2: Spoken text spells out numbers, symbols, and tickers

Proves: M2, N2
Layers: ut

- **Given** a chapter whose `text` is `"Revenue rose 12% to $3.4B in Q4."`
- **When** `episode.script.script` saves the script output
- **Then** `spokenText` contains no digits, `%`, or `$` (spelling them out, e.g. `"Revenue rose twelve percent to three point four billion dollars in the fourth quarter."`)

---

### REQ-video-013: Narration via a TTS port, before the shot list

- **v3 sources**: `[MDL-voiceover-loop]`, `[DEF-spoken-text]`, decision 1 of `designs/step-review.md`, `tasks/video-workflow-definition-fix1.md`
- **Description**: The `voice-over` output (`episode.script.voice-over`) synthesizes each chapter's `spokenText` (never `text`) through `TtsPort.synthesize`, storing `VoiceOverContent { chapters: { chapterOrder, audioRef, durationSec, words: { text, startSec, endSec }[] }[] }`. The default `FakeTts` adapter is deterministic (`0.4 s` per word, `+0.3 s` pause after `.`, `?`, `!`) and writes a silent WAV of that length under `MEDIA_DIR/episodes/<episodeId>/chapter-<n>.wav` (`audioRef = "/media/episodes/<episodeId>/chapter-<n>.wav"`). Its measure verifies every chapter has narration, word count matches spoken word count, and timings are strictly increasing; its reviewer uses `VOICE_OVER_CORE_CHECKLIST`. Voice-over completes before `shot-list` starts. No paid TTS is called.
- **MUST**:
  - M1. `FakeTts.synthesize` times words deterministically (`0.4 s` per word, `+0.3 s` after `.`, `?`, `!`) and writes a silent WAV file of that duration under `MEDIA_DIR/episodes/<episodeId>/`.
  - M2. `episode.script.voice-over` passes `spokenText` (never `text`) to `TtsPort.synthesize`, checks narration coverage and strictly increasing word timings, and completes before `episode.script.shot-list` starts.
- **MUST NOT**:
  - N1. `episode.script.voice-over` never synthesizes displayed `text` instead of `spokenText`, and never calls a paid external TTS API.
  - N2. `episode.script.shot-list` never starts before `episode.script.voice-over` finishes.

#### Scenario REQ-video-013.S1: FakeTts produces deterministic word timings and writes a silent WAV

Proves: M1
Layers: ut

- **Given** chapter 1's `spokenText` is `"Saylor bought more. Why?"` (4 words)
- **When** `episode.script.voice-over` runs with `FakeTts`
- **Then** chapter 1's words are timed `[0.0–0.4]`, `[0.4–0.8]`, `[0.8–1.2]`, `[1.5–1.9]` and `durationSec` is `2.2`
- **And** `audioRef` points to a valid WAV file of `2.2 s` under `/media/episodes/<episodeId>/`

#### Scenario REQ-video-013.S2: Voice-over speaks spokenText only and completes before shot-list starts

Proves: M2, N1, N2
Layers: ut

- **Given** a finance channel plan and a chapter where `text` contains `"12%"` and `spokenText` contains `"twelve percent"`
- **When** step `script` runs
- **Then** `TtsPort.synthesize` receives `"twelve percent"` (never `"12%"`)
- **And** the `step` event for `episode.script.voice-over` completes before the first `step` event for `episode.script.shot-list`
