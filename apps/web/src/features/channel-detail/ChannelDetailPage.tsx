import { useState, type ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Stack } from '@mantine/core';
import type {
  Approver,
  FieldDefinitionInput,
  FieldLevel,
  OutputType,
  SalvageMode,
  StepId,
  StepReviewMode,
} from '@aio/contract';
import { useApi } from '../../shared/api';
import { AddOutputModal, type NewOutputValues } from './AddOutputModal';
import { ChannelDetailSkeleton } from './ChannelDetailSkeleton';
import { ChannelHeaderCard } from './ChannelHeaderCard';
import { CustomFieldsCard } from './CustomFieldsCard';
import { CustomFieldsModal } from './CustomFieldsModal';
import { ChannelLoadErrorAlert, ChannelNotFoundAlert, DescriptionCard } from './DescriptionCard';
import { NowCard } from './NowCard';
import { OutputPlanCard } from './OutputPlanCard';
import { STEP_LABELS } from './channelDetailLabels';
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
 * Every write goes through `useChannelWrites`, so one write runs at a time, each answers with a
 * toast, and the page shows the server's state after it (`REQ-channel-015`, `REQ-channel-018`).
 */
export function ChannelDetailPage({ channelId, onDeleted }: ChannelDetailPageProps): ReactNode {
  const { client } = useApi();
  const queryClient = useQueryClient();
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

  async function handleDelete() {
    const done = await runWrite(() => client.channels.delete({ channelId }), {
      pending: 'Deleting channel…',
      success: 'Channel deleted',
      errorPrefix: 'Delete failed',
    });
    if (!done) return;
    setConfirmDelete(false);
    await queryClient.invalidateQueries({ queryKey: ['channels'], exact: true });
    if (onDeleted) {
      onDeleted();
    } else {
      // Still on this page: re-read so it shows `Channel not found`, not the deleted channel.
      await queryClient.invalidateQueries({ queryKey: ['channels', channelId], exact: true });
    }
  }

  async function handleToggleStepReview(step: StepId, currentMode: StepReviewMode) {
    const nextMode: StepReviewMode = currentMode === 'owner' ? 'auto' : 'owner';
    await runWrite(
      async () =>
        applyUpdatedChannel(
          await client.channels.setStepReview({ channelId, step, mode: nextMode }),
        ),
      {
        pending: 'Updating review map…',
        success: `Step ${STEP_LABELS[step]} set to ${nextMode === 'owner' ? 'Owner' : 'Auto'}`,
        errorPrefix: 'Review update failed',
      },
    );
  }

  /** Saves the plan a control asked for, compare-and-set on the plan the page shows. */
  async function saveOutputPlan(
    types: Array<OutputType | Omit<OutputType, 'id'>>,
    salvage: SalvageMode,
    messages: { pending: string; success: string; errorPrefix: string },
  ): Promise<boolean> {
    const plan = channel;
    if (!plan) return false;
    const done = await runWrite(
      async () =>
        applyUpdatedChannel(
          await client.channels.updateOutputPlan({
            channelId,
            types,
            salvage,
            basePlan: plan.outputPlan,
          }),
        ),
      messages,
    );
    return Boolean(done);
  }

  async function handleUpdateOutputPlan(types: OutputType[], salvage?: SalvageMode) {
    if (!channel) return;
    await saveOutputPlan(types, salvage ?? channel.outputPlan.salvage, {
      pending: 'Saving output plan…',
      success: 'Output plan saved',
      errorPrefix: 'Save failed',
    });
  }

  async function handleToggleOutputApprover(target: OutputType) {
    if (!channel) return;
    const nextApprover: Approver = target.approver === 'owner' ? 'agent' : 'owner';
    const nextTypes = channel.outputPlan.types.map((type) =>
      type.id === target.id ? { ...type, approver: nextApprover } : type,
    );
    await handleUpdateOutputPlan(nextTypes);
  }

  async function handleMoveOutput(target: OutputType, direction: -1 | 1) {
    if (!channel) return;
    const stepTypes = channel.outputPlan.types.filter((type) => type.step === target.step);
    const indexInStep = stepTypes.findIndex((type) => type.id === target.id);
    const swapIndex = indexInStep + direction;
    if (indexInStep < 0 || swapIndex < 0 || swapIndex >= stepTypes.length) return;
    const reordered = [...stepTypes];
    const [moved] = reordered.splice(indexInStep, 1);
    if (!moved) return;
    reordered.splice(swapIndex, 0, moved);
    let cursor = 0;
    const nextTypes = channel.outputPlan.types.map((type) =>
      type.step === target.step ? reordered[cursor++]! : type,
    );
    await handleUpdateOutputPlan(nextTypes);
  }

  async function handleRemoveOutput(target: OutputType) {
    if (!channel) return;
    await handleUpdateOutputPlan(channel.outputPlan.types.filter((type) => type.id !== target.id));
  }

  async function handleAddOutput(values: NewOutputValues): Promise<boolean> {
    if (!channel) return false;
    const kindMeta = presetsQuery.data?.outputKinds.find((kind) => kind.id === values.kind);
    const nextTypes = [
      ...channel.outputPlan.types,
      {
        name: values.name,
        kind: values.kind,
        step: values.step,
        brief: values.brief,
        checklist: kindMeta ? [...kindMeta.defaultChecklist] : [],
        partChecklist: kindMeta ? [...kindMeta.defaultPartChecklist] : [],
        approver: values.approver,
        settings: {},
      },
    ];
    const done = await saveOutputPlan(nextTypes, channel.outputPlan.salvage, {
      pending: 'Adding output…',
      success: 'Output added',
      errorPrefix: 'Add output failed',
    });
    if (done) setAddOutputOpen(false);
    return done;
  }

  async function handleSaveDefinitions(
    level: FieldLevel,
    definitions: FieldDefinitionInput[],
  ): Promise<boolean> {
    if (!channel) return false;
    const baseDefinitions = channel.fieldDefinitions.filter(
      (definition) => definition.level === level,
    );
    const done = await runWrite(
      async () =>
        applyUpdatedChannel(
          await client.channels.setFieldDefinitions({
            channelId,
            level,
            definitions,
            baseDefinitions,
          }),
        ),
      {
        pending: 'Saving fields…',
        success: 'Fields saved',
        errorPrefix: 'Save failed',
      },
    );
    return Boolean(done);
  }

  const outputKinds = (presetsQuery.data?.outputKinds ?? []).map((kind) => ({
    id: kind.id,
    label: kind.label,
    step: kind.step,
  }));

  return (
    <Stack gap="lg">
      <ChannelHeaderCard
        channel={channel}
        writePending={writePending}
        confirmDelete={confirmDelete}
        onDeleteClick={() => setConfirmDelete(true)}
        onConfirmDelete={() => void handleDelete()}
        onCancelDelete={() => setConfirmDelete(false)}
      />

      <NowCard activity={channel.activity} />

      <OutputPlanCard
        channel={channel}
        writePending={writePending}
        onToggleStepReview={(step, mode) => void handleToggleStepReview(step, mode)}
        onToggleOutputApprover={(target) => void handleToggleOutputApprover(target)}
        onMoveOutput={(target, direction) => void handleMoveOutput(target, direction)}
        onRemoveOutput={(target) => void handleRemoveOutput(target)}
        onSalvageChange={(salvage) =>
          void handleUpdateOutputPlan(channel.outputPlan.types, salvage)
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
        onSave={handleAddOutput}
      />

      <CustomFieldsModal
        channel={channel}
        opened={customFieldsOpen}
        writePending={writePending}
        onClose={() => setCustomFieldsOpen(false)}
        onSaveDefinitions={handleSaveDefinitions}
      />
    </Stack>
  );
}
