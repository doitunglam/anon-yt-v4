import { useEffect, useRef, useState } from 'react';
import {
  Button,
  FocusTrap,
  Group,
  NativeSelect,
  SimpleGrid,
  Stack,
  Text,
  Textarea,
  TextInput,
} from '@mantine/core';
import { useForm } from '@mantine/form';
import { useDisclosure } from '@mantine/hooks';
import {
  STEP_IDS,
  type Approver,
  type OutputKindId,
  type OutputType,
  type StepId,
} from '@aio/contract';
import { EditorModal, EditorModalFooter } from '../../../../shared/ui';
import { UI } from '../../../../shared/ui';
import { keepFocusedInView, type WriteAttempt } from '../../model/channelDetailForm';
import { STEP_LABELS } from '../../model/channelDetailLabels';
import { TOUCH, TOUCH_INPUT } from '../../model/touch';
import { EDITOR_FORM } from '../editorForm';
import { AttributeTable } from '../../components/AttributeTable';

/** One output-kind option the presets endpoint reports. */
export interface OutputKindOption {
  id: OutputKindId;
  label: string;
  step: StepId | 'any';
}

export interface NewOutputValues {
  name: string;
  kind: OutputKindId;
  step: StepId;
  approver: Approver;
  brief: string;
}

export interface AddOutputModalProps {
  opened: boolean;
  writePending: boolean;
  outputKinds: OutputKindOption[];
  onClose: () => void;
  onSave: (values: NewOutputValues) => Promise<WriteAttempt>;
}

const STEP_OPTIONS = STEP_IDS.map((step) => ({ value: step, label: STEP_LABELS[step] }));
const APPROVER_OPTIONS = [
  { value: 'owner', label: 'You' },
  { value: 'agent', label: 'Agent' },
];

/** The new output the form starts from: a free-step document approved by the agent. */
const EMPTY_OUTPUT: NewOutputValues = {
  name: '',
  kind: 'document',
  step: 'script',
  approver: 'agent',
  brief: '',
};

/**
 * The Add output overlay (design.md → Frontend, card 3): one new output type of the plan.
 *
 * The form is `@mantine/form` in uncontrolled mode (`RULE-mantine-full`): one `useForm` holds the
 * draft, validates it before a write starts, and `getInputProps`/`form.key` wire every input, so
 * the drawer keeps one draft per field without a `useState` per input. A kind that belongs to a
 * fixed step locks the step select to that step, so the plan can never hold a `series-plan` outside
 * the topic step. The close control is an
 * `IconAction`, so this icon-only button names itself on hover and on keyboard focus like every
 * other one (`REQ-channel-027` M3). A rejected save keeps the draft, answers with its toast, and
 * names the field the server blamed when it blamed one.
 */
