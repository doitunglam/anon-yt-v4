import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ChannelsService } from '../../application/channels.service.js';
import { createTestDatabase, type TestDatabase } from '../../testing/pg-test-db.js';
import { createInMemoryChannels } from '../../testing/in-memory-channels.js';
import { DrizzleChannelRepository } from './drizzle-channel.repository.js';
import { DrizzleSeriesRepository } from './drizzle-series.repository.js';
import { DrizzleOpenProposalCounter } from './drizzle-assistant.repository.js';

/**
 * The open-proposal count on channel activity (REQ-ai-support-001 M3), against real Postgres:
 * `GET /channels/{id}` and `GET /channels` report `openProposals` for a channel that has an
 * `open` proposal, count one proposal once whatever its held actions, never count `applied` or
 * `discarded` proposals, and leave a channel with none exactly as it was.
 */

let t: TestDatabase;

beforeAll(async () => {
  t = await createTestDatabase();
}, 60_000);

afterAll(async () => {
  await t?.close();
});

let seq = 0;

/** Seeds a channel row plus one proposal of `status` with `actionCount` held channel actions. */
async function seedProposal(input: {
  channelId: string;
  proposalStatus: string;
  actionCount?: number;
  itemKind?: string;
}): Promise<void> {
  seq += 1;
  const threadId = `thr_${input.channelId}_${seq}`;
  const turnId = `turn_${input.channelId}_${seq}`;
  const runId = `run_${input.channelId}_${seq}`;
  const proposalId = `prop_${input.channelId}_${seq}`;
  await t.pool.query(
    `INSERT INTO channels (id, name, niche, description) VALUES ($1, $2, 'custom', 'Old desc')
     ON CONFLICT (id) DO NOTHING`,
    [input.channelId, `Channel ${input.channelId}`],
  );
  await t.pool.query(
    `INSERT INTO runs (id, status, prompt) VALUES ($1, 'completed', 'assistant turn')`,
    [runId],
  );
  await t.pool.query(`INSERT INTO assistant_threads (id) VALUES ($1)`, [threadId]);
  await t.pool.query(
    `INSERT INTO assistant_turns (id, thread_id, run_id, mode, status, user_message, proposal_id)
     VALUES ($1, $2, $3, 'propose', 'completed', 'Update channel', $4)`,
    [turnId, threadId, runId, proposalId],
  );
  await t.pool.query(
    `INSERT INTO assistant_proposals (id, thread_id, turn_id, mode, status, understood_request)
     VALUES ($1, $2, $3, 'propose', $4, $5::jsonb)`,
    [
      proposalId,
      threadId,
      turnId,
      input.proposalStatus,
      JSON.stringify({ summary: 'Update channel', intent: 'channel.update', mode: 'propose' }),
    ],
  );
  for (let order = 1; order <= (input.actionCount ?? 1); order += 1) {
    await t.pool.query(
      `INSERT INTO assistant_proposal_actions
         (id, proposal_id, "order", action_id, label, kind, item_kind, item_id, item_title, input, diff, status)
       VALUES ($1, $2, $3, 'channel.update', 'Update channel', 'quick-write', $4, $5, 'Label', '{}'::jsonb, '[]'::jsonb, 'held')`,
      [
        `act_${proposalId}_${order}`,
        proposalId,
        order,
        input.itemKind ?? 'channel',
        input.channelId,
      ],
    );
  }
}

/** The app's own ChannelsService over Postgres: the same wiring `AppModule` builds. */
function pgChannelsService(): ChannelsService {
  return new ChannelsService({
    channelRepository: new DrizzleChannelRepository(t.db),
    seriesRepository: new DrizzleSeriesRepository(t.db),
    openProposalCounter: new DrizzleOpenProposalCounter(t.db),
    idGenerator: { nextId: () => `ch_${++seq}` },
    clock: { now: () => new Date() },
  });
}

describe('DrizzleOpenProposalCounter / channel activity', () => {
  it('[REQ-ai-support-001.S3] a channel with one open proposal reports openProposals: 1 on its detail and in the list', async () => {
    const channelId = 'ch_open_001s3';
    await seedProposal({ channelId, proposalStatus: 'open', actionCount: 2 });
    const service = pgChannelsService();

    const detail = await service.getChannel({ channelId });
    expect(detail.activity).toMatchObject({ openProposals: 1 });
    // The proposal's actions are held: no domain write happened, so the description is untouched.
    expect(detail.description).toBe('Old desc');

    const listed = await service.listChannels();
    expect(listed.find((channel) => channel.id === channelId)?.activity).toMatchObject({
      openProposals: 1,
    });
  });

  it('[REQ-ai-support-001.S3] open proposals are counted once per channel and never for applied, discarded or another item kind', async () => {
    await seedProposal({ channelId: 'ch_open_multi', proposalStatus: 'open', actionCount: 3 });
    await seedProposal({ channelId: 'ch_open_multi', proposalStatus: 'open', actionCount: 1 });
    await seedProposal({ channelId: 'ch_open_multi', proposalStatus: 'applied', actionCount: 1 });
    await seedProposal({ channelId: 'ch_open_multi', proposalStatus: 'discarded', actionCount: 1 });
    // A series-targeted held action shares the id space but is not a channel proposal.
    await seedProposal({ channelId: 'ch_open_multi', proposalStatus: 'open', itemKind: 'series' });
    const service = pgChannelsService();

    expect((await service.getChannel({ channelId: 'ch_open_multi' })).activity.openProposals).toBe(
      2,
    );
  });

  it('[REQ-ai-support-001.N1] a channel with no open proposal keeps its activity exactly as before', async () => {
    await seedProposal({ channelId: 'ch_open_none', proposalStatus: 'applied', actionCount: 1 });
    const service = pgChannelsService();

    const detail = await service.getChannel({ channelId: 'ch_open_none' });
    expect(detail.activity).toEqual({
      producing: false,
      waitingCount: 0,
      activeItemsCount: 0,
    });
    expect(detail.activity).not.toHaveProperty('openProposals');
  });

  it('[REQ-ai-support-001.N1] a service with no proposal counter adds no openProposals field', async () => {
    // The unit double used by the channel suite wires no counter; the summary must stay unchanged
    // rather than reporting a made-up zero.
    const { service } = createInMemoryChannels();
    const created = await service.createChannel({ name: 'No Counter', niche: 'custom' });

    expect(created.activity).not.toHaveProperty('openProposals');
    expect((await service.listChannels())[0]?.activity).not.toHaveProperty('openProposals');
  });
});
