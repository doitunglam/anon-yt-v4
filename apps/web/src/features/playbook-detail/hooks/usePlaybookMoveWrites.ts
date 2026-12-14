import { useCallback, useMemo, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { CreateMoveUseInput, MoveDetail, MoveUse, ReviseMoveOutput } from '@aio/contract';
import { useApi } from '../../../shared/api';
import { toastReason, useActionToast } from '../../../shared/ui';

/**
 * The one write path of the move detail page (`RULE-single-writer`, `REQ-playbook-014` M2/M4,
 * `REQ-playbook-ui-004` M8/M9, `REQ-playbook-ui-009.M3`).
 *
 * Every action — build, approve, reject, retry, revise, add move use — goes through one in-flight
 * lock: while any of them is pending every action control is disabled and a second attempt sends
 * nothing (`N5`).
 *
 * Each write settles one `useActionToast` lifecycle (pending → concise success or the server's
 * reason) and then re-reads `playbook.getMove`, so the page shows the server's state, never an
 * optimistic one (`N3`). A failed re-read after a confirmed action is its own `Refresh failed:
 * <reason>` error beside the success, never folded into it (`N6`); after an action error the page
 * re-reads too, and a failed re-read is still reported.
 */

export interface WriteOutcome<T> {
  /** False when the action was refused, or when another write was already pending. */
  ok: boolean;
  result?: T;
  reason?: string;
}

export interface PlaybookMoveWrites {
  writePending: boolean;
  buildVersion: (versionId: string) => Promise<WriteOutcome<unknown>>;
  approveVersion: (versionId: string) => Promise<WriteOutcome<unknown>>;
  rejectVersion: (versionId: string) => Promise<WriteOutcome<unknown>>;
  retryBuild: (versionId: string) => Promise<WriteOutcome<unknown>>;
  reviseMove: (notes: string) => Promise<WriteOutcome<ReviseMoveOutput>>;
  createMoveUse: (input: CreateMoveUseInput) => Promise<WriteOutcome<MoveUse>>;
}

interface Messages {
  pending: string;
  success: string;
  errorPrefix: string;
}

export function usePlaybookMoveWrites(moveId: string): PlaybookMoveWrites {
  const { client, orpc } = useApi();
  const queryClient = useQueryClient();
  const { runWithToast, notify } = useActionToast();

  const pendingRef = useRef(false);
  const [writePending, setWritePending] = useState(false);

  const run = useCallback(
    async <T>(
      action: () => Promise<T>,
      messages: Messages,
      options: { refreshUses?: boolean } = {},
    ): Promise<WriteOutcome<T>> => {
      if (pendingRef.current) return { ok: false };
      pendingRef.current = true;
      setWritePending(true);

      /** Re-reads the move; answers the server's reason when that read fails. */
      const refresh = async (): Promise<string | null> => {
        if (options.refreshUses) {
          // A recorded use appears in `Move uses` from a fresh server read, without a reload.
          await queryClient.invalidateQueries({ queryKey: orpc.playbook.listMoveUses.key() });
        }
        try {
          const fresh: MoveDetail = await client.playbook.getMove({ moveId });
          queryClient.setQueryData(orpc.playbook.getMove.queryKey({ input: { moveId } }), fresh);
          return null;
        } catch (error) {
          return toastReason(error);
        }
      };

      try {
        const settled = await runWithToast(async () => {
          const result = await action();
          const refreshReason = await refresh();
          return { result, refreshReason };
        }, messages);
        if (settled.refreshReason !== null) {
          notify('error', `Refresh failed: ${settled.refreshReason}`);
        }
        return { ok: true, result: settled.result };
      } catch (error) {
        const reason = toastReason(error);
        const refreshReason = await refresh();
        if (refreshReason !== null) notify('error', `Refresh failed: ${refreshReason}`);
        return { ok: false, reason };
      } finally {
        pendingRef.current = false;
        setWritePending(false);
      }
    },
    [client, moveId, notify, orpc, queryClient, runWithToast],
  );

  const buildVersion = useCallback(
    (versionId: string) =>
      run(() => client.playbook.buildVersion({ versionId }), {
        pending: 'Starting build…',
        success: 'Build started',
        errorPrefix: 'Failed to start build',
      }),
    [client, run],
  );

  const approveVersion = useCallback(
    (versionId: string) =>
      run(() => client.playbook.approveVersion({ versionId }), {
        pending: 'Submitting approval…',
        success: 'Approval submitted',
        errorPrefix: 'Failed to approve move version',
      }),
    [client, run],
  );

  const rejectVersion = useCallback(
    (versionId: string) =>
      run(() => client.playbook.rejectVersion({ versionId }), {
        pending: 'Rejecting version…',
        success: 'Version rejected',
        errorPrefix: 'Failed to reject move version',
      }),
    [client, run],
  );

  const retryBuild = useCallback(
    (versionId: string) =>
      run(() => client.playbook.retryMoveBuild({ versionId }), {
        pending: 'Retrying failed task…',
        success: 'Retry started',
        errorPrefix: 'Failed to retry build',
      }),
    [client, run],
  );

  const reviseMove = useCallback(
    (notes: string) =>
      run(() => client.playbook.reviseMove({ moveId, notes }), {
        pending: 'Starting revision…',
        success: 'Revision started',
        errorPrefix: 'Failed to revise move',
      }),
    [client, moveId, run],
  );

  const createMoveUse = useCallback(
    (input: CreateMoveUseInput) =>
      run(
        () => client.playbook.createMoveUse(input),
        {
          pending: 'Creating move use…',
          success: 'Move use created',
          errorPrefix: 'Failed to create move use',
        },
        { refreshUses: true },
      ),
    [client, run],
  );

  return useMemo(
    () => ({
      writePending,
      buildVersion,
      approveVersion,
      rejectVersion,
      retryBuild,
      reviseMove,
      createMoveUse,
    }),
    [
      approveVersion,
      buildVersion,
      createMoveUse,
      rejectVersion,
      retryBuild,
      reviseMove,
      writePending,
    ],
  );
}
