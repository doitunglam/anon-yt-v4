/**
 * Isolation-slot environment, read once for every harness (docs/testing-guide.md §7).
 *
 * Both e2e layers and the visual layer ask this module for their slot values: a run either gets an
 * explicit slot from the shell or stops before it touches a database, a queue or a port. There is no
 * default slot, because the default would be another worker's slot on this shared machine, and
 * there is no `.env` fallback for the same reason: `.env` holds the developer's own `pnpm dev`
 * stack, which a test run must never clear.
 */

/** The variables each harness needs. Visual is kept apart: it never reaches Postgres or Redis. */
export const E2E_SLOT_ENV = [
  'E2E_API_PORT',
  'E2E_WEB_PORT',
  'E2E_REDIS_URL',
  'E2E_DB_PREFIX',
] as const;
export const VISUAL_SLOT_ENV = ['VISUAL_PORT', 'VISUAL_BASE_URL'] as const;

export type E2eSlotEnvName = (typeof E2E_SLOT_ENV)[number];
export type VisualSlotEnvName = (typeof VISUAL_SLOT_ENV)[number];

/** One line a person can paste: the exports the failing run needs. */
function exportHint(names: readonly string[]): string {
  const example: Record<string, string> = {
    E2E_API_PORT: '4201',
    E2E_WEB_PORT: '4202',
    E2E_REDIS_URL: 'redis://127.0.0.1:16379/8',
    REDIS_URL: 'redis://127.0.0.1:16379/8',
    E2E_DB_PREFIX: 'zz_a_',
    VISUAL_PORT: '6252',
    VISUAL_BASE_URL: 'http://127.0.0.1:6252',
  };
  return names.map((name) => `export ${name}=${example[name] ?? '<value>'}`).join(' ');
}

/**
 * Reads the named variables, or throws one error listing every missing one and the exact exports to
 * set. `layer` names the harness in the message (`web e2e`, `api e2e`, `visual`).
 */
export function requireIsolationEnv<Name extends string>(
  names: readonly Name[],
  layer: string,
  env: NodeJS.ProcessEnv = process.env,
): Record<Name, string> {
  const missing = names.filter((name) => {
    const value = env[name]?.trim();
    return value === undefined || value === '';
  });
  if (missing.length > 0) {
    throw new Error(
      `${layer} needs its isolation slot from the shell, and ${missing.join(', ')} ${missing.length === 1 ? 'is' : 'are'} not set. ` +
        `Export ${missing.length === 1 ? 'it' : 'them'} before running this layer: ${exportHint(missing)} (never another worker's slot; the harness does not read these from .env or fall back to a default slot).`,
    );
  }
  const values = {} as Record<Name, string>;
  for (const name of names) {
    values[name] = env[name]!.trim();
  }
  return values;
}

/** A port from its variable, or a readable refusal (never a fallback). */
export function requirePort(value: string, name: string): number {
  const port = Number.parseInt(value, 10);
  if (!Number.isInteger(port) || port <= 0 || port > 65535 || String(port) !== value) {
    throw new Error(`Invalid ${name} "${value}": expected a port number between 1 and 65535`);
  }
  return port;
}

/** A slot's throwaway-database prefix, always ending in `_` so two slots never share a name. */
export function requireDatabasePrefix(value: string): string {
  const raw = value.trim();
  const prefix = raw.endsWith('_') ? raw : `${raw}_`;
  if (!/^zz_[a-z0-9]+_$/.test(prefix)) {
    throw new Error(
      `Invalid E2E_DB_PREFIX "${raw}": a slot prefix looks like "zz_a_" (lowercase letters and digits)`,
    );
  }
  return prefix;
}

export interface VisualSlot {
  /** Port the visual layer serves the built Storybook on. */
  port: number;
  /** URL the BackstopJS container reaches that server at. */
  baseUrl: string;
}

/**
 * The visual slot (`VISUAL_PORT` and `VISUAL_BASE_URL`), or one refusal listing what to export. The
 * two must name the same server: `VISUAL_BASE_URL` carries no port of its own otherwise, and a
 * capture against a base URL that is not the server this run started would compare the wrong pages.
 */
export function requireVisualSlot(env: NodeJS.ProcessEnv = process.env): VisualSlot {
  const { VISUAL_PORT, VISUAL_BASE_URL } = requireIsolationEnv(VISUAL_SLOT_ENV, 'visual', env);
  const port = requirePort(VISUAL_PORT, 'VISUAL_PORT');
  let baseUrl: URL;
  try {
    baseUrl = new URL(VISUAL_BASE_URL);
  } catch {
    throw new Error(`Invalid VISUAL_BASE_URL "${VISUAL_BASE_URL}": expected an http(s) URL`);
  }
  const basePort =
    baseUrl.port === '' ? (baseUrl.protocol === 'https:' ? 443 : 80) : Number(baseUrl.port);
  if (basePort !== port) {
    throw new Error(
      `VISUAL_BASE_URL "${VISUAL_BASE_URL}" does not point at VISUAL_PORT ${port}: the visual layer serves and captures the same slot port`,
    );
  }
  return { port, baseUrl: VISUAL_BASE_URL };
}
