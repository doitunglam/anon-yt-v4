import { type ReactNode, useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Alert, Group, Stack } from '@mantine/core';
import { useDisclosure } from '@mantine/hooks';
import { ChartLineIcon, FlaskIcon, TranslateIcon } from '@phosphor-icons/react';
import { useApi } from '../../../../shared/api';
import { useAssistantItem } from '../../../../shared/assistant/item-registry';
import { CategoryText } from '../../../../shared/ui';
import { EntityHeader } from '../../../../shared/ui';
import { deriveChannelStatus } from '../../../../shared/ui';
import { TID, UI } from '../../../../shared/ui';
import { ActivityZone } from '../../components/ActivityZone';
import { AddOutputModal } from '../../modals/AddOutputModal';
import { formatFieldValue } from '../../model/channelDetailForm';
import { ChannelDetailSkeleton } from './ChannelDetailSkeleton';
import { EditChannelModal } from '../../modals/EditChannelModal';
import { EditFieldsModal } from '../../modals/EditFieldsModal';
import { OutputPlanCard } from '../../components/OutputPlanCard';
import { SeriesEpisodeFieldsCard } from '../../components/SeriesEpisodeFieldsCard';
import { isNotFound } from '../../model/channelError';
import { useChannelDetailWrites } from '../../hooks/useChannelDetailWrites';
import { useChannelWrites } from '../../hooks/useChannelWrites';
import { useReturnToOpener } from '../../hooks/useReturnToOpener';
import { usePassivePlanCommit } from '../../hooks/usePassivePlanCommit';
import { withPlanDraft } from '../../model/planDraft';

export interface ChannelDetailPageProps {
  channelId: string;
  onDeleted?: () => void;
}

function errorReason(error: unknown): string {
  return error instanceof Error && error.message.trim().length > 0
    ? error.message
    : 'Unexpected error';
}

/** A channel that no longer exists is named, never shown as live (`REQ-channel-019` M9, N5). */
function ChannelNotFoundAlert(): ReactNode {
  return (
    <Alert color="red" variant="light" data-testid={TID.channelNotFoundAlert}>
      Channel not found
    </Alert>
  );
}

/** The load failure that is not a missing channel: what failed and the server's reason. */
function ChannelLoadErrorAlert({ reason }: { reason: string }): ReactNode {
  return (
    <Alert color="red" variant="light" data-testid={TID.channelLoadErrorAlert}>
      Failed to load channel: {reason}
    </Alert>
  );
}

/**
 * `/channels/$channelId` (design.md → Frontend, `RULE-entity-header`, `RULE-entity-profile`):
 * profile `EntityHeader` (identity, status, meta, description, read-only channel fields),
 * conditional `ActivityZone` directly under it (absent when idle), `Production plan` card, and
 * `Asked for each series and episode` card. Detailed edits open in `EditChannelModal`,
 * `EditFieldsModal`, or `AddOutputModal` (`RULE-edit-in-modal`).
 */
