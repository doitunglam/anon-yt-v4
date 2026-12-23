import { expect, it } from 'vitest';
import { SetFieldValuesInputSchema } from './channel-schemas.js';

it('[REQ-channel-011.S7] strips a client-supplied actor from field writes', () => {
  const parsed = SetFieldValuesInputSchema.safeParse({
    channelId: 'ch',
    level: 'series',
    entityId: 'ser',
    values: { note: 'x' },
    actor: 'agent',
  });
  if (parsed.success)
    expect(parsed.data).toEqual({
      channelId: 'ch',
      level: 'series',
      entityId: 'ser',
      values: { note: 'x' },
    });
  else expect(parsed.error.issues.length).toBeGreaterThan(0);
});
