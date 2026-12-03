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
import {
  actorToastMessage,
  addedOutputToastMessage,
  editedOutputBriefToastMessage,
  removedOutputToastMessage,
  restoredOutputToastMessage,
  SERIES_EPISODE_FIELDS_SAVED_TOAST,
  reorderToastMessage,
  salvageToastMessage,
  stepReviewToastMessage,
} from '../model/channelDetailLabels';
import type { PresetFieldSave } from './usePresetFields';
import type { ChannelWrites, WriteMessages } from './useChannelWrites';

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
  onDeleted?: () => void,
): ChannelDetailWrites {
  const { orpc } = useApi();
  const updatePlan = useMutation(orpc.channels.updateOutputPlan.mutationOptions());
  const setDefinitions = useMutation(orpc.channels.setFieldDefinitions.mutationOptions());
  const deleteChannel = useMutation(orpc.channels.delete.mutationOptions());
  const setReview = useMutation(orpc.channels.setStepReview.mutationOptions());

  /** Saves the plan a control asked for, compare-and-set on the plan the page shows. */
  async function saveOutputPlan(
    types: Array<OutputType | Omit<OutputType, 'id'>>,
    salvage: SalvageMode,
    messages: WriteMessages<ChannelDetail>,
    baseChannel: ChannelDetail | undefined = channel,
  ): Promise<boolean> {
    if (!baseChannel) return false;
    const done = await runWrite(async () => {
      const updated = await updatePlan.mutateAsync({
        channelId,
        types,
        salvage,
        basePlan: baseChannel.outputPlan,
      });
      await applyUpdatedChannel(updated);
      return updated;
    }, messages);
    return Boolean(done);
  }

  /** The same plan save, answered with the field errors a rejected form can show. */
  async function attemptOutputPlan(
    types: Array<OutputType | Omit<OutputType, 'id'>>,
    salvage: SalvageMode,
    messages: WriteMessages<ChannelDetail>,
  ): Promise<WriteAttempt> {
    if (!channel) return { saved: false, fieldErrors: {} };
    const result = await runAttempt(async () => {
      const updated = await updatePlan.mutateAsync({
        channelId,
        types,
        salvage,
        basePlan: channel.outputPlan,
      });
      await applyUpdatedChannel(updated);
      return updated;
    }, messages);
    if (!result) return { saved: false, fieldErrors: {} };
    return result.ok ? savedAttempt() : rejectedAttempt(result.error, OUTPUT_FORM_PATHS);
  }

  async function updateOutputPlan(types: OutputType[], salvage?: SalvageMode): Promise<void> {
    if (!channel) return;
    const nextSalvage = salvage ?? channel.outputPlan.salvage;
    const salvageChanged = salvage !== undefined && salvage !== channel.outputPlan.salvage;
    await saveOutputPlan(types, nextSalvage, {
      pending: 'Saving output plan…',
      success: salvageChanged ? salvageToastMessage(nextSalvage) : 'Output plan saved',
      errorPrefix: 'Save failed',
    });
  }

  const saveDefinitionPlans = async (
    plans: PresetFieldSave[],
    success: string,
    answersConflictInPlace = false,
  ): Promise<FieldsSaveAttempt> => {
    if (!channel || plans.length === 0) return { saved: false, fieldErrors: {} };
    // The chain starts from the channel the modal was opened on. Each level's save carries that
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
      { pending: 'Saving fields…', success, errorPrefix: 'Save failed' },
      // A definitions `CONFLICT` is answered in the modal (`Load latest fields`), not by a toast.
      answersConflictInPlace ? { quietError: isConflictError } : undefined,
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
    const latest = getCachedChannel() ?? afterRemove;
    if (latest.outputPlan.types.some((item) => item.id === target.id)) return;
    const insertAt = Math.min(Math.max(originalIndex, 0), latest.outputPlan.types.length);
    const restored = [...latest.outputPlan.types];
    restored.splice(insertAt, 0, target);
    await saveOutputPlan(
      restored,
      latest.outputPlan.salvage,
      {
        pending: 'Restoring output…',
        success: restoredOutputToastMessage(target.name, target.step),
        errorPrefix: 'Restore failed',
      },
      latest,
    );
  }

  return {
    async deleteChannel() {
      const done = await runWrite(() => deleteChannel.mutateAsync({ channelId }), {
        pending: 'Deleting channel…',
        success: 'Channel deleted',
        errorPrefix: 'Delete failed',
      });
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

    async toggleStepReview(step, currentMode) {
      const nextMode: StepReviewMode = currentMode === 'owner' ? 'auto' : 'owner';
      await runWrite(
        async () => {
          const updated = await setReview.mutateAsync({
            channelId,
            step,
            mode: nextMode,
          });
          await applyUpdatedChannel(updated);
          return updated;
        },
        {
          pending: 'Updating review map…',
          success: (updated) => stepReviewToastMessage(updated, step, nextMode),
          errorPrefix: 'Review update failed',
        },
      );
    },

    updateOutputPlan,

    async toggleOutputApprover(target) {
      if (!channel) return;
      const nextApprover: Approver = target.approver === 'owner' ? 'agent' : 'owner';
      await saveOutputPlan(
        channel.outputPlan.types.map((type) =>
          type.id === target.id ? { ...type, approver: nextApprover } : type,
        ),
        channel.outputPlan.salvage,
        {
          pending: 'Saving output plan…',
          success: actorToastMessage(target.name, nextApprover),
          errorPrefix: 'Save failed',
        },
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
      const nextTypes = channel.outputPlan.types.map((type) =>
        type.step === target.step ? reordered[cursor++]! : type,
      );
      await saveOutputPlan(nextTypes, channel.outputPlan.salvage, {
        pending: 'Saving output plan…',
        success: (updated) => reorderToastMessage(updated.outputPlan.types, target.id),
        errorPrefix: 'Save failed',
      });
    },

    async removeOutput(target) {
      if (!channel) return;
      const removedIndex = channel.outputPlan.types.findIndex((type) => type.id === target.id);
      const nextTypes = channel.outputPlan.types.filter((type) => type.id !== target.id);
      const action = (updated: ChannelDetail): ToastAction => ({
        label: UI.toastUndoButton.name,
        onClick: () => void restoreRemovedOutput(target, removedIndex, updated),
      });
      await saveOutputPlan(nextTypes, channel.outputPlan.salvage, {
        pending: 'Removing output…',
        success: removedOutputToastMessage(target.name),
        errorPrefix: 'Remove failed',
        action,
      });
    },

    async addOutput(values) {
      if (!channel) return { saved: false, fieldErrors: {} };
      const kindMeta = outputKinds.find((kind) => kind.id === values.kind);
      return attemptOutputPlan(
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
          success: addedOutputToastMessage(values.name, values.step),
          errorPrefix: 'Add output failed',
        },
      );
    },

    async editOutputBrief(target, patch) {
      if (!channel) return { saved: false, fieldErrors: {} };
      return attemptOutputPlan(
        channel.outputPlan.types.map((type) =>
          type.id === target.id
            ? { ...type, brief: patch.brief, checklist: patch.checklist }
            : type,
        ),
        channel.outputPlan.salvage,
        {
          pending: 'Saving output…',
          success: editedOutputBriefToastMessage(target.name, target.step),
          errorPrefix: 'Save failed',
        },
      );
    },

    async addPresetFields(plans) {
      const attempt = await saveDefinitionPlans(plans, 'Fields saved');
      return { saved: attempt.saved, fieldErrors: attempt.fieldErrors };
    },

    saveSeriesEpisodeFields: (plans) =>
      saveDefinitionPlans(plans, SERIES_EPISODE_FIELDS_SAVED_TOAST, true),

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
        { pending: 'Saving fields…', success: 'Fields saved', errorPrefix: 'Save failed' },
      );
      if (!result) return { saved: false, fieldErrors: {} };
      return result.ok ? savedAttempt() : rejectedAttempt(result.error, DEFINITIONS_FORM_PATHS);
    },
  };
}