export function ChannelDetailPage({ channelId, onDeleted }: ChannelDetailPageProps): ReactNode {
  const { orpc } = useApi();
  const writes = useChannelWrites(channelId);
  const { writePending } = writes;

  const channelQuery = useQuery(orpc.channels.get.queryOptions({ input: { channelId } }));
  const presetsQuery = useQuery(orpc.channels.listPresets.queryOptions());

  const channel = channelQuery.data;
  useAssistantItem(
    channel
      ? {
          kind: 'channel',
          id: channel.id,
          title: channel.name,
          request: 'Tighten the channel description',
          fieldLabels: Object.fromEntries(
            channel.fieldDefinitions.map((def) => [def.key, def.label]),
          ),
        }
      : null,
  );
  const [confirmDelete, confirmDeleteToggle] = useDisclosure(false);
  const [addOutputOpen, addOutputToggle] = useDisclosure(false);
  const [editFieldsOpen, editFieldsToggle] = useDisclosure(false);
  const [editChannelOpen, editChannelToggle] = useDisclosure(false);
  const [focusFieldKey, setFocusFieldKey] = useState<string | null>(null);

  const rememberEditOpener = useReturnToOpener(editChannelOpen, UI.editChannelButton.name);

  // Close the edit modals when the channel changes (REQ-channel-019.S2).
  const prevChannelIdRef = useRef(channelId);
  useEffect(() => {
    if (prevChannelIdRef.current !== channelId) {
      editChannelToggle.close();
      editFieldsToggle.close();
      setFocusFieldKey(null);
      prevChannelIdRef.current = channelId;
    }
  }, [channelId, editChannelToggle, editFieldsToggle]);

  const outputKinds = (presetsQuery.data?.outputKinds ?? []).map((kind) => ({
    id: kind.id,
    label: kind.label,
    step: kind.step,
    defaultChecklist: [...kind.defaultChecklist],
    defaultPartChecklist: [...kind.defaultPartChecklist],
  }));
  // Passive controls (gates, approvers, salvage, reorder) batch into one plan save (`RULE-passive-submit`).
  const passive = usePassivePlanCommit(channel, writes);
  const detailWrites = useChannelDetailWrites(
    channel,
    channelId,
    outputKinds,
    writes,
    passive,
    onDeleted,
  );

  if (channelQuery.isLoading) {
    return <ChannelDetailSkeleton />;
  }

  // A channel that no longer exists is never shown as live (REQ-channel-019 M9, N5).
  if (channelQuery.isError || !channel) {
    if (!channelQuery.isError || isNotFound(channelQuery.error)) {
      return <ChannelNotFoundAlert />;
    }
    return <ChannelLoadErrorAlert reason={errorReason(channelQuery.error)} />;
  }

  const status = deriveChannelStatus({
    planValid: channel.planValidation.valid,
    activity: channel.activity,
  });

  const activeChannelFields = channel.fieldDefinitions.filter(
    (definition) => definition.level === 'channel' && !definition.removed,
  );

  return (
    <Stack gap="lg">
      <EntityHeader
        title={channel.name}
        status={status}
        statusDetail={channel.planValidation.refusal}
        metadata={
          <Group gap="md" wrap="wrap" align="flex-start">
            <CategoryText icon={channel.niche === 'finance' ? ChartLineIcon : FlaskIcon}>
              {channel.niche === 'finance' ? 'Finance niche' : 'Custom niche'}
            </CategoryText>
            <CategoryText icon={TranslateIcon}>{channel.language}</CategoryText>
          </Group>
        }
        metadataTestId={TID.channelHeaderMeta}
        description={channel.description}
        fields={activeChannelFields.map((definition) => {
          const raw = channel.channelFieldValues[definition.key];
          const displayValue = Array.isArray(raw) ? raw.join(', ') : formatFieldValue(raw);
          return {
            key: definition.key,
            label: definition.label,
            description: definition.instruction,
            value: displayValue,
            onAddValue: () => {
              rememberEditOpener();
              setFocusFieldKey(definition.key);
              editChannelToggle.open();
            },
          };
        })}
        fieldItemTestId={TID.profileFieldItem}
        editLabel={UI.editChannelButton.name}
        onEdit={() => {
          rememberEditOpener();
          setFocusFieldKey(null);
          editChannelToggle.open();
        }}
        deleteLabel={UI.deleteEntityButton('channel').name}
        confirmDeleteLabel={UI.confirmDeleteButton.name}
        cancelDeleteLabel={UI.cancelDeleteButton.name}
        confirmDelete={confirmDelete}
        onDeleteClick={confirmDeleteToggle.open}
        onConfirmDelete={() => {
          void detailWrites.deleteChannel().then((deleted) => {
            if (deleted) confirmDeleteToggle.close();
          });
        }}
        onCancelDelete={confirmDeleteToggle.close}
        writePending={writePending}
      />

      <ActivityZone activity={channel.activity} />

      <OutputPlanCard
        channel={withPlanDraft(channel, passive.draft)}
        writes={writes}
        passive={passive}
        writePending={writePending}
        onToggleStepReview={detailWrites.toggleStepReview}
        onToggleOutputApprover={detailWrites.toggleOutputApprover}
        onRemoveOutput={(target) => void detailWrites.removeOutput(target)}
        onSalvageChange={detailWrites.setSalvage}
        onOpenAddOutput={addOutputToggle.open}
        onEditOutputBrief={detailWrites.editOutputBrief}
      />

      <SeriesEpisodeFieldsCard
        channel={channel}
        writePending={writePending}
        onEditFields={editFieldsToggle.open}
      />

      <EditChannelModal
        channel={channel}
        opened={editChannelOpen}
        writePending={writePending}
        writes={writes}
        passive={passive}
        focusFieldKey={focusFieldKey}
        onClose={() => {
          editChannelToggle.close();
          setFocusFieldKey(null);
        }}
      />

      <AddOutputModal
        opened={addOutputOpen}
        writePending={writePending}
        outputKinds={outputKinds}
        onClose={addOutputToggle.close}
        onSave={async (values) => {
          const attempt = await detailWrites.addOutput(values);
          if (attempt.saved) addOutputToggle.close();
          return attempt;
        }}
      />

      <EditFieldsModal
        writes={writes}
        channel={channel}
        opened={editFieldsOpen}
        writePending={writePending}
        onClose={editFieldsToggle.close}
        onSaveFields={detailWrites.saveSeriesEpisodeFields}
      />
    </Stack>
  );
}
