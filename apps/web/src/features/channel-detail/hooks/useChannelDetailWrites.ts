import { useMutation } from '@tanstack/react-query';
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
import { useApi } from '../../../shared/api';
import type { ToastAction } from '../../../shared/ui';
import { UI } from '../../../shared/ui';
import {
  isConflictError,
  rejectedAttempt,
  savedAttempt,
  type WriteAttempt,
} from '../model/channelDetailForm';
import type { FieldsSaveAttempt } from '../modals/EditFieldsModal';
import type { PresetFieldSave } from './usePresetFields';
import type { ChannelWrites, WriteMessages } from './useChannelWrites';
import type { PassivePlanCommit } from './usePassivePlanCommit';
import { planEdits } from '../model/planDraft';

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
  /** Passive (`RULE-passive-submit`): applied now, batched into one plan save. */
  toggleStepReview: (step: StepId, currentMode: StepReviewMode) => void;
  /** Passive (`RULE-passive-submit`): applied now, batched into one plan save. */
  setSalvage: (salvage: SalvageMode) => void;
  /** Passive (`RULE-passive-submit`): applied now, batched into one plan save. */
  toggleOutputApprover: (target: OutputType) => void;
  removeOutput: (target: OutputType) => Promise<void>;
  addOutput: (values: {
    name: string;
    kind: OutputType['kind'];
    step: StepId;
    approver: Approver;
    brief: string;
  }) => Promise<WriteAttempt>;
  editOutputBrief: (
    target: OutputType,
    patch: { brief: string; checklist: string[] },
  ) => Promise<WriteAttempt>;
  saveDefinitions: (
    level: FieldLevel,
    definitions: FieldDefinitionInput[],
  ) => Promise<WriteAttempt>;
  /**
   * `Add preset fields` as one action (`REQ-channel-031` M3): every level that needs a save is
   * written in order under one pending toast, so adding presets across three levels answers with
   * one pending→success/error toast instead of one per level.
   */
  addPresetFields: (plans: PresetFieldSave[]) => Promise<WriteAttempt>;
  saveSeriesEpisodeFields: (plans: PresetFieldSave[]) => Promise<FieldsSaveAttempt>;
}

/** The form paths a rejected output save can put back on its inputs. */
const OUTPUT_FORM_PATHS = ['name', 'kind', 'step', 'approver', 'brief'];

