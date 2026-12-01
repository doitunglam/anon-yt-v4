import {
  FocusTrap,
  Button,
  Group,
  Modal,
  NativeSelect,
  SimpleGrid,
  Stack,
  TextInput,
} from '@mantine/core';
import { useForm } from '@mantine/form';
import { useMediaQuery } from '@mantine/hooks';
import { IconX } from '@tabler/icons-react';
import { STEP_IDS, type Approver, type OutputKindId, type StepId } from '@aio/contract';
import { IconAction } from '../../shared/ui/IconAction';
import { UI } from '../../shared/ui/test-ids';
import type { WriteAttempt } from './channelDetailForm';
import { STEP_LABELS } from './channelDetailLabels';
import { TOUCH, TOUCH_INPUT } from './touch';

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
 * the modal keeps one draft per field without a `useState` per input. A kind that belongs to a
 * fixed step locks the step select to that step, so the plan can never hold a `series-plan` outside
 * the topic step. Full screen below `sm` (`REQ-channel-026` M3). The close control is an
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
  const isMobile = useMediaQuery('(max-width: 47.99em)');
  const form = useForm<NewOutputValues>({
    mode: 'uncontrolled',
    initialValues: EMPTY_OUTPUT,
    validate: {
      name: (value) => (value.trim().length > 0 ? null : 'Output name is required'),
    },
  });

  // The kind decides both the step lock and the submit gate, so both are watched: an uncontrolled
  // input does not rerender the modal while the owner types.
  const kind = form.useWatchValue('kind') ?? EMPTY_OUTPUT.kind;
  const name = form.useWatchValue('name') ?? EMPTY_OUTPUT.name;

  const selectedKind = outputKinds.find((option) => option.id === kind);
  const fixedStep = selectedKind && selectedKind.step !== 'any' ? selectedKind.step : undefined;

  const handleSubmit = form.onSubmit(async (values) => {
    const attempt = await onSave({
      name: values.name.trim(),
      kind: values.kind,
      step: fixedStep ?? values.step,
      approver: values.approver,
      brief: values.brief.trim(),
    });
    if (attempt.saved) {
      form.setFieldValue('name', '');
      form.setFieldValue('brief', '');
      return;
    }
    // A plan conflict names no input: only a rejection that blames a field puts an error back.
    if (Object.keys(attempt.fieldErrors).length > 0) form.setErrors(attempt.fieldErrors);
  });

  return (
    <Modal.Root
      opened={opened}
      onClose={onClose}
      fullScreen={isMobile}
      size="xl"
      centered
      closeOnEscape
      transitionProps={{ duration: 0 }}
    >
      <Modal.Overlay />
      <Modal.Content>
        <Modal.Header>
          <Modal.Title>{UI.addOutputModal.name}</Modal.Title>
          <IconAction
            label={UI.addOutputCloseButton.name}
            variant="subtle"
            color="gray"
            onClick={onClose}
          >
            <IconX size={18} />
          </IconAction>
        </Modal.Header>
        <Modal.Body>
          <form onSubmit={handleSubmit}>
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
              <Group justify="flex-start">
                <Button
                  type="submit"
                  disabled={writePending || name.trim().length === 0}
                  {...TOUCH}
                >
                  {UI.saveNewOutputButton.name}
                </Button>
              </Group>
            </Stack>
          </form>
        </Modal.Body>
      </Modal.Content>
    </Modal.Root>
  );
}
