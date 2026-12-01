import type { ChannelDetail } from '@aio/contract';

/**
 * The draft/base state of the Description & Channel Values form (design.md → Definitions → Draft,
 * base, dirty, clean; REQ-channel-019).
 *
 * Every input of the form keeps the server value it started from (`base`) beside what it shows
 * (`draft`). An input is dirty when its draft differs from its base after trimming, so a clean input
 * follows the server while a dirty one keeps the owner's text and can be labelled `Changed
 * elsewhere`.
 */

export const METADATA_INPUTS = ['name', 'language', 'description'] as const;
export type MetadataInput = (typeof METADATA_INPUTS)[number];

export interface EditorInput {
  /** The server value the draft started from. */
  base: string;
  /** What the input shows. */
  draft: string;
  /** `lines` inputs compare as trimmed non-empty lines. */
  lines: boolean;
}

export type EditorInputs = Record<string, EditorInput>;

/** The form key of one channel-level custom field input. */
export const fieldInputKey = (key: string) => `field:${key}`;

export function normalized(value: string, lines: boolean): string {
  if (!lines) return value.trim();
  return value
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .join('\n');
}

export function sameValue(a: string, b: string, lines: boolean): boolean {
  return normalized(a, lines) === normalized(b, lines);
}

export function isDirty(input: EditorInput): boolean {
  return !sameValue(input.draft, input.base, input.lines);
}

/** The server value of every input of the form, as the input shows it. */
export function serverInputs(
  source: ChannelDetail,
): Record<string, { value: string; lines: boolean }> {
  const result: Record<string, { value: string; lines: boolean }> = {
    name: { value: source.name, lines: false },
    language: { value: source.language, lines: false },
    description: { value: source.description, lines: false },
  };
  for (const def of source.fieldDefinitions) {
    if (def.level !== 'channel' || def.removed) continue;
    const raw = source.channelFieldValues[def.key];
    const value = Array.isArray(raw) ? raw.join('\n') : typeof raw === 'string' ? raw : '';
    result[fieldInputKey(def.key)] = { value, lines: def.kind === 'lines' };
  }
  return result;
}

/**
 * Brings the form up to date with the server: clean inputs follow it, dirty inputs keep their
 * draft (and their base, so `Changed elsewhere` can be shown), and a dirty input whose draft now
 * equals the server value becomes clean. `reset` re-initializes every input.
 */
export function syncInputs(
  prev: EditorInputs,
  source: ChannelDetail,
  reset: boolean,
): EditorInputs {
  const next: EditorInputs = {};
  for (const [key, { value, lines }] of Object.entries(serverInputs(source))) {
    const old = reset ? undefined : prev[key];
    if (!old) {
      next[key] = { base: value, draft: value, lines };
    } else if (!isDirty(old)) {
      next[key] = {
        base: value,
        draft: sameValue(old.draft, value, lines) ? old.draft : value,
        lines,
      };
    } else if (sameValue(old.draft, value, lines)) {
      next[key] = { base: value, draft: old.draft, lines };
    } else {
      next[key] = { ...old, lines };
    }
  }
  return next;
}