/** The form paths a rejected definitions save can put back on its inputs. */
const DEFINITIONS_FORM_PATHS = ['label', 'kind', 'filledBy', 'instruction'];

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
  {
    runWrite,
    runAttempt,
    applyUpdatedChannel,
    getCachedChannel,
    invalidateChannel,
    invalidateList,
  }: ChannelWrites,
  passive: PassivePlanCommit,
  onDeleted?: () => void,
): ChannelDetailWrites {
  const { orpc } = useApi();
  const updatePlan = useMutation(orpc.channels.updateOutputPlan.mutationOptions());
  const setDefinitions = useMutation(orpc.channels.setFieldDefinitions.mutationOptions());
  const deleteChannel = useMutation(orpc.channels.delete.mutationOptions());

  /**
   * The channel an explicit write builds on: any waiting passive batch is sent first
   * (`RULE-passive-submit` 7), so the write starts from the confirmed plan, not a stale render.
   */
  /** Saves the plan a control asked for, compare-and-set on the confirmed plan. */
  async function saveOutputPlan(
    nextPlan: (plan: ChannelDetail['outputPlan']) => {
      types: Array<OutputType | Omit<OutputType, 'id'>>;
      salvage: SalvageMode;
    },
    messages: WriteMessages<ChannelDetail>,
  ): Promise<boolean> {
    const done = await runWrite(
      async () => {
        const baseChannel = getCachedChannel() ?? channel;
        if (!baseChannel) throw new Error('Channel is unavailable');
        const { types, salvage } = nextPlan(baseChannel.outputPlan);
        const updated = await updatePlan.mutateAsync({
          channelId,
          types,
          salvage,
          basePlan: baseChannel.outputPlan,
        });
        await applyUpdatedChannel(updated);
        return updated;
      },
      messages,
      { prepare: passive.flush },
    );
    return Boolean(done);
  }

  /** The same plan save, answered with the field errors a rejected form can show. */
  async function attemptOutputPlan(
    nextPlan: (plan: ChannelDetail['outputPlan']) => {
      types: Array<OutputType | Omit<OutputType, 'id'>>;
      salvage: SalvageMode;
    },
    messages: WriteMessages<ChannelDetail>,
  ): Promise<WriteAttempt> {
    const result = await runAttempt(
      async () => {
        const base = getCachedChannel() ?? channel;
        if (!base) throw new Error('Channel is unavailable');
        const { types, salvage } = nextPlan(base.outputPlan);
        const updated = await updatePlan.mutateAsync({
          channelId,
          types,
          salvage,
          basePlan: base.outputPlan,
        });
        await applyUpdatedChannel(updated);
        return updated;
      },
      messages,
      { prepare: passive.flush },
    );
    if (!result) return { saved: false, fieldErrors: {} };
    return result.ok ? savedAttempt() : rejectedAttempt(result.error, OUTPUT_FORM_PATHS);
  }

  const saveDefinitionPlans = async (
    plans: PresetFieldSave[],
    success: string,
    answersConflictInPlace = false,
  ): Promise<FieldsSaveAttempt> => {
    if (!channel || plans.length === 0) return { saved: false, fieldErrors: {} };
    // The chain starts from the channel the drawer was opened on. Each level's save carries that
    // level's own definitions as its CAS base, and a level's answer becomes the base for the
    // levels after it, so a stale tab still reads as a `CONFLICT` rather than a revert.
    let current = channel;
    const result = await runAttempt(
      async () => {
        for (const plan of plans) {
          const updated = await setDefinitions.mutateAsync({
            channelId,
            level: plan.level,
            definitions: plan.definitions,
            baseDefinitions: current.fieldDefinitions.filter(
              (definition) => definition.level === plan.level,
            ),
          });
          await applyUpdatedChannel(updated);
          current = updated;
        }
        return current;
      },
      { pending: 'Saving fields…', success, errorPrefix: 'Could not save fields' },
      // A definitions `CONFLICT` is answered in the drawer (`Load latest fields`), not by a toast.
      {
        prepare: passive.flush,
        ...(answersConflictInPlace ? { quietError: isConflictError } : {}),
      },
    );
    if (!result) return { saved: false, fieldErrors: {} };
    if (result.ok) return { ...savedAttempt(), channel: result.value };
    if (answersConflictInPlace && isConflictError(result.error))
      return { saved: false, fieldErrors: {}, conflict: true };
    return rejectedAttempt(result.error, DEFINITIONS_FORM_PATHS);
  };

  async function restoreRemovedOutput(
    target: OutputType,
    originalIndex: number,
    afterRemove: ChannelDetail,
  ): Promise<void> {
    if ((getCachedChannel() ?? afterRemove).outputPlan.types.some((item) => item.id === target.id))
      return;
    await saveOutputPlan(
      (plan) => {
        if (plan.types.some((item) => item.id === target.id)) return plan;
        const insertAt = Math.min(Math.max(originalIndex, 0), plan.types.length);
        const restored = [...plan.types];
        restored.splice(insertAt, 0, target);
        return { types: restored, salvage: plan.salvage };
      },
      {
        pending: 'Restoring output…',
        success: 'Output restored',
        errorPrefix: 'Could not restore output',
      },
    );
  }

  return {
    async deleteChannel() {
      const done = await runWrite(
        () => deleteChannel.mutateAsync({ channelId }),
        {
          pending: 'Deleting channel…',
          success: 'Channel deleted',
          errorPrefix: 'Could not delete channel',
        },
        {
          prepare: async () => {
            passive.discard();
            return true;
          },
        },
      );
      if (!done) return false;
      await invalidateList();
      if (onDeleted) {
        onDeleted();
      } else {
        // Still on this page: re-read so it shows `Channel not found`, not the deleted channel.
        await invalidateChannel();
      }
      return true;
    },

    toggleStepReview(step) {
      passive.edit(planEdits.toggleStepReview(step));
    },

    setSalvage(salvage) {
      passive.edit(planEdits.setSalvage(salvage));
    },

    toggleOutputApprover(target) {
      passive.edit(planEdits.toggleApprover(target.id));
    },

    async removeOutput(target) {
      if (!channel) return;
      let removedIndex = -1;
      let removed: OutputType | undefined;
      let baseChannel: ChannelDetail | undefined;
      const action = (updated: ChannelDetail): ToastAction => ({
        label: UI.toastUndoButton.name,
        onClick: () => {
          if (removed) void restoreRemovedOutput(removed, removedIndex, updated);
        },
      });
      await runWrite(
        async () => {
          const plan = baseChannel!.outputPlan;
          const updated = await updatePlan.mutateAsync({
            channelId,
            types: plan.types.filter((type) => type.id !== target.id),
            salvage: plan.salvage,
            basePlan: plan,
          });
          await applyUpdatedChannel(updated);
          return updated;
        },
        {
          pending: 'Removing output…',
          success: 'Output deleted',
          errorPrefix: 'Could not remove output',
          action,
        },
        {
          prepare: async () => {
            if (!(await passive.flush())) return false;
            baseChannel = getCachedChannel() ?? channel;
            removedIndex = baseChannel.outputPlan.types.findIndex((type) => type.id === target.id);
            removed = baseChannel.outputPlan.types[removedIndex];
            return removed !== undefined;
          },
        },
      );
    },

    async addOutput(values) {
      if (!channel) return { saved: false, fieldErrors: {} };
      const kindMeta = outputKinds.find((kind) => kind.id === values.kind);
      return attemptOutputPlan(
        (plan) => ({
          types: [
            ...plan.types,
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
          salvage: plan.salvage,
        }),
        {
          pending: 'Adding output…',
          success: 'Output created',
          errorPrefix: 'Could not add output',
        },
      );
    },

    async editOutputBrief(target, patch) {
      if (!channel) return { saved: false, fieldErrors: {} };
      return attemptOutputPlan(
        (plan) => ({
          types: plan.types.map((type) =>
            type.id === target.id
              ? { ...type, brief: patch.brief, checklist: patch.checklist }
              : type,
          ),
          salvage: plan.salvage,
        }),
        {
          pending: 'Saving output…',
          success: 'Output saved',
          errorPrefix: 'Could not save output',
        },
      );
    },

    async addPresetFields(plans) {
      const attempt = await saveDefinitionPlans(plans, 'Fields saved');
      return { saved: attempt.saved, fieldErrors: attempt.fieldErrors };
    },

    saveSeriesEpisodeFields: (plans) => saveDefinitionPlans(plans, 'Fields saved', true),

    async saveDefinitions(level, definitions) {
      if (!channel) return { saved: false, fieldErrors: {} };
      const result = await runAttempt(
        async () =>
          applyUpdatedChannel(
            await setDefinitions.mutateAsync({
              channelId,
              level,
              definitions,
              baseDefinitions: channel.fieldDefinitions.filter(
                (definition) => definition.level === level,
              ),
            }),
          ),
        {
          pending: 'Saving fields…',
          success: 'Fields saved',
          errorPrefix: 'Could not save fields',
        },
        { prepare: passive.flush },
      );
      if (!result) return { saved: false, fieldErrors: {} };
      return result.ok ? savedAttempt() : rejectedAttempt(result.error, DEFINITIONS_FORM_PATHS);
    },
  };
}
