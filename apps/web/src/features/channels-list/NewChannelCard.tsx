import { useRef, type ReactNode } from 'react';
import {
  Button,
  Card,
  Group,
  NativeSelect,
  SimpleGrid,
  Stack,
  Textarea,
  TextInput,
  Title,
} from '@mantine/core';
import { isNotEmpty, useForm } from '@mantine/form';
import type { NicheId } from '@aio/contract';
import { useActionToast } from '../../shared/ui/useActionToast';
import { UI } from '../../shared/ui/test-ids';
import classes from './ChannelsListPage.module.css';

/** The two niches the create form offers (design.md → Features → New channel card). */
const NICHES = [
  { value: 'finance', label: 'Finance' },
  { value: 'custom', label: 'Custom' },
] as const;

/** The _normalized create form_ the form sends and compares a retry with (REQ-channel-021 M6). */
export interface NormalizedCreateForm {
  name: string;
  niche: NicheId;
  language: string;
  description: string;
}

/** The form's own values, before they are normalized for the request. */
interface NewChannelValues {
  name: string;
  niche: NicheId;
  language: string;
  description: string;
}

export interface NewChannelCardProps {
  /** Sends one `channels.create`; the caller owns the API client and the list query. */
  createChannel: (form: NormalizedCreateForm, requestId: string) => Promise<{ id: string }>;
  /** Runs after the create is confirmed: re-read the list, then open the new channel. */
  onCreated: (channelId: string) => void | Promise<void>;
  /**
   * Runs after a failed create: the list is re-read so a channel whose response was lost becomes
   * visible (REQ-channel-021.S10).
   */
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
 * The New channel card on `/channels` (REQ-channel-013.S2, REQ-channel-021).
 *
 * One submission is one `requestId`: a retry after a failure keeps it while every field is
 * unchanged, and a changed field starts a new request, so a lost response never turns into a
 * second channel nor into a `CONFLICT` the owner cannot act on.
 *
 * The form is an `@mantine/form` uncontrolled form (RULE-mantine-full): `useForm` owns the values,
 * `validate` owns the required-Name rule and renders its message under the input, and
 * `form.onSubmit` is what the `<form>` element calls, so an invalid submit never reaches the API.
 * While the handler's promise runs, `form.submitting` is true: the button shows `Creating…` and is
 * disabled, so a second click or `Enter` cannot start a second create (REQ-channel-013.S3). An
 * untouched Language keeps its `English` default (REQ-channel-021 M6).
 */
export function NewChannelCard({
  createChannel,
  onCreated,
  onFailed,
}: NewChannelCardProps): ReactNode {
  const { runWithToast } = useActionToast();
  const headingId = 'new-channel-heading';

  const form = useForm<NewChannelValues>({
    mode: 'uncontrolled',
    initialValues: {
      name: '',
      niche: 'finance',
      language: 'English',
      description: '',
    },
    validate: {
      name: isNotEmpty('Name is required'),
    },
  });

  // An uncontrolled form does not re-render while the owner types, so the submit button watches the
  // one value it depends on instead of reading `form.values` (which stays at the initial value).
  const name = form.useWatchValue('name');
  const submitting = form.submitting;

  // One requestId per submission: kept for retries after a failure WITHOUT field changes,
  // replaced after a success or when any field changes after a failure (REQ-channel-021 M4).
  const requestIdRef = useRef<string | null>(null);
  // The _normalized create form_ at the time of the last failed submission, so an empty Language
  // still counts as unchanged on retry (REQ-channel-021 M6, S11).
  const lastFailedFormRef = useRef<NormalizedCreateForm | null>(null);

  /** Trimmed inputs, with an empty Language defaulting to English (REQ-channel-021 M6). */
  function normalizedForm(values: NewChannelValues): NormalizedCreateForm {
    return {
      name: values.name.trim(),
      niche: values.niche,
      language: values.language.trim() || 'English',
      description: values.description.trim(),
    };
  }

  async function handleCreate(values: NewChannelValues) {
    const submitValues = normalizedForm(values);
    // A field changed since the last failure: this is a new submission (REQ-channel-021.S9).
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
        errorPrefix: 'Create failed',
      });
      requestIdRef.current = null;
      lastFailedFormRef.current = null;
      form.setFieldValue('name', '');
      form.setFieldValue('description', '');
      await onCreated(created.id);
    } catch {
      // The error surfaces in its toast; keeping the failed form lets an unchanged retry reuse
      // the requestId (REQ-channel-021.S11) while the list re-read shows a lost-response create.
      lastFailedFormRef.current = submitValues;
      await onFailed();
    }
  }

  return (
    <Card component="section" aria-labelledby={headingId}>
      <form onSubmit={form.onSubmit(handleCreate)}>
        <Stack gap="md">
          <Title order={2} size="h4" id={headingId}>
            {UI.newChannelHeading.name}
          </Title>

          <SimpleGrid cols={{ base: 1, sm: 3 }} spacing="sm" className={classes.formFields}>
            <TextInput
              key={form.key('name')}
              label={UI.channelNameInput.name}
              placeholder="e.g. Anon Analyst"
              withAsterisk
              {...form.getInputProps('name')}
            />
            <NativeSelect
              key={form.key('niche')}
              label={UI.channelNicheSelect.name}
              data={[...NICHES]}
              {...form.getInputProps('niche')}
            />
            <TextInput
              key={form.key('language')}
              label={UI.channelLanguageInput.name}
              {...form.getInputProps('language')}
            />
          </SimpleGrid>

          <Textarea
            key={form.key('description')}
            label={UI.channelDescriptionInput.name}
            placeholder="e.g. Plain-English breakdowns of public filings."
            rows={2}
            className={classes.formFields}
            {...form.getInputProps('description')}
          />

          <Group justify="flex-end">
            <Button
              type="submit"
              mih={{ base: 44, sm: 'auto' }}
              disabled={!String(name ?? '').trim() || submitting}
              loading={submitting}
            >
              {submitting ? 'Creating…' : UI.createChannelButton.name}
            </Button>
          </Group>
        </Stack>
      </form>
    </Card>
  );
}
