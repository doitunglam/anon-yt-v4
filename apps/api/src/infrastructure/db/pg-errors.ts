import type { DatabaseError } from 'pg';

/**
 * One Postgres error code a repository maps to a domain error, as `pg` reports it: the SQLSTATE,
 * the constraint that refused the write (for a unique or foreign-key violation) and the table.
 */
export interface PgErrorDetail {
  code: string;
  constraint: string | null;
  table: string | null;
}

const MAX_CAUSE_DEPTH = 8;

/** The `code`/`constraint`/`table` of a pg error, or null for anything that is not one. */
function detailOf(value: unknown): PgErrorDetail | null {
  if (typeof value !== 'object' || value === null) {
    return null;
  }
  const candidate = value as Partial<DatabaseError> & { code?: unknown };
  if (typeof candidate.code !== 'string' || candidate.code.length === 0) {
    return null;
  }
  return {
    code: candidate.code,
    constraint: typeof candidate.constraint === 'string' ? candidate.constraint : null,
    table: typeof candidate.table === 'string' ? candidate.table : null,
  };
}

/**
 * The Postgres error behind `error`, walking the `cause` chain.
 *
 * Drizzle's node-postgres driver does not rethrow the `pg` error: it wraps it in a
 * `DrizzleQueryError` whose own `code` is undefined and whose `cause` is the `DatabaseError`
 * carrying the SQLSTATE (design.md → Definitions → _Driver wrapping_). Reading `code` off the
 * thrown value alone therefore never sees a SQLSTATE, which is how a concurrent duplicate key
 * escaped as a 500 instead of a domain CONFLICT (REQ-playbook-017 M1, N1).
 */
export function pgErrorDetail(error: unknown): PgErrorDetail | null {
  let current: unknown = error;
  for (let depth = 0; depth < MAX_CAUSE_DEPTH; depth += 1) {
    // The first level that carries a SQLSTATE is the driver's own error; anything above it is a
    // wrapper that only exists to say which query failed.
    const detail = detailOf(current);
    if (detail) return detail;
    if (typeof current !== 'object' || current === null || !('cause' in current)) {
      return null;
    }
    current = (current as { cause: unknown }).cause;
  }
  return null;
}

/**
 * True when `error` (or a wrapped cause) is Postgres `unique_violation` (23505). With
 * `constraint` given, it must be that constraint's violation, so one repository can distinguish
 * two unique keys of the same table.
 */
export function isUniqueViolation(error: unknown, constraint?: string): boolean {
  const detail = pgErrorDetail(error);
  if (!detail || detail.code !== '23505') return false;
  return constraint === undefined || detail.constraint === constraint;
}

/** True when `error` (or a wrapped cause) is Postgres `foreign_key_violation` (23503). */
export function isForeignKeyViolation(error: unknown, constraint?: string): boolean {
  const detail = pgErrorDetail(error);
  if (!detail || detail.code !== '23503') return false;
  return constraint === undefined || detail.constraint === constraint;
}

/** The constraint name of a unique or foreign-key violation, or null for any other error. */
export function violatingConstraint(error: unknown): string | null {
  return pgErrorDetail(error)?.constraint ?? null;
}
