import { useEffect, type ReactNode } from 'react';
import { Button, Group, Select, Stack, Text, TextInput } from '@mantine/core';
import { useForm } from '@mantine/form';
import { useDisclosure } from '@mantine/hooks';
import { EditorModal, EditorModalFooter, UI } from '../../../../shared/ui';
import { INSTANT_DROPDOWN } from '../../model/moveDetailModel';

/** The `Cut ref` bound (`REQ-playbook-ui-007.M2`). */
export const CUT_REF_MAX_CHARS = 120;

export interface AddMoveUseValues {
  cutRef: string;
  variant: string;
}

export interface AddMoveUseModalProps {
  opened: boolean;
  /** The selected version's variants; the first is the default. */
  variants: ReadonlyArray<string>;
  writePending: boolean;
  /**
   * Sends one `playbook.createMoveUse` with sample-backed fills (`P3-R5`). Answers `true` once the
   * server created the use; a refusal keeps the dialog open with the draft, its reason shown in the
   * dialog's `ToastSlot`.
   */
  onCreate: (values: AddMoveUseValues) => Promise<boolean>;
  onClose: () => void;
}

/**
 * `Add move use` (`REQ-playbook-ui-007.M2`–`M4`, `P3-R5`; `P2-R5` creation dialog).
 *
 * Two fields only: `Cut ref` (required, at most 120 characters) and `Variant` (the version's
 * variants, the first by default). Fills and anchors come from the version's sample, so per-slot
 * inputs wait for Stage 4. On success the dialog closes and the page focuses the new row; a refusal
 * keeps the draft; a dirty close confirms in place.
 */
export function AddMoveUseModal({
  opened,
  variants,
  writePending,
  onCreate,
  onClose,
}: AddMoveUseModalProps): ReactNode {
  const [confirmDiscard, discard] = useDisclosure(false);
  const defaultVariant = variants[0] ?? '';
  const form = useForm<AddMoveUseValues>({
    mode: 'controlled',
    initialValues: { cutRef: '', variant: defaultVariant },
    validate: {
      cutRef: (value) => {
        const cutRef = value.trim();
        if (cutRef.length === 0) return 'Cut ref is required';
        if (cutRef.length > CUT_REF_MAX_CHARS) {
          return `Cut ref must be at most ${CUT_REF_MAX_CHARS} characters`;
        }
        return null;
      },
      variant: (value) => (variants.includes(value) ? null : 'Choose a variant'),
    },
  });

  // Each opening starts clean from the shown version's default variant; nothing resets while the
  // drawer is still leaving with its content.
  useEffect(() => {
    if (!opened) return;
    form.setInitialValues({ cutRef: '', variant: defaultVariant });
    form.setValues({ cutRef: '', variant: defaultVariant });
    form.clearErrors();
    discard.close();
  }, [opened, defaultVariant]);

  function requestClose(): void {
    if (writePending) return;
    if (form.isDirty()) {
      discard.open();
      return;
    }
    onClose();
  }

  async function handleSubmit(values: AddMoveUseValues): Promise<void> {
    if (writePending) return;
    const created = await onCreate({ cutRef: values.cutRef.trim(), variant: values.variant });
    if (created) onClose();
  }

  return (
    <EditorModal
      opened={opened}
      onClose={requestClose}
      title={UI.addMoveUseModal.name}
      closeLabel="Close move use dialog"
      size="md"
    >
      <form onSubmit={form.onSubmit((values) => void handleSubmit(values))}>
        <Stack gap="lg">
          <TextInput
            label={UI.moveUseCutRefInput.name}
            placeholder="cut_01"
            withAsterisk
            maxLength={CUT_REF_MAX_CHARS}
            readOnly={writePending}
            spellCheck={false}
            data-autofocus
            {...form.getInputProps('cutRef')}
          />
          <Select
            label={UI.moveUseVariantSelect.name}
            data={[...variants]}
            allowDeselect={false}
            comboboxProps={INSTANT_DROPDOWN}
            readOnly={writePending}
            {...form.getInputProps('variant')}
          />

          {confirmDiscard ? (
            <EditorModalFooter key="confirm-discard">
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
            <EditorModalFooter key="submit">
              <Text size="sm" c="dimmed">
                Uses the version sample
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
                  loading={writePending}
                  mih={{ base: 44, sm: 'auto' }}
                >
                  {UI.saveMoveUseButton.name}
                </Button>
              </Group>
            </EditorModalFooter>
          )}
        </Stack>
      </form>
    </EditorModal>
  );
}
