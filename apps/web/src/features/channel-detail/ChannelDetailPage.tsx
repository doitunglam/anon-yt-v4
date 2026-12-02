import { type ReactNode, useEffect, useRef } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Stack } from '@mantine/core';
import { useDisclosure } from '@mantine/hooks';
import { useApi } from '../../shared/api';
import { deriveChannelStatus } from '../../shared/ui/EntityStatusBadge';
import { TID, UI } from '../../shared/ui/test-ids';
import { ActivityZone } from './ActivityZone';
import { AddOutputModal } from './AddOutputModal';
import { ChannelDetailSkeleton } from './ChannelDetailSkeleton';
import { CustomFieldsCard } from './CustomFieldsCard';
import { CustomFieldsModal } from './CustomFieldsModal';
import { ChannelLoadErrorAlert, ChannelNotFoundAlert, DescriptionCard } from './DescriptionCard';
import { EditChannelModal } from './EditChannelModal';
import { EntityHeader } from '../../shared/ui/EntityHeader';
import { OutputPlanCard } from './OutputPlanCard';
import { plural } from './channelDetailLabels';
import { useChannelDetailWrites } from './useChannelDetailWrites';
import { useChannelWrites } from './useChannelWrites';
import { useDescriptionEditor } from './useDescriptionEditor';

export interface ChannelDetailPageProps {
  channelId: string;
  onDeleted?: () => void;
}

function isNotFound(error: unknown): boolean {
  return Boolean(
    error && typeof error === 'object' && (error as { code?: unknown }).code === 'NOT_FOUND',
  );
}

function errorReason(error: unknown): string {
  return error instanceof Error && error.message.trim().length > 0
    ? error.message
    : 'Unexpected error';
}

/**
 * `/channels/$channelId` (design.md → Frontend): one entity page, three bands in DOM order —
 * the `EntityHeader` (name, niche badge, one derived `EntityStatusBadge`, `Edit channel` and the
 * in-place delete flow), the conditional `ActivityZone` directly under it (absent when idle), and
 * the three read-only summary cards (`Outputs & Review Map`, `Custom Fields`, `Description &
 * Channel Values`).
 *
 * Every channel property is edited one layer down in the `Edit channel` `Modal` the header opens
 * (`RULE-edit-in-modal`); the page itself never renders an inline form. The page reads the channel
 * and its presets and wires the one write path (`useChannelWrites`) to each card; every card owns
 * its own presentation, and the two overlays own their forms.
 */
export function ChannelDetailPage({ channelId, onDeleted }: ChannelDetailPageProps): ReactNode {
  const { client } = useApi();
  const writes = useChannelWrites(channelId);
  const { writePending } = writes;

  const channelQuery = useQuery({
    queryKey: ['channels', channelId],
    queryFn: () => client.channels.get({ channelId }),
  });
  const presetsQuery = useQuery({
    queryKey: ['channels', 'presets'],
    queryFn: () => client.channels.listPresets(),
  });

  const channel = channelQuery.data;
  const [confirmDelete, confirmDeleteToggle] = useDisclosure(false);
  const [addOutputOpen, addOutputToggle] = useDisclosure(false);
  const [customFieldsOpen, customFieldsToggle] = useDisclosure(false);
  const [editChannelOpen, editChannelToggle] = useDisclosure(false);

  // Close the edit modal when the channel changes (REQ-channel-019.S2).
  // Use a ref to avoid closing on initial mount.
  const prevChannelIdRef = useRef(channelId);
  useEffect(() => {
    if (prevChannelIdRef.current !== channelId) {
      editChannelToggle.close();
      prevChannelIdRef.current = channelId;
    }
  }, [channelId, editChannelToggle]);

  const editor = useDescriptionEditor(channel, channelId, writes);
  const outputKinds = (presetsQuery.data?.outputKinds ?? []).map((kind) => ({
    id: kind.id,
    label: kind.label,
    step: kind.step,
    defaultChecklist: [...kind.defaultChecklist],
    defaultPartChecklist: [...kind.defaultPartChecklist],
  }));
  const detailWrites = useChannelDetailWrites(channel, channelId, outputKinds, writes, onDeleted);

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

  return (
    <Stack gap="lg">
      <EntityHeader
        title={channel.name}
        typeLabel={channel.niche}
        status={status}
        statusDetail={channel.planValidation.refusal}
        metadata={`${channel.language} · ${plural(channel.outputPlan.types.length, 'output')}`}
        metadataTestId={TID.channelHeaderMeta}
        editLabel={UI.editChannelButton.name}
        onEdit={editChannelToggle.open}
        deleteLabel={UI.deleteChannelButton.name}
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
        channel={channel}
        writePending={writePending}
        onToggleStepReview={(step, mode) => void detailWrites.toggleStepReview(step, mode)}
        onToggleOutputApprover={(target) => void detailWrites.toggleOutputApprover(target)}
        onMoveOutput={(target, direction) => void detailWrites.moveOutput(target, direction)}
        onRemoveOutput={(target) => void detailWrites.removeOutput(target)}
        onSalvageChange={(salvage) =>
          void detailWrites.updateOutputPlan(channel.outputPlan.types, salvage)
        }
        onOpenAddOutput={addOutputToggle.open}
        onEditOutputBrief={detailWrites.editOutputBrief}
      />

      <CustomFieldsCard channel={channel} onOpenCustomFields={customFieldsToggle.open} />

      <DescriptionCard channel={channel} />

      <EditChannelModal
        channel={channel}
        opened={editChannelOpen}
        writePending={writePending}
        editor={editor}
        onClose={editChannelToggle.close}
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

      <CustomFieldsModal
        channel={channel}
        opened={customFieldsOpen}
        writePending={writePending}
        onClose={customFieldsToggle.close}
        onSaveDefinitions={detailWrites.saveDefinitions}
        onAddPresetFields={detailWrites.addPresetFields}
      />
    </Stack>
  );
}
