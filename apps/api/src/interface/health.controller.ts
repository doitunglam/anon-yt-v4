import { contract } from '@aio/contract';
import { Controller, Inject } from '@nestjs/common';
import { Implement, implement } from '@orpc/nest';
import type { JobsService } from '../application/jobs.service.js';
import { JOBS_SERVICE } from './tokens.js';

@Controller()
export class HealthController {
  constructor(
    @Inject(JOBS_SERVICE) private readonly jobsService: JobsService,
  ) {}

  @Implement(contract.health.get)
  get() {
    return implement(contract.health.get).handler(async () => {
      return this.jobsService.getHealth();
    });
  }
}
