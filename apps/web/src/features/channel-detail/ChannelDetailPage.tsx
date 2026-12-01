import { useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Stack } from '@mantine/core';
import { useApi } from '../../shared/api';
import { AddOutputModal } from './AddOutputModal';
import { ChannelDetailSkeleton } from './ChannelDetailSkeleton';
import { ChannelHeaderCard } from './ChannelHeaderCard';
import { CustomFieldsCard } from './CustomFieldsCard';
import { CustomFieldsModal } from './CustomFieldsModal';
import { ChannelLoadErrorAlert, ChannelNotFoundAlert, DescriptionCard } from './DescriptionCard';
import { NowCard } from './NowCard';
import { OutputPlanCard } from './OutputPlanCard';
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
 * `/channels/$channelId` (design.md → Frontend): five summary cards on the page, the detailed
 * editors one layer down in `Modal` overlays.
 *
 * - the header with the in-place delete flow,
 * - `Now`, `Outputs & Review Map`, `Custom Fields`, `Description & Channel Values`.
 *
 * The page reads the channel and its presets and wires the one write path
 * (`useChannelWrites`) to each card; every card owns its own presentation, and the two
 * overlays own their forms.
 */
export function ChannelDetailPage({ channelId, onDeleted }: ChannelDetailPageProps): ReactNode {
  const { client } = useApi();
  const { writePending, applyUpdatedChannel, runWrite } = useChannelWrites(channelId);

  const channelQuery = useQuery({
    queryKey: ['channels', channelId],
    queryFn: () => client.channels.get({ channelId }),
  });
  const presetsQuery = useQuery({
    queryKey: ['channels', 'presets'],
    queryFn: () => client.channels.listPresets(),
  });

  const channel = channelQuery.data;
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [addOutputOpen, setAddOutputOpen] = useState(false);
  const [customFieldsOpen, setCustomFieldsOpen] = useState(false);

  const editor = useDescriptionEditor(channel, channelId, {
    writePending,
    applyUpdatedChannel,
    runWrite,
  });
  const outputKinds = (presetsQuery.data?.outputKinds ?? []).map((kind) => ({
    id: kind.id,
    label: kind.label,
    step: kind.step,
    defaultChecklist: [...kind.defaultChecklist],
    defaultPartChecklist: [...kind.defaultPartChecklist],
  }));
  const writes = useChannelDetailWrites(
    channel,
    channelId,
    outputKinds,
    { writePending, applyUpdatedChannel, runWrite },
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

  return (
    <Stack gap="lg">
      <ChannelHeaderCard
        channel={channel}
        writePending={writePending}
        confirmDelete={confirmDelete}
        onDeleteClick={() => setConfirmDelete(true)}
        onConfirmDelete={() => {
          void writes.deleteChannel().then((deleted) => {
            if (deleted) setConfirmDelete(false);
          });
        }}
        onCancelDelete={() => setConfirmDelete(false)}
      />

      <NowCard activity={channel.activity} />

      <OutputPlanCard
        channel={channel}
        writePending={writePending}
        onToggleStepReview={(step, mode) => void writes.toggleStepReview(step, mode)}
        onToggleOutputApprover={(target) => void writes.toggleOutputApprover(target)}
        onMoveOutput={(target, direction) => void writes.moveOutput(target, direction)}
        onRemoveOutput={(target) => void writes.removeOutput(target)}
        onSalvageChange={(salvage) =>
          void writes.updateOutputPlan(channel.outputPlan.types, salvage)
        }
        onOpenAddOutput={() => setAddOutputOpen(true)}
      />

      <CustomFieldsCard channel={channel} onOpenCustomFields={() => setCustomFieldsOpen(true)} />

      <DescriptionCard channel={channel} writePending={writePending} editor={editor} />

      <AddOutputModal
        opened={addOutputOpen}
        writePending={writePending}
        outputKinds={outputKinds}
        onClose={() => setAddOutputOpen(false)}
        onSave={async (values) => {
          const done = await writes.addOutput(values);
          if (done) setAddOutputOpen(false);
          return done;
        }}
      />

      <CustomFieldsModal
        channel={channel}
        opened={customFieldsOpen}
        writePending={writePending}
        onClose={() => setCustomFieldsOpen(false)}
        onSaveDefinitions={writes.saveDefinitions}
      />
    </Stack>
  );
}
