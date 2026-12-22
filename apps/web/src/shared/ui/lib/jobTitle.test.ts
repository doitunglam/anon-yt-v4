import { describe, expect, it } from 'vitest';
import { jobTitle, shortRunId } from './jobTitle';

const RUN = '5b1f0c1e-1111-4222-8333-444455556666';

describe('jobTitle', () => {
  it.each([
    ['series_plan', 'Series plan'],
    ['playbook-move', 'Playbook move'],
    ['episode', 'Episode production'],
  ] as const)('names a %s run by its work, not its internal prompt key', (kind, title) => {
    expect(jobTitle({ kind, prompt: `${kind}:${RUN}` })).toBe(title);
  });

  it('names a job the owner started by its prompt and an empty one Job', () => {
    expect(jobTitle({ kind: 'job', prompt: '  Summarise the filing ' })).toBe(
      'Summarise the filing',
    );
    expect(jobTitle({ kind: 'job', prompt: ' ' })).toBe('Job');
  });
});

describe('shortRunId', () => {
  it('shortens a uuid to its first group and leaves any other id alone', () => {
    expect(shortRunId(RUN)).toBe('5b1f0c1e');
    expect(shortRunId('run_42')).toBe('run_42');
  });
});
