import { useState, type ReactNode } from 'react';
import {
  Alert,
  Box,
  Button,
  Group,
  Paper,
  SimpleGrid,
  Skeleton,
  Stack,
  Text,
  Title,
} from '@mantine/core';
import { useDisclosure } from '@mantine/hooks';
import { SparkleIcon } from '@phosphor-icons/react';
import { useQuery } from '@tanstack/react-query';
import type { ResolveSceneNeedOutput } from '@aio/contract';
import { useApi } from '../../../../shared/api';
import { InfoTip, TID, UI } from '../../../../shared/ui';
import { MoveCard } from '../../components/MoveCard';
import { SceneNeedMatchBanner, type MatchedMove } from '../../components/SceneNeedMatchBanner';
import { usePlaybookListWrites } from '../../hooks/usePlaybookListWrites';
import { TestSceneNeedModal } from '../../modals/TestSceneNeedModal';
import { PLAYBOOK_VISIBLE_MOVE_LIMIT, readErrorMessage } from '../../model/moveDisplay';
import classes from './PlaybookListPage.module.css';

export interface PlaybookListPageProps {
  /** Opens the move the owner chose; the route navigates to `/playbook/$moveId`. */
  onSelectMove?: (moveId: string) => void;
}

/** The banner's shape from a `pulled` resolution (`P3-R2`). */
function matchedMoveOf(result: ResolveSceneNeedOutput & { outcome: 'pulled' }): MatchedMove {
  return {
    moveId: result.matchedMove.moveId,
    name: result.matchedMove.name,
    versionNumber: result.matchedMove.versionNumber,
    suggestedVariant: result.suggestedVariant,
  };
}

/**
 * The global Playbook library at `/playbook` (`REQ-playbook-013`, `REQ-playbook-ui-001`,
 * `REQ-playbook-ui-002`, `docs/ui-guide.md` §12.6).
 *
 * One job per view: the owner scans the shared moves and tests a scene need. The page owns its one
 * `h1`, the single `Test scene need` primary action, and the four library states — layout-preserving
 * skeleton, the server's specific load error, `No moves yet` with the one creation action, and flat
 * `MoveCard`s. Twelve moves are bounded by `Show more` / `Show less`, never an inner scrollbar and
 * never a count.
 *
 * `Test scene need` opens `TestSceneNeedModal`: a pulled match stays on `/playbook` behind a focused
 * `Matched move` banner, while a created move opens its building `v1` through `onSelectMove`.
 */
export function PlaybookListPage({ onSelectMove }: PlaybookListPageProps): ReactNode {
  const { client, orpc } = useApi();
  const [sceneNeedOpened, sceneNeed] = useDisclosure(false);
  const [expanded, expand] = useDisclosure(false);
  const [matched, setMatched] = useState<MatchedMove | null>(null);
  const { resolveSceneNeed } = usePlaybookListWrites();

  const movesQuery = useQuery({
    // The key comes from the oRPC utilities, never a string (RULE-orpc-query); the fake servers'
    // spies see exactly the call the page makes.
    queryKey: orpc.playbook.listMoves.key({ type: 'query' }),
    queryFn: () => client.playbook.listMoves(),
  });

  const moves = movesQuery.data ?? [];
  const visibleMoves = expanded ? moves : moves.slice(0, PLAYBOOK_VISIBLE_MOVE_LIMIT);
  const canExpand = moves.length > PLAYBOOK_VISIBLE_MOVE_LIMIT;

  function handleResolved(result: ResolveSceneNeedOutput): void {
    sceneNeed.close();
    if (result.outcome === 'pulled') {
      setMatched(matchedMoveOf(result));
      return;
    }
    setMatched(null);
    onSelectMove?.(result.move.id);
  }

  return (
    <Stack gap="lg">
      <Group justify="space-between" align="flex-end" wrap="wrap" gap="md">
        <Group gap="xs" align="center">
          <Title order={1}>{UI.playbookHeading.name}</Title>
          <InfoTip
            subject="scene need"
            description="Name the beat you want covered. The playbook matches a shared move or builds a new one."
          />
        </Group>
        <Button
          variant="filled"
          leftSection={<SparkleIcon size={16} />}
          mih={{ base: 44, sm: 'auto' }}
          onClick={sceneNeed.open}
        >
          {UI.testSceneNeedButton.name}
        </Button>
      </Group>

      {matched ? <SceneNeedMatchBanner match={matched} onOpenMove={onSelectMove} /> : null}

      <Box component="section">
        {movesQuery.isLoading ? (
          <Stack gap="sm" data-testid={TID.playbookListLoading}>
            <Text size="sm" c="dimmed">
              Loading moves…
            </Text>
            <SimpleGrid cols={{ base: 1, md: 2 }} spacing="md">
              {[0, 1].map((index) => (
                <Skeleton key={index} height={150} radius="lg" />
              ))}
            </SimpleGrid>
          </Stack>
        ) : null}

        {movesQuery.isError ? (
          <Alert
            color="red"
            variant="light"
            title="Could not load moves"
            role="alert"
            data-testid={TID.playbookListError}
          >
            {`Could not load moves: ${readErrorMessage(movesQuery.error)}`}
          </Alert>
        ) : null}

        {movesQuery.isSuccess && moves.length === 0 ? (
          <Paper withBorder p="lg" data-testid={TID.playbookEmptyState}>
            <Text size="sm" c="dimmed">
              No moves yet
            </Text>
          </Paper>
        ) : null}

        {moves.length > 0 ? (
          <Stack gap="sm">
            <SimpleGrid
              cols={{ base: 1, md: 2 }}
              spacing="md"
              className={canExpand && !expanded ? classes.bounded : undefined}
            >
              {visibleMoves.map((move) => (
                <MoveCard key={move.moveId} move={move} onSelectMove={onSelectMove} />
              ))}
            </SimpleGrid>
            {canExpand ? (
              <Group justify="center">
                <Button variant="subtle" mih={{ base: 44, sm: 'auto' }} onClick={expand.toggle}>
                  {expanded ? UI.showLessButton.name : UI.showMoreButton.name}
                </Button>
              </Group>
            ) : null}
          </Stack>
        ) : null}
      </Box>

      <TestSceneNeedModal
        opened={sceneNeedOpened}
        onClose={sceneNeed.close}
        // The refusal belongs to the draft it refused, so the dialog states it in place and the
        // toast is not repeated as a second copy of the same sentence (RULE-action-toast's
        // `quietError`, RULE-explain).
        resolveSceneNeed={(input) => resolveSceneNeed(input, { errorHandledInPlace: true })}
        onResolved={handleResolved}
      />
    </Stack>
  );
}
