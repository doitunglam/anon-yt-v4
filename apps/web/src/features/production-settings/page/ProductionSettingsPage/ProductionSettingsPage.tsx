import {
  Alert,
  Box,
  Button,
  Group,
  NumberInput,
  Paper,
  Skeleton,
  Stack,
  Title,
} from '@mantine/core';
import { useForm } from '@mantine/form';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef } from 'react';
import { useApi } from '../../../../shared/api';
import { InfoTip, TID, useActionToast } from '../../../../shared/ui';
import classes from './ProductionSettingsPage.module.css';

/** Edits the admission limit for episode production. */
export function ProductionSettingsPage() {
  const { orpc } = useApi();
  const queryClient = useQueryClient();
  const { runWithToast } = useActionToast();
  const edited = useRef(false);
  const form = useForm({
    mode: 'controlled',
    initialValues: { episodesInProduction: 1 as number | string },
    validate: {
      episodesInProduction: (value) =>
        Number.isInteger(Number(value)) && Number(value) >= 1 && Number(value) <= 10
          ? null
          : 'Enter a whole number from 1 to 10',
    },
  });
  const settingsQuery = useQuery(orpc.production.getSettings.queryOptions());
  const update = useMutation(orpc.production.updateSettings.mutationOptions());

  useEffect(() => {
    if (settingsQuery.data && !edited.current) {
      form.setFieldValue('episodesInProduction', settingsQuery.data.episodesInProduction);
    }
  }, [settingsQuery.data]);

  const save = form.onSubmit(async ({ episodesInProduction }) => {
    try {
      await runWithToast(
        async () => {
          const updated = await update.mutateAsync({
            episodesInProduction: Number(episodesInProduction),
          });
          edited.current = false;
          form.setFieldValue('episodesInProduction', updated.episodesInProduction);
          await queryClient.invalidateQueries({ queryKey: orpc.production.getSettings.key() });
          return updated;
        },
        {
          pending: 'Saving production settings…',
          success: (updated) => `Episodes in production set to ${updated.episodesInProduction}`,
          errorPrefix: 'Could not save production settings',
        },
      );
    } catch {
      // The toast reports the error and the draft stays in place.
    }
  });

  return (
    <Stack>
      {!settingsQuery.isPending && (
        <Group gap="xs">
          <Title order={1}>Production settings</Title>
          <InfoTip
            subject="production settings"
            description="The limit controls how many episodes can be produced at once. Waiting episodes start when space becomes available."
          />
        </Group>
      )}
      {settingsQuery.isPending ? (
        <Skeleton h={120} data-testid={TID.settingsLoading} />
      ) : settingsQuery.isError ? (
        <Alert data-testid={TID.settingsLoadError} color="red">
          <Stack>
            {settingsQuery.error.message}
            <Button variant="default" onClick={() => void settingsQuery.refetch()}>
              Retry
            </Button>
          </Stack>
        </Alert>
      ) : (
        <Paper withBorder p="md">
          <Box component="form" onSubmit={save}>
            <Stack align="flex-start">
              <NumberInput
                label="Episodes in production (1–10)"
                min={1}
                max={10}
                clampBehavior="none"
                classNames={{ input: classes.touchInput }}
                {...form.getInputProps('episodesInProduction')}
                onChange={(value) => {
                  edited.current = true;
                  form.setFieldValue('episodesInProduction', value);
                }}
              />
              <Button
                variant="filled"
                type="submit"
                disabled={update.isPending}
                mih={{ base: 44, sm: 'auto' }}
              >
                {update.isPending ? 'Saving…' : 'Save'}
              </Button>
            </Stack>
          </Box>
        </Paper>
      )}
    </Stack>
  );
}
