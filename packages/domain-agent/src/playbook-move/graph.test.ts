import { Command, INTERRUPT, MemorySaver } from '@langchain/langgraph';
import { describe, expect, it, vi } from 'vitest';
import { FakeMoveBuilderModel } from './fake-model.js';
import { buildPlaybookMoveGraph } from './graph.js';
import {
  MOVE_DEFAULT_CHECKLIST,
  PLAYBOOK_MOVE_GRAPH_VERSION,
  measureMoveDraft,
  type MoveSpecData,
  type PlaybookMovePersistencePort,
  type PlaybookMoveTaskName,
} from './ports.js';

const BASE_SPEC: MoveSpecData = {
  intent: 'Land one defining figure cleanly on screen.',
  evidenceTypes: ['magnitude'],
  useWhen: 'A single figure carries the beat.',
  avoidWhen: 'Comparing multiple figures side by side.',
  carries: 'graphic',
  family: 'document',
  slots: [
    { name: 'value', material: 'figure', maxChars: 24, required: true },
    { name: 'label', material: 'phrase', maxChars: 48, required: false },
  ],
  variants: ['default', 'compact'],
  beats: [{ name: 'land', anchor: 'number-spoken', timing: 'moderate', holdSec: 1.5 }],
};

describe('playbook-move LangGraph', () => {
  it('[REQ-playbook-007.S1] runs draft -> measure -> review -> revise -> measure -> review loop and records every round', async () => {
    expect(PLAYBOOK_MOVE_GRAPH_VERSION).toBe('1.0.0');
    expect(MOVE_DEFAULT_CHECKLIST).toHaveLength(5);

    const checkpointer = new MemorySaver();
    const model = new FakeMoveBuilderModel({ failRound1: true });
    const tasks: PlaybookMoveTaskName[] = [];
    const readyCalls: unknown[] = [];

    const persistencePort: PlaybookMovePersistencePort = {
      markReadyForApproval: vi.fn(async (input) => {
        readyCalls.push(input);
      }),
      markApproved: vi.fn(async () => {}),
    };

    const graph = buildPlaybookMoveGraph(checkpointer, {
      modelPort: model,
      persistencePort,
      observer: {
        onTaskStart: ({ taskName }) => {
          tasks.push(taskName);
        },
      },
    });

    const result = await graph.invoke(
      {
        moveId: 'move_1',
        versionId: 'mv_1',
        key: 'number-lands',
        name: 'Number Lands',
        versionNumber: 1,
        mode: 'create',
        initialSpec: BASE_SPEC,
        checklist: [...MOVE_DEFAULT_CHECKLIST],
        maxRounds: 3,
      },
      { configurable: { thread_id: 'thread_pb_loop' } },
    );

    expect(model.draftCalls).toBe(1);
    expect(model.reviewCalls).toBe(2);
    expect(model.reviseCalls).toBe(1);
    expect(tasks).toEqual([
      'playbook.move.draft',
      'playbook.move.measure',
      'playbook.move.review',
      'playbook.move.revise',
      'playbook.move.measure',
      'playbook.move.review',
    ]);
    expect(result.reviewRun?.passed).toBe(true);
    expect(result.reviewRun?.rounds).toHaveLength(2);
    expect(result.reviewRun?.rounds[0]?.allPassed).toBe(false);
    expect(result.reviewRun?.rounds[1]?.allPassed).toBe(true);
    expect(result.draft?.sample.narrationText.length).toBeGreaterThan(0);
    expect(readyCalls).toHaveLength(1);
  });

  it('[REQ-playbook-007.S2] measureMoveDraft flags digits in name, missing required slot fills, over-limit text, and invalid word indices', () => {
    const problems = measureMoveDraft('Q4 Revenue 2024', {
      ...BASE_SPEC,
      slots: [{ name: 'value', material: 'figure', maxChars: 4, required: true }],
      sample: {
        narrationText: 'Revenue grew fast.',
        variant: 'default',
        fills: [{ slot: 'value', kind: 'figure', text: '$4,200,000', refs: [] }],
        anchors: [{ beat: 'land', wordIndex: 99 }],
      },
    });

    expect(problems.length).toBeGreaterThanOrEqual(3);
  });

  it('[REQ-playbook-008.S1] stops unapproved without entering approval_gate when maxRounds is exhausted', async () => {
    const checkpointer = new MemorySaver();
    const model = new FakeMoveBuilderModel({ alwaysFailChecklist: true });
    const persistencePort: PlaybookMovePersistencePort = {
      markReadyForApproval: vi.fn(async () => {}),
      markApproved: vi.fn(async () => {}),
    };

    const graph = buildPlaybookMoveGraph(checkpointer, { modelPort: model, persistencePort });
    const result = await graph.invoke(
      {
        moveId: 'move_1',
        versionId: 'mv_1',
        key: 'number-lands',
        name: 'Number Lands',
        versionNumber: 1,
        mode: 'create',
        initialSpec: BASE_SPEC,
        checklist: [...MOVE_DEFAULT_CHECKLIST],
        maxRounds: 3,
      },
      { configurable: { thread_id: 'thread_pb_unapproved' } },
    );

    expect(result.outcome).toBe('unapproved');
    expect(result.checklistPassed).toBe(false);
    expect(result.reviewRun?.passed).toBe(false);
    expect(result.reviewRun?.rounds).toHaveLength(3);
    expect(result[INTERRUPT]).toBeUndefined();
    expect(persistencePort.markReadyForApproval).not.toHaveBeenCalled();
    expect(persistencePort.markApproved).not.toHaveBeenCalled();
  });

  it('[REQ-playbook-008.S3][REQ-playbook-009.S2] pauses at approval_gate (never auto-approves) and finalizes to approved on resume', async () => {
    const checkpointer = new MemorySaver();
    const model = new FakeMoveBuilderModel({ failRound1: false });
    const persistencePort: PlaybookMovePersistencePort = {
      markReadyForApproval: vi.fn(async () => {}),
      markApproved: vi.fn(async () => {}),
    };

    const graph = buildPlaybookMoveGraph(checkpointer, { modelPort: model, persistencePort });
    const thread = { configurable: { thread_id: 'thread_pb_approve' } };

    const paused = await graph.invoke(
      {
        moveId: 'move_1',
        versionId: 'mv_1',
        key: 'number-lands',
        name: 'Number Lands',
        versionNumber: 1,
        mode: 'create',
        initialSpec: BASE_SPEC,
        checklist: [...MOVE_DEFAULT_CHECKLIST],
        maxRounds: 3,
      },
      thread,
    );

    expect(paused[INTERRUPT]).toBeDefined();
    expect(paused.outcome).toBe('pending');
    expect(persistencePort.markReadyForApproval).toHaveBeenCalledTimes(1);
    expect(persistencePort.markApproved).not.toHaveBeenCalled();

    const finalized = await graph.invoke(
      new Command({ resume: { approved: true, note: 'Clean beats' } }),
      thread,
    );
    expect(finalized.outcome).toBe('approved');
    expect(persistencePort.markApproved).toHaveBeenCalledTimes(1);
  });

  it('[REQ-playbook-011.S1] resumes from checkpoint on transient node error without re-running draft', async () => {
    const checkpointer = new MemorySaver();
    const model = new FakeMoveBuilderModel({
      failRound1: false,
      failTaskOnce: 'playbook.move.review',
      failErrorMessage: 'Transient model timeout',
    });
    const persistencePort: PlaybookMovePersistencePort = {
      markReadyForApproval: vi.fn(async () => {}),
      markApproved: vi.fn(async () => {}),
    };

    const graph = buildPlaybookMoveGraph(checkpointer, { modelPort: model, persistencePort });
    const thread = { configurable: { thread_id: 'thread_pb_retry' } };

    await expect(
      graph.invoke(
        {
          moveId: 'move_1',
          versionId: 'mv_1',
          key: 'number-lands',
          name: 'Number Lands',
          versionNumber: 1,
          mode: 'create',
          initialSpec: BASE_SPEC,
          checklist: [...MOVE_DEFAULT_CHECKLIST],
          maxRounds: 3,
        },
        thread,
      ),
    ).rejects.toThrow(/Transient model timeout/);

    expect(model.draftCalls).toBe(1);

    const resumed = await graph.invoke(null, thread);
    expect(model.draftCalls).toBe(1);
    expect(resumed[INTERRUPT]).toBeDefined();
    expect(resumed.reviewRun?.passed).toBe(true);
  });
});
