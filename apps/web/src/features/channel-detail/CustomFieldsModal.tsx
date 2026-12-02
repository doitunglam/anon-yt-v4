import { useState } from 'react';
import {
  Badge,
  Button,
  Collapse,
  FocusTrap,
  Group,
  Modal,
  NativeSelect,
  SimpleGrid,
  Stack,
  Tabs,
  Text,
  TextInput,
  Title,
} from '@mantine/core';
import { useForm } from '@mantine/form';
import { useDisclosure, useMediaQuery } from '@mantine/hooks';
import { IconSparkles, IconX } from '@tabler/icons-react';
import type {
  Approver,
  ChannelDetail,
  FieldDefinition,
  FieldDefinitionInput,
  FieldFilledBy,
  FieldKind,
  FieldLevel,
} from '@aio/contract';
import { IconAction } from '../../shared/ui/IconAction';
import { TID, UI } from '../../shared/ui/test-ids';
import styles from './channelDetail.module.css';
import type { WriteAttempt } from './channelDetailForm';
import { LEVEL_TABS } from './channelDetailLabels';
import { TOUCH, TOUCH_INPUT } from './touch';
import { usePresetFields, type PresetFieldSave } from './usePresetFields';

const KIND_OPTIONS = [
  { value: 'text', label: 'Text' },
  { value: 'lines', label: 'Lines' },
];

/** Active field rows shown before the list folds behind `Show N more` (`RULE-layers`: > 3 items). */
const FIELD_PREVIEW = 3;

/** `Owner` everywhere; `AI` only outside the channel level (`REQ-channel-014` N1). */
function filledByOptions(level: FieldLevel) {
  return level === 'channel'
    ? [{ value: 'owner', label: 'Owner' }]
    : [
        { value: 'owner', label: 'Owner' },
        { value: 'ai', label: 'AI' },
      ];
}

/** The draft of the new-field form: the values one save adds to the level. */
interface NewFieldValues {
  label: string;
  kind: FieldKind;
  filledBy: FieldFilledBy;
  instruction: string;
}

/** The new field the form starts from: a text field the owner fills. */
const EMPTY_FIELD: NewFieldValues = {
  label: '',
  kind: 'text',
  filledBy: 'owner',
  instruction: '',
};

/** The active definitions of one level, as the save payload sends them back. */
function savedDefinitions(
  channel: ChannelDetail,
  level: FieldLevel,
  validOutputIds: Set<string>,
): FieldDefinitionInput[] {
  return channel.fieldDefinitions
    .filter((definition) => definition.level === level && !definition.removed)
    .map((definition) => ({
      key: definition.key,
      label: definition.label,
      kind: definition.kind,
      filledBy: definition.filledBy,
      instruction: definition.instruction,
      givenTo: definition.givenTo.filter((id) => validOutputIds.has(id)),
    }));
}

export interface CustomFieldsModalProps {
  channel: ChannelDetail;
  opened: boolean;
  writePending: boolean;
  onClose: () => void;
  /** Replaces one level's active definitions (soft-removing the omissions). */
  onSaveDefinitions: (
    level: FieldLevel,
    definitions: FieldDefinitionInput[],
  ) => Promise<WriteAttempt>;
  /**
   * `Add preset fields` as one action: every level's next definitions, saved in order under one
   * toast (`REQ-channel-031` M3).
   */
  onAddPresetFields: (plans: PresetFieldSave[]) => Promise<WriteAttempt>;
}

/**
 * The Custom Fields overlay (design.md → Frontend): one tab per level, the level's active and
 * soft-removed fields, and the form that defines a new one.
 *
 * The new-field form is `@mantine/form` in uncontrolled mode (`RULE-mantine-full`): one `useForm`
 * holds the draft, validates the label before a write starts, and puts a rejected save's field
 * errors back on the inputs (`form.setFieldError`), while a conflict stays a toast-only failure and
 * keeps the draft — a stale save never looks like a lost field.
 *
 * Full screen below `sm` (`REQ-channel-026` M3), and every save goes through the page's single
 * write path. The channel level offers no `AI` filled-by, because only the owner fills channel
 * values (`REQ-channel-014` N1). A level with more than three active fields folds the rest behind
 * an exact `Show N more` (`REQ-channel-027` M6), and the close control is an `IconAction`, so it
 * names itself on hover and on keyboard focus like every other icon-only button (`M3`).
 *
 * `Add preset fields` (`REQ-channel-031`) adds and restores the niche's preset definitions the
 * channel is missing, one compare-and-set save per level but one pending→success/error toast for
 * the whole action, and disables itself once every preset key is active again.
 */
