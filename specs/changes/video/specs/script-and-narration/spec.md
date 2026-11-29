# Capability: Script & Narration

## Requirements

### REQ-video-012: The script is written as a spoken script

- **v3 sources**: `[REQ-spoken-script]`, `[DES-voice-brief]`, `[DES-voice-checks]`, `[DES-voice-measures]`, `[DEF-spoken-text]`, `[REQ-lean-description]`
- **Description**: The `script` output (`episode.script.script`) is drafted from the episode idea (title, question, pitch), the lean channel brief, `givenTo` custom fields and the investigation outputs (the fact sheet's `focalPoint` and facts). Its content is `ScriptContent { chapters: { order, title, text, spokenText }[] }` with at least one chapter; `spokenText` spells out numbers, symbols, tickers and acronyms without changing meaning. `measureScript` reports per chapter: numbers said and per minute (at 150 wpm), numbers an earlier chapter already said, dates said, mean and spread of sentence length, contractions and "you" per 100 words, report signposts and enumerations found (quoted), first and last sentence. When the output type's checklist is empty, `SCRIPT_DEFAULT_CHECKLIST` applies, which includes: "It sounds spoken: someone explaining to a smart friend, not a report", "Chapters chain by turn and consequence, each ending on what the next picks up", "Numbers and dates said stay within about three a minute", "The hook opens the question and stops short of the answer", "Each limit is said right after the finding it qualifies".

#### Scenario: Measures send back a report-style chapter

- **Given** the fake model's round-1 draft has a chapter starting "First, the method." and listing "One. … Two. … Three."
- **When** `episode.script.script` measures and reviews the draft
- **Then** the measure quotes the signpost and the enumeration for that chapter
- **And** round 1 leaves the spoken-voice item unticked and round 2 (revised) ticks every item

#### Scenario: Spoken text spells numbers out

- **Given** a chapter whose `text` is "Revenue rose 12% to $3.4B in Q4."
- **When** the script output is saved
- **Then** its `spokenText` contains no digits, `%` or `$` (e.g. "Revenue rose twelve percent to three point four billion dollars in the fourth quarter.")

---

### REQ-video-013: Narration via a TTS port, before the shot list

- **v3 sources**: `[MDL-voiceover-loop]`, `[DEF-spoken-text]`, decision 1 of `designs/step-review.md` (narration moves into step 3, before the shot lists), `tasks/video-workflow-definition-fix1.md`
- **Description**: The `voice-over` output (`episode.script.voice-over`) synthesizes each chapter's `spokenText` (never `text`) through `TtsPort.synthesize`, storing `VoiceOverContent { chapters: { chapterOrder, audioRef, durationSec, words: { text, startSec, endSec }[] }[] }`. The default adapter `FakeTts` is deterministic (0.4 s per word, +0.3 s after `.`, `?`, `!`) and writes a silent WAV of that duration under `MEDIA_DIR`. Its measure checks every chapter has narration, word count equals the chapter's spoken word count, and timings are strictly increasing; the reviewer uses the channel's Voice-over checklist (`VOICE_OVER_CORE_CHECKLIST` from the finance preset). The voice-over completes before `shot-list` runs. No paid TTS is called.

#### Scenario: Deterministic timings from the fake adapter

- **Given** chapter 1's `spokenText` is "Saylor bought more. Why?" (4 words)
- **When** `episode.script.voice-over` runs with `FakeTts`
- **Then** chapter 1's words are timed `[0.0–0.4]`, `[0.4–0.8]`, `[0.8–1.2]`, `[1.5–1.9]` and `durationSec` is `2.2`
- **And** `audioRef` points to a WAV of 2.2 s under `/media/episodes/<episodeId>/`

#### Scenario: Shot list waits for narration

- **Given** a finance channel plan
- **When** step `script` runs
- **Then** the `step` event for `episode.script.voice-over` completes before the first `step` event for `episode.script.shot-list`
