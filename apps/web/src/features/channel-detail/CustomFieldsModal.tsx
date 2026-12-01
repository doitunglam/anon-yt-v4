import { useState, type FormEvent } from 'react';
import {
  Badge,
  Button,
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
import { useMediaQuery } from '@mantine/hooks';
import type {
  Approver,
  ChannelDetail,
  FieldDefinitionInput,
  FieldFilledBy,
  FieldKind,
  FieldLevel,
} from '@aio/contract';
import { TID, UI } from '../../shared/ui/test-ids';
import { LEVEL_TABS } from './channelDetailLabels';
import { TOUCH, TOUCH_INPUT } from './touch';

const KIND_OPTIONS = [
  { value: 'text', label: 'Text' },
  { value: 'lines', label: 'Lines' },
];

/** `Owner` everywhere; `AI` only outside the channel level (`REQ-channel-014` N1). */
function filledByOptions(level: FieldLevel) {
  return level === 'channel'
    ? [{ value: 'owner', label: 'Owner' }]
    : [
        { value: 'owner', label: 'Owner' },
        { value: 'ai', label: 'AI' },
      ];
}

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
  onSaveDefinitions: (level: FieldLevel, definitions: FieldDefinitionInput[]) => Promise<boolean>;
}

/**
 * The Custom Fields overlay (design.md → Frontend): one tab per level, the level's active and
 * soft-removed fields, and the form that defines a new one.
 *
 * Full screen below `sm` (`REQ-channel-026` M3), and every save goes through the page's single
 * write path. The channel level offers no `AI` filled-by, because only the owner fills channel
 * values (`REQ-channel-014` N1).
 */
export function CustomFieldsModal({
  channel,
  opened,
  writePending,
  onClose,
  onSaveDefinitions,
}: CustomFieldsModalProps) {
  const isMobile = useMediaQuery('(max-width: 47.99em)');
  const [activeTab, setActiveTab] = useState<FieldLevel>('channel');
  const [label, setLabel] = useState('');
  const [kind, setKind] = useState<FieldKind>('text');
  const [filledBy, setFilledBy] = useState<FieldFilledBy>('owner');
  const [instruction, setInstruction] = useState('');

  const level = activeTab;
  const activeDefinitions = channel.fieldDefinitions.filter(
    (definition) => definition.level === level && !definition.removed,
  );
  const removedDefinitions = channel.fieldDefinitions.filter(
    (definition) => definition.level === level && definition.removed,
  );

  const validOutputIds = new Set(channel.outputPlan.types.map((type) => type.id));

  async function save(next: FieldDefinitionInput[]): Promise<void> {
    const ok = await onSaveDefinitions(level, next);
    if (ok) {
      setLabel('');
      setInstruction('');
    }
  }

  async function handleAddField(event: FormEvent) {
    event.preventDefault();
    const next = savedDefinitions(channel, level, validOutputIds);
    if (label.trim().length > 0) {
      next.push({
        label: label.trim(),
        kind,
        filledBy: level === 'channel' ? 'owner' : filledBy,
        instruction: instruction.trim(),
        givenTo: [],
      });
    }
    await save(next);
  }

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

  return (
    <Modal
      opened={opened}
      onClose={onClose}
      title={UI.customFieldsModal.name}
      fullScreen={isMobile}
      size="xl"
      centered
      closeButtonProps={{ 'aria-label': 'Close custom fields' }}
    >
      <Stack gap="md">
        <Tabs
          value={level}
          onChange={(value) => {
            const next = value as FieldLevel;
            setActiveTab(next);
            if (next === 'channel') setFilledBy('owner');
          }}
        >
          <Tabs.List aria-label={UI.customFieldsTablist.name}>
            {LEVEL_TABS.map((tab) => (
              <Tabs.Tab key={tab.id} value={tab.id}>
                {UI.customFieldLevelTab(tab.label).name}
              </Tabs.Tab>
            ))}
          </Tabs.List>
        </Tabs>

        <Stack gap="xs">
          {activeDefinitions.length === 0 ? (
            <Text size="sm" c="dimmed">
              No {level} fields
            </Text>
          ) : (
            <Stack gap="xs">
              {activeDefinitions.map((definition) => (
                <Group
                  key={definition.key}
                  justify="space-between"
                  align="center"
                  wrap="wrap"
                  gap="xs"
                  p="xs"
                  data-testid={TID.customFieldRow}
                  style={{ border: '1px solid var(--mantine-color-default-border)' }}
                >
                  <Group gap="xs" align="center" wrap="wrap" miw={0}>
                    <Text
                      fw={500}
                      c="var(--mantine-color-text)"
                      style={{ overflowWrap: 'anywhere' }}
                    >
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
              ))}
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
                  data-testid={TID.customFieldRow}
                  style={{ border: '1px solid var(--mantine-color-default-border)' }}
                >
                  <Text size="sm" c="dimmed" style={{ overflowWrap: 'anywhere' }}>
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

        <form onSubmit={(event) => void handleAddField(event)}>
          <Stack gap="sm">
            <SimpleGrid cols={{ base: 1, sm: 3 }}>
              <TextInput
                label={UI.fieldLabelInput.name}
                value={label}
                onChange={(event) => setLabel(event.currentTarget.value)}
                {...TOUCH}
                {...TOUCH_INPUT}
              />
              <NativeSelect
                label={UI.fieldKindSelect.name}
                data={KIND_OPTIONS}
                value={kind}
                onChange={(event) => setKind(event.currentTarget.value as FieldKind)}
                {...TOUCH}
                {...TOUCH_INPUT}
              />
              <NativeSelect
                label={UI.fieldFilledBySelect.name}
                data={filledByOptions(level)}
                value={level === 'channel' ? 'owner' : filledBy}
                onChange={(event) => setFilledBy(event.currentTarget.value as FieldFilledBy)}
                {...TOUCH}
                {...TOUCH_INPUT}
              />
            </SimpleGrid>
            <TextInput
              label={UI.fieldInstructionInput.name}
              value={instruction}
              onChange={(event) => setInstruction(event.currentTarget.value)}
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
    </Modal>
  );
}

/** The approver options of one output; exported so the add-output form and the rows agree. */
export const APPROVER_LABELS: Record<Approver, string> = { owner: 'You', agent: 'Agent' };
