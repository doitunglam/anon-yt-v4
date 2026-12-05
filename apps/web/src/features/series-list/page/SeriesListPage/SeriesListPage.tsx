import type { ReactNode } from 'react';
import { Alert, Box, Button, Group, Paper, Skeleton, Stack, Text, Title } from '@mantine/core';
import { useDisclosure } from '@mantine/hooks';
import { PlusIcon } from '@phosphor-icons/react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { CreateSeriesInput, SeriesDetail } from '@aio/contract';
import { useApi } from '../../../../shared/api';
import { TID, UI, useActionToast } from '../../../../shared/ui';
import { SeriesListRow } from '../../components/SeriesListRow';
import { NewSeriesModal } from '../../modals/NewSeriesModal';
import { SERIES_LIST_ROW_LIMIT } from '../../model/seriesStatus';
import classes from './SeriesListPage.module.css';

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
 * the empty state (`No series yet`) and the flat, bounded rows. A bounded list shows the newest
 * `SERIES_LIST_ROW_LIMIT` rows and reveals the rest through `Show more` / `Show less` — never a
 * count the owner did not ask for (`RULE-concise-copy`).
 *
 * `New series` opens `NewSeriesModal`; a confirmed create closes it, toasts `Series created` on the
 * page and opens the created series (P2-R5 creation dialog).
 */
export function SeriesListPage({ channelId, onSelectSeries }: SeriesListPageProps): ReactNode {
  const { client, orpc } = useApi();
  const queryClient = useQueryClient();
  const { runWithToast } = useActionToast();
  const [dialogOpened, dialog] = useDisclosure(false);
  const [expanded, expand] = useDisclosure(false);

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
  const visible = expanded ? series : series.slice(0, SERIES_LIST_ROW_LIMIT);
  const canExpand = series.length > SERIES_LIST_ROW_LIMIT;

  const handleCreate = (input: CreateSeriesInput): Promise<SeriesDetail> =>
    runWithToast(
      () => createSeries.mutateAsync(input),
      {
        pending: 'Creating series…',
        success: 'Series created',
        errorPrefix: 'Series not created',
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
          <Stack gap="xs" data-testid={TID.channelsLoadingSkeleton}>
            <Text size="sm" c="dimmed">
              Loading series…
            </Text>
            {[0, 1].map((index) => (
              <Skeleton key={index} height={52} radius="md" />
            ))}
          </Stack>
        ) : null}

        {seriesQuery.isError ? (
          <Alert color="red" variant="light" title="Could not load series" role="alert">
            {`Could not load series: ${errorMessage(seriesQuery.error)}`}
          </Alert>
        ) : null}

        {seriesQuery.isSuccess && series.length === 0 ? (
          <Paper withBorder p="lg" data-testid={TID.channelsEmptyState}>
            <Text size="sm" c="dimmed">
              No series yet
            </Text>
          </Paper>
        ) : null}

        {series.length > 0 ? (
          <Stack gap="xs">
            <Stack component="ul" gap="xs" className={classes.rows}>
              {visible.map((item) => (
                <SeriesListRow
                  key={item.id}
                  series={item}
                  onSelectSeries={onSelectSeries}
                />
              ))}
            </Stack>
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

      <NewSeriesModal
        opened={dialogOpened}
        channelId={channelId}
        onClose={dialog.close}
        createSeries={handleCreate}
        onCreated={(created) => {
          onSelectSeries?.(created.id);
        }}
      />
    </Stack>
  );
}
