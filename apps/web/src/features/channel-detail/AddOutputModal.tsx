import { useState, type FormEvent } from 'react';
import { Button, FocusTrap, Group, Modal, NativeSelect, SimpleGrid, Stack, TextInput } from '@mantine/core';
import { useMediaQuery } from '@mantine/hooks';
import { IconX } from '@tabler/icons-react';
import { STEP_IDS, type Approver, type OutputKindId, type StepId } from '@aio/contract';
import { IconAction } from '../../shared/ui/IconAction';
import { UI } from '../../shared/ui/test-ids';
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
  onSave: (values: NewOutputValues) => Promise<boolean>;
}

const STEP_OPTIONS = STEP_IDS.map((step) => ({ value: step, label: STEP_LABELS[step] }));
const APPROVER_OPTIONS = [
  { value: 'owner', label: 'You' },
  { value: 'agent', label: 'Agent' },
];

/**
 * The Add output overlay (design.md → Frontend, card 3): one new output type of the plan.
 *
 * A kind that belongs to a fixed step locks the step select to that step, so the plan can never
 * hold a `series-plan` outside the topic step. Full screen below `sm` (`REQ-channel-026` M3). The
 * close control is an `IconAction`, so this icon-only button names itself on hover and on keyboard
 * focus like every other one (`REQ-channel-027` M3).
 */
export function AddOutputModal({
  opened,
  writePending,
  outputKinds,
  onClose,
  onSave,
}: AddOutputModalProps) {
  const isMobile = useMediaQuery('(max-width: 47.99em)');
  const [name, setName] = useState('');
  const [kind, setKind] = useState<OutputKindId>('document');
  const [step, setStep] = useState<StepId>('script');
  const [approver, setApprover] = useState<Approver>('agent');
  const [brief, setBrief] = useState('');

  const selectedKind = outputKinds.find((option) => option.id === kind);
  const fixedStep = selectedKind && selectedKind.step !== 'any' ? selectedKind.step : undefined;

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (!name.trim()) return;
    const done = await onSave({
      name: name.trim(),
      kind,
      step: fixedStep ?? step,
      approver,
      brief: brief.trim(),
    });
    if (done) {
      setName('');
      setBrief('');
    }
  }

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
          <form onSubmit={(event) => void handleSubmit(event)}>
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
                  value={name}
                  onChange={(event) => setName(event.currentTarget.value)}
                  required
                  {...TOUCH}
                  {...TOUCH_INPUT}
                />
                <NativeSelect
                  label={UI.outputKindSelect.name}
                  data={outputKinds.map((option) => ({ value: option.id, label: option.label }))}
                  value={kind}
                  onChange={(event) => {
                    const next = event.currentTarget.value as OutputKindId;
                    setKind(next);
                    const meta = outputKinds.find((option) => option.id === next);
                    if (meta && meta.step !== 'any') setStep(meta.step);
                  }}
                  {...TOUCH}
                  {...TOUCH_INPUT}
                />
                <NativeSelect
                  label={UI.outputStepSelect.name}
                  data={STEP_OPTIONS}
                  value={fixedStep ?? step}
                  disabled={Boolean(fixedStep)}
                  onChange={(event) => setStep(event.currentTarget.value as StepId)}
                  {...TOUCH}
                  {...TOUCH_INPUT}
                />
                <NativeSelect
                  label={UI.outputApproverSelect.name}
                  data={APPROVER_OPTIONS}
                  value={approver}
                  onChange={(event) => setApprover(event.currentTarget.value as Approver)}
                  {...TOUCH}
                  {...TOUCH_INPUT}
                />
              </SimpleGrid>
              <TextInput
                label={UI.outputBriefInput.name}
                value={brief}
                onChange={(event) => setBrief(event.currentTarget.value)}
                {...TOUCH}
                {...TOUCH_INPUT}
              />
              <Group justify="flex-start">
                <Button type="submit" disabled={writePending || !name.trim()} {...TOUCH}>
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
