import { useEffect, useState, type ReactNode } from 'react';
import {
  Alert,
  Button,
  Checkbox,
  Group,
  Select,
  SimpleGrid,
  Stack,
  Text,
  TextInput,
} from '@mantine/core';
import { useForm } from '@mantine/form';
import { useDisclosure } from '@mantine/hooks';
import {
  EVIDENCE_TYPES,
  MATERIAL_KINDS,
  MOVE_INTENT_MAX_CHARS,
  type EvidenceType,
  type MaterialKind,
  type ResolveSceneNeedOutput,
  type SceneNeedInput,
} from '@aio/contract';
import { EditorModal, EditorModalFooter, UI, toastReason } from '../../../../shared/ui';
import { EVIDENCE_LABELS } from '../../model/moveDisplay';

/** The dialog's own draft, before it is normalised into `SceneNeedInput`. */
export interface TestSceneNeedValues {
  intent: string;
  feel: string;
  evidence: EvidenceType;
  materialKinds: MaterialKind[];
}

export interface TestSceneNeedModalProps {
  opened: boolean;
  /** A close the dialog itself answered: clean, or its dirty draft was discarded. */
  onClose: () => void;
  /** Sends exactly one `playbook.resolveSceneNeed` for this submit and settles its toast. */
  resolveSceneNeed: (input: SceneNeedInput) => Promise<ResolveSceneNeedOutput>;
  /** Runs once the server answered: the page closes the dialog and follows the outcome (`P3-R2`). */
  onResolved: (result: ResolveSceneNeedOutput) => void;
}

/** The `Evidence` options, in the contract's own order with the guide's sentence-case words. */
const EVIDENCE_OPTIONS = EVIDENCE_TYPES.map((value) => ({
  value,
  label: EVIDENCE_LABELS[value],
}));

const EMPTY_DRAFT: TestSceneNeedValues = {
  intent: '',
  feel: 'impact',
  evidence: 'magnitude',
  materialKinds: ['figure'],
};

/** The `Feel` bound the contract sets on `SceneNeedInput.feel` (`packages/contract`). */
const FEEL_MAX_CHARS = 120;

/**
 * The `Test scene need` overlay of `/playbook` (`REQ-playbook-ui-002`, `REQ-playbook-013`,
 * `P3-R2`).
 *
 * A `@mantine/form` draft inside the shared `EditorModal`: `Intent`, `Feel` (default `impact`),
 * `Evidence` (`magnitude`) and `Material kinds` (`figure`). Validation runs before any request, so
 * a blank `Intent`, a blank `Feel` or no material kind sends nothing. While the one request is
 * pending every control is locked and the primary button disabled, so a double click can never send
 * a second `playbook.resolveSceneNeed`.
 *
 * A pull or a create closes the dialog through the page and toasts `Move matched` / `Move created`
 * there; a refusal keeps the dialog — and every typed value — open with the server's own reason
 * stated in the dialog's status area, directly under its header. Closing with a dirty draft
 * confirms in place (`Discard changes` / `Keep editing`).
 */
export function TestSceneNeedModal({
  opened,
  onClose,
  resolveSceneNeed,
  onResolved,
}: TestSceneNeedModalProps): ReactNode {
  const [confirmDiscard, discard] = useDisclosure(false);
  const [submitting, setSubmitting] = useState(false);
  const [refusal, setRefusal] = useState<string | null>(null);

  const form = useForm<TestSceneNeedValues>({
    mode: 'uncontrolled',
    initialValues: EMPTY_DRAFT,
    validate: {
      intent: (value) => {
        const intent = value.trim();
        if (intent.length === 0) return 'Intent is required';
        if (intent.length > MOVE_INTENT_MAX_CHARS) {
          return `Intent must be at most ${MOVE_INTENT_MAX_CHARS} characters`;
        }
        return null;
      },
      feel: (value) => {
        const feel = value.trim();
        if (feel.length === 0) return 'Feel is required';
        if (feel.length > FEEL_MAX_CHARS)
          return `Feel must be at most ${FEEL_MAX_CHARS} characters`;
        return null;
      },
      materialKinds: (value) => (value.length === 0 ? 'Select at least one material kind' : null),
    },
  });

  const materialError = form.errors.materialKinds;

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

  async function handleSubmit(values: TestSceneNeedValues): Promise<void> {
    setRefusal(null);
    setSubmitting(true);
    try {
      const result = await resolveSceneNeed({
        intent: values.intent.trim(),
        feel: values.feel.trim(),
        evidence: values.evidence,
        materialKinds: values.materialKinds,
      });
      onResolved(result);
    } catch (error) {
      // Every typed value stays exactly as it was, with the server's own reason beside it (`M6`).
      setRefusal(toastReason(error));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <EditorModal
      opened={opened}
      onClose={requestClose}
      title={UI.sceneNeedModal.name}
      closeLabel="Close scene need"
      size="md"
    >
      <form onSubmit={form.onSubmit(handleSubmit)}>
        <Stack gap="md">
          {refusal ? (
            <Alert color="red" variant="light" title="Scene need not resolved" role="alert">
              <Text size="sm">{refusal}</Text>
            </Alert>
          ) : null}
          <TextInput
            key={form.key('intent')}
            label={UI.sceneNeedIntentInput.name}
            placeholder="The beat this move should land"
            withAsterisk
            maxLength={MOVE_INTENT_MAX_CHARS}
            readOnly={submitting}
            data-autofocus
            {...form.getInputProps('intent')}
          />
          <SimpleGrid cols={{ base: 1, sm: 2 }}>
            <TextInput
              key={form.key('feel')}
              label={UI.sceneNeedFeelInput.name}
              placeholder="e.g. impact, clarity, reveal"
              withAsterisk
              maxLength={FEEL_MAX_CHARS}
              readOnly={submitting}
              {...form.getInputProps('feel')}
            />
            <Select
              key={form.key('evidence')}
              label={UI.sceneNeedEvidenceSelect.name}
              data={EVIDENCE_OPTIONS}
              allowDeselect={false}
              readOnly={submitting}
              {...form.getInputProps('evidence')}
            />
          </SimpleGrid>

          {/*
            `Material kinds` is a checkbox group, so its validation message lives inside the group
            element itself: Mantine's `Input.Wrapper` would draw it beside the fieldset, outside the
            element a screen reader reaches as `group`, and a group without a stated problem reads
            as optional. The alert role announces it the moment validation fails.
          */}
          <Checkbox.Group
            key={form.key('materialKinds')}
            label={UI.sceneNeedMaterialGroup.name}
            readOnly={submitting}
            {...form.getInputProps('materialKinds')}
            error={undefined}
          >
            <Group gap="lg" mt="xs" wrap="wrap">
              {MATERIAL_KINDS.map((kind) => (
                <Checkbox key={kind} value={kind} label={kind} disabled={submitting} />
              ))}
            </Group>
            {materialError ? (
              <Text size="sm" c="red" role="alert" mt={4}>
                {String(materialError)}
              </Text>
            ) : null}
          </Checkbox.Group>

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
            <EditorModalFooter key="submit" justify="flex-end" pt="xs">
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
                  {UI.sceneNeedSubmitButton.name}
                </Button>
              </Group>
            </EditorModalFooter>
          )}
        </Stack>
      </form>
    </EditorModal>
  );
}
