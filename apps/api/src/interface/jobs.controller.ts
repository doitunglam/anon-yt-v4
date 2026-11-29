import { contract } from '@aio/contract';
import { Controller, Inject } from '@nestjs/common';
import { Implement, implement } from '@orpc/nest';
import type { JobsService } from '../application/jobs.service.js';
import { rethrowAsOrpcError } from './errors.js';
import { JOBS_SERVICE } from './tokens.js';

@Controller()
export class JobsController {
  constructor(
    @Inject(JOBS_SERVICE) private readonly jobsService: JobsService,
  ) {}

  @Implement(contract.jobs.create)
  create() {
    return implement(contract.jobs.create).handler(async ({ input }) => {
      return this.jobsService.createJob(input);
    });
  }

  @Implement(contract.jobs.list)
  list() {
    return implement(contract.jobs.list).handler(async () => {
      return this.jobsService.listJobs();
    });
  }

  @Implement(contract.jobs.get)
  get() {
    return implement(contract.jobs.get).handler(async ({ input }) => {
      try {
        return await this.jobsService.getJob(input);
      } catch (error) {
        rethrowAsOrpcError(error);
      }
    });
  }

  @Implement(contract.jobs.events)
  events() {
    const jobsService = this.jobsService;
    return implement(contract.jobs.events).handler(async function* ({
      input,
      signal,
    }) {
      try {
        for await (const event of jobsService.streamJobEvents(input, signal)) {
          yield event;
        }
      } catch (error) {
        rethrowAsOrpcError(error);
      }
    });
  }

  @Implement(contract.jobs.approve)
  approve() {
    return implement(contract.jobs.approve).handler(async ({ input }) => {
      try {
        return await this.jobsService.approveJob(input);
      } catch (error) {
        rethrowAsOrpcError(error);
      }
    });
  }

  @Implement(contract.jobs.cancel)
  cancel() {
    return implement(contract.jobs.cancel).handler(async ({ input }) => {
      try {
        return await this.jobsService.cancelJob(input);
      } catch (error) {
        rethrowAsOrpcError(error);
      }
    });
  }
}
