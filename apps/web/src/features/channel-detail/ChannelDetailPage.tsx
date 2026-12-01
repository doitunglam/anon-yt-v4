import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  STEP_IDS,
  type Approver,
  type ChannelDetail,
  type FieldDefinitionInput,
  type FieldFilledBy,
  type FieldKind,
  type FieldLevel,
  type FieldValuePatch,
  type OutputKindId,
  type OutputType,
  type SalvageMode,
  type StepId,
} from '@aio/contract';
import { useApi } from '../../shared/api';
import { useAssistantItem } from '../../shared/assistant/item-registry';
import { useActionToast } from '../../shared/ui/useActionToast';

export interface ChannelDetailPageProps {
  channelId: string;
  onDeleted?: () => void;
}

const STEP_LABELS: Record<StepId, string> = {
  topic: 'Topic',
  investigation: 'Investigation',
  script: 'Script',
  material: 'Material',
  assembly: 'Assembly',
};

const LEVEL_TABS: ReadonlyArray<{ id: FieldLevel; label: string }> = [
  { id: 'channel', label: 'Channel' },
  { id: 'series', label: 'Series' },
  { id: 'episode', label: 'Episode' },
];

const METADATA_INPUTS = ['name', 'language', 'description'] as const;
type MetadataInput = (typeof METADATA_INPUTS)[number];
const fieldInputKey = (key: string) => `field:${key}`;

/** One input of the Description & Channel Values form (design.md → Definitions → Draft). */
interface EditorInput {
  /** The server value the draft started from. */
  base: string;
  /** What the input shows. */
  draft: string;
  /** `lines` inputs compare as trimmed non-empty lines. */
  lines: boolean;
}
type EditorInputs = Record<string, EditorInput>;

function normalized(value: string, lines: boolean): string {
  if (!lines) return value.trim();
  return value
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .join('\n');
}

function sameValue(a: string, b: string, lines: boolean): boolean {
  return normalized(a, lines) === normalized(b, lines);
}

function isDirty(input: EditorInput): boolean {
  return !sameValue(input.draft, input.base, input.lines);
}

/** The server value of every input of the form, as the input shows it. */
function serverInputs(source: ChannelDetail): Record<string, { value: string; lines: boolean }> {
  const result: Record<string, { value: string; lines: boolean }> = {
    name: { value: source.name, lines: false },
    language: { value: source.language, lines: false },
    description: { value: source.description, lines: false },
  };
  for (const def of source.fieldDefinitions) {
    if (def.level !== 'channel' || def.removed) continue;
    const raw = source.channelFieldValues[def.key];
    const value = Array.isArray(raw) ? raw.join('\n') : typeof raw === 'string' ? raw : '';
    result[fieldInputKey(def.key)] = { value, lines: def.kind === 'lines' };
  }
  return result;
}

/**
 * Brings the form up to date with the server: clean inputs follow it, dirty inputs keep their
 * draft (and their base, so `Changed elsewhere` can be shown), and a dirty input whose draft
 * now equals the server value becomes clean. `reset` re-initializes every input.
 */
function syncInputs(prev: EditorInputs, source: ChannelDetail, reset: boolean): EditorInputs {
  const next: EditorInputs = {};
  for (const [key, { value, lines }] of Object.entries(serverInputs(source))) {
    const old = reset ? undefined : prev[key];
    if (!old) {
      next[key] = { base: value, draft: value, lines };
    } else if (!isDirty(old)) {
      next[key] = {
        base: value,
        draft: sameValue(old.draft, value, lines) ? old.draft : value,
        lines,
      };
    } else if (sameValue(old.draft, value, lines)) {
      next[key] = { base: value, draft: old.draft, lines };
    } else {
      next[key] = { ...old, lines };
    }
  }
  return next;
}

function isNotFound(error: unknown): boolean {
  return Boolean(
    error && typeof error === 'object' && (error as { code?: unknown }).code === 'NOT_FOUND',
  );
}

interface WriteMessages<T = unknown> {
  pending: string;
  success: string | ((value: T) => string);
  errorPrefix: string;
}

