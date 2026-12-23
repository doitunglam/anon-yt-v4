import { useCallback } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { ResolveSceneNeedOutput, SceneNeedInput } from '@aio/contract';
import { useApi } from '../../../shared/api';
import { useActionToast } from '../../../shared/ui';

export interface ResolveSceneNeedOptions {
  /**
   * The caller shows a refusal itself, beside the draft it refused (the `Test scene need` dialog's
   * own error line). The pending toast still appears and a success still settles; only the failure
   * is not announced a second time in a toast.
   */
  errorHandledInPlace?: boolean;
}

export interface PlaybookListWrites {
  /**
   * Sends exactly one `playbook.resolveSceneNeed` for a `Test scene need` submit, refreshes the
   * library, and settles one toast: pending, then `Move matched` or `Move created`
   * (`REQ-playbook-ui-002.M3`–`M5`, `REQ-playbook-ui-009.M3`).
   */
  resolveSceneNeed: (
    input: SceneNeedInput,
    options?: ResolveSceneNeedOptions,
  ) => Promise<ResolveSceneNeedOutput>;
  /** True while the one scene-need request is in flight. */
  pending: boolean;
}

/**
 * The `/playbook` library's only writer (`RULE-single-writer`, `RULE-orpc-query`).
 *
 * The page's scene-need submit goes through this hook — never a bare `client.*` call from the page
 * or a string query key — so the one in-flight write, its invalidation and its toast live in one
 * place. A pulled match and a created move both refresh the list; only the created one enqueues a
 * build, which the page then opens (`P3-R2`).
 */
export function usePlaybookListWrites(): PlaybookListWrites {
  const { client, orpc } = useApi();
  const queryClient = useQueryClient();
  const { runWithToast } = useActionToast();

  const resolveMutation = useMutation(
    orpc.playbook.resolveSceneNeed.mutationOptions({
      // The hook sends the need itself: TanStack's default mutation function forwards its own
      // mutation context as the procedure's operation context, and this write has exactly one
      // payload — the `SceneNeedInput` validated by the contract.
      mutationFn: (input: SceneNeedInput) => client.playbook.resolveSceneNeed(input),
    }),
  );

  const resolveSceneNeed = useCallback(
    (input: SceneNeedInput, options: ResolveSceneNeedOptions = {}) =>
      runWithToast(
        async () => {
          const result = await resolveMutation.mutateAsync(input);
          await queryClient.invalidateQueries({ queryKey: orpc.playbook.listMoves.key() });
          return result;
        },
        {
          pending: 'Resolving scene need…',
          success: (result) => (result.outcome === 'pulled' ? 'Move matched' : 'Move created'),
          errorPrefix: 'Could not resolve scene need',
        },
        { quietError: () => options.errorHandledInPlace === true },
      ),
    [orpc, queryClient, resolveMutation, runWithToast],
  );

  return { resolveSceneNeed, pending: resolveMutation.isPending };
}
