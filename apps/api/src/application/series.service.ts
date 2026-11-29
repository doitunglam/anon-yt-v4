import type { AgentEvent } from '@aio/agent-events';
import type {
  ApproveSeriesPlanInput,
  ApproveSeriesPlanOutput,
  CreateSeriesInput,
  DeleteSeriesInput,
  GetSeriesInput,
  ListSeriesInput,
  ListSeriesOutput,
  OkOutput,
  RetrySeriesPlanTaskInput,
  RetrySeriesPlanTaskOutput,
  ReworkSeriesPlanInput,
  ReworkSeriesPlanOutput,
  SeriesDetail,
  SeriesPlanEventsInput,
  StartSeriesPlanInput,
  StartSeriesPlanOutput,
  UpdateSeriesInput,
} from '@aio/contract';
import type {
  ChannelRepository,
  Clock,
  EntityIdGenerator,
  EventBus,
  IdGenerator,
  RunRepository,
  SeriesJobQueue,
  SeriesRepository,
} from '../domain/ports.js';

export interface SeriesServiceDeps {
  seriesRepository: SeriesRepository;
  channelRepository: ChannelRepository;
  runRepository: RunRepository;
  seriesJobQueue: SeriesJobQueue;
  eventBus: EventBus;
  entityIdGenerator: EntityIdGenerator;
  idGenerator: IdGenerator;
  clock: Clock;
}

export class SeriesService {
  constructor(private readonly deps: SeriesServiceDeps) {}

  async listSeries(_input: ListSeriesInput): Promise<ListSeriesOutput> {
    void this.deps;
    throw new Error('NotImplemented');
  }

  async createSeries(_input: CreateSeriesInput): Promise<SeriesDetail> {
    throw new Error('NotImplemented');
  }

  async getSeries(_input: GetSeriesInput): Promise<SeriesDetail> {
    throw new Error('NotImplemented');
  }

  async updateSeries(_input: UpdateSeriesInput): Promise<SeriesDetail> {
    throw new Error('NotImplemented');
  }

  async deleteSeries(_input: DeleteSeriesInput): Promise<OkOutput> {
    throw new Error('NotImplemented');
  }

  async startPlan(_input: StartSeriesPlanInput): Promise<StartSeriesPlanOutput> {
    throw new Error('NotImplemented');
  }

  async approvePlan(_input: ApproveSeriesPlanInput): Promise<ApproveSeriesPlanOutput> {
    throw new Error('NotImplemented');
  }

  async reworkPlan(_input: ReworkSeriesPlanInput): Promise<ReworkSeriesPlanOutput> {
    throw new Error('NotImplemented');
  }

  async retryPlanTask(_input: RetrySeriesPlanTaskInput): Promise<RetrySeriesPlanTaskOutput> {
    throw new Error('NotImplemented');
  }

  async *streamPlanEvents(
    _input: SeriesPlanEventsInput,
    _signal?: AbortSignal,
  ): AsyncGenerator<AgentEvent, void, void> {
    throw new Error('NotImplemented');
  }
}
