import { useRef, useState, type FormEvent, type ReactNode } from 'react';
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
 */
export function NewChannelCard({
  createChannel,
  onCreated,
  onFailed,
}: NewChannelCardProps): ReactNode {
  const { runWithToast } = useActionToast();
  const headingId = 'new-channel-heading';

  const [name, setName] = useState('');
  const [niche, setNiche] = useState<NicheId>('finance');
  const [language, setLanguage] = useState('English');
  const [description, setDescription] = useState('');
  const [submitting, setSubmitting] = useState(false);
  // One requestId per submission: kept for retries after a failure WITHOUT field changes,
  // replaced after a success or when any field changes after a failure (REQ-channel-021 M4).
  const requestIdRef = useRef<string | null>(null);
  // The _normalized create form_ at the time of the last failed submission, so an empty Language
  // still counts as unchanged on retry (REQ-channel-021 M6, S11).
  const lastFailedFormRef = useRef<NormalizedCreateForm | null>(null);

  /** Trimmed inputs, with an empty Language defaulting to English (REQ-channel-021 M6). */
  function normalizedForm(): NormalizedCreateForm {
    return {
      name: name.trim(),
      niche,
      language: language.trim() || 'English',
      description: description.trim(),
    };
  }

  async function handleCreate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!name.trim() || submitting) {
      return;
    }

    const form = normalizedForm();
    // A field changed since the last failure: this is a new submission (REQ-channel-021.S9).
    if (lastFailedFormRef.current && !unchanged(lastFailedFormRef.current, form)) {
      requestIdRef.current = null;
      lastFailedFormRef.current = null;
    }

    setSubmitting(true);
    requestIdRef.current ??= crypto.randomUUID();
    const requestId = requestIdRef.current;
    try {
      const created = await runWithToast(() => createChannel(form, requestId), {
        pending: 'Creating channel…',
        success: 'Channel created',
        errorPrefix: 'Create failed',
      });
      requestIdRef.current = null;
      lastFailedFormRef.current = null;
      setName('');
      setDescription('');
      await onCreated(created.id);
    } catch {
      // The error surfaces in its toast; keeping the failed form lets an unchanged retry reuse
      // the requestId (REQ-channel-021.S11) while the list re-read shows a lost-response create.
      lastFailedFormRef.current = form;
      await onFailed();
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Card component="section" aria-labelledby={headingId}>
      <form onSubmit={(event) => void handleCreate(event)}>
        <Stack gap="md">
          <Title order={2} size="h4" id={headingId}>
            {UI.newChannelHeading.name}
          </Title>

          <SimpleGrid cols={{ base: 1, sm: 3 }} spacing="sm" className={classes.formFields}>
            <TextInput
              label={UI.channelNameInput.name}
              placeholder="e.g. Anon Analyst"
              value={name}
              onChange={(event) => setName(event.currentTarget.value)}
              required
            />
            <NativeSelect
              label={UI.channelNicheSelect.name}
              data={[...NICHES]}
              value={niche}
              onChange={(event) => setNiche(event.currentTarget.value as NicheId)}
            />
            <TextInput
              label={UI.channelLanguageInput.name}
              value={language}
              onChange={(event) => setLanguage(event.currentTarget.value)}
            />
          </SimpleGrid>

          <Textarea
            label={UI.channelDescriptionInput.name}
            placeholder="e.g. Plain-English breakdowns of public filings."
            rows={2}
            value={description}
            onChange={(event) => setDescription(event.currentTarget.value)}
            className={classes.formFields}
          />

          <Group justify="flex-end">
            <Button
              type="submit"
              mih={{ base: 44, sm: 'auto' }}
              disabled={!name.trim()}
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
