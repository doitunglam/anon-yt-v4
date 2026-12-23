import type { ReactNode } from 'react';
import { Alert, Box, Button, Group, Stack, Title } from '@mantine/core';
import { useDisclosure } from '@mantine/hooks';
import { PlusIcon } from '@phosphor-icons/react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { CreateSeriesInput, SeriesDetail } from '@aio/contract';
import { useApi, useNewItemDefaults } from '../../../../shared/api';
import {
  EntityCardGrid,
  EntityListEmpty,
  EntityListLoading,
  TID,
  UI,
  useActionToast,
} from '../../../../shared/ui';
import { SeriesCard } from '../../components/SeriesCard';
import { NewSeriesModal } from '../../modals/NewSeriesModal';

export interface SeriesListPageProps {
  channelId: string;
  /** Opens the created series (`REQ-series-013.S1`); the route navigates to its detail. */
  onSelectSeries?: (seriesId: string) => void;
}

function errorMessage(error: unknown): string {
  return error instanceof Error && error.message.trim().length > 0
    ? error.message
    : 'Unknown error';
}

/**
 * The channel's Series list at `/channels/$channelId/series` (`REQ-series-013`, `REQ-series-ui-001`,
 * `docs/ui-guide.md` §12.6).
 *
 * One job per view: the owner scans the series of the selected channel and starts a new one. The
 * page owns its one `h1`, the primary `New series` action, the loading skeleton, the error alert,
 * the empty state (`No series yet`) and the same card grid as the Channels page
 * (`RULE-entity-list`) — never a count the owner did not ask for (`RULE-concise-copy`).
 *
 * `New series` opens `NewSeriesModal`; a confirmed create closes it, toasts `Series created` on the
 * page and opens the created series (P2-R5 creation dialog).
 */
export function SeriesListPage({ channelId, onSelectSeries }: SeriesListPageProps): ReactNode {
  const { client, orpc } = useApi();
  const queryClient = useQueryClient();
  const { episodesPerSeries } = useNewItemDefaults();
  const { runWithToast } = useActionToast();
  const [dialogOpened, dialog] = useDisclosure(false);

  const seriesQuery = useQuery({
    // The key comes from the oRPC utilities (never a string key) while the fake servers' spies see
    // exactly the input the page sends (RULE-orpc-query, REQ-series-013).
    queryKey: orpc.series.list.key({ type: 'query', input: { channelId } }),
    queryFn: () => client.series.list({ channelId }),
  });

  const createSeries = useMutation(
    orpc.series.create.mutationOptions({
      onSuccess: async () => {
        await queryClient.invalidateQueries({ queryKey: orpc.series.list.key() });
        await queryClient.invalidateQueries({ queryKey: orpc.channels.key() });
      },
    }),
  );

  const series = seriesQuery.data ?? [];

  const handleCreate = (input: CreateSeriesInput): Promise<SeriesDetail> =>
    runWithToast(
      () => createSeries.mutateAsync(input),
      {
        pending: 'Creating series…',
        success: 'Series created',
        errorPrefix: 'Could not create series',
      },
      // The refusal is shown in place, beside the kept draft (REQ-series-013 N1), so the dialog does
      // not also stack a second copy of the same sentence in a toast.
      { quietError: () => true },
    );

  return (
    <Stack gap="lg">
      <Group justify="space-between" align="flex-end" wrap="wrap" gap="md">
        <Title order={1} id="series-list-heading">
          {UI.seriesListHeading.name}
        </Title>
        <Button
          variant="filled"
          leftSection={<PlusIcon size={16} />}
          mih={{ base: 44, sm: 'auto' }}
          onClick={dialog.open}
        >
          {UI.newSeriesButton.name}
        </Button>
      </Group>

      <Box component="section" aria-labelledby="series-list-heading">
        {seriesQuery.isLoading ? (
          <EntityListLoading label="Loading series…" testId={TID.channelsLoadingSkeleton} />
        ) : null}

        {seriesQuery.isError ? (
          <Alert color="red" variant="light" title="Could not load series" role="alert">
            {`Could not load series: ${errorMessage(seriesQuery.error)}`}
          </Alert>
        ) : null}

        {seriesQuery.isSuccess && series.length === 0 ? (
          <EntityListEmpty
            message="No series yet"
            newLabel={UI.newSeriesButton.name}
            onNew={dialog.open}
            testId={TID.channelsEmptyState}
          />
        ) : null}

        {series.length > 0 ? (
          <EntityCardGrid newLabel={UI.newSeriesButton.name} onNew={dialog.open}>
            {series.map((item) => (
              <SeriesCard key={item.id} series={item} onSelectSeries={onSelectSeries} />
            ))}
          </EntityCardGrid>
        ) : null}
      </Box>

      <NewSeriesModal
        opened={dialogOpened}
        channelId={channelId}
        onClose={dialog.close}
        createSeries={handleCreate}
        defaultEpisodeCount={episodesPerSeries}
        onCreated={(created) => {
          onSelectSeries?.(created.id);
        }}
      />
    </Stack>
  );
}
