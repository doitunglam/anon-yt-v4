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

/**
 * What one overlay save answered (`RULE-mantine-full`).
 *
 * A modal that owns a `@mantine/form` form asks the page's one write path for an answer it can put
 * back on its inputs: whether the write landed, and the field errors the server (or the contract's
 * own validation, before the request) reported. Everything the owner needs to read as a toast is
 * still shown by `useActionToast`, so the same labels and messages reach the same places.
 */
export interface WriteAttempt {
  saved: boolean;
  /** Field errors keyed by the form path they belong to, from the rejection's `issues`. */
  fieldErrors: Record<string, string>;
}

/** One validation issue as the shared `BAD_REQUEST` envelope reports it. */
interface ValidationIssue {
  path?: unknown;
  message?: unknown;
}

/**
 * The field errors a rejection carries, kept only for the form paths the caller can show them on.
 *
 * The contract validates every write input with Zod, so a rejected input arrives as `BAD_REQUEST`
 * with `data.issues`, each naming the input's `path` and its `message`; a path this form does not
 * own (or a rejection without issues, such as a `CONFLICT`) yields no field error and stays a
 * toast-only failure. This is the documented `form.setFieldError` path for server errors
 * (`mantine-form` skill, "server errors after submission").
 */
export function fieldErrorsFrom(error: unknown, paths: readonly string[]): Record<string, string> {
  if (!error || typeof error !== 'object') return {};
  const { code, data } = error as { code?: unknown; data?: unknown };
  if (code !== 'BAD_REQUEST' || !data || typeof data !== 'object') return {};
  const issues = (data as { issues?: unknown }).issues;
  if (!Array.isArray(issues)) return {};
  const errors: Record<string, string> = {};
  for (const issue of issues as ValidationIssue[]) {
    const [first] = Array.isArray(issue.path) ? issue.path : [];
    const path = typeof first === 'string' ? first : null;
    if (!path || !paths.includes(path)) continue;
    if (typeof issue.message !== 'string' || issue.message.trim().length === 0) continue;
    errors[path] = issue.message;
  }
  return errors;
}

/** The answer of a save that landed: nothing to put back on the inputs. */
export const savedAttempt = (): WriteAttempt => ({ saved: true, fieldErrors: {} });

/** A save that did not land, with the field errors it named (and none it did not). */
export function rejectedAttempt(error: unknown, paths: readonly string[]): WriteAttempt {
  return { saved: false, fieldErrors: fieldErrorsFrom(error, paths) };
}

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
