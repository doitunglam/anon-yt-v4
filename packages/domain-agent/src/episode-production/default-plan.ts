import type { OutputKindId } from '@aio/contract';

export interface DefaultPlanType {
  id: string;
  name: string;
  kind: OutputKindId;
  step: string;
  brief: string;
  checklist: string[];
  approver: 'owner' | 'agent';
}

/**
 * The plan a channel with no explicit output plan gets. The API refuses to produce an empty plan,
 * so this only covers a run whose committed `startInput` carries no types (a minimal seed), where
 * the graph must still exercise every built kind in order.
 */
export const DEFAULT_EPISODE_OUTPUT_PLAN: { types: DefaultPlanType[]; salvage: 'ai' | 'manual' } = {
  types: [
    {
      id: 'ot_fact_sheet',
      name: 'Research',
      kind: 'fact-sheet',
      step: 'investigation',
      brief: '',
      checklist: [],
      approver: 'agent',
    },
    {
      id: 'ot_script',
      name: 'Script',
      kind: 'script',
      step: 'script',
      brief: '',
      checklist: [],
      approver: 'agent',
    },
    {
      id: 'ot_voice_over',
      name: 'Voice-over',
      kind: 'voice-over',
      step: 'script',
      brief: '',
      checklist: [],
      approver: 'agent',
    },
    {
      id: 'ot_shot_list',
      name: 'Shot list',
      kind: 'shot-list',
      step: 'script',
      brief: '',
      checklist: [],
      approver: 'agent',
    },
    {
      id: 'ot_moves',
      name: 'Moves',
      kind: 'moves',
      step: 'material',
      brief: '',
      checklist: [],
      approver: 'agent',
    },
    {
      id: 'ot_cut_renders',
      name: 'Cut renders',
      kind: 'cut-renders',
      step: 'material',
      brief: '',
      checklist: [],
      approver: 'agent',
    },
    {
      id: 'ot_video',
      name: 'Video',
      kind: 'video',
      step: 'assembly',
      brief: '',
      checklist: [],
      approver: 'agent',
    },
  ],
  salvage: 'ai',
};
