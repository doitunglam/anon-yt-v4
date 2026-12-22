import { useEffect, useRef, useState, type ReactNode } from 'react';
import {
  Alert,
  Button,
  FocusTrap,
  Group,
  Loader,
  NumberInput,
  Stack,
  Text,
  Textarea,
  TextInput,
  Title,
  useMantineTheme,
} from '@mantine/core';
import { useMediaQuery } from '@mantine/hooks';
import {
  SERIES_EPISODE_COUNT_MAX,
  SERIES_EPISODE_COUNT_MIN,
  SERIES_TITLE_MAX_CHARS,
  SERIES_TOPIC_MAX_CHARS,
  type SeriesDetail,
} from '@aio/contract';
import { EditorModal, EditorModalFooter, UI, toastReason } from '../../../../shared/ui';
import {
  basicsPatch,
  mergeBasicsDraft,
  seriesBasics,
  seriesFieldRows,
  type SeriesBasics,
} from '../../model/seriesDetailModel';
import { SeriesFieldRow } from './SeriesFieldRow';
import classes from './EditSeriesModal.module.css';

/** What `Edit series` sends: the basics draft and the field-value drafts by key. */
export interface EditSeriesSaveInput {
  basics: SeriesBasics;
  fieldDrafts: Record<string, string>;
}

export interface EditSeriesModalProps {
  opened: boolean;
  series: SeriesDetail;
  writePending: boolean;
  /** The field key `Add value` asked to focus when the editor opened from a profile row. */
  focusFieldKey?: string | null;
  onSave: (input: EditSeriesSaveInput) => Promise<{ saved: boolean; reason?: string }>;
  onClose: () => void;
}

/**
 * `Edit series` (`REQ-series-ui-004`, P2-R5 multi-section entity editor).
 *
 * One `EditorModal` with `Basics` (title, topic and episode target) above the series-level field
 * values, a bottom sheet below `sm` (owned by `EditorModal`, `RULE-responsive`). The owner may edit both
 * `owner` and `ai` fields, and an `ai` row keeps its Agent marker after the owner's write because the
 * value still comes from the agent (`.S4`). Episode-level definitions are not editable here; they
 * wait for Stage 4 (`.S6`).
 *
 * A save writes only what changed and, once the server accepts it, closes the editor with
 * `Series saved` on the page. A rejected field write keeps both drafts in place and names the
 * server's reason, with the basics the server accepted reconciled behind it (`.S2`). Closing with a
 * dirty draft confirms in place (`Discard changes` / `Keep editing`) before anything is lost.
 */
