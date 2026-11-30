import { ORPCError } from '@orpc/nest';
import { call } from '@orpc/server';
import { describe, expect, it, vi } from 'vitest';
import type { PlaybookService } from '../application/playbook.service.js';
import {
  InvalidPlaybookInputError,
  MoveNotFoundError,
  MoveVersionNotFoundError,
  PlaybookConflictError,
} from '../domain/playbook.js';
import { PlaybookController } from './playbook.controller.js';

describe('PlaybookController', () => {
  it('[REQ-playbook-001.S4] maps MoveNotFoundError and MoveVersionNotFoundError to NOT_FOUND', async () => {
    const mockService = {
      getMove: vi.fn(async () => {
        throw new MoveNotFoundError('move_missing');
      }),
      listMoveUses: vi.fn(async () => {
        throw new MoveVersionNotFoundError('mv_missing');
      }),
    } as unknown as PlaybookService;

    const controller = new PlaybookController(mockService);

    await expect(call(controller.getMove(), { moveId: 'move_missing' })).rejects.toSatisfy(
      (err: unknown) => err instanceof ORPCError && err.code === 'NOT_FOUND',
    );
    await expect(call(controller.listMoveUses(), { versionId: 'mv_missing' })).rejects.toSatisfy(
      (err: unknown) => err instanceof ORPCError && err.code === 'NOT_FOUND',
    );
  });

  it('[REQ-playbook-003.S4] maps PlaybookConflictError to CONFLICT and InvalidPlaybookInputError to BAD_REQUEST', async () => {
    const mockService = {
      rejectVersion: vi.fn(async () => {
        throw new PlaybookConflictError('Approved version is immutable');
      }),
      createMoveUse: vi.fn(async () => {
        throw new InvalidPlaybookInputError('Unknown variant');
      }),
    } as unknown as PlaybookService;

    const controller = new PlaybookController(mockService);

    await expect(call(controller.rejectVersion(), { versionId: 'mv_1' })).rejects.toSatisfy(
      (err: unknown) => err instanceof ORPCError && err.code === 'CONFLICT',
    );
    await expect(
      call(controller.createMoveUse(), {
        moveVersionId: 'mv_1',
        cutRef: 'cut_01',
        variant: 'bad',
        fills: [],
        anchors: [],
      }),
    ).rejects.toSatisfy((err: unknown) => err instanceof ORPCError && err.code === 'BAD_REQUEST');
  });
});
