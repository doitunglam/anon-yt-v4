import { type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Stack } from '@mantine/core';
import { useDisclosure } from '@mantine/hooks';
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

  return (
    <Stack gap="lg">
      <ChannelHeaderCard
        channel={channel}
        writePending={writePending}
        confirmDelete={confirmDelete}
        onDeleteClick={confirmDeleteToggle.open}
        onConfirmDelete={() => {
          void detailWrites.deleteChannel().then((deleted) => {
            if (deleted) confirmDeleteToggle.close();
          });
        }}
        onCancelDelete={confirmDeleteToggle.close}
      />

      <NowCard activity={channel.activity} />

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
      />

      <CustomFieldsCard channel={channel} onOpenCustomFields={customFieldsToggle.open} />

      <DescriptionCard channel={channel} writePending={writePending} editor={editor} />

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
      />
    </Stack>
  );
}
