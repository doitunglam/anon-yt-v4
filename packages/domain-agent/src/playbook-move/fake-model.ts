import type { ChecklistItemResult } from '../series-plan/ports.js';
import type {
  MoveBuilderModelPort,
  MoveDraftInput,
  MoveReviewInput,
  MoveReviseInput,
  MoveVersionDraft,
  PlaybookMoveTaskName,
} from './ports.js';

export interface FakeMoveBuilderModelOptions {
  failRound1?: boolean;
  alwaysFailChecklist?: boolean;
  failTaskOnce?: PlaybookMoveTaskName;
  failErrorMessage?: string;
}

export class FakeMoveBuilderModel implements MoveBuilderModelPort {
  public draftCalls = 0;
  public reviewCalls = 0;
  public reviseCalls = 0;

  constructor(private readonly options: FakeMoveBuilderModelOptions = {}) {
    void this.options;
  }

  async draftMove(_input: MoveDraftInput): Promise<MoveVersionDraft> {
    this.draftCalls += 1;
    throw new Error('NotImplemented');
  }

  async reviewMove(_input: MoveReviewInput): Promise<ChecklistItemResult[]> {
    this.reviewCalls += 1;
    throw new Error('NotImplemented');
  }

  async reviseMove(_input: MoveReviseInput): Promise<MoveVersionDraft> {
    this.reviseCalls += 1;
    throw new Error('NotImplemented');
  }
}
