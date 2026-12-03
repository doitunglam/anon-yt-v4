import { contract } from '@aio/contract';
import { Controller, Inject } from '@nestjs/common';
import { Implement, implement } from '@orpc/nest';
import type { JobsService } from '../application/jobs.service.js';
import { JOBS_SERVICE } from './tokens.js';

@Controller()
export class JobsController {
  constructor(@Inject(JOBS_SERVICE) private readonly jobsService: JobsService) {}

  @Implement(contract.jobs.create)
  create() {
    return implement(contract.jobs.create).handler(({ input }) =>
      this.jobsService.createJob(input),
    );
  }

  @Implement(contract.jobs.list)
  list() {
    return implement(contract.jobs.list).handler(() => this.jobsService.listJobs());
  }

  @Implement(contract.jobs.get)
  get() {
    return implement(contract.jobs.get).handler(({ input }) => this.jobsService.getJob(input));
  }

  @Implement(contract.jobs.events)
  events() {
    return implement(contract.jobs.events).handler(({ input, signal }) =>
      this.jobsService.streamJobEvents(input, signal),
    );
  }

  @Implement(contract.jobs.approve)
  approve() {
    return implement(contract.jobs.approve).handler(({ input }) =>
      this.jobsService.approveJob(input),
    );
  }

  @Implement(contract.jobs.cancel)
  cancel() {
    return implement(contract.jobs.cancel).handler(({ input }) =>
      this.jobsService.cancelJob(input),
    );
  }
}
