import { contract } from '@aio/contract';
import { Controller, Inject } from '@nestjs/common';
import { Implement, implement } from '@orpc/nest';
import type { SeriesService } from '../application/series.service.js';
import { rethrowAsOrpcError } from './errors.js';
import { SERIES_SERVICE } from './tokens.js';

@Controller()
export class SeriesController {
  constructor(@Inject(SERIES_SERVICE) private readonly seriesService: SeriesService) {}

  @Implement(contract.series.list)
  list() {
    return implement(contract.series.list).handler(async ({ input }) => {
      try {
        return await this.seriesService.listSeries(input);
      } catch (error) {
        rethrowAsOrpcError(error);
      }
    });
  }

  @Implement(contract.series.create)
  create() {
    return implement(contract.series.create).handler(async ({ input }) => {
      try {
        return await this.seriesService.createSeries(input);
      } catch (error) {
        rethrowAsOrpcError(error);
      }
    });
  }

  @Implement(contract.series.get)
  get() {
    return implement(contract.series.get).handler(async ({ input }) => {
      try {
        return await this.seriesService.getSeries(input);
      } catch (error) {
        rethrowAsOrpcError(error);
      }
    });
  }

  @Implement(contract.series.update)
  update() {
    return implement(contract.series.update).handler(async ({ input }) => {
      try {
        return await this.seriesService.updateSeries(input);
      } catch (error) {
        rethrowAsOrpcError(error);
      }
    });
  }

  @Implement(contract.series.delete)
  delete() {
    return implement(contract.series.delete).handler(async ({ input }) => {
      try {
        return await this.seriesService.deleteSeries(input);
      } catch (error) {
        rethrowAsOrpcError(error);
      }
    });
  }

  @Implement(contract.series.startPlan)
  startPlan() {
    return implement(contract.series.startPlan).handler(async ({ input }) => {
      try {
        return await this.seriesService.startPlan(input);
      } catch (error) {
        rethrowAsOrpcError(error);
      }
    });
  }

  @Implement(contract.series.approvePlan)
  approvePlan() {
    return implement(contract.series.approvePlan).handler(async ({ input }) => {
      try {
        return await this.seriesService.approvePlan(input);
      } catch (error) {
        rethrowAsOrpcError(error);
      }
    });
  }

  @Implement(contract.series.reworkPlan)
  reworkPlan() {
    return implement(contract.series.reworkPlan).handler(async ({ input }) => {
      try {
        return await this.seriesService.reworkPlan(input);
      } catch (error) {
        rethrowAsOrpcError(error);
      }
    });
  }

  @Implement(contract.series.retryPlanTask)
  retryPlanTask() {
    return implement(contract.series.retryPlanTask).handler(async ({ input }) => {
      try {
        return await this.seriesService.retryPlanTask(input);
      } catch (error) {
        rethrowAsOrpcError(error);
      }
    });
  }

  @Implement(contract.series.planEvents)
  planEvents() {
    const seriesService = this.seriesService;
    return implement(contract.series.planEvents).handler(async function* ({ input, signal }) {
      try {
        for await (const event of seriesService.streamPlanEvents(input, signal)) {
          yield event;
        }
      } catch (error) {
        rethrowAsOrpcError(error);
      }
    });
  }
}
