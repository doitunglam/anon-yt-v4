import { Inject, Module, type OnApplicationShutdown } from '@nestjs/common';
import { SmartCoercionPlugin } from '@orpc/json-schema';
import { ORPCModule } from '@orpc/nest';
import { ZodToJsonSchemaConverter } from '@orpc/zod/zod4';
import { ActionCatalogueService } from './application/action-catalogue.service.js';
import { AssistantToolRunner } from './application/assistant-tool.runner.js';
import { AssistantService } from './application/assistant.service.js';
import { ChannelsService } from './application/channels.service.js';
import { EpisodesService } from './application/episodes.service.js';
import { JobsService } from './application/jobs.service.js';
import { NewItemDefaultsService } from './application/new-item-defaults.service.js';
import { PlaybookService } from './application/playbook.service.js';
import { ProductionSettingsService } from './application/production-settings.service.js';
import { SeriesService } from './application/series.service.js';
import { WorkContextService } from './application/work-context.service.js';
import {
  CHANNEL_REPOSITORY,
  CLOCK,
  EPISODE_JOB_QUEUE,
  EPISODE_REPOSITORY,
  EVENT_BUS,
  ID_GENERATOR,
  JOB_QUEUE,
  NEW_ITEM_DEFAULTS_REPOSITORY,
  PLAYBOOK_JOB_QUEUE,
  PLAYBOOK_REPOSITORY,
  PRODUCTION_SETTINGS_REPOSITORY,
  RUN_REPOSITORY,
  SERIES_JOB_QUEUE,
  SERIES_REPOSITORY,
  type ChannelRepository,
  type Clock,
  type EntityIdGenerator,
  type EpisodeJobQueue,
  type EpisodeRepository,
  type ProductionSettingsRepository,
  type EventBus,
  type IdGenerator,
  type JobQueue,
  type NewItemDefaultsRepository,
  type PlaybookJobQueue,
  type PlaybookRepository,
  type RunRepository,
  type SeriesJobQueue,
  type SeriesRepository,
} from './domain/ports.js';
import type {
  AssistantJobQueue,
  AssistantRepository,
  WorkContextRepository,
} from './domain/assistant.js';
import { loadConfig, type ApiConfig } from './config.js';
import { createDbConnection, type DbConnection } from './infrastructure/db/client.js';
import {
  DrizzleAssistantRepository,
  DrizzleOpenProposalCounter,
  DrizzleWorkContextRepository,
} from './infrastructure/db/drizzle-assistant.repository.js';
import { DrizzleChannelRepository } from './infrastructure/db/drizzle-channel.repository.js';
import { DrizzleEpisodeRepository } from './infrastructure/db/drizzle-episode.repository.js';
import { DrizzleProductionSettingsRepository } from './infrastructure/db/drizzle-production-settings.repository.js';
import { DrizzleNewItemDefaultsRepository } from './infrastructure/db/drizzle-new-item-defaults.repository.js';
import { DrizzlePlaybookRepository } from './infrastructure/db/drizzle-playbook.repository.js';
import { DrizzleRunRepository } from './infrastructure/db/drizzle-run.repository.js';
import { DrizzleSeriesRepository } from './infrastructure/db/drizzle-series.repository.js';
import { BullMqJobQueue } from './infrastructure/queue/bullmq-job.queue.js';
import { RedisEventBus } from './infrastructure/redis/redis-event-bus.js';
import { CryptoIdGenerator, SystemClock } from './infrastructure/system.js';
import { NewItemDefaultsController } from './interface/new-item-defaults.controller.js';
import { AssistantToolsController } from './interface/assistant-tools.controller.js';
import { AssistantController } from './interface/assistant.controller.js';
import { ChannelsController } from './interface/channels.controller.js';
import { EpisodesController, ProductionController } from './interface/episodes.controller.js';
import { domainErrorInterceptor } from './interface/errors.js';
import { HealthController } from './interface/health.controller.js';
import { JobsController } from './interface/jobs.controller.js';
import { PlaybookController } from './interface/playbook.controller.js';
import { SeriesController } from './interface/series.controller.js';
import {
  ACTION_CATALOGUE,
  API_CONFIG,
  ASSISTANT_REPOSITORY,
  ASSISTANT_SERVICE,
  ASSISTANT_TOOL_RUNNER,
  CHANNELS_SERVICE,
  DB_CONNECTION,
  EPISODES_SERVICE,
  NEW_ITEM_DEFAULTS_SERVICE,
  PRODUCTION_SETTINGS_SERVICE,
  JOBS_SERVICE,
  PLAYBOOK_SERVICE,
  SERIES_SERVICE,
  WORK_CONTEXT_REPOSITORY,
  WORK_CONTEXT_SERVICE,
} from './interface/tokens.js';

