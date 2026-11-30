export const SCRIPT_DEFAULT_CHECKLIST = [
  'Script opens with a concrete question and answers it in plain English',
  'Every claim traces to the approved fact sheet',
  "Spoken text reads aloud cleanly: report signposts and enumerations are quoted and the spoken-voice item passes",
  'Pacing suits the target runtime at roughly 150 words per minute',
] as const;

export const SHOT_LIST_DEFAULT_CHECKLIST = [
  'Every narrated word falls inside exactly one cut',
  'No cut is longer than 75 seconds',
  'Every cut names a scene need with intent and evidence',
] as const;

export const FACT_SHEET_DEFAULT_CHECKLIST = [
  'Every key number and date cites a primary source',
  'The focal point names the single most surprising verified fact',
  'No claim is repeated that an earlier chapter already made',
] as const;

export const MOVES_DEFAULT_CHECKLIST = [
  'Every cut resolves to a ready playbook move',
  'No cut is left waiting on a rejected or failed move',
  'Pulled moves are reused rather than rebuilt',
] as const;

export const CUT_RENDERS_DEFAULT_CHECKLIST = [
  'Rendered cuts are contiguous with no gap or overlap',
  'Every rendered cut carries its MoveUse',
  'Frame timings match the voice-over word timings',
] as const;

export const VOICE_OVER_CORE_CHECKLIST = [
  'Audio levels are consistent with no clipping or background noise',
  'Pronunciation of tickers, names, and numbers matches the script',
  'Pacing and pauses leave clean room for visual cuts',
] as const;

export const VIDEO_CORE_CHECKLIST = [
  'Audio and visual cuts stay in sync from intro to outro',
  'Every claim and graphic matches the approved script and fact sheet',
  'No missing frames, placeholder text, or render artifacts',
] as const;

/** The kind's own default checklist (used when the channel's output type has none). */
export function defaultChecklistForKind(kind: string): string[] {
  switch (kind) {
    case 'script':
      return [...SCRIPT_DEFAULT_CHECKLIST];
    case 'shot-list':
      return [...SHOT_LIST_DEFAULT_CHECKLIST];
    case 'fact-sheet':
      return [...FACT_SHEET_DEFAULT_CHECKLIST];
    case 'moves':
      return [...MOVES_DEFAULT_CHECKLIST];
    case 'cut-renders':
      return [...CUT_RENDERS_DEFAULT_CHECKLIST];
    case 'voice-over':
      return [...VOICE_OVER_CORE_CHECKLIST];
    case 'video':
      return [...VIDEO_CORE_CHECKLIST];
    default:
      return [];
  }
}
