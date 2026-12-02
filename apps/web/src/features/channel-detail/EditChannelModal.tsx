import { useState, type ReactNode } from 'react';
import {
  Badge,
  Button,
  FocusTrap,
  Group,
  Modal,
  SimpleGrid,
  Stack,
  Textarea,
  TextInput,
  Title,
} from '@mantine/core';
import { useMediaQuery } from '@mantine/hooks';
import { IconX } from '@tabler/icons-react';
import type { ChannelDetail, FieldDefinition } from '@aio/contract';
import { IconAction } from '../../shared/ui/IconAction';
import { TID, UI } from '../../shared/ui/test-ids';
import { fieldInputKey } from './channelDetailForm';
import { TOUCH, TOUCH_INPUT } from './touch';
import type { DescriptionEditor } from './useDescriptionEditor';

export interface EditChannelModalProps {
  channel: ChannelDetail;
  opened: boolean;
  writePending: boolean;
  editor: DescriptionEditor;
  /** Closes the Modal for real: no draft is left to discard. */
  onClose: () => void;
}

/** Active channel-level definitions, which the Modal collects a value for. */
function channelFields(channel: ChannelDetail): FieldDefinition[] {
  return channel.fieldDefinitions.filter(
    (definition) => definition.level === 'channel' && !definition.removed,
  );
}

/**
 * The one editor of a channel's properties (`RULE-edit-in-modal`, REQ-channel-032).
 *
 * Every property the detail page used to edit inline — `Channel name`, `Language`,
 * `Channel description` and each active channel-level field value — is one `<form>` here, one layer
 * down from the read-only summary card (`REQ-channel-032` M1, M2, N1). The drafts are the
 * `@mantine/form` form owned by `useDescriptionEditor` (`RULE-mantine-full`), so the whole
 * `REQ-channel-019` rule set — clean inputs follow the server, dirty ones keep the owner's text, a
 * dirty input whose server value moved says `Changed elsewhere`, and a save sends only what the
 * owner changed — holds inside the overlay, and a save's server-normalized values flow straight
 * back to the read-only card behind it.
 *
 * Closing with a dirty draft never discards silently (`REQ-channel-032` M4, N2): the footer swaps
 * in place to `Discard changes` / `Keep editing`. `Keep editing` returns to the form with every
 * draft intact; `Discard changes` re-seeds the drafts from the server and closes. With a clean
 * draft, `Cancel`, the close button and `Escape` close at once. The Modal is full screen below `sm`
 * (`REQ-channel-026` M3) and its inputs stay read-only while a write is pending
 * (`REQ-channel-018` M1).
 */
