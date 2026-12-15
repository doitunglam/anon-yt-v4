import { describe, expect, it } from 'vitest';
import {
  PLAYBOOK_MOVE_RESUME_JOB,
  PLAYBOOK_MOVE_RETRY_JOB,
  PLAYBOOK_MOVE_START_JOB,
  PlaybookMoveJobDataSchema,
  PlaybookMoveResumeJobDataSchema,
  PlaybookMoveRetryJobDataSchema,
  PlaybookMoveStartJobDataSchema,
} from './index.js';

describe('@aio/agent-events playbook-move jobs', () => {
  it('[REQ-playbook-012.S3] validates playbook-move:start, playbook-move:resume, and playbook-move:retry BullMQ payloads', () => {
    expect(PLAYBOOK_MOVE_START_JOB).toBe('playbook-move:start');
    expect(PLAYBOOK_MOVE_RESUME_JOB).toBe('playbook-move:resume');
    expect(PLAYBOOK_MOVE_RETRY_JOB).toBe('playbook-move:retry');

    const startPayload = PlaybookMoveStartJobDataSchema.parse({
      kind: PLAYBOOK_MOVE_START_JOB,
      runId: 'run_pb_1',
      moveId: 'move_1',
      versionId: 'mv_1',
      key: 'number-lands',
      name: 'Number Lands',
      versionNumber: 1,
      mode: 'create',
      sceneNeed: {
        intent: 'Land one defining figure cleanly on screen',
        feel: 'impact',
        evidence: 'magnitude',
        materialKinds: ['figure', 'phrase'],
      },
      initialSpec: {
        intent: 'Land one defining figure cleanly on screen',
        evidenceTypes: ['magnitude'],
        useWhen: 'One figure carries the beat',
        avoidWhen: 'Comparing multiple numbers',
        carries: 'graphic',
        family: 'document',
        slots: [{ name: 'value', material: 'figure', maxChars: 24, required: true }],
        variants: ['default'],
        beats: [{ name: 'land', anchor: 'number-spoken', timing: 'moderate', holdSec: 1.5 }],
      },
      checklist: ['Move name, intent, and slots are general'],
    });
    expect(startPayload.maxRounds).toBe(3);
    expect(PlaybookMoveJobDataSchema.parse(startPayload).kind).toBe('playbook-move:start');

    const resumePayload = PlaybookMoveResumeJobDataSchema.parse({
      kind: PLAYBOOK_MOVE_RESUME_JOB,
      runId: 'run_pb_1',
      moveId: 'move_1',
      versionId: 'mv_1',
      approved: true,
      note: 'Clean beats',
    });
    expect(PlaybookMoveJobDataSchema.parse(resumePayload).kind).toBe('playbook-move:resume');

    const retryPayload = PlaybookMoveRetryJobDataSchema.parse({
      kind: PLAYBOOK_MOVE_RETRY_JOB,
      runId: 'run_pb_1',
      moveId: 'move_1',
      versionId: 'mv_1',
      failedTask: 'playbook.move.review',
      retryCount: 1,
    });
    expect(PlaybookMoveJobDataSchema.parse(retryPayload).kind).toBe('playbook-move:retry');
  });
});