@Module({
  imports: [
    ORPCModule.forRoot({
      eventIteratorKeepAliveEnabled: true,
      eventIteratorKeepAliveInterval: 20_000,
      eventIteratorKeepAliveComment: 'keep-alive',
      interceptors: [domainErrorInterceptor],
      plugins: [
        new SmartCoercionPlugin({
          schemaConverters: [new ZodToJsonSchemaConverter()],
        }),
      ],
    }),
  ],
  controllers: [
    HealthController,
    JobsController,
    ChannelsController,
    SeriesController,
    PlaybookController,
    EpisodesController,
    NewItemDefaultsController,
    ProductionController,
    AssistantController,
    AssistantToolsController,
  ],
  providers: [
    {
      provide: API_CONFIG,
      useFactory: () => loadConfig(),
    },
    {
      provide: DB_CONNECTION,
      inject: [API_CONFIG],
      useFactory: (config: ApiConfig) => createDbConnection(config.databaseUrl),
    },
    {
      provide: RUN_REPOSITORY,
      inject: [DB_CONNECTION],
      useFactory: (conn: DbConnection) => new DrizzleRunRepository(conn.db),
    },
    {
      provide: CHANNEL_REPOSITORY,
      inject: [DB_CONNECTION],
      useFactory: (conn: DbConnection) => new DrizzleChannelRepository(conn.db),
    },
    {
      provide: SERIES_REPOSITORY,
      inject: [DB_CONNECTION],
      useFactory: (conn: DbConnection) => new DrizzleSeriesRepository(conn.db),
    },
    {
      provide: PLAYBOOK_REPOSITORY,
      inject: [DB_CONNECTION],
      useFactory: (conn: DbConnection) => new DrizzlePlaybookRepository(conn.db),
    },
    {
      provide: EPISODE_REPOSITORY,
      inject: [DB_CONNECTION],
      useFactory: (conn: DbConnection) => new DrizzleEpisodeRepository(conn.db),
    },
    {
      provide: PRODUCTION_SETTINGS_REPOSITORY,
      inject: [DB_CONNECTION],
      useFactory: (conn: DbConnection) => new DrizzleProductionSettingsRepository(conn.db),
    },
    {
      provide: NEW_ITEM_DEFAULTS_REPOSITORY,
      inject: [DB_CONNECTION],
      useFactory: (conn: DbConnection) => new DrizzleNewItemDefaultsRepository(conn.db),
    },
    {
      provide: NEW_ITEM_DEFAULTS_SERVICE,
      inject: [NEW_ITEM_DEFAULTS_REPOSITORY, CLOCK],
      useFactory: (newItemDefaultsRepository: NewItemDefaultsRepository, clock: Clock) =>
        new NewItemDefaultsService({ newItemDefaultsRepository, clock }),
    },
    {
      provide: JOB_QUEUE,
      inject: [API_CONFIG],
      useFactory: (config: ApiConfig) => new BullMqJobQueue(config.redisUrl, config.queuePrefix),
    },
    {
      provide: SERIES_JOB_QUEUE,
      useExisting: JOB_QUEUE,
    },
    {
      provide: PLAYBOOK_JOB_QUEUE,
      useExisting: JOB_QUEUE,
    },
    {
      provide: EPISODE_JOB_QUEUE,
      useExisting: JOB_QUEUE,
    },
    {
      provide: EVENT_BUS,
      inject: [API_CONFIG],
      useFactory: (config: ApiConfig) => new RedisEventBus(config.redisUrl),
    },
    {
      provide: ASSISTANT_REPOSITORY,
      inject: [DB_CONNECTION],
      useFactory: (conn: DbConnection) => new DrizzleAssistantRepository(conn.db),
    },
    {
      provide: WORK_CONTEXT_REPOSITORY,
      inject: [DB_CONNECTION],
      useFactory: (conn: DbConnection) => new DrizzleWorkContextRepository(conn.db),
    },
    {
      provide: ACTION_CATALOGUE,
      inject: [
        CHANNELS_SERVICE,
        SERIES_SERVICE,
        PLAYBOOK_SERVICE,
        EPISODES_SERVICE,
        PRODUCTION_SETTINGS_SERVICE,
        ASSISTANT_REPOSITORY,
      ],
      useFactory: (
        channelsService: ChannelsService,
        seriesService: SeriesService,
        playbookService: PlaybookService,
        episodesService: EpisodesService,
        productionSettingsService: ProductionSettingsService,
        assistantRepository: AssistantRepository,
      ) =>
        new ActionCatalogueService({
          channelsService,
          seriesService,
          playbookService,
          episodesService,
          productionSettingsService,
          assistantRepository,
        }),
    },
    {
      provide: ASSISTANT_SERVICE,
      inject: [
        ASSISTANT_REPOSITORY,
        ACTION_CATALOGUE,
        JOB_QUEUE,
        EVENT_BUS,
        RUN_REPOSITORY,
        ID_GENERATOR,
        CLOCK,
      ],
      useFactory: (
        assistantRepository: AssistantRepository,
        actionCatalogue: ActionCatalogueService,
        jobQueue: AssistantJobQueue,
        eventBus: EventBus,
        runRepository: RunRepository,
        idGenerator: IdGenerator,
        clock: Clock,
      ) =>
        new AssistantService({
          assistantRepository,
          actionCatalogue,
          assistantJobQueue: jobQueue,
          eventBus,
          runRepository,
          idGenerator: {
            nextTurnId: () => `turn_${idGenerator.nextRunId()}`,
            nextRunId: () => idGenerator.nextRunId(),
            nextTraceId: () => idGenerator.nextTraceId(),
            nextProposalId: () => `prop_${idGenerator.nextRunId()}`,
          },
          clock: { now: () => clock.now() },
        }),
    },
    {
      provide: ASSISTANT_TOOL_RUNNER,
      inject: [ASSISTANT_SERVICE, ACTION_CATALOGUE],
      useFactory: (assistantService: AssistantService, actionCatalogue: ActionCatalogueService) =>
        new AssistantToolRunner({
          getThread: (input) => assistantService.getThread(input),
          actionCatalogue,
        }),
    },
    {
      provide: WORK_CONTEXT_SERVICE,
      inject: [WORK_CONTEXT_REPOSITORY, CLOCK],
      useFactory: (workContextRepository: WorkContextRepository, clock: Clock) =>
        new WorkContextService({
          workContextRepository,
          getCurrentRevision: async () => String(clock.now().getTime()),
          coldLoader: async () => ({ outputRevision: String(clock.now().getTime()), entries: [] }),
          clock,
        }),
    },
    {
      provide: ID_GENERATOR,
      useFactory: () => new CryptoIdGenerator(),
    },
    {
      provide: CLOCK,
      useFactory: () => new SystemClock(),
    },
    {
      provide: JOBS_SERVICE,
      inject: [RUN_REPOSITORY, JOB_QUEUE, EVENT_BUS, ID_GENERATOR, CLOCK, API_CONFIG],
      useFactory: (
        runRepository: RunRepository,
        jobQueue: JobQueue,
        eventBus: EventBus,
        idGenerator: IdGenerator,
        clock: Clock,
        config: ApiConfig,
      ) =>
        new JobsService({
          runRepository,
          jobQueue,
          eventBus,
          idGenerator,
          clock,
          version: config.version,
        }),
    },
    {
      provide: CHANNELS_SERVICE,
      inject: [
        CHANNEL_REPOSITORY,
        SERIES_REPOSITORY,
        ID_GENERATOR,
        CLOCK,
        DB_CONNECTION,
        NEW_ITEM_DEFAULTS_REPOSITORY,
      ],
      useFactory: (
        channelRepository: ChannelRepository,
        seriesRepository: SeriesRepository,
        idGenerator: EntityIdGenerator,
        clock: Clock,
        conn: DbConnection,
        newItemDefaultsRepository: NewItemDefaultsRepository,
      ) =>
        new ChannelsService({
          newItemDefaultsRepository,
          channelRepository,
          seriesRepository,
          openProposalCounter: new DrizzleOpenProposalCounter(conn.db),
          idGenerator,
          clock,
        }),
    },
    {
      provide: SERIES_SERVICE,
      inject: [
        SERIES_REPOSITORY,
        CHANNEL_REPOSITORY,
        RUN_REPOSITORY,
        SERIES_JOB_QUEUE,
        EVENT_BUS,
        ID_GENERATOR,
        CLOCK,
        NEW_ITEM_DEFAULTS_REPOSITORY,
      ],
      useFactory: (
        seriesRepository: SeriesRepository,
        channelRepository: ChannelRepository,
        runRepository: RunRepository,
        seriesJobQueue: SeriesJobQueue,
        eventBus: EventBus,
        idGenerator: IdGenerator & EntityIdGenerator,
        clock: Clock,
        newItemDefaultsRepository: NewItemDefaultsRepository,
      ) =>
        new SeriesService({
          newItemDefaultsRepository,
          seriesRepository,
          channelRepository,
          runRepository,
          seriesJobQueue,
          eventBus,
          entityIdGenerator: idGenerator,
          idGenerator,
          clock,
        }),
    },
    {
      provide: PLAYBOOK_SERVICE,
      inject: [
        PLAYBOOK_REPOSITORY,
        PRODUCTION_SETTINGS_REPOSITORY,
        RUN_REPOSITORY,
        PLAYBOOK_JOB_QUEUE,
        EVENT_BUS,
        ID_GENERATOR,
        CLOCK,
      ],
      useFactory: (
        playbookRepository: PlaybookRepository,
        productionSettingsRepository: ProductionSettingsRepository,
        runRepository: RunRepository,
        playbookJobQueue: PlaybookJobQueue,
        eventBus: EventBus,
        idGenerator: IdGenerator & EntityIdGenerator,
        clock: Clock,
      ) =>
        new PlaybookService({
          playbookRepository,
          productionSettingsRepository,
          runRepository,
          playbookJobQueue,
          eventBus,
          entityIdGenerator: idGenerator,
          idGenerator,
          clock,
        }),
    },
    {
      provide: EPISODES_SERVICE,
      inject: [
        EPISODE_REPOSITORY,
        EPISODE_JOB_QUEUE,
        EVENT_BUS,
        RUN_REPOSITORY,
        ID_GENERATOR,
        CLOCK,
      ],
      useFactory: (
        episodeRepository: EpisodeRepository,
        episodeJobQueue: EpisodeJobQueue,
        eventBus: EventBus,
        runRepository: RunRepository,
        idGenerator: IdGenerator,
        clock: Clock,
      ) =>
        new EpisodesService({
          episodeRepository,
          episodeJobQueue,
          eventBus,
          runRepository,
          idGenerator,
          clock,
        }),
    },
    {
      provide: PRODUCTION_SETTINGS_SERVICE,
      inject: [PRODUCTION_SETTINGS_REPOSITORY, EPISODE_JOB_QUEUE, CLOCK],
      useFactory: (
        productionSettingsRepository: ProductionSettingsRepository,
        episodeJobQueue: EpisodeJobQueue,
        clock: Clock,
      ) =>
        new ProductionSettingsService({
          productionSettingsRepository,
          episodeJobQueue,
          clock,
        }),
    },
  ],
  exports: [
    JOBS_SERVICE,
    CHANNELS_SERVICE,
    SERIES_SERVICE,
    PLAYBOOK_SERVICE,
    EPISODES_SERVICE,
    PRODUCTION_SETTINGS_SERVICE,
    ASSISTANT_SERVICE,
    ASSISTANT_TOOL_RUNNER,
    WORK_CONTEXT_SERVICE,
    API_CONFIG,
  ],
})
export class AppModule implements OnApplicationShutdown {
  constructor(
    @Inject(DB_CONNECTION) private readonly dbConnection: DbConnection,
    @Inject(JOB_QUEUE) private readonly jobQueue: BullMqJobQueue,
    @Inject(EVENT_BUS) private readonly eventBus: RedisEventBus,
  ) {}

  async onApplicationShutdown(): Promise<void> {
    await Promise.allSettled([
      this.jobQueue.close(),
      this.eventBus.close(),
      this.dbConnection.close(),
    ]);
  }
}