export function AddOutputModal({
  opened,
  writePending,
  outputKinds,
  onClose,
  onSave,
}: AddOutputModalProps) {
  const form = useForm<NewOutputValues>({
    mode: 'uncontrolled',
    initialValues: EMPTY_OUTPUT,
    validate: {
      name: (value) => (value.trim().length > 0 ? null : 'Output name is required'),
    },
  });

  // The kind decides both the step lock and the submit gate, so both are watched: an uncontrolled
  // input does not rerender the drawer while the owner types.
  const kind = form.useWatchValue('kind') ?? EMPTY_OUTPUT.kind;
  const name = form.useWatchValue('name') ?? EMPTY_OUTPUT.name;

  const selectedKind = outputKinds.find((option) => option.id === kind);
  const fixedStep = selectedKind && selectedKind.step !== 'any' ? selectedKind.step : undefined;

  const [confirmDiscard, discard] = useDisclosure(false);

  // Each opening starts clean, after a create as after a discard; nothing resets while the drawer
  // is still leaving with its content.
  useEffect(() => {
    if (!opened) return;
    if (form.isDirty()) form.reset();
    discard.close();
  }, [opened]);

  // Nothing closes the dialog while its save runs, and a dirty draft is asked about first.
  const requestClose = () => {
    if (writePending) return;
    if (form.isDirty()) {
      discard.open();
      return;
    }
    onClose();
  };

  const handleSubmit = form.onSubmit(async (values) => {
    const attempt = await onSave({
      name: values.name.trim(),
      kind: values.kind,
      step: fixedStep ?? values.step,
      approver: values.approver,
      brief: values.brief.trim(),
    });
    if (attempt.saved) return;
    // A plan conflict names no input: only a rejection that blames a field puts an error back.
    if (Object.keys(attempt.fieldErrors).length > 0) form.setErrors(attempt.fieldErrors);
  });

  return (
    <EditorModal
      opened={opened}
      onClose={requestClose}
      title={UI.addOutputModal.name}
      closeLabel={UI.addOutputCloseButton.name}
      size="md"
    >
      <form
        className={EDITOR_FORM.form}
        onSubmit={handleSubmit}
        onFocusCapture={(event) => keepFocusedInView(event.target)}
      >
        <Stack gap="sm">
          {/*
            The trap's first tabbable control is the close `IconAction`, so focusing it would
            open that icon's `Tooltip` at rest and a layer would sit on the dialog before the
            owner touched anything (RULE-layers, ui-checklist A7). This hidden holder takes the
            initial focus instead, so the modal opens with no layer open; `Tab` then reaches the
            close control, whose tooltip is the label its `aria-label` already carries.
          */}
          <FocusTrap.InitialFocus />
          <SimpleGrid cols={{ base: 1, sm: 2 }}>
            <TextInput
              label={UI.outputNameInput.name}
              key={form.key('name')}
              required
              {...form.getInputProps('name')}
              {...TOUCH}
              {...TOUCH_INPUT}
            />
            <NativeSelect
              label={UI.outputKindSelect.name}
              data={outputKinds.map((option) => ({ value: option.id, label: option.label }))}
              key={form.key('kind')}
              {...form.getInputProps('kind')}
              onChange={(event) => {
                const next = event.currentTarget.value as OutputKindId;
                form.setFieldValue('kind', next);
                const meta = outputKinds.find((option) => option.id === next);
                if (meta && meta.step !== 'any') form.setFieldValue('step', meta.step);
              }}
              {...TOUCH}
              {...TOUCH_INPUT}
            />
            <NativeSelect
              label={UI.outputStepSelect.name}
              data={STEP_OPTIONS}
              disabled={Boolean(fixedStep)}
              key={form.key('step')}
              {...form.getInputProps('step')}
              {...TOUCH}
              {...TOUCH_INPUT}
            />
            <NativeSelect
              label={UI.outputApproverSelect.name}
              data={APPROVER_OPTIONS}
              key={form.key('approver')}
              {...form.getInputProps('approver')}
              {...TOUCH}
              {...TOUCH_INPUT}
            />
          </SimpleGrid>
          <TextInput
            label={UI.outputBriefInput.name}
            key={form.key('brief')}
            {...form.getInputProps('brief')}
            {...TOUCH}
            {...TOUCH_INPUT}
          />
          {confirmDiscard ? (
            <EditorModalFooter key="confirm-discard">
              <Text size="sm" fw={600}>
                Discard this draft?
              </Text>
              <Group gap="sm" wrap="wrap">
                <Button type="button" variant="default" onClick={discard.close} {...TOUCH}>
                  {UI.keepEditingButton.name}
                </Button>
                <Button type="button" color="red" variant="filled" onClick={onClose} {...TOUCH}>
                  {UI.discardChangesButton.name}
                </Button>
              </Group>
            </EditorModalFooter>
          ) : (
            <EditorModalFooter key="submit" justify="flex-end">
              <Group gap="sm" wrap="wrap">
                <Button
                  type="button"
                  variant="default"
                  disabled={writePending}
                  onClick={requestClose}
                  {...TOUCH}
                >
                  {UI.cancelModalButton.name}
                </Button>
                <Button
                  type="submit"
                  disabled={writePending || name.trim().length === 0}
                  {...TOUCH}
                >
                  {UI.saveNewOutputButton.name}
                </Button>
              </Group>
            </EditorModalFooter>
          )}
        </Stack>
      </form>
    </EditorModal>
  );
}

export interface EditOutputModalProps {
  output: OutputType | null;
  writePending: boolean;
  onClose: () => void;
  onSave: (
    target: OutputType,
    patch: { brief: string; checklist: string[] },
  ) => Promise<WriteAttempt>;
}

interface EditOutputValues {
  brief: string;
}

function normalizeChecks(checks: readonly string[]): string[] {
  return checks.map((line) => line.trim()).filter((line) => line.length > 0);
}

function sameChecks(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((item, index) => item === b[index]);
}

/**
 * Brief and checklist editor for one output type (`RULE-edit-in-modal`, `REQ-channel-030` row `⋯`
 * `Menu` → `Edit brief and checks`).
 */
