import { Inject, Module, type OnApplicationShutdown } from '@nestjs/common';
import { SmartCoercionPlugin } from '@orpc/json-schema';
import { ORPCModule } from '@orpc/nest';
import { ZodToJsonSchemaConverter } from '@orpc/zod/zod4';
import { JobsService } from '../application/jobs.service.js';
import {
  CLOCK,
  EVENT_BUS,
  ID_GENERATOR,
  JOB_QUEUE,
  RUN_REPOSITORY,
  type Clock,
  type EventBus,
  type IdGenerator,
  type JobQueue,
  type RunRepository,
} from '../domain/ports.js';
import { loadConfig, type ApiConfig } from '../infrastructure/config.js';
import {
  createDbConnection,
  type DbConnection,
} from '../infrastructure/db/client.js';
import { DrizzleRunRepository } from '../infrastructure/db/drizzle-run.repository.js';
import { BullMqJobQueue } from '../infrastructure/queue/bullmq-job.queue.js';
import { RedisEventBus } from '../infrastructure/redis/redis-event-bus.js';
import { CryptoIdGenerator, SystemClock } from '../infrastructure/system.js';
import { HealthController } from './health.controller.js';
import { JobsController } from './jobs.controller.js';
import { API_CONFIG, DB_CONNECTION, JOBS_SERVICE } from './tokens.js';

@Module({
  imports: [
    ORPCModule.forRoot({
      eventIteratorKeepAliveEnabled: true,
      eventIteratorKeepAliveInterval: 20_000,
      eventIteratorKeepAliveComment: 'keep-alive',
      plugins: [
        new SmartCoercionPlugin({
          schemaConverters: [new ZodToJsonSchemaConverter()],
        }),
      ],
    }),
  ],
  controllers: [HealthController, JobsController],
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
      provide: JOB_QUEUE,
      inject: [API_CONFIG],
      useFactory: (config: ApiConfig) => new BullMqJobQueue(config.redisUrl),
    },
    {
      provide: EVENT_BUS,
      inject: [API_CONFIG],
      useFactory: (config: ApiConfig) => new RedisEventBus(config.redisUrl),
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
      inject: [
        RUN_REPOSITORY,
        JOB_QUEUE,
        EVENT_BUS,
        ID_GENERATOR,
        CLOCK,
        API_CONFIG,
      ],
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
  ],
  exports: [JOBS_SERVICE, API_CONFIG],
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
