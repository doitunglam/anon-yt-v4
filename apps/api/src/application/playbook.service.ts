import type { AgentEvent } from '@aio/agent-events';
import type {
  ApproveMoveVersionInput,
  ApproveMoveVersionOutput,
  BuildMoveVersionInput,
  BuildMoveVersionOutput,
  CreateMoveInput,
  CreateMoveOutput,
  CreateMoveUseInput,
  GetMoveInput,
  ListMoveUsesInput,
  ListMoveUsesOutput,
  ListMovesOutput,
  MoveDetail,
  MoveEventsInput,
  MoveUse,
  RejectMoveVersionInput,
  RejectMoveVersionOutput,
  ResolveSceneNeedOutput,
  RetryMoveBuildInput,
  RetryMoveBuildOutput,
  ReviseMoveInput,
  ReviseMoveOutput,
  SceneNeedInput,
} from '@aio/contract';
import type {
  Clock,
  EntityIdGenerator,
  EventBus,
  IdGenerator,
  PlaybookJobQueue,
  PlaybookRepository,
  RunRepository,
} from '../domain/ports.js';

export interface PlaybookServiceDeps {
  playbookRepository: PlaybookRepository;
  runRepository: RunRepository;
  playbookJobQueue: PlaybookJobQueue;
  eventBus: EventBus;
  entityIdGenerator: EntityIdGenerator;
  idGenerator: IdGenerator;
  clock: Clock;
}

export class PlaybookService {
  constructor(private readonly deps: PlaybookServiceDeps) {}

  async listMoves(): Promise<ListMovesOutput> {
    void this.deps;
    throw new Error('NotImplemented');
  }

  async createMove(_input: CreateMoveInput): Promise<CreateMoveOutput> {
    throw new Error('NotImplemented');
  }

  async getMove(_input: GetMoveInput): Promise<MoveDetail> {
    throw new Error('NotImplemented');
  }

  async resolveSceneNeed(_input: SceneNeedInput): Promise<ResolveSceneNeedOutput> {
    throw new Error('NotImplemented');
  }

  async buildVersion(_input: BuildMoveVersionInput): Promise<BuildMoveVersionOutput> {
    throw new Error('NotImplemented');
  }

  async approveVersion(_input: ApproveMoveVersionInput): Promise<ApproveMoveVersionOutput> {
    throw new Error('NotImplemented');
  }

  async rejectVersion(_input: RejectMoveVersionInput): Promise<RejectMoveVersionOutput> {
    throw new Error('NotImplemented');
  }

  async reviseMove(_input: ReviseMoveInput): Promise<ReviseMoveOutput> {
    throw new Error('NotImplemented');
  }

  async retryMoveBuild(_input: RetryMoveBuildInput): Promise<RetryMoveBuildOutput> {
    throw new Error('NotImplemented');
  }

  // eslint-disable-next-line require-yield
  async *streamMoveEvents(
    _input: MoveEventsInput,
    _signal?: AbortSignal,
  ): AsyncGenerator<AgentEvent, void, void> {
    throw new Error('NotImplemented');
  }

  async createMoveUse(_input: CreateMoveUseInput): Promise<MoveUse> {
    throw new Error('NotImplemented');
  }

  async listMoveUses(_input: ListMoveUsesInput): Promise<ListMoveUsesOutput> {
    throw new Error('NotImplemented');
  }
}
