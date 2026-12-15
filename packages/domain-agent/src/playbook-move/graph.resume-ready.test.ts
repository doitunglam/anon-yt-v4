import { Command, INTERRUPT, MemorySaver } from '@langchain/langgraph';
import { describe, expect, it, vi } from 'vitest';
import { FakeMoveBuilderModel } from './fake-model.js';
import { buildPlaybookMoveGraph } from './graph.js';
import {
  MOVE_DEFAULT_CHECKLIST,
  type MoveSpecData,
  type PlaybookMovePersistencePort,
} from './ports.js';

const SPEC: MoveSpecData = {
  intent: 'Land one defining figure cleanly on screen.',
  evidenceTypes: ['magnitude'],
  useWhen: 'A single figure carries the beat.',
  avoidWhen: 'Comparing multiple figures side by side.',
  carries: 'graphic',
  family: 'document',
  slots: [{ name: 'value', material: 'figure', maxChars: 24, required: true }],
  variants: ['default'],
  beats: [{ name: 'land', anchor: 'number-spoken', timing: 'moderate', holdSec: 1.5 }],
};

describe('playbook-move approval resume', () => {
  // Regression (browser check): LangGraph re-runs an interrupted node on resume. When the
  // "ready for approval" write lived inside approval_gate, the approved resume flipped the
  // version's build_status back to 'ready' before finalize, so the UI dropped its live
  // stream and stayed on "Proposed" after the user clicked Approve.
  it.each([true, false])(
    'does not re-persist ready-for-approval when resuming (approved=%s)',
    async (approved) => {
      const calls: string[] = [];
      const persistencePort: PlaybookMovePersistencePort = {
        markReadyForApproval: vi.fn(async () => {
          calls.push('ready');
        }),
        markApproved: vi.fn(async () => {
          calls.push('approved');
        }),
      };
      const graph = buildPlaybookMoveGraph(new MemorySaver(), {
        modelPort: new FakeMoveBuilderModel({ failRound1: false }),
        persistencePort,
      });
      const thread = { configurable: { thread_id: `thread_resume_${approved}` } };

      const paused = await graph.invoke(
        {
          moveId: 'move_1',
          versionId: 'mv_1',
          key: 'number-lands',
          name: 'Number Lands',
          versionNumber: 1,
          mode: 'create',
          initialSpec: SPEC,
          checklist: [...MOVE_DEFAULT_CHECKLIST],
          maxRounds: 3,
        },
        thread,
      );
      expect(paused[INTERRUPT]).toBeDefined();
      expect(calls).toEqual(['ready']);

      const done = await graph.invoke(new Command({ resume: { approved } }), thread);
      expect(done.outcome).toBe(approved ? 'approved' : 'rejected');
      expect(calls).toEqual(approved ? ['ready', 'approved'] : ['ready']);
    },
  );
});
