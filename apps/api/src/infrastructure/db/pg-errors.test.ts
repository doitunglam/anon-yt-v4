import { describe, expect, it } from 'vitest';
import {
  isForeignKeyViolation,
  isUniqueViolation,
  pgErrorDetail,
  violatingConstraint,
} from './pg-errors.js';

/** The pg `DatabaseError` a failing statement raises, as node-postgres builds it. */
function databaseError(code: string, constraint?: string, table?: string): Error {
  const error = new Error(`pg error ${code}`) as Error & {
    code: string;
    constraint?: string;
    table?: string;
  };
  error.code = code;
  if (constraint !== undefined) error.constraint = constraint;
  if (table !== undefined) error.table = table;
  return error;
}

/** The wrapper drizzle's node-postgres driver rethrows a failed statement as. */
function drizzleQueryError(cause: unknown): Error {
  const error = new Error('Failed query: insert into "playbook_moves" …') as Error & {
    query: string;
    params: unknown[];
    cause: unknown;
  };
  error.query = 'insert into "playbook_moves" …';
  error.params = [];
  error.cause = cause;
  return error;
}

describe('pg-errors', () => {
  it('reads the SQLSTATE off a bare pg error', () => {
    const error = databaseError('23505', 'playbook_moves_key_uidx', 'playbook_moves');

    expect(pgErrorDetail(error)).toEqual({
      code: '23505',
      constraint: 'playbook_moves_key_uidx',
      table: 'playbook_moves',
    });
    expect(isUniqueViolation(error)).toBe(true);
    expect(isUniqueViolation(error, 'playbook_moves_key_uidx')).toBe(true);
    expect(violatingConstraint(error)).toBe('playbook_moves_key_uidx');
  });

  it('reads the SQLSTATE through the wrapper drizzle rethrows it as', () => {
    const wrapped = drizzleQueryError(
      databaseError('23505', 'playbook_moves_key_uidx', 'playbook_moves'),
    );

    // The wrapper itself carries no code: reading the thrown value alone never sees a SQLSTATE.
    expect((wrapped as { code?: string }).code).toBeUndefined();
    expect(pgErrorDetail(wrapped)).toEqual({
      code: '23505',
      constraint: 'playbook_moves_key_uidx',
      table: 'playbook_moves',
    });
    expect(isUniqueViolation(wrapped)).toBe(true);
    expect(isUniqueViolation(wrapped, 'playbook_moves_key_uidx')).toBe(true);
    expect(violatingConstraint(wrapped)).toBe('playbook_moves_key_uidx');
  });

  it('matches one constraint and refuses another, so two unique keys of one table stay distinct', () => {
    const otherKey = drizzleQueryError(databaseError('23505', 'channels_create_request_id_uidx'));

    expect(isUniqueViolation(otherKey)).toBe(true);
    expect(isUniqueViolation(otherKey, 'playbook_moves_key_uidx')).toBe(false);
    expect(violatingConstraint(otherKey)).toBe('channels_create_request_id_uidx');
  });

  it('does not treat another SQLSTATE, a plain error, or a missing cause as a unique violation', () => {
    const foreignKey = drizzleQueryError(
      databaseError('23503', 'playbook_move_uses_move_version_id_fkey', 'playbook_move_uses'),
    );
    const plain = new Error('connection refused');
    const nested = drizzleQueryError(
      drizzleQueryError(databaseError('23505', 'playbook_moves_key_uidx')),
    );

    expect(pgErrorDetail(foreignKey)).toEqual({
      code: '23503',
      constraint: 'playbook_move_uses_move_version_id_fkey',
      table: 'playbook_move_uses',
    });
    expect(isUniqueViolation(foreignKey)).toBe(false);
    expect(isForeignKeyViolation(foreignKey)).toBe(true);
    expect(isForeignKeyViolation(foreignKey, 'playbook_move_uses_move_version_id_fkey')).toBe(true);
    expect(isUniqueViolation(plain)).toBe(false);
    expect(pgErrorDetail(plain)).toBeNull();
    expect(violatingConstraint(plain)).toBeNull();
    expect(pgErrorDetail(undefined)).toBeNull();
    expect(pgErrorDetail(null)).toBeNull();
    expect(pgErrorDetail('23505')).toBeNull();
    // A doubled wrapper still resolves: the depth walk keeps going until it finds the code.
    expect(isUniqueViolation(nested, 'playbook_moves_key_uidx')).toBe(true);
  });

  it('stops walking a self-referential cause chain instead of looping', () => {
    const looping = new Error('wrapped') as Error & { cause?: unknown };
    looping.cause = looping;

    expect(pgErrorDetail(looping)).toBeNull();
  });
});
