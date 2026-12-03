/**
 * Startup guard for the worker's Postgres dependency.
 *
 * The worker writes `runs` / `run_events`, which the API's Drizzle migrations
 * create (`pnpm db:migrate`) — the worker no longer issues DDL of its own. In a
 * fresh environment the database can still be missing, being created, or not yet
 * migrated when the worker boots: the web e2e harness starts the API (which
 * creates and migrates the throwaway database) and the worker at the same time.
 * Waiting here turns that race into a bounded retry instead of a crash on boot.
 */

/**
 * Errors that waiting cannot fix: bad credentials or a database this role may
 * not open. Everything else is treated as "not ready yet" and retried, so a
 * code we did not anticipate degrades into a slow failure, never a fast one.
 */
const UNRECOVERABLE = new Set([
  '28P01', // invalid_password
  '28000', // invalid_authorization_specification
  '42501', // insufficient_privilege
]);

function isUnrecoverable(error: unknown): boolean {
  const code = (error as { code?: unknown } | null | undefined)?.code;
  return typeof code === 'string' && UNRECOVERABLE.has(code);
}

export interface WaitForPostgresOptions {
  /** Total time to keep retrying before giving up. `0` disables waiting (fail immediately). */
  timeoutMs: number;
  /** Delay between attempts. */
  intervalMs?: number;
  /** Called before each retry, so a waiting boot is visible in the log. */
  onRetry?: (error: unknown, attempt: number) => void;
  /** Injected sleep, so a unit test never waits on the wall clock. */
  sleep?: (ms: number) => Promise<void>;
}

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * Runs `probe` until it succeeds, or throws the last error once `timeoutMs` is
 * spent. Credential/authorization errors are rethrown at once: waiting cannot fix
 * them, and hiding them behind a timeout would only make the cause harder to see.
 */
export async function waitForPostgres(
  probe: () => Promise<void>,
  options: WaitForPostgresOptions,
): Promise<void> {
  const intervalMs = options.intervalMs ?? 500;
  const sleep = options.sleep ?? defaultSleep;
  const deadline = Date.now() + options.timeoutMs;

  for (let attempt = 1; ; attempt += 1) {
    try {
      await probe();
      return;
    } catch (error) {
      if (isUnrecoverable(error) || options.timeoutMs === 0 || Date.now() >= deadline) {
        throw error;
      }
      options.onRetry?.(error, attempt);
      await sleep(intervalMs);
    }
  }
}