export function EditSeriesModal({
  opened,
  series,
  writePending,
  focusFieldKey = null,
  onSave,
  onClose,
}: EditSeriesModalProps): ReactNode {
  const theme = useMantineTheme();
  const stacked = useMediaQuery(`(max-width: calc(${theme.breakpoints.sm} - 0.01em))`);
  const [basics, setBasics] = useState<SeriesBasics>(() => seriesBasics(series));
  const [drafts, setDrafts] = useState<Record<string, string>>(() =>
    Object.fromEntries(seriesFieldRows(series).map((row) => [row.key, row.value])),
  );
  const [expandedKey, setExpandedKey] = useState<string | null>(null);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const valueRefs = useRef(new Map<string, HTMLTextAreaElement | null>());

  const rows = seriesFieldRows(series);

  /*
   * The server's answer lands in the draft without ever discarding the owner's typing:
   *
   * - a partial save reconciles the basics the server accepted while a *dirty* field draft stays
   *   exactly as typed, and only a *clean* row follows the server
   *   (`REQ-series-ui-004.S2`: basics saved, fields refused);
   * - basics follow the same rule as fields (P2-R8): a basic the owner changed survives a live
   *   refresh and a failed save's re-read, while one left untouched follows the server.
   */
  const serverRowsRef = useRef(seriesFieldRows(series));
  const serverBasicsRef = useRef(seriesBasics(series));
  useEffect(() => {
    const previous = new Map(serverRowsRef.current.map((row) => [row.key, row.value]));
    const previousBasics = serverBasicsRef.current;
    const next = seriesFieldRows(series);
    const nextBasics = seriesBasics(series);
    serverRowsRef.current = next;
    serverBasicsRef.current = nextBasics;
    setBasics((current) => mergeBasicsDraft(previousBasics, nextBasics, current));
    setDrafts((current) => {
      const merged: Record<string, string> = {};
      for (const row of next) {
        const draft = current[row.key];
        const untouched = draft === undefined || draft === previous.get(row.key);
        merged[row.key] = untouched ? row.value : draft;
      }
      return merged;
    });
  }, [series]);

  // Each opening starts clean from the series as it now is; nothing resets while the drawer is
  // still leaving with its content.
  useEffect(() => {
    if (!opened) return;
    setBasics(seriesBasics(series));
    setDrafts(Object.fromEntries(seriesFieldRows(series).map((row) => [row.key, row.value])));
    setExpandedKey(null);
    setConfirmDiscard(false);
    setError(null);
  }, [opened]);

  // `Add value` from the profile header opens the dialog on that row: it is the row the trap focuses
  // on mount, and it is the one expanded row (its full value is what the owner came to edit).
  useEffect(() => {
    if (!opened || !focusFieldKey) return;
    setExpandedKey(focusFieldKey);
  }, [opened, focusFieldKey]);

  const patch = basicsPatch(series, basics, {
    titleMax: SERIES_TITLE_MAX_CHARS,
    topicMax: SERIES_TOPIC_MAX_CHARS,
    countMin: SERIES_EPISODE_COUNT_MIN,
    countMax: SERIES_EPISODE_COUNT_MAX,
  });
  const changedFields = rows.filter((row) => (drafts[row.key] ?? row.value) !== row.value);
  const changes = Object.keys(patch).length + changedFields.length;
  const titleValid = basics.title.trim().length > 0;

  function requestClose(): void {
    if (writePending) return;
    if (changes > 0) {
      setConfirmDiscard(true);
      return;
    }
    onClose();
  }

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (!titleValid || changes === 0 || writePending) return;
    setError(null);
    const attempt = await onSave({ basics, fieldDrafts: drafts });
    if (!attempt.saved) {
      setError(attempt.reason ?? 'Unexpected error');
      return;
    }
    onClose();
  }

  return (
    <EditorModal
      opened={opened}
      onClose={requestClose}
      title={UI.editSeriesModal.name}
      closeLabel="Close edit series"
      size="xl"
    >
      <form className={classes.form} onSubmit={(event) => void handleSubmit(event)}>
        <Stack gap="lg">
          {/*
           * `Add value` opens the dialog on the field it names: that row carries `data-autofocus`, so
           * the dialog's focus trap lands on it on mount. `Edit series` starts on the first control.
           */}
          {!focusFieldKey ? <FocusTrap.InitialFocus /> : null}

          <Stack gap="sm">
            <Title order={3} size="h5">
              Basics
            </Title>
            <TextInput
              label={UI.seriesTitleInput.name}
              value={basics.title}
              readOnly={writePending}
              required
              maxLength={SERIES_TITLE_MAX_CHARS}
              onChange={(event) => {
                const value = event.currentTarget.value;
                setBasics((prev) => ({ ...prev, title: value }));
              }}
              mih={{ base: 44, sm: 'auto' }}
              classNames={{ input: classes.touchInput }}
            />
            <Textarea
              label={UI.seriesTopicInput.name}
              value={basics.topic}
              readOnly={writePending}
              autosize
              minRows={2}
              maxLength={SERIES_TOPIC_MAX_CHARS}
              onChange={(event) => {
                const value = event.currentTarget.value;
                setBasics((prev) => ({ ...prev, topic: value }));
              }}
              classNames={{ input: classes.touchInput }}
            />
            <NumberInput
              label="Episode target"
              value={basics.episodeCount}
              readOnly={writePending}
              min={SERIES_EPISODE_COUNT_MIN}
              max={SERIES_EPISODE_COUNT_MAX}
              allowDecimal={false}
              onChange={(value) =>
                setBasics((prev) => ({ ...prev, episodeCount: value === '' ? '' : Number(value) }))
              }
              mih={{ base: 44, sm: 'auto' }}
              classNames={{ input: classes.touchInput }}
            />
          </Stack>

          <Stack gap="sm">
            <Title order={3} size="h5">
              Series fields
            </Title>
            {rows.length === 0 ? (
              <Text size="sm" c="dimmed">
                No series fields
              </Text>
            ) : (
              <Stack gap={0} className={classes.fields} aria-label="Series fields">
                {rows.map((row) => (
                  <SeriesFieldRow
                    key={row.key}
                    row={row}
                    value={drafts[row.key] ?? row.value}
                    readOnly={writePending}
                    expanded={expandedKey === row.key}
                    stacked={stacked}
                    dirty={(drafts[row.key] ?? row.value) !== row.value}
                    autoFocus={focusFieldKey === row.key}
                    onFocus={() => setExpandedKey(row.key)}
                    onChange={(value) => setDrafts((prev) => ({ ...prev, [row.key]: value }))}
                    registerValue={(node) => {
                      if (node) valueRefs.current.set(row.key, node);
                      else valueRefs.current.delete(row.key);
                    }}
                  />
                ))}
              </Stack>
            )}
          </Stack>

          {error ? (
            <Alert color="red" variant="light" role="alert">
              {error}
            </Alert>
          ) : null}

          {confirmDiscard ? (
            <EditorModalFooter key="confirm-discard">
              <Text size="sm" fw={600}>
                Discard unsaved changes?
              </Text>
              <Group gap="sm" wrap="wrap">
                <Button
                  type="button"
                  variant="default"
                  onClick={() => setConfirmDiscard(false)}
                  mih={{ base: 44, sm: 'auto' }}
                >
                  {UI.keepEditingButton.name}
                </Button>
                <Button
                  type="button"
                  variant="filled"
                  color="red"
                  onClick={onClose}
                  mih={{ base: 44, sm: 'auto' }}
                >
                  {UI.discardChangesButton.name}
                </Button>
              </Group>
            </EditorModalFooter>
          ) : (
            <EditorModalFooter key="save-cancel">
              <Text size="sm" c="dimmed">
                {changes === 0 ? 'No changes' : 'Changes not saved'}
              </Text>
              <Group gap="sm" wrap="wrap">
                <Button
                  type="button"
                  variant="default"
                  onClick={requestClose}
                  disabled={writePending}
                  mih={{ base: 44, sm: 'auto' }}
                >
                  {UI.cancelModalButton.name}
                </Button>
                <Button
                  type="submit"
                  variant="filled"
                  disabled={!writePending && (changes === 0 || !titleValid)}
                  leftSection={writePending ? <Loader size="xs" color="currentColor" /> : undefined}
                  aria-busy={writePending}
                  aria-disabled={writePending}
                  mih={{ base: 44, sm: 'auto' }}
                >
                  {UI.saveSeriesChangesButton.name}
                </Button>
              </Group>
            </EditorModalFooter>
          )}
        </Stack>
      </form>
    </EditorModal>
  );
}

/** One value's refusal reason as the editor names it (the server's own words). */
export function fieldRefusal(error: unknown): string {
  return toastReason(error);
}