export function CustomFieldsModal({
  channel,
  opened,
  writePending,
  onClose,
  onSaveDefinitions,
  onAddPresetFields,
}: CustomFieldsModalProps) {
  const isMobile = useMediaQuery('(max-width: 47.99em)');
  const [level, setLevel] = useState<FieldLevel>('channel');
  const [fieldsExpanded, fieldsToggle] = useDisclosure(false);
  const presets = usePresetFields(channel);
  const [presetsPending, setPresetsPending] = useState(false);

  const form = useForm<NewFieldValues>({
    mode: 'uncontrolled',
    initialValues: EMPTY_FIELD,
    validate: {
      // The contract takes a label up to 120 characters (`FieldDefinitionInputSchema`); an owner
      // who types past that gets the reason on the field instead of a round trip that fails.
      label: (value) => (value.trim().length <= 120 ? null : 'Field label is too long'),
    },
  });

  const activeDefinitions = channel.fieldDefinitions.filter(
    (definition) => definition.level === level && !definition.removed,
  );
  const removedDefinitions = channel.fieldDefinitions.filter(
    (definition) => definition.level === level && definition.removed,
  );
  const visibleDefinitions = activeDefinitions.slice(0, FIELD_PREVIEW);
  const collapsibleDefinitions = activeDefinitions.slice(FIELD_PREVIEW);

  const validOutputIds = new Set(channel.outputPlan.types.map((type) => type.id));

  /** One level's save, without touching the new-field drafts (`Add preset fields` uses it). */
  async function saveLevel(
    target: FieldLevel,
    next: FieldDefinitionInput[],
  ): Promise<WriteAttempt> {
    const attempt = await onSaveDefinitions(target, next);
    if (!attempt.saved && Object.keys(attempt.fieldErrors).length > 0) {
      form.setErrors(attempt.fieldErrors);
    }
    return attempt;
  }

  async function save(next: FieldDefinitionInput[]): Promise<WriteAttempt> {
    const attempt = await saveLevel(level, next);
    if (attempt.saved) {
      form.setFieldValue('label', '');
      form.setFieldValue('instruction', '');
      return attempt;
    }
    // A conflict names no input, so only a rejection that blames a field puts an error back; the
    // draft otherwise stays exactly as the owner typed it, with the toast as its only answer.
    return attempt;
  }

  /**
   * Adds and restores the niche's preset definitions (`REQ-channel-031` M3, N1).
   *
   * Each level that is missing a preset key is saved on its own, because a definitions save owns
   * exactly one level and compare-and-sets that level's `baseDefinitions` (`REQ-channel-023`); the
   * additions themselves carry the preset's `key`, so a stored-but-removed definition is restored
   * rather than slugged into a second one. The page's write path runs the whole list as one action,
   * so several levels still show one pending→success/error toast; the first level that does not
   * land stops the run, because the remaining saves would carry the same stale base.
   */
  async function handleAddPresetFields() {
    if (presetsPending) return;
    setPresetsPending(true);
    try {
      // The presets read is the page's own query; when it cannot be read there is nothing to add,
      // so the click is a no-op instead of a save built from an unknown preset list.
      const additions = await presets.load().catch(() => null);
      if (!additions) return;
      const plans: PresetFieldSave[] = [];
      for (const tab of LEVEL_TABS) {
        const missing = additions[tab.id];
        if (missing.length === 0) continue;
        plans.push({
          level: tab.id,
          definitions: [...savedDefinitions(channel, tab.id, validOutputIds), ...missing],
        });
      }
      if (plans.length === 0) return;
      const attempt = await onAddPresetFields(plans);
      if (!attempt.saved && Object.keys(attempt.fieldErrors).length > 0) {
        form.setErrors(attempt.fieldErrors);
      }
    } finally {
      setPresetsPending(false);
    }
  }

  const handleAddField = form.onSubmit(async (values) => {
    const next = savedDefinitions(channel, level, validOutputIds);
    // The live control's value, not the draft: this form is uncontrolled, and a typed label only
    // reaches the form's own state through its `onChange`. Save fields reads the field itself, so a
    // label the owner can see can never be dropped from the save that follows it.
    const label = (form.getInputNode('label') as HTMLInputElement | null)?.value ?? values.label;
    const trimmed = label.trim();
    if (trimmed.length === 0) {
      form.setFieldError('label', 'Field label is required');
      form.getInputNode('label')?.focus();
      return;
    }
    next.push({
      label: trimmed,
      kind: values.kind,
      filledBy: level === 'channel' ? 'owner' : values.filledBy,
      instruction: values.instruction.trim(),
      givenTo: [],
    });
    await save(next);
  });

  async function handleRemove(key: string) {
    await save(
      savedDefinitions(channel, level, validOutputIds).filter(
        (definition) => definition.key !== key,
      ),
    );
  }

  async function handleRestore(key: string) {
    const target = channel.fieldDefinitions.find(
      (definition) => definition.level === level && definition.key === key,
    );
    if (!target) return;
    await save([
      ...savedDefinitions(channel, level, validOutputIds),
      {
        key: target.key,
        label: target.label,
        kind: target.kind,
        filledBy: target.filledBy,
        instruction: target.instruction,
        givenTo: target.givenTo.filter((id) => validOutputIds.has(id)),
      },
    ]);
  }

  const fieldRow = (definition: FieldDefinition) => (
    <Group
      key={definition.key}
      justify="space-between"
      align="center"
      wrap="wrap"
      gap="xs"
      p="xs"
      bd="1px solid var(--mantine-color-default-border)"
      bdrs="sm"
      data-testid={TID.customFieldRow}
    >
      <Group gap="xs" align="center" wrap="wrap" miw={0}>
        <Text fw={500} className={styles.wrapAnywhere}>
          {definition.label}
        </Text>
        <Badge variant="light" color="gray" radius="sm" tt="none">
          {definition.kind}
        </Badge>
        <Badge variant="light" color="gray" radius="sm" tt="none">
          {definition.filledBy === 'ai' ? 'AI' : 'Owner'}
        </Badge>
      </Group>
      <Button
        variant="default"
        color="red"
        disabled={writePending}
        onClick={() => void handleRemove(definition.key)}
        {...TOUCH}
      >
        {UI.removeFieldButton.name}
      </Button>
    </Group>
  );

  return (
    <Modal.Root
      opened={opened}
      onClose={onClose}
      fullScreen={isMobile}
      size="xl"
      centered
      closeOnEscape
      // The overlay appears at once: a fade would leave a present-but-invisible dialog for its
      // duration, and a keyboard user's `Escape` or `Tab` must meet the dialog the moment it opens.
      transitionProps={{ duration: 0 }}
    >
      <Modal.Overlay />
      <Modal.Content>
        <Modal.Header>
          <Modal.Title>{UI.customFieldsModal.name}</Modal.Title>
          <IconAction label="Close custom fields" variant="subtle" color="gray" onClick={onClose}>
            <IconX size={18} />
          </IconAction>
        </Modal.Header>
        <Modal.Body>
          <Stack gap="md">
            {/*
              The trap's first tabbable control is the close `IconAction`, so focusing it on open
              would paint that icon's `Tooltip` at rest — a layer open on a dialog the owner has not
              touched yet (RULE-layers, ui-checklist A7). This hidden holder takes the initial focus
              instead, so the modal opens with no layer open.
            */}
            <FocusTrap.InitialFocus />
            <Group justify="space-between" align="center" wrap="wrap" gap="sm">
              <Tabs
                value={level}
                onChange={(value) => {
                  const next = value as FieldLevel;
                  setLevel(next);
                  if (next === 'channel') form.setFieldValue('filledBy', 'owner');
                }}
              >
                <Tabs.List aria-label={UI.customFieldsTablist.name}>
                  {LEVEL_TABS.map((tab) => (
                    <Tabs.Tab key={tab.id} value={tab.id} {...TOUCH}>
                      {UI.customFieldLevelTab(tab.label).name}
                    </Tabs.Tab>
                  ))}
                </Tabs.List>
              </Tabs>
              <Button
                variant="default"
                leftSection={<IconSparkles size={16} />}
                disabled={writePending || presetsPending || (presets.known && !presets.any)}
                onClick={() => void handleAddPresetFields()}
                {...TOUCH}
              >
                {UI.addPresetFieldsButton.name}
              </Button>
            </Group>

            <Stack gap="xs">
              {activeDefinitions.length === 0 ? (
                <Text size="sm" c="dimmed">
                  No {level} fields
                </Text>
              ) : (
                <Stack gap="xs">
                  {visibleDefinitions.map(fieldRow)}
                  <Collapse expanded={fieldsExpanded} keepMounted={false}>
                    <Stack gap="xs">{collapsibleDefinitions.map(fieldRow)}</Stack>
                  </Collapse>
                  {collapsibleDefinitions.length > 0 ? (
                    <Group justify="flex-start">
                      <Button
                        variant="subtle"
                        size="compact-sm"
                        onClick={fieldsToggle.toggle}
                        {...TOUCH}
                      >
                        {fieldsExpanded
                          ? UI.showLessFieldsButton.name
                          : UI.showMoreFieldsButton(collapsibleDefinitions.length).name}
                      </Button>
                    </Group>
                  ) : null}
                </Stack>
              )}

              {removedDefinitions.length > 0 ? (
                <Stack gap="xs">
                  <Title order={3} size="h5">
                    Removed fields (values preserved):
                  </Title>
                  {removedDefinitions.map((definition) => (
                    <Group
                      key={definition.key}
                      justify="space-between"
                      align="center"
                      wrap="wrap"
                      gap="xs"
                      p="xs"
                      bd="1px solid var(--mantine-color-default-border)"
                      bdrs="sm"
                      data-testid={TID.customFieldRow}
                    >
                      <Text size="sm" c="dimmed" className={styles.wrapAnywhere}>
                        {definition.label}
                      </Text>
                      <Button
                        variant="default"
                        disabled={writePending}
                        onClick={() => void handleRestore(definition.key)}
                        {...TOUCH}
                      >
                        {UI.restoreFieldButton.name}
                      </Button>
                    </Group>
                  ))}
                </Stack>
              ) : null}
            </Stack>

            <form onSubmit={handleAddField}>
              <Stack gap="sm">
                <SimpleGrid cols={{ base: 1, sm: 3 }}>
                  <TextInput
                    label={UI.fieldLabelInput.name}
                    key={form.key('label')}
                    withAsterisk
                    {...form.getInputProps('label')}
                    {...TOUCH}
                    {...TOUCH_INPUT}
                  />
                  <NativeSelect
                    label={UI.fieldKindSelect.name}
                    data={KIND_OPTIONS}
                    key={form.key('kind')}
                    {...form.getInputProps('kind')}
                    {...TOUCH}
                    {...TOUCH_INPUT}
                  />
                  <NativeSelect
                    label={UI.fieldFilledBySelect.name}
                    data={filledByOptions(level)}
                    key={form.key('filledBy')}
                    {...form.getInputProps('filledBy')}
                    {...TOUCH}
                    {...TOUCH_INPUT}
                  />
                </SimpleGrid>
                <TextInput
                  label={UI.fieldInstructionInput.name}
                  key={form.key('instruction')}
                  {...form.getInputProps('instruction')}
                  {...TOUCH}
                  {...TOUCH_INPUT}
                />
                <Group justify="flex-start">
                  <Button type="submit" disabled={writePending} {...TOUCH}>
                    {UI.saveFieldsButton.name}
                  </Button>
                </Group>
              </Stack>
            </form>
          </Stack>
        </Modal.Body>
      </Modal.Content>
    </Modal.Root>
  );
}

/** The approver options of one output; exported so the add-output form and the rows agree. */
export const APPROVER_LABELS: Record<Approver, string> = { owner: 'You', agent: 'Agent' };