export function EditOutputModal({ output, writePending, onClose, onSave }: EditOutputModalProps) {
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [baseValues, setBaseValues] = useState<EditOutputValues>({ brief: '' });
  const [checks, setChecks] = useState<string[]>([]);
  const [baseChecks, setBaseChecks] = useState<string[]>([]);

  const form = useForm<EditOutputValues>({
    mode: 'uncontrolled',
    initialValues: { brief: '' },
  });

  const seededIdRef = useRef<string | null>(null);
  useEffect(() => {
    if (!output) {
      seededIdRef.current = null;
      return;
    }
    // A refused save re-reads the plan: what the owner typed outlives that read.
    const sameOutput = seededIdRef.current === output.id;
    seededIdRef.current = output.id;
    const keepBrief = sameOutput && form.getValues().brief.trim() !== baseValues.brief.trim();
    const keepChecks =
      sameOutput && !sameChecks(normalizeChecks(checks), normalizeChecks(baseChecks));
    const nextBase: EditOutputValues = {
      brief: output.brief,
    };
    if (!keepChecks) setChecks([...output.checklist]);
    setBaseChecks([...output.checklist]);
    setBaseValues(nextBase);
    if (!keepBrief) {
      form.setValues(nextBase);
      form.resetDirty(nextBase);
    }
    setConfirmDiscard(false);
  }, [output?.id, output?.brief, output?.checklist]);

  const briefWatch = form.useWatchValue('brief') ?? baseValues.brief;
  const dirty =
    briefWatch.trim() !== baseValues.brief.trim() ||
    !sameChecks(normalizeChecks(checks), normalizeChecks(baseChecks));

  const requestClose = () => {
    if (writePending) return;
    if (dirty) {
      setConfirmDiscard(true);
      return;
    }
    onClose();
  };

  const handleSubmit = form.onSubmit(async (values) => {
    if (!output || !dirty) return;
    const patch = {
      brief: values.brief.trim(),
      checklist: normalizeChecks(checks),
    };
    const attempt = await onSave(output, patch);
    if (!attempt.saved) return;
    onClose();
  });

  // The page drops the output as it closes the drawer; the leaving drawer keeps naming it.
  const lastNameRef = useRef(output?.name);
  if (output) lastNameRef.current = output.name;
  const shownName = lastNameRef.current;

  return (
    <EditorModal
      opened={output !== null}
      onClose={requestClose}
      title={shownName ? `Edit ${shownName}` : 'Edit output'}
      closeLabel={UI.addOutputCloseButton.name}
      size="md"
    >
      <form
        className={EDITOR_FORM.form}
        onSubmit={handleSubmit}
        onFocusCapture={(event) => keepFocusedInView(event.target)}
      >
        <Stack gap="md">
          <FocusTrap.InitialFocus />
          <Textarea
            label="Brief"
            autosize
            minRows={3}
            readOnly={writePending}
            key={form.key('brief')}
            {...form.getInputProps('brief')}
            {...TOUCH_INPUT}
          />
          <AttributeTable
            mode="checks"
            values={checks}
            readOnly={writePending}
            onChange={setChecks}
          />
          {confirmDiscard ? (
            <EditorModalFooter>
              <Text size="sm" fw={600}>
                Discard unsaved changes?
              </Text>
              <Group gap="sm" wrap="wrap">
                <Button
                  type="button"
                  variant="default"
                  onClick={() => setConfirmDiscard(false)}
                  {...TOUCH}
                >
                  {UI.keepEditingButton.name}
                </Button>
                <Button type="button" color="red" variant="filled" onClick={onClose} {...TOUCH}>
                  {UI.discardChangesButton.name}
                </Button>
              </Group>
            </EditorModalFooter>
          ) : (
            <EditorModalFooter>
              <Text size="xs" c="dimmed">
                {dirty ? 'Unsaved changes' : 'No changes'}
              </Text>
              <Group gap="sm" wrap="wrap">
                <Button type="button" variant="default" onClick={requestClose} {...TOUCH}>
                  {UI.cancelModalButton.name}
                </Button>
                <Button type="submit" variant="filled" disabled={writePending || !dirty} {...TOUCH}>
                  {UI.saveChannelChangesButton.name}
                </Button>
              </Group>
            </EditorModalFooter>
          )}
        </Stack>
      </form>
    </EditorModal>
  );
}
