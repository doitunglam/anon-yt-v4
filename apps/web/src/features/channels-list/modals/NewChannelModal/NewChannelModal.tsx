import { useEffect, useRef, type ReactNode } from 'react';
import { Button, Group, Input, SimpleGrid, Stack, Text, Textarea, TextInput } from '@mantine/core';
import { isNotEmpty, useForm } from '@mantine/form';
import { useDisclosure } from '@mantine/hooks';
import { ChartLineIcon, FlaskIcon, type Icon as PhosphorIcon } from '@phosphor-icons/react';
import { NEW_ITEM_DEFAULTS, type NicheId } from '@aio/contract';
import { ClickableCard, LanguageSelect } from '../../../../shared/ui';
import { EditorModal, EditorModalFooter } from '../../../../shared/ui';
import { UI } from '../../../../shared/ui';
import { useActionToast, useFormDefault } from '../../../../shared/ui';
import classes from './NewChannelModal.module.css';

/** The two niches the creation drawer offers (`REQ-channel-037` M3, `studio-desk.html`). */
const NICHE_OPTIONS: ReadonlyArray<{
  value: NicheId;
  label: string;
  summary: string;
  icon: PhosphorIcon;
}> = [
  {
    value: 'finance',
    label: 'Finance',
    summary: '14 outputs across all five steps and 8 suggested fields. Edit anything later.',
    icon: ChartLineIcon,
  },
  {
    value: 'custom',
    label: 'Custom',
    summary: 'An empty plan and 4 starter fields. You add every output yourself.',
    icon: FlaskIcon,
  },
];

/** The _normalized create form_ sent to `channels.create` and compared on retry (`REQ-channel-021`). */
export interface NormalizedCreateForm {
  name: string;
  niche: NicheId;
  language: string;
  description: string;
}

interface NewChannelValues {
  name: string;
  niche: NicheId;
  language: string;
  description: string;
}

export interface NewChannelModalProps {
  opened: boolean;
  /** The language the window starts with. */
  defaultLanguage?: string;
  onClose: () => void;
  /** Sends one `channels.create`; the caller owns the API client and list query. */
  createChannel: (form: NormalizedCreateForm, requestId: string) => Promise<{ id: string }>;
  /** Runs after creation is confirmed: refresh the list, then open the new channel if applicable. */
  onCreated: (channelId: string) => void | Promise<void>;
  /** Runs after a failed create so a lost-response create becomes visible (`REQ-channel-021.S10`). */
  onFailed: () => void | Promise<void>;
}

function unchanged(last: NormalizedCreateForm | null, current: NormalizedCreateForm): boolean {
  if (!last) {
    return false;
  }
  return (
    last.name === current.name &&
    last.niche === current.niche &&
    last.language === current.language &&
    last.description === current.description
  );
}

/**
 * The `New channel` drawer (`REQ-channel-013.S2/S3`, `REQ-channel-021`, `REQ-channel-037.S2`).
 *
 * Opens from the page's primary `"New channel"` trigger, empty state, or dashed grid-end card;
 * asks before it drops a dirty draft, preserves one `requestId` across unchanged retries after failure,
 * disables conflicting inputs/submit while pending, and settles to `"<name> created."` (Custom adds `Add outputs to finish setup.`).
 */