export function ChannelDetailPage({ channelId, onDeleted }: ChannelDetailPageProps): ReactNode {
  const { client } = useApi();
  const queryClient = useQueryClient();
  const { runWithToast } = useActionToast();

  const channelQuery = useQuery({
    queryKey: ['channels', channelId],
    queryFn: () => client.channels.get({ channelId }),
  });

  const presetsQuery = useQuery({
    queryKey: ['channels', 'presets'],
    queryFn: () => client.channels.listPresets(),
  });

  const channel = channelQuery.data;
  // Publishes this channel so the root layout offers the one shared assistant for it (M1).
  useAssistantItem(
    channel
      ? {
          kind: 'channel',
          id: channel.id,
          title: channel.name,
          // The channel page's ask-button starts from this request (test-plan.md §2 journey 1).
          request: 'Tighten the channel description',
        }
      : null,
  );

  // One write at a time from this page (REQ-channel-018): while it is pending every write
  // control is disabled and the editor inputs are read-only.
  const writePendingRef = useRef(false);
  const [writePending, setWritePending] = useState(false);

  // Delete confirmation state
  const [confirmDelete, setConfirmDelete] = useState(false);

  // Description & channel field values editor: a base and a draft per input (REQ-channel-019)
  const initializedChannelIdRef = useRef<string | null>(null);
  const [inputs, setInputs] = useState<EditorInputs>({});

  // Custom fields tab & new field form state
  const [activeFieldTab, setActiveFieldTab] = useState<FieldLevel>('channel');
  const [newFieldLabel, setNewFieldLabel] = useState('');
  const [newFieldKind, setNewFieldKind] = useState<FieldKind>('text');
  const [newFieldFilledBy, setNewFieldFilledBy] = useState<FieldFilledBy>('owner');
  const [newFieldInstruction, setNewFieldInstruction] = useState('');

  // Add output type form state
  const [showAddOutput, setShowAddOutput] = useState(false);
  const [newOutputName, setNewOutputName] = useState('');
  const [newOutputKind, setNewOutputKind] = useState<OutputKindId>('document');
  const [newOutputStep, setNewOutputStep] = useState<StepId>('script');
  const [newOutputApprover, setNewOutputApprover] = useState<Approver>('agent');
  const [newOutputBrief, setNewOutputBrief] = useState('');

  useEffect(() => {
    if (!channel) {
      return;
    }
    const reset = initializedChannelIdRef.current !== channel.id;
    initializedChannelIdRef.current = channel.id;
    setInputs((prev) => syncInputs(prev, channel, reset));
  }, [channel]);

  useEffect(() => {
    if (activeFieldTab === 'channel' && newFieldFilledBy === 'ai') {
      setNewFieldFilledBy('owner');
    }
  }, [activeFieldTab, newFieldFilledBy]);

  const setDraft = (key: string, draft: string) =>
    setInputs((prev) => (prev[key] ? { ...prev, [key]: { ...prev[key], draft } } : prev));

  /** Shows a confirmed write. A read still in flight was taken before it, so it is dropped. */
  async function applyUpdatedChannel(updated: ChannelDetail) {
    await queryClient.cancelQueries({ queryKey: ['channels', channelId], exact: true });
    // The caller (handleSaveDescriptionAndValues) has already merged the updated parts
    // with the latest cached data for parts we didn't write. Just set it.
    queryClient.setQueryData(['channels', channelId], updated);
    // Only invalidate the list query; the channel query now has the confirmed state.
    void queryClient.invalidateQueries({ queryKey: ['channels'], exact: true });
  }

  /**
   * Runs one owner write with its toast. Returns `undefined` when another write is pending
   * (nothing is sent) or when the write failed; after a failure the page re-reads the server
   * so it shows the server's state, not the attempt.
   */
  async function runWrite<T>(action: () => Promise<T>, messages: WriteMessages<T>) {
    if (writePendingRef.current) return undefined;
    writePendingRef.current = true;
    setWritePending(true);
    try {
      return { value: await runWithToast(action, messages) };
    } catch (error) {
      void queryClient.invalidateQueries({ queryKey: ['channels', channelId], exact: true });
      if (isNotFound(error))
        void queryClient.invalidateQueries({ queryKey: ['channels'], exact: true });
      return undefined;
    } finally {
      writePendingRef.current = false;
      setWritePending(false);
    }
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

  async function handleToggleStepReview(step: StepId, currentMode: 'owner' | 'auto') {
    const nextMode = currentMode === 'owner' ? 'auto' : 'owner';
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

  async function saveOutputPlan(
    types: Array<OutputType | Omit<OutputType, 'id'>>,
    salvage: SalvageMode,
    messages: WriteMessages,
  ) {
    if (!channel) return undefined;
    const basePlan = channel.outputPlan;
    return runWrite(
      async () =>
        applyUpdatedChannel(
          await client.channels.updateOutputPlan({ channelId, types, salvage, basePlan }),
        ),
      messages,
    );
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
    const nextTypes = channel.outputPlan.types.map((t) =>
      t.id === target.id ? { ...t, approver: nextApprover } : t,
    );
    await handleUpdateOutputPlan(nextTypes);
  }

  async function handleRemoveOutput(targetId: string) {
    if (!channel) return;
    const nextTypes = channel.outputPlan.types.filter((t) => t.id !== targetId);
    await handleUpdateOutputPlan(nextTypes);
  }

  async function handleMoveOutput(target: OutputType, direction: -1 | 1) {
    if (!channel) return;
    const stepTypes = channel.outputPlan.types.filter((t) => t.step === target.step);
    const indexInStep = stepTypes.findIndex((t) => t.id === target.id);
    const swapIndex = indexInStep + direction;
    if (indexInStep < 0 || swapIndex < 0 || swapIndex >= stepTypes.length) {
      return;
    }
    const reorderedStep = [...stepTypes];
    const [moved] = reorderedStep.splice(indexInStep, 1);
    if (!moved) return;
    reorderedStep.splice(swapIndex, 0, moved);

    let stepCursor = 0;
    const nextTypes = channel.outputPlan.types.map((t) =>
      t.step === target.step ? reorderedStep[stepCursor++]! : t,
    );
    await handleUpdateOutputPlan(nextTypes);
  }

  async function handleAddOutput(event: FormEvent) {
    event.preventDefault();
    if (!channel || !newOutputName.trim()) return;

    const kindMeta = presetsQuery.data?.outputKinds.find((k) => k.id === newOutputKind);
    const resolvedStep: StepId =
      kindMeta && kindMeta.step !== 'any' ? kindMeta.step : newOutputStep;

    const nextTypes = [
      ...channel.outputPlan.types,
      {
        name: newOutputName.trim(),
        kind: newOutputKind,
        step: resolvedStep,
        brief: newOutputBrief.trim(),
        checklist: kindMeta ? [...kindMeta.defaultChecklist] : [],
        partChecklist: kindMeta ? [...kindMeta.defaultPartChecklist] : [],
        approver: newOutputApprover,
        settings: {},
      },
    ];

    const done = await saveOutputPlan(nextTypes, channel.outputPlan.salvage, {
      pending: 'Adding output…',
      success: 'Output added',
      errorPrefix: 'Add output failed',
    });
    if (done) {
      setNewOutputName('');
      setNewOutputBrief('');
      setShowAddOutput(false);
    }
  }

  async function saveLevelDefinitions(level: FieldLevel, definitions: FieldDefinitionInput[]) {
    if (!channel) return false;
    const baseDefinitions = channel.fieldDefinitions.filter((d) => d.level === level);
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

  async function handleSaveFields(event: FormEvent) {
    event.preventDefault();
    if (!channel) return;

    const validOutputIds = new Set(channel.outputPlan.types.map((t) => t.id));
    const activeForLevel: FieldDefinitionInput[] = channel.fieldDefinitions
      .filter((d) => d.level === activeFieldTab && !d.removed)
      .map((d) => ({
        key: d.key,
        label: d.label,
        kind: d.kind,
        filledBy: d.filledBy,
        instruction: d.instruction,
        givenTo: d.givenTo.filter((id) => validOutputIds.has(id)),
      }));

    if (newFieldLabel.trim().length > 0) {
      activeForLevel.push({
        label: newFieldLabel.trim(),
        kind: newFieldKind,
        filledBy: activeFieldTab === 'channel' ? 'owner' : newFieldFilledBy,
        instruction: newFieldInstruction.trim(),
        givenTo: [],
      });
    }

    const ok = await saveLevelDefinitions(activeFieldTab, activeForLevel);
    if (ok) {
      setNewFieldLabel('');
      setNewFieldInstruction('');
    }
  }

  async function handleSoftRemoveField(keyToRemove: string) {
    if (!channel) return;
    const validOutputIds = new Set(channel.outputPlan.types.map((t) => t.id));
    const remaining: FieldDefinitionInput[] = channel.fieldDefinitions
      .filter((d) => d.level === activeFieldTab && !d.removed && d.key !== keyToRemove)
      .map((d) => ({
        key: d.key,
        label: d.label,
        kind: d.kind,
        filledBy: d.filledBy,
        instruction: d.instruction,
        givenTo: d.givenTo.filter((id) => validOutputIds.has(id)),
      }));
    await saveLevelDefinitions(activeFieldTab, remaining);
  }

  async function handleRestoreField(keyToRestore: string) {
    if (!channel) return;
    const target = channel.fieldDefinitions.find(
      (d) => d.level === activeFieldTab && d.key === keyToRestore,
    );
    if (!target) return;

    const validOutputIds = new Set(channel.outputPlan.types.map((t) => t.id));
    const nextDefs: FieldDefinitionInput[] = [
      ...channel.fieldDefinitions
        .filter((d) => d.level === activeFieldTab && !d.removed)
        .map((d) => ({
          key: d.key,
          label: d.label,
          kind: d.kind,
          filledBy: d.filledBy,
          instruction: d.instruction,
          givenTo: d.givenTo.filter((id) => validOutputIds.has(id)),
        })),
      {
        key: target.key,
        label: target.label,
        kind: target.kind,
        filledBy: target.filledBy,
        instruction: target.instruction,
        givenTo: target.givenTo.filter((id) => validOutputIds.has(id)),
      },
    ];
    await saveLevelDefinitions(activeFieldTab, nextDefs);
  }

  async function handleSaveDescriptionAndValues(event: FormEvent) {
    event.preventDefault();
    if (!channel || writePendingRef.current) return;

    // Only dirty inputs are sent, so a save never reverts another tab's change (REQ-channel-019).
    const metadataPatch: Partial<Record<MetadataInput, string>> = {};
    for (const key of METADATA_INPUTS) {
      const input = inputs[key];
      if (input && isDirty(input)) metadataPatch[key] = input.draft.trim();
    }
    const valuesPatch: FieldValuePatch = {};
    for (const def of channel.fieldDefinitions) {
      if (def.level !== 'channel' || def.removed) continue;
      const input = inputs[fieldInputKey(def.key)];
      if (!input || !isDirty(input)) continue;
      const value = normalized(input.draft, input.lines);
      if (input.lines) {
        valuesPatch[def.key] = value.length > 0 ? value.split('\n') : null;
      } else {
        valuesPatch[def.key] = value.length > 0 ? value : null;
      }
    }
    const metadataKeys = Object.keys(metadataPatch) as MetadataInput[];
    const valueKeys = Object.keys(valuesPatch);
    if (metadataKeys.length === 0 && valueKeys.length === 0) return;

    /** A confirmed input shows the saved (server-normalized) value and is clean again. */
    const confirm = (saved: ChannelDetail, keys: string[]) => {
      const server = serverInputs(saved);
      setInputs((prev) => {
        const next = { ...prev };
        for (const key of keys) {
          const value = server[key];
          if (value) next[key] = { base: value.value, draft: value.value, lines: value.lines };
        }
        return next;
      });
    };

    await runWrite(
      async () => {
        // Always re-read the latest channel state before each sub-request to avoid
        // overwriting parts we didn't write with a stale click-time snapshot (REQ-channel-019 M10, N6, S9).
        // Read from cache first to get any refetched data, fall back to captured channel prop.
        const cachedChannel = queryClient.getQueryData<ChannelDetail>(['channels', channelId]);
        let currentChannel = cachedChannel ?? channel;
        if (metadataKeys.length > 0) {
          currentChannel = await client.channels.update({ channelId, ...metadataPatch });
          confirm(currentChannel, metadataKeys);
          await applyUpdatedChannel(currentChannel);
        }
        if (valueKeys.length > 0) {
          // Re-read in case a refetch arrived between the metadata save and now.
          // Use the latest cache data as the base to preserve refetched metadata (name, description, etc.)
          const fieldRes = await client.channels.setFieldValues({
            channelId,
            level: 'channel',
            entityId: channelId,
            values: valuesPatch,
          });
          if (metadataKeys.length === 0) {
            // The values response carries no channel snapshot: re-read so the page shows the
            // server state, including parts another tab changed (REQ-channel-019 M11, S10).
            try {
              currentChannel = await client.channels.get({ channelId });
            } catch (refreshError) {
              // The write was confirmed; only the refresh failed. Show the confirmed values and
              // report the refresh failure, never a failed save (REQ-channel-019 M12, N8).
              const latest = queryClient.getQueryData<ChannelDetail>(['channels', channelId]);
              currentChannel = { ...(latest ?? channel), channelFieldValues: fieldRes.values };
              confirm(currentChannel, valueKeys.map(fieldInputKey));
              await applyUpdatedChannel(currentChannel);
              void queryClient.invalidateQueries({
                queryKey: ['channels', channelId],
                exact: true,
              });
              return {
                refreshFailed: true,
                reason:
                  refreshError instanceof Error && refreshError.message.trim().length > 0
                    ? refreshError.message
                    : 'Unexpected error',
              };
            }
          } else {
            // Re-read from cache AFTER the API call to capture any refetched data
            const latestFromCache = queryClient.getQueryData<ChannelDetail>([
              'channels',
              channelId,
            ]);
            const baseChannel = latestFromCache ?? currentChannel;
            currentChannel = { ...baseChannel, channelFieldValues: fieldRes.values };
          }
          confirm(currentChannel, valueKeys.map(fieldInputKey));
          await applyUpdatedChannel(currentChannel);
        }
        return { refreshFailed: false, reason: '' };
      },
      {
        pending: 'Saving…',
        success: (result) =>
          result.refreshFailed ? `Saved, but refresh failed: ${result.reason}` : 'Saved',
        errorPrefix: 'Save failed',
      },
    );
  }

  if (channelQuery.isLoading) {
    return (
      <div className="card">
        <p className="muted">Loading channel…</p>
      </div>
    );
  }

  if (channelQuery.isError || !channel) {
    // A channel that no longer exists is never shown as live (REQ-channel-019 M9).
    if (!channelQuery.isError || isNotFound(channelQuery.error)) {
      return <div className="alert-error">Channel not found</div>;
    }
    return (
      <div className="alert-error">
        Failed to load channel:{' '}
        {channelQuery.error instanceof Error ? channelQuery.error.message : 'Unknown error'}
      </div>
    );
  }

  const server = serverInputs(channel);
  const changedElsewhere = (key: string) => {
    const input = inputs[key];
    const current = server[key];
    return Boolean(
      input && current && isDirty(input) && !sameValue(current.value, input.base, input.lines),
    );
  };
  const draftOf = (key: string) => inputs[key]?.draft ?? server[key]?.value ?? '';
  const changedElsewhereNote = (key: string) =>
    changedElsewhere(key) ? (
      <span className="status-badge status-badge--awaiting_approval">Changed elsewhere</span>
    ) : null;

  const activeChannelFields = channel.fieldDefinitions.filter(
    (d) => d.level === 'channel' && !d.removed,
  );
  const activeTabDefs = channel.fieldDefinitions.filter(
    (d) => d.level === activeFieldTab && !d.removed,
  );
  const removedTabDefs = channel.fieldDefinitions.filter(
    (d) => d.level === activeFieldTab && d.removed,
  );

  const selectedKindMeta = presetsQuery.data?.outputKinds.find((k) => k.id === newOutputKind);
  const stepLocked = selectedKindMeta && selectedKindMeta.step !== 'any';

  return (
    <div className="page-stack">
      {/* 1. Header */}
      <section className="card">
        <div className="job-header">
          <div>
            <div className="channel-card__title-row">
              <h1 className="channel-detail__title">{channel.name}</h1>
              <span className="status-badge status-badge--queued">{channel.niche}</span>
              <span
                className={`status-badge ${
                  channel.planValidation.valid ? 'status-badge--completed' : 'status-badge--failed'
                }`}
              >
                {channel.planValidation.valid
                  ? 'Ready'
                  : (channel.planValidation.refusal ?? 'Incomplete plan')}
              </span>
            </div>
            <p className="muted">
              {channel.language} · {channel.outputPlan.types.length} outputs
            </p>
          </div>

          <div className="form-actions">
            {!confirmDelete ? (
              <button
                type="button"
                className="btn btn--danger"
                disabled={writePending}
                onClick={() => setConfirmDelete(true)}
              >
                Delete channel
              </button>
            ) : (
              <>
                <button
                  type="button"
                  className="btn btn--danger"
                  disabled={writePending}
                  onClick={() => void handleDelete()}
                >
                  Confirm delete
                </button>
                <button
                  type="button"
                  className="btn btn--secondary"
                  disabled={writePending}
                  onClick={() => setConfirmDelete(false)}
                >
                  Cancel
                </button>
              </>
            )}
          </div>
        </div>
      </section>

      {/* 2. Now / Activity */}
      <section className="card">
        <h2 className="card__title">Now</h2>
        {!channel.activity.producing ? (
          <p className="muted">Nothing in production</p>
        ) : (
          <p>
            Producing {channel.activity.activeItemsCount} active items (
            {channel.activity.waitingCount} waiting for review)
          </p>
        )}
      </section>

      {/* 3. Outputs & Review Map */}
      <section className="card">
        <div className="section-header">
          <div className="channel-card__title-row">
            <h2 className="card__title" style={{ margin: 0 }}>
              Outputs &amp; Review Map
            </h2>
            {channel.reviewMap.fullVibe && (
              <span className="status-badge status-badge--running">Full vibe</span>
            )}
          </div>

          <div className="form-actions">
            <label className="form-label" htmlFor="salvage-mode-select">
              Salvage
            </label>
            <select
              id="salvage-mode-select"
              className="input input--compact"
              value={channel.outputPlan.salvage}
              disabled={writePending}
              onChange={(e) =>
                void handleUpdateOutputPlan(channel.outputPlan.types, e.target.value as SalvageMode)
              }
            >
              <option value="ai">AI salvage</option>
              <option value="manual">Manual salvage</option>
            </select>
            <button
              type="button"
              className="btn btn--secondary"
              onClick={() => setShowAddOutput((prev) => !prev)}
            >
              {showAddOutput ? 'Close editor' : 'Add output'}
            </button>
          </div>
        </div>

        {!channel.planValidation.valid && channel.planValidation.problems.length > 0 && (
          <div className="problem-badges">
            {channel.planValidation.problems.map((problem, idx) => (
              <span key={`${problem.code}-${idx}`} className="status-badge status-badge--failed">
                {problem.message}
              </span>
            ))}
          </div>
        )}

        {showAddOutput && (
          <form className="subpanel form-stack" onSubmit={(e) => void handleAddOutput(e)}>
            <div className="form-grid">
              <div className="form-field">
                <label className="form-label" htmlFor="new-output-name">
                  Output name
                </label>
                <input
                  id="new-output-name"
                  className="input"
                  type="text"
                  value={newOutputName}
                  onChange={(e) => setNewOutputName(e.target.value)}
                  placeholder="e.g. Sponsor Read"
                  required
                />
              </div>

              <div className="form-field">
                <label className="form-label" htmlFor="new-output-kind">
                  Kind
                </label>
                <select
                  id="new-output-kind"
                  className="input"
                  value={newOutputKind}
                  onChange={(e) => {
                    const nextKind = e.target.value as OutputKindId;
                    setNewOutputKind(nextKind);
                    const meta = presetsQuery.data?.outputKinds.find((k) => k.id === nextKind);
                    if (meta && meta.step !== 'any') {
                      setNewOutputStep(meta.step);
                    }
                  }}
                >
                  {(presetsQuery.data?.outputKinds ?? []).map((kind) => (
                    <option key={kind.id} value={kind.id}>
                      {kind.label}
                    </option>
                  ))}
                </select>
              </div>

              <div className="form-field">
                <label className="form-label" htmlFor="new-output-step">
                  Step
                </label>
                <select
                  id="new-output-step"
                  className="input"
                  value={stepLocked ? selectedKindMeta.step : newOutputStep}
                  disabled={Boolean(stepLocked)}
                  onChange={(e) => setNewOutputStep(e.target.value as StepId)}
                >
                  {STEP_IDS.map((stepId) => (
                    <option key={stepId} value={stepId}>
                      {STEP_LABELS[stepId]}
                    </option>
                  ))}
                </select>
              </div>

              <div className="form-field">
                <label className="form-label" htmlFor="new-output-approver">
                  Approver
                </label>
                <select
                  id="new-output-approver"
                  className="input"
                  value={newOutputApprover}
                  onChange={(e) => setNewOutputApprover(e.target.value as Approver)}
                >
                  <option value="owner">You</option>
                  <option value="agent">Agent</option>
                </select>
              </div>
            </div>

            <div className="form-field">
              <label className="form-label" htmlFor="new-output-brief">
                Brief
              </label>
              <input
                id="new-output-brief"
                className="input"
                type="text"
                value={newOutputBrief}
                onChange={(e) => setNewOutputBrief(e.target.value)}
                placeholder="Instructions for producing this output"
              />
            </div>

            <div className="form-actions">
              <button
                type="submit"
                className="btn btn--primary"
                disabled={writePending || !newOutputName.trim()}
              >
                Save new output
              </button>
            </div>
          </form>
        )}

        <div className="steps-grid">
          {channel.reviewMap.steps.map((stepInfo, idx) => {
            const stepOutputs = channel.outputPlan.types.filter((t) => t.step === stepInfo.step);
            return (
              <div key={stepInfo.step} className="step-row">
                <div className="step-row__header">
                  <div>
                    <strong>
                      {idx + 1}. {STEP_LABELS[stepInfo.step]}
                    </strong>{' '}
                    <span className="muted">({stepInfo.outputCount})</span>
                  </div>
                  <button
                    type="button"
                    className={`btn btn--compact ${
                      stepInfo.mode === 'owner' ? 'btn--primary' : 'btn--secondary'
                    }`}
                    aria-label={`Toggle ${stepInfo.step} review`}
                    disabled={writePending}
                    onClick={() => void handleToggleStepReview(stepInfo.step, stepInfo.mode)}
                  >
                    {stepInfo.mode === 'owner' ? 'Owner' : 'Auto'}
                  </button>
                </div>

                {stepOutputs.length === 0 ? (
                  <p className="muted" style={{ margin: '0.25rem 0 0' }}>
                    No outputs in this step
                  </p>
                ) : (
                  <ul className="output-list">
                    {stepOutputs.map((out, outIdx) => (
                      <li key={out.id} className="output-item">
                        <div className="output-item__info">
                          <span className="output-item__name">{out.name}</span>
                          <span className="status-badge status-badge--queued">{out.kind}</span>
                          <button
                            type="button"
                            className={`status-badge status-badge--btn ${
                              out.approver === 'owner'
                                ? 'status-badge--awaiting_approval'
                                : 'status-badge--cancelled'
                            }`}
                            disabled={writePending}
                            onClick={() => void handleToggleOutputApprover(out)}
                            title="Click to toggle approver"
                          >
                            {out.approver === 'owner' ? 'You' : 'Agent'}
                          </button>
                        </div>
                        <div className="output-item__actions">
                          <button
                            type="button"
                            className="btn btn--secondary btn--compact"
                            disabled={writePending || outIdx === 0}
                            aria-label={`Move ${out.name} up`}
                            onClick={() => void handleMoveOutput(out, -1)}
                          >
                            ↑
                          </button>
                          <button
                            type="button"
                            className="btn btn--secondary btn--compact"
                            disabled={writePending || outIdx === stepOutputs.length - 1}
                            aria-label={`Move ${out.name} down`}
                            onClick={() => void handleMoveOutput(out, 1)}
                          >
                            ↓
                          </button>
                          <button
                            type="button"
                            className="btn btn--secondary btn--compact"
                            aria-label={`Remove ${out.name}`}
                            disabled={writePending}
                            onClick={() => void handleRemoveOutput(out.id)}
                          >
                            Remove
                          </button>
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            );
          })}
        </div>
      </section>

      {/* 4. Custom Fields */}
      <section className="card">
        <div className="section-header">
          <h2 className="card__title" style={{ margin: 0 }}>
            Custom Fields
          </h2>
          <div className="channel-card__meta">
            {LEVEL_TABS.map((tab) => {
              const count = channel.fieldDefinitions.filter(
                (d) => d.level === tab.id && !d.removed,
              ).length;
              return (
                <span key={tab.id}>
                  {tab.label}: {count}
                </span>
              );
            })}
          </div>
        </div>

        <div className="tabs" role="tablist" aria-label="Custom field levels">
          {LEVEL_TABS.map((tab) => (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={activeFieldTab === tab.id}
              className={`tab ${activeFieldTab === tab.id ? 'tab--active' : ''}`}
              onClick={() => setActiveFieldTab(tab.id)}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {activeTabDefs.length > 0 && (
          <ul className="output-list" style={{ marginTop: '0.75rem' }}>
            {activeTabDefs.map((def) => (
              <li key={def.key} className="output-item">
                <div className="output-item__info">
                  <strong>{def.label}</strong>
                  <span className="status-badge status-badge--queued">{def.kind}</span>
                  <span className="status-badge status-badge--cancelled">
                    {def.filledBy === 'ai' ? 'AI' : 'Owner'}
                  </span>
                </div>
                <button
                  type="button"
                  className="btn btn--secondary btn--compact"
                  disabled={writePending}
                  onClick={() => void handleSoftRemoveField(def.key)}
                >
                  Remove
                </button>
              </li>
            ))}
          </ul>
        )}

        {removedTabDefs.length > 0 && (
          <div style={{ marginTop: '0.75rem' }}>
            <p className="muted" style={{ margin: '0 0 0.25rem' }}>
              Removed fields (values preserved):
            </p>
            <ul className="output-list">
              {removedTabDefs.map((def) => (
                <li key={def.key} className="output-item">
                  <span className="muted">{def.label}</span>
                  <button
                    type="button"
                    className="btn btn--secondary btn--compact"
                    disabled={writePending}
                    onClick={() => void handleRestoreField(def.key)}
                  >
                    Restore
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}

        <form
          className="form-stack"
          style={{ marginTop: '0.875rem' }}
          onSubmit={(e) => void handleSaveFields(e)}
        >
          <div className="form-grid">
            <div className="form-field">
              <label className="form-label" htmlFor="new-field-label">
                Field label
              </label>
              <input
                id="new-field-label"
                className="input"
                type="text"
                value={newFieldLabel}
                onChange={(e) => setNewFieldLabel(e.target.value)}
                placeholder="e.g. Disclaimer Tagline"
              />
            </div>

            <div className="form-field">
              <label className="form-label" htmlFor="new-field-kind">
                Field kind
              </label>
              <select
                id="new-field-kind"
                className="input"
                value={newFieldKind}
                onChange={(e) => setNewFieldKind(e.target.value as FieldKind)}
              >
                <option value="text">Text</option>
                <option value="lines">Lines</option>
              </select>
            </div>

            <div className="form-field">
              <label className="form-label" htmlFor="new-field-filled-by">
                Filled by
              </label>
              <select
                id="new-field-filled-by"
                className="input"
                value={activeFieldTab === 'channel' ? 'owner' : newFieldFilledBy}
                onChange={(e) => setNewFieldFilledBy(e.target.value as FieldFilledBy)}
              >
                <option value="owner">Owner</option>
                {activeFieldTab !== 'channel' && <option value="ai">AI</option>}
              </select>
            </div>
          </div>

          <div className="form-field">
            <label className="form-label" htmlFor="new-field-instruction">
              Instruction
            </label>
            <input
              id="new-field-instruction"
              className="input"
              type="text"
              value={newFieldInstruction}
              onChange={(e) => setNewFieldInstruction(e.target.value)}
              placeholder="Optional guidance for filling this field"
            />
          </div>

          <div className="form-actions">
            <button type="submit" className="btn btn--primary" disabled={writePending}>
              Save fields
            </button>
          </div>
        </form>
      </section>

      {/* 5. Description & Channel Values */}
      <section className="card">
        <h2 className="card__title">Description &amp; Channel Values</h2>

        {activeChannelFields.some((def) => {
          const val = channel.channelFieldValues[def.key];
          return val !== undefined && (Array.isArray(val) ? val.length > 0 : val.length > 0);
        }) && (
          <div className="channel-summary-box">
            {activeChannelFields.map((def) => {
              const val = channel.channelFieldValues[def.key];
              if (val === undefined) return null;
              const displayVal = Array.isArray(val) ? val.join(', ') : val;
              if (!displayVal) return null;
              return (
                <p key={def.key} style={{ margin: '0.25rem 0' }}>
                  <strong>{def.label}:</strong> {displayVal}
                </p>
              );
            })}
          </div>
        )}

        <form
          className="form-stack"
          style={{ marginTop: '1rem' }}
          onSubmit={(e) => void handleSaveDescriptionAndValues(e)}
        >
          <div className="form-grid">
            <div className="form-field">
              <label className="form-label" htmlFor="edit-channel-name">
                Channel name
              </label>
              <input
                id="edit-channel-name"
                className="input"
                type="text"
                value={draftOf('name')}
                readOnly={writePending}
                onChange={(e) => setDraft('name', e.target.value)}
                required
              />
              {changedElsewhereNote('name')}
            </div>

            <div className="form-field">
              <label className="form-label" htmlFor="edit-channel-language">
                Language
              </label>
              <input
                id="edit-channel-language"
                className="input"
                type="text"
                value={draftOf('language')}
                readOnly={writePending}
                onChange={(e) => setDraft('language', e.target.value)}
                required
              />
              {changedElsewhereNote('language')}
            </div>
          </div>

          <div className="form-field">
            <label className="form-label" htmlFor="edit-channel-description">
              Channel description
            </label>
            <textarea
              id="edit-channel-description"
              className="textarea"
              rows={3}
              value={draftOf('description')}
              readOnly={writePending}
              onChange={(e) => setDraft('description', e.target.value)}
            />
            {changedElsewhereNote('description')}
          </div>

          {activeChannelFields.map((def) => (
            <div key={def.key} className="form-field">
              <label className="form-label" htmlFor={`channel-field-${def.key}`}>
                {def.label}
              </label>
              {def.kind === 'lines' ? (
                <textarea
                  id={`channel-field-${def.key}`}
                  className="textarea"
                  rows={3}
                  value={draftOf(fieldInputKey(def.key))}
                  readOnly={writePending}
                  onChange={(e) => setDraft(fieldInputKey(def.key), e.target.value)}
                  placeholder="One item per line"
                />
              ) : (
                <input
                  id={`channel-field-${def.key}`}
                  className="input"
                  type="text"
                  value={draftOf(fieldInputKey(def.key))}
                  readOnly={writePending}
                  onChange={(e) => setDraft(fieldInputKey(def.key), e.target.value)}
                />
              )}
              {changedElsewhereNote(fieldInputKey(def.key))}
            </div>
          ))}

          <div className="form-actions">
            <button type="submit" className="btn btn--primary" disabled={writePending}>
              Save description
            </button>
          </div>
        </form>
      </section>
    </div>
  );
}
