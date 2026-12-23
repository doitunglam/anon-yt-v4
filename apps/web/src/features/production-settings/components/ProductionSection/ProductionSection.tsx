import type { ProductionSettings } from '@aio/contract';
import { Box, Button, Group, NumberInput, Paper, Stack, Title } from '@mantine/core';
import { useForm } from '@mantine/form';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef } from 'react';
import { useApi } from '../../../../shared/api';
import { InfoTip, UI, useActionToast } from '../../../../shared/ui';
import {
  changedSettings,
  INITIAL_DRAFT,
  PRODUCTION_FIELDS,
  savedMessage,
  VALIDATE_DRAFT,
} from '../../model/productionFields';
import classes from './ProductionSection.module.css';

/** The production values, saved together; only the changed ones are sent. */
export function ProductionSection({ stored }: { stored: ProductionSettings }) {
  const { orpc } = useApi();
  const queryClient = useQueryClient();
  const { runWithToast } = useActionToast();
  const edited = useRef(new Set<keyof ProductionSettings>());
  const form = useForm({
    mode: 'controlled',
    initialValues: { ...INITIAL_DRAFT, ...stored },
    validate: VALIDATE_DRAFT,
  });
  const update = useMutation(orpc.production.updateSettings.mutationOptions());
  const changes = changedSettings(form.values, stored, edited.current);
  const unchanged = Object.keys(changes).length === 0;

  // A refresh never overwrites a value the owner is editing.
  useEffect(() => {
    for (const { key } of PRODUCTION_FIELDS) {
      if (!edited.current.has(key)) form.setFieldValue(key, stored[key]);
    }
  }, [stored]);

  const save = form.onSubmit(async () => {
    if (unchanged) return;
    try {
      await runWithToast(
        async () => {
          const updated = await update.mutateAsync(changes);
          edited.current.clear();
          form.setValues(updated);
          queryClient.setQueryData(orpc.production.getSettings.queryKey(), updated);
          await queryClient.invalidateQueries({ queryKey: orpc.production.getSettings.key() });
          return updated;
        },
        {
          pending: 'Saving production settings…',
          success: (updated) => savedMessage(changes, updated),
          errorPrefix: 'Could not save production settings',
        },
      );
    } catch {
      // The toast reports the error and the draft stays in place.
    }
  });

  return (
    <Paper withBorder p="md" component="section" aria-label={UI.productionSettingsSection.name}>
      <Box component="form" onSubmit={save}>
        <Stack align="flex-start">
          <Group gap="xs">
            <Title order={2} size="h3">
              {UI.productionSettingsSection.name}
            </Title>
            <InfoTip
              subject="production settings"
              description="More review rounds means better checked work, but slower and more AI use. Runs already going keep their number. Waiting episodes start when space becomes available."
            />
          </Group>
          {PRODUCTION_FIELDS.map(({ key, label, description, limits }) => (
            <NumberInput
              key={key}
              label={label}
              description={description}
              descriptionProps={{ fz: 'xs' }}
              w="100%"
              maw="16rem"
              min={limits.min}
              max={limits.max}
              clampBehavior="none"
              classNames={{ input: classes.touchInput }}
              {...form.getInputProps(key)}
              onChange={(value) => {
                edited.current.add(key);
                form.setFieldValue(key, value);
              }}
            />
          ))}
          <Button
            variant="filled"
            type="submit"
            disabled={unchanged || update.isPending}
            mih={{ base: 44, sm: 'auto' }}
          >
            {update.isPending ? 'Saving…' : 'Save'}
          </Button>
        </Stack>
      </Box>
    </Paper>
  );
}