export function EditChannelModal({
  channel,
  opened,
  writePending,
  editor,
  onClose,
}: EditChannelModalProps): ReactNode {
  const isMobile = useMediaQuery('(max-width: 47.99em)');
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const fields = channelFields(channel);

  /** Closes when clean; asks in place when a draft would be lost (`REQ-channel-032` M4). */
  const requestClose = () => {
    if (editor.isDirty()) {
      setConfirmDiscard(true);
      return;
    }
    setConfirmDiscard(false);
    onClose();
  };

  /** Submits the form, awaits the save, and closes the modal on success. */
  const handleSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    await editor.save();
    // A confirmed save syncs the form clean in place (REQ-channel-032 M3): the Modal stays open
    // on the state the server returned, the success toast settles, and the read-only card behind
    // it shows the same state; the owner closes the Modal.
  };

  const discardAndClose = () => {
    editor.reset();
    setConfirmDiscard(false);
    onClose();
  };

  const keepEditing = () => setConfirmDiscard(false);

  const changedElsewhereBadge = (key: string) =>
    editor.changedElsewhere(key) ? (
      <Badge
        variant="light"
        color="yellow"
        radius="sm"
        tt="none"
        data-testid={TID.changedElsewhereBadge}
      >
        Changed elsewhere
      </Badge>
    ) : null;

  return (
    <Modal.Root
      opened={opened}
      onClose={requestClose}
      fullScreen={isMobile}
      size="xl"
      centered
      closeOnEscape
      transitionProps={{ duration: 0 }}
    >
      <Modal.Overlay />
      <Modal.Content>
        <Modal.Header>
          <Modal.Title>{UI.editChannelModal.name}</Modal.Title>
          {/*
            One close control, named for this editor: the stock 28px `Modal.CloseButton` had no
            label and read to assistive technology as a second `Cancel`, duplicating the footer
            button. The shared `IconAction` is the same control `Add output` and `Custom fields`
            use, so its label is a tooltip on hover and focus as well as its accessible name, and
            it closes through the same dirty-draft confirmation (`REQ-channel-032` M4).
          */}
          <IconAction
            label="Close edit channel"
            variant="subtle"
            color="gray"
            onClick={requestClose}
          >
            <IconX size={18} />
          </IconAction>
        </Modal.Header>
        <Modal.Body>
          <form onSubmit={handleSubmit}>
            <Stack gap="md">
              <FocusTrap.InitialFocus />
              <SimpleGrid cols={{ base: 1, sm: 2 }}>
                <Stack gap={4} data-testid={TID.formFieldWrapper}>
                  <TextInput
                    label={UI.channelDetailNameInput.name}
                    value={editor.draftOf('name')}
                    readOnly={writePending}
                    {...editor.inputProps('name')}
                    required
                    {...TOUCH}
                    {...TOUCH_INPUT}
                  />
                  {changedElsewhereBadge('name')}
                </Stack>
                <Stack gap={4} data-testid={TID.formFieldWrapper}>
                  <TextInput
                    label={UI.channelDetailLanguageInput.name}
                    value={editor.draftOf('language')}
                    readOnly={writePending}
                    {...editor.inputProps('language')}
                    required
                    {...TOUCH}
                    {...TOUCH_INPUT}
                  />
                  {changedElsewhereBadge('language')}
                </Stack>
              </SimpleGrid>

              <Stack gap={4} data-testid={TID.formFieldWrapper}>
                <Textarea
                  label={UI.channelDetailDescriptionInput.name}
                  value={editor.draftOf('description')}
                  readOnly={writePending}
                  {...editor.inputProps('description')}
                  rows={3}
                  {...TOUCH}
                  {...TOUCH_INPUT}
                />
                {changedElsewhereBadge('description')}
              </Stack>

              {fields.length > 0 ? (
                <Stack gap="sm">
                  <Title order={3} size="h5">
                    Channel values
                  </Title>
                  {fields.map((definition) => {
                    const key = fieldInputKey(definition.key);
                    return (
                      <Stack key={definition.key} gap={4} data-testid={TID.formFieldWrapper}>
                        {definition.kind === 'lines' ? (
                          <Textarea
                            label={definition.label}
                            value={editor.draftOf(key)}
                            readOnly={writePending}
                            {...editor.inputProps(key)}
                            rows={3}
                            {...TOUCH}
                            {...TOUCH_INPUT}
                          />
                        ) : (
                          <TextInput
                            label={definition.label}
                            value={editor.draftOf(key)}
                            readOnly={writePending}
                            {...editor.inputProps(key)}
                            {...TOUCH}
                            {...TOUCH_INPUT}
                          />
                        )}
                        {changedElsewhereBadge(key)}
                      </Stack>
                    );
                  })}
                </Stack>
              ) : null}

              {confirmDiscard ? (
                /* Separate keys keep React from reusing these two buttons as the plain footer's
                   `Cancel` and `Save description`: a reused node would become the submit button
                   while its own click is still being dispatched, and the browser would submit. */
                <Group key="confirm-discard" gap="sm" justify="flex-end" wrap="wrap">
                  <Button
                    type="button"
                    variant="filled"
                    color="red"
                    onClick={discardAndClose}
                    {...TOUCH}
                  >
                    {UI.discardChangesButton.name}
                  </Button>
                  <Button type="button" variant="default" onClick={keepEditing} {...TOUCH}>
                    {UI.keepEditingButton.name}
                  </Button>
                </Group>
              ) : (
                <Group key="save-cancel" justify="flex-end" gap="sm" wrap="wrap">
                  <Button
                    type="button"
                    variant="default"
                    onClick={requestClose}
                    disabled={writePending}
                    {...TOUCH}
                  >
                    {UI.cancelDeleteButton.name}
                  </Button>
                  <Button type="submit" disabled={writePending} {...TOUCH}>
                    {UI.saveDescriptionButton.name}
                  </Button>
                </Group>
              )}
            </Stack>
          </form>
        </Modal.Body>
      </Modal.Content>
    </Modal.Root>
  );
}
