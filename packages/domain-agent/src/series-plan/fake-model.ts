import type {
  ChecklistItemResult,
  SeriesPlan,
  SeriesPlanDraftInput,
  SeriesPlanReviewInput,
  SeriesPlanReviseInput,
  SeriesPlanTaskName,
  SeriesPlannerModelPort,
} from './ports.js';

export interface FakeSeriesPlannerModelOptions {
  failRound1?: boolean;
  alwaysFailChecklist?: boolean;
  failTaskOnce?: SeriesPlanTaskName;
  failErrorMessage?: string;
}

export class FakeSeriesPlannerModel implements SeriesPlannerModelPort {
  constructor(private readonly options: FakeSeriesPlannerModelOptions = {}) {}

  async draftPlan(_input: SeriesPlanDraftInput): Promise<SeriesPlan> {
    void this.options;
    throw new Error('NotImplemented');
  }

  async reviewPlan(_input: SeriesPlanReviewInput): Promise<ChecklistItemResult[]> {
    throw new Error('NotImplemented');
  }

  async revisePlan(_input: SeriesPlanReviseInput): Promise<SeriesPlan> {
    throw new Error('NotImplemented');
  }
}