export function NewChannelModal({
  opened,
  onClose,
  createChannel,
  onCreated,
  onFailed,
  defaultLanguage = NEW_ITEM_DEFAULTS.language,
}: NewChannelModalProps): ReactNode {
  const { runWithToast } = useActionToast();

  const initialValues: NewChannelValues = {
    name: '',
    niche: 'finance',
    language: defaultLanguage,
    description: '',
  };
  const form = useForm<NewChannelValues>({
    mode: 'uncontrolled',
    initialValues,
    validate: {
      name: isNotEmpty('Name is required'),
    },
  });

  useFormDefault(form, initialValues, 'language');

  const name = form.useWatchValue('name');
  const selectedNiche = form.useWatchValue('niche');
  const submitting = form.submitting;

  const requestIdRef = useRef<string | null>(null);
  const lastFailedFormRef = useRef<NormalizedCreateForm | null>(null);

  function normalizedForm(values: NewChannelValues): NormalizedCreateForm {
    return {
      name: values.name.trim(),
      niche: values.niche,
      language: values.language.trim() || defaultLanguage,
      description: values.description.trim(),
    };
  }

  const [confirmDiscard, discard] = useDisclosure(false);

  function requestClose() {
    if (submitting) {
      return;
    }
    if (form.isDirty()) {
      discard.open();
      return;
    }
    handleClose();
  }

  function handleClose() {
    requestIdRef.current = null;
    lastFailedFormRef.current = null;
    onClose();
  }

  // Reset on the next opening, never while the drawer is still leaving with this content.
  useEffect(() => {
    if (!opened) return;
    if (form.isDirty()) form.reset();
    discard.close();
  }, [opened]);

  async function handleCreate(values: NewChannelValues) {
    const submitValues = normalizedForm(values);
    if (lastFailedFormRef.current && !unchanged(lastFailedFormRef.current, submitValues)) {
      requestIdRef.current = null;
      lastFailedFormRef.current = null;
    }

    requestIdRef.current ??= crypto.randomUUID();
    const requestId = requestIdRef.current;

    try {
      const created = await runWithToast(() => createChannel(submitValues, requestId), {
        pending: 'Creating channel…',
        success: 'Channel created',
        errorPrefix: 'Could not create channel',
      });
      requestIdRef.current = null;
      lastFailedFormRef.current = null;
      onClose();
      await onCreated(created.id);
    } catch {
      lastFailedFormRef.current = submitValues;
      await onFailed();
    }
  }

  return (
    <EditorModal
      opened={opened}
      onClose={requestClose}
      title={UI.newChannelModal.name}
      closeLabel="Close"
      size="xl"
    >
      <form onSubmit={form.onSubmit(handleCreate)}>
        <Stack gap="md">
          <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="sm" className={classes.formFields}>
            <TextInput
              key={form.key('name')}
              label={UI.channelNameInput.name}
              placeholder="e.g. Anon Analyst"
              withAsterisk
              readOnly={submitting}
              data-autofocus
              {...form.getInputProps('name')}
            />
            <LanguageSelect
              key={form.key('language')}
              label={UI.channelLanguageInput.name}
              readOnly={submitting}
              {...form.getInputProps('language')}
            />
          </SimpleGrid>

          <Textarea
            key={form.key('description')}
            label={UI.channelDescriptionInput.name}
            placeholder="e.g. Plain-English breakdowns of public filings."
            rows={2}
            readOnly={submitting}
            className={classes.formFields}
            {...form.getInputProps('description')}
          />

          <Input.Wrapper label="Start from" labelElement="div" size="sm">
            <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="sm" mt={6}>
              {NICHE_OPTIONS.map((option) => {
                const Icon = option.icon;
                const isSelected = selectedNiche === option.value;
                return (
                  <ClickableCard
                    key={option.value}
                    padding="sm"
                    className={classes.nicheCard}
                    data-selected={isSelected ? 'true' : undefined}
                  >
                    <Stack gap={6}>
                      <ClickableCard.Trigger
                        type="button"
                        aria-pressed={isSelected}
                        disabled={submitting}
                        onClick={() => form.setFieldValue('niche', option.value)}
                      >
                        <Group gap="xs" align="center" wrap="nowrap">
                          <Icon size={18} aria-hidden />
                          <Text component="span" fw={600} size="sm">
                            {option.label}
                          </Text>
                        </Group>
                      </ClickableCard.Trigger>
                      <Text size="xs" c="dimmed">
                        {option.summary}
                      </Text>
                    </Stack>
                  </ClickableCard>
                );
              })}
            </SimpleGrid>
          </Input.Wrapper>

          {confirmDiscard ? (
            <EditorModalFooter key="confirm-discard" pt="xs">
              <Text size="sm" fw={600}>
                Discard this draft?
              </Text>
              <Group gap="sm" wrap="wrap">
                <Button
                  type="button"
                  variant="default"
                  onClick={discard.close}
                  mih={{ base: 44, sm: 'auto' }}
                >
                  {UI.keepEditingButton.name}
                </Button>
                <Button
                  type="button"
                  color="red"
                  variant="filled"
                  onClick={handleClose}
                  mih={{ base: 44, sm: 'auto' }}
                >
                  {UI.discardChangesButton.name}
                </Button>
              </Group>
            </EditorModalFooter>
          ) : (
            <EditorModalFooter key="submit" justify="flex-end" pt="xs">
              <Group gap="sm" wrap="wrap">
                <Button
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
                  disabled={!String(name ?? '').trim() || submitting}
                  loading={submitting}
                >
                  {submitting ? 'Creating…' : UI.createChannelButton.name}
                </Button>
              </Group>
            </EditorModalFooter>
          )}
        </Stack>
      </form>
    </EditorModal>
  );
}
