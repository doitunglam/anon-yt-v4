import { describe, expect, it } from 'vitest';
import { toastReason } from './useActionToast';

/**
 * The toast reason for a server refusal (REQ-channel-015.S2, M3: `"<prefix>: <server reason>"`).
 *
 * The API answers a rejected input with one shared envelope — code `BAD_REQUEST`, message
 * `"Input validation failed"`, and the rule that was broken under `data.issues`. The toast must
 * carry that rule (`"Description must be lean (at most 3 sentences and 500 characters)"`), not the
 * envelope's generic message; the Series and Playbook e2e tests keep the envelope itself pinned.
 */

/** An error shaped like the oRPC client's: `code`, `status`, `message` and optional `data`. */
class FakeOrpcError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly data?: unknown,
  ) {
    super(message);
    this.name = 'FakeOrpcError';
  }
}

describe('toastReason', () => {
  it('[REQ-channel-015.S2] a BAD_REQUEST with issues shows the first issue message, not the envelope', () => {
    const error = new FakeOrpcError('BAD_REQUEST', 'Input validation failed', {
      issues: [
        {
          code: 'custom',
          path: ['description'],
          message: 'Description must be lean (at most 3 sentences and 500 characters)',
        },
      ],
    });

    expect(toastReason(error)).toBe(
      'Description must be lean (at most 3 sentences and 500 characters)',
    );
  });

  it('[REQ-channel-015.S2] the first issue wins when the server reports several', () => {
    const error = new FakeOrpcError('BAD_REQUEST', 'Input validation failed', {
      issues: [
        { code: 'too_small', path: ['name'], message: 'Channel name is required' },
        { code: 'custom', path: ['description'], message: 'Description must be lean' },
      ],
    });

    expect(toastReason(error)).toBe('Channel name is required');
  });

  it('[REQ-channel-015.S2] a BAD_REQUEST without a usable issue keeps the envelope message', () => {
    const issuesMissing = new FakeOrpcError('BAD_REQUEST', 'Input validation failed');
    const issuesEmpty = new FakeOrpcError('BAD_REQUEST', 'Input validation failed', { issues: [] });
    const issueWithoutMessage = new FakeOrpcError('BAD_REQUEST', 'Input validation failed', {
      issues: [{ code: 'custom', path: ['name'], message: '   ' }],
    });

    expect(toastReason(issuesMissing)).toBe('Input validation failed');
    expect(toastReason(issuesEmpty)).toBe('Input validation failed');
    expect(toastReason(issueWithoutMessage)).toBe('Input validation failed');
  });

  it('[REQ-channel-015.S2] an error that is not a validation refusal keeps its own message', () => {
    const conflict = new FakeOrpcError('CONFLICT', 'Output plan changed elsewhere', {
      issues: [{ code: 'custom', path: ['types'], message: 'not a validation issue' }],
    });
    const notFound = new FakeOrpcError('NOT_FOUND', 'Channel not found');
    const plain = new Error('Database unavailable');

    expect(toastReason(conflict)).toBe('Output plan changed elsewhere');
    expect(toastReason(notFound)).toBe('Channel not found');
    expect(toastReason(plain)).toBe('Database unavailable');
  });

  it('[REQ-channel-015.S2] a rejection that carries no message is reported as unexpected', () => {
    expect(toastReason(undefined)).toBe('Unexpected error');
    expect(toastReason(new Error('   '))).toBe('Unexpected error');
    expect(toastReason({ code: 'BAD_REQUEST' })).toBe('Unexpected error');
  });

  it('[REQ-channel-015.S2] a plain string rejection is its own reason', () => {
    expect(toastReason('boom')).toBe('boom');
    expect(toastReason('  ')).toBe('Unexpected error');
  });
});
