import {
  SERIES_EPISODE_COUNT_MAX,
  SERIES_EPISODE_COUNT_MIN,
  type NewItemDefaults,
} from '@aio/contract';
import { Alert, Box, Button, NumberInput, Paper, Skeleton, Stack, Title } from '@mantine/core';
import { useForm } from '@mantine/form';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import { useApi } from '../../../../shared/api';
import { LanguageSelect, UI, useActionToast } from '../../../../shared/ui';
import {
  changedDefaults,
  savedDefaultsMessage,
  validateEpisodesPerSeries,
  type DefaultsDraft,
} from '../../model/newItemDefaults';
import classes from './NewItemDefaultsSection.module.css';

/** What the New channel and New series windows start with, saved together. */
export function NewItemDefaultsSection() {
  const { orpc } = useApi();
  const query = useQuery(orpc.newItemDefaults.get.queryOptions());

  return (
    <Paper withBorder p="md" component="section" aria-label={UI.newItemDefaultsSection.name}>
      <Stack>
        <Title order={2} size="h3">
          {UI.newItemDefaultsSection.name}
        </Title>
        {query.data ? (
          <DefaultsForm stored={query.data} />
        ) : query.isError ? (
          <Alert color="red">
            <Stack align="flex-start">
              {`Could not load defaults: ${query.error.message}`}
              <Button variant="default" onClick={() => void query.refetch()}>
                Retry
              </Button>
            </Stack>
          </Alert>
        ) : (
          <Skeleton h={120} />
        )}
      </Stack>
    </Paper>
  );
}

function DefaultsForm({ stored }: { stored: NewItemDefaults }) {
  const { orpc } = useApi();
  const queryClient = useQueryClient();
  const { runWithToast } = useActionToast();
  const form = useForm<DefaultsDraft>({
    mode: 'controlled',
    initialValues: stored,
    validate: { episodesPerSeries: validateEpisodesPerSeries },
  });
  const update = useMutation(orpc.newItemDefaults.update.mutationOptions());
  const changes = changedDefaults(form.values, stored);
  const unchanged = Object.keys(changes).length === 0;

  // A refresh never overwrites a value the owner is editing.
  useEffect(() => {
    const edited = {
      language: form.isDirty('language'),
      episodesPerSeries: form.isDirty('episodesPerSeries'),
    };
    const draft = form.getValues();
    form.setValues({
      language: edited.language ? draft.language : stored.language,
      episodesPerSeries: edited.episodesPerSeries
        ? draft.episodesPerSeries
        : stored.episodesPerSeries,
    });
    form.resetDirty(stored);
  }, [stored.language, stored.episodesPerSeries]);

  const save = form.onSubmit(async () => {
    if (unchanged) return;
    try {
      await runWithToast(
        async () => {
          const updated = await update.mutateAsync(changes);
          form.setValues(updated);
          form.resetDirty(updated);
          queryClient.setQueryData(orpc.newItemDefaults.get.queryKey(), updated);
          await queryClient.invalidateQueries({ queryKey: orpc.newItemDefaults.get.key() });
          return updated;
        },
        {
          pending: 'Saving defaults…',
          success: (updated) => savedDefaultsMessage(changes, updated),
          errorPrefix: 'Could not save defaults',
        },
      );
    } catch {
      // The toast reports the error and the draft stays in place.
    }
  });

  return (
    <Box component="form" onSubmit={save}>
      <Stack align="flex-start">
        <LanguageSelect
          label={UI.defaultLanguageInput.name}
          w="100%"
          maw="16rem"
          classNames={{ input: classes.touchInput }}
          {...form.getInputProps('language')}
        />
        <NumberInput
          label={UI.episodesPerSeriesInput.name}
          w="100%"
          maw="16rem"
          min={SERIES_EPISODE_COUNT_MIN}
          max={SERIES_EPISODE_COUNT_MAX}
          clampBehavior="none"
          allowDecimal={false}
          classNames={{ input: classes.touchInput }}
          {...form.getInputProps('episodesPerSeries')}
        />
        <Button
          variant="default"
          type="submit"
          disabled={unchanged || update.isPending}
          mih={{ base: 44, sm: 'auto' }}
        >
          {update.isPending ? 'Saving…' : UI.saveDefaultsButton.name}
        </Button>
      </Stack>
    </Box>
  );
}
