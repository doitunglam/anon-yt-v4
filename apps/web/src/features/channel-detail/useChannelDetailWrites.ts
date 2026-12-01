import { useQueryClient } from '@tanstack/react-query';
import type {
  Approver,
  ChannelDetail,
  FieldDefinitionInput,
  FieldLevel,
  OutputType,
  SalvageMode,
  StepId,
  StepReviewMode,
} from '@aio/contract';
import { useApi } from '../../shared/api';
import { STEP_LABELS } from './channelDetailLabels';
import type { ChannelWrites } from './useChannelWrites';

/** One output kind of the presets endpoint, with the defaults a new output starts from. */
export interface OutputKindDefaults {
  id: OutputType['kind'];
  label: string;
  step: StepId | 'any';
  defaultChecklist: string[];
  defaultPartChecklist: string[];
}

export interface ChannelDetailWrites {
  deleteChannel: () => Promise<boolean>;
  toggleStepReview: (step: StepId, currentMode: StepReviewMode) => Promise<void>;
  updateOutputPlan: (types: OutputType[], salvage?: SalvageMode) => Promise<void>;
  toggleOutputApprover: (target: OutputType) => Promise<void>;
  moveOutput: (target: OutputType, direction: -1 | 1) => Promise<void>;
  removeOutput: (target: OutputType) => Promise<void>;
  addOutput: (values: {
    name: string;
    kind: OutputType['kind'];
    step: StepId;
    approver: Approver;
    brief: string;
  }) => Promise<boolean>;
  saveDefinitions: (level: FieldLevel, definitions: FieldDefinitionInput[]) => Promise<boolean>;
}

/**
 * Every write the detail page's cards can start (design.md → Frontend).
 *
 * Each one is the owner's intent applied to the state the page shows: a plan save carries that plan
 * as its `basePlan` and a definitions save carries that level as its `baseDefinitions`, so a save
 * from a stale tab is a `CONFLICT` rather than a revert (`REQ-channel-022`, `REQ-channel-023`).
 * They all go through `useChannelWrites`, so one runs at a time and each answers with a toast.
 */
export function useChannelDetailWrites(
  channel: ChannelDetail | undefined,
  channelId: string,
  outputKinds: OutputKindDefaults[],
  { runWrite, applyUpdatedChannel }: ChannelWrites,
  onDeleted?: () => void,
): ChannelDetailWrites {
  const { client } = useApi();
  const queryClient = useQueryClient();

  /** Saves the plan a control asked for, compare-and-set on the plan the page shows. */
  async function saveOutputPlan(
    types: Array<OutputType | Omit<OutputType, 'id'>>,
    salvage: SalvageMode,
    messages: { pending: string; success: string; errorPrefix: string },
  ): Promise<boolean> {
    if (!channel) return false;
    const done = await runWrite(
      async () =>
        applyUpdatedChannel(
          await client.channels.updateOutputPlan({
            channelId,
            types,
            salvage,
            basePlan: channel.outputPlan,
          }),
        ),
      messages,
    );
    return Boolean(done);
  }

  async function updateOutputPlan(types: OutputType[], salvage?: SalvageMode): Promise<void> {
    if (!channel) return;
    await saveOutputPlan(types, salvage ?? channel.outputPlan.salvage, {
      pending: 'Saving output plan…',
      success: 'Output plan saved',
      errorPrefix: 'Save failed',
    });
  }

  return {
    async deleteChannel() {
      const done = await runWrite(() => client.channels.delete({ channelId }), {
        pending: 'Deleting channel…',
        success: 'Channel deleted',
        errorPrefix: 'Delete failed',
      });
      if (!done) return false;
      await queryClient.invalidateQueries({ queryKey: ['channels'], exact: true });
      if (onDeleted) {
        onDeleted();
      } else {
        // Still on this page: re-read so it shows `Channel not found`, not the deleted channel.
        await queryClient.invalidateQueries({ queryKey: ['channels', channelId], exact: true });
      }
      return true;
    },

    async toggleStepReview(step, currentMode) {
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
    },

    updateOutputPlan,

    async toggleOutputApprover(target) {
      if (!channel) return;
      const nextApprover: Approver = target.approver === 'owner' ? 'agent' : 'owner';
      await updateOutputPlan(
        channel.outputPlan.types.map((type) =>
          type.id === target.id ? { ...type, approver: nextApprover } : type,
        ),
      );
    },

    async moveOutput(target, direction) {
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
      await updateOutputPlan(
        channel.outputPlan.types.map((type) =>
          type.step === target.step ? reordered[cursor++]! : type,
        ),
      );
    },

    async removeOutput(target) {
      if (!channel) return;
      await updateOutputPlan(channel.outputPlan.types.filter((type) => type.id !== target.id));
    },

    async addOutput(values) {
      if (!channel) return false;
      const kindMeta = outputKinds.find((kind) => kind.id === values.kind);
      return saveOutputPlan(
        [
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
        ],
        channel.outputPlan.salvage,
        {
          pending: 'Adding output…',
          success: 'Output added',
          errorPrefix: 'Add output failed',
        },
      );
    },

    async saveDefinitions(level, definitions) {
      if (!channel) return false;
      const done = await runWrite(
        async () =>
          applyUpdatedChannel(
            await client.channels.setFieldDefinitions({
              channelId,
              level,
              definitions,
              baseDefinitions: channel.fieldDefinitions.filter(
                (definition) => definition.level === level,
              ),
            }),
          ),
        { pending: 'Saving fields…', success: 'Fields saved', errorPrefix: 'Save failed' },
      );
      return Boolean(done);
    },
  };
}
