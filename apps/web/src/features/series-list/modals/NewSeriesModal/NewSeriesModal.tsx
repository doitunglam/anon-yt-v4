import { useEffect, useState, type ReactNode } from 'react';
import { Alert, Button, Group, NumberInput, Stack, Text, Textarea, TextInput } from '@mantine/core';
import { useForm } from '@mantine/form';
import { useDisclosure } from '@mantine/hooks';
import {
  NEW_ITEM_DEFAULTS,
  SERIES_EPISODE_COUNT_MAX,
  SERIES_EPISODE_COUNT_MIN,
  SERIES_TITLE_MAX_CHARS,
  SERIES_TOPIC_MAX_CHARS,
  type CreateSeriesInput,
  type SeriesDetail,
} from '@aio/contract';
import {
  EditorModal,
  EditorModalFooter,
  UI,
  toastReason,
  useFormDefault,
} from '../../../../shared/ui';
import classes from './NewSeriesModal.module.css';

/** The dialog's own values, before they are normalised into `CreateSeriesInput`. */
export interface NewSeriesValues {
  title: string;
  topic: string;
  episodeCount: number | string;
}

export interface NewSeriesModalProps {
  opened: boolean;
  /** The series is created for this channel; the page never passes it twice. */
  channelId: string;
  /** The episode count the dialog starts with. */
  defaultEpisodeCount?: number;
  /** Requests a close that the dialog itself answered (clean, or the draft was discarded). */
  onClose: () => void;
  /** Sends exactly one `series.create` for this submit (`REQ-series-013.S1`). */
  createSeries: (input: CreateSeriesInput) => Promise<SeriesDetail>;
  /** Runs once the server confirmed the create: the page toasts and navigates (P2-R5). */
  onCreated: (series: SeriesDetail) => void | Promise<void>;
}

function clampEpisodeCount(value: number | string, fallback: number): number {
  const parsed = typeof value === 'number' ? value : Number.parseInt(value, 10);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(SERIES_EPISODE_COUNT_MAX, Math.max(SERIES_EPISODE_COUNT_MIN, Math.round(parsed)));
}

/**
 * The `New series` dialog (`REQ-series-013` S1/S2, `REQ-series-ui-001` S2/S6, P2-R5 creation
 * dialog; `docs/ui-guide.md` §4, `RULE-edit-in-modal`).
 *
 * An `@mantine/form` uncontrolled form inside the shared `EditorModal`: the title is required and
 * bounded by the contract's own limit, the topic by the server's topic limit, and the episode
 * target by the server's 1–20 range — validation runs before any request, so a blank form can never
 * send one. Submit disables every field and the primary button while the one request is pending,
 * and a refusal keeps the draft with the server's own specific reason in place.
 *
 * A create is a *creation* dialog (P2-R5): on success the page closes it, toasts, and navigates to
 * the created series. Closing with a dirty draft confirms in place (`Discard changes` /
 * `Keep editing`) before the draft is lost (`REQ-series-ui-001.S6`).
 */
export function NewSeriesModal({
  opened,
  channelId,
  onClose,
  createSeries,
  onCreated,
  defaultEpisodeCount = NEW_ITEM_DEFAULTS.episodesPerSeries,
}: NewSeriesModalProps): ReactNode {
  const [confirmDiscard, discard] = useDisclosure(false);
  const [refusal, setRefusal] = useState<string | null>(null);

  const initialValues: NewSeriesValues = {
    title: '',
    topic: '',
    episodeCount: defaultEpisodeCount,
  };
  const form = useForm<NewSeriesValues>({
    mode: 'uncontrolled',
    initialValues,
    validate: {
      title: (value) => {
        const title = value.trim();
        if (title.length === 0) return 'Series title is required';
        if (title.length > SERIES_TITLE_MAX_CHARS) {
          return `Series title must be at most ${SERIES_TITLE_MAX_CHARS} characters`;
        }
        return null;
      },
      topic: (value) =>
        value.trim().length > SERIES_TOPIC_MAX_CHARS
          ? `Topic must be at most ${SERIES_TOPIC_MAX_CHARS} characters`
          : null,
      episodeCount: (value) => {
        const parsed = typeof value === 'number' ? value : Number.parseInt(value, 10);
        if (!Number.isFinite(parsed)) return 'Episode count must be a number';
        if (parsed < SERIES_EPISODE_COUNT_MIN) {
          return `Give the series at least ${SERIES_EPISODE_COUNT_MIN} episode`;
        }
        if (parsed > SERIES_EPISODE_COUNT_MAX) {
          return `Give the series at most ${SERIES_EPISODE_COUNT_MAX} episodes`;
        }
        return null;
      },
    },
  });

  useFormDefault(form, initialValues, 'episodeCount');

  const submitting = form.submitting;

  // Reset on the next opening, never while the drawer is still leaving with this content.
  useEffect(() => {
    if (!opened) return;
    if (form.isDirty()) form.reset();
    setRefusal(null);
    discard.close();
  }, [opened]);

  function requestClose(): void {
    if (submitting) return;
    if (form.isDirty()) {
      discard.open();
      return;
    }
    onClose();
  }

  function keepEditing(): void {
    discard.close();
  }

  async function handleSubmit(values: NewSeriesValues): Promise<void> {
    setRefusal(null);
    try {
      const created = await createSeries({
        channelId,
        title: values.title.trim(),
        topic: values.topic.trim(),
        episodeCount: clampEpisodeCount(values.episodeCount, defaultEpisodeCount),
      });
      onClose();
      await onCreated(created);
    } catch (error) {
      // The draft stays exactly as typed, with the server's own reason beside it (REQ-series-013 N1).
      setRefusal(toastReason(error));
    }
  }

  return (
    <EditorModal
      opened={opened}
      onClose={requestClose}
      title={UI.newSeriesModal.name}
      closeLabel="Close new series"
      size="md"
    >
      <form className={classes.form} onSubmit={form.onSubmit(handleSubmit)}>
        <Stack gap="md">
          <TextInput
            key={form.key('title')}
            label="Series title"
            placeholder="e.g. Hidden Balance Sheets"
            withAsterisk
            maxLength={SERIES_TITLE_MAX_CHARS}
            readOnly={submitting}
            data-autofocus
            {...form.getInputProps('title')}
          />
          <Textarea
            key={form.key('topic')}
            label="Topic"
            placeholder="Seed prompt or topic direction"
            rows={3}
            maxLength={SERIES_TOPIC_MAX_CHARS}
            readOnly={submitting}
            {...form.getInputProps('topic')}
          />
          <NumberInput
            key={form.key('episodeCount')}
            label="Episode count"
            min={SERIES_EPISODE_COUNT_MIN}
            max={SERIES_EPISODE_COUNT_MAX}
            clampBehavior="none"
            allowDecimal={false}
            readOnly={submitting}
            {...form.getInputProps('episodeCount')}
          />

          {refusal ? (
            <Alert color="red" variant="light" title="Series not created" role="alert">
              <Text size="sm">{refusal}</Text>
            </Alert>
          ) : null}

          {confirmDiscard ? (
            <EditorModalFooter key="confirm-discard" justify="flex-end" pt="xs">
              <Group gap="sm" wrap="wrap" justify="flex-end" w="100%">
                <Text size="sm" fw={600} flex={1}>
                  Discard this draft?
                </Text>
                <Button
                  type="button"
                  variant="default"
                  mih={{ base: 44, sm: 'auto' }}
                  onClick={keepEditing}
                >
                  {UI.keepEditingButton.name}
                </Button>
                <Button
                  type="button"
                  variant="filled"
                  color="red"
                  mih={{ base: 44, sm: 'auto' }}
                  onClick={onClose}
                >
                  {UI.discardChangesButton.name}
                </Button>
              </Group>
            </EditorModalFooter>
          ) : (
            <EditorModalFooter key="save-cancel" justify="flex-end" pt="xs">
              <Group gap="sm" wrap="wrap" justify="flex-end" w="100%">
                <Button
                  type="button"
                  variant="default"
                  mih={{ base: 44, sm: 'auto' }}
                  disabled={submitting}
                  onClick={requestClose}
                >
                  {UI.cancelModalButton.name}
                </Button>
                <Button
                  type="submit"
                  variant="filled"
                  mih={{ base: 44, sm: 'auto' }}
                  loading={submitting}
                >
                  {submitting ? 'Creating…' : 'Create series'}
                </Button>
              </Group>
            </EditorModalFooter>
          )}
        </Stack>
      </form>
    </EditorModal>
  );
}
