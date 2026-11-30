import { contract } from '@aio/contract';
import { Controller, Inject } from '@nestjs/common';
import { Implement, implement, ORPCError } from '@orpc/nest';
import type { EpisodesService } from '../application/episodes.service.js';
import type { ProductionSettingsService } from '../application/production-settings.service.js';
import {
  EpisodeConflictError,
  EpisodeNotFoundError,
  EpisodeValidationError,
} from '../domain/episode.js';
import { rethrowAsOrpcError } from './errors.js';
import { EPISODES_SERVICE, PRODUCTION_SETTINGS_SERVICE } from './tokens.js';

function mapEpisodeError(error: unknown): never {
  if (error instanceof EpisodeNotFoundError) {
    throw new ORPCError('NOT_FOUND', { message: error.message });
  }
  if (error instanceof EpisodeConflictError) {
    throw new ORPCError('CONFLICT', { message: error.message });
  }
  if (error instanceof EpisodeValidationError) {
    throw new ORPCError('BAD_REQUEST', { message: error.message });
  }
  rethrowAsOrpcError(error);
}

@Controller()
export class EpisodesController {
  constructor(@Inject(EPISODES_SERVICE) private readonly episodesService: EpisodesService) {}

  @Implement(contract.episodes.get)
  get() {
    return implement(contract.episodes.get).handler(async ({ input }) => {
      try {
        return await this.episodesService.get(input);
      } catch (error) {
        mapEpisodeError(error);
      }
    });
  }

  @Implement(contract.episodes.produce)
  produce() {
    return implement(contract.episodes.produce).handler(async ({ input }) => {
      try {
        return await this.episodesService.produce(input);
      } catch (error) {
        mapEpisodeError(error);
      }
    });
  }

  @Implement(contract.episodes.approveOutput)
  approveOutput() {
    return implement(contract.episodes.approveOutput).handler(async ({ input }) => {
      try {
        return await this.episodesService.approveOutput(input);
      } catch (error) {
        mapEpisodeError(error);
      }
    });
  }

  @Implement(contract.episodes.rework)
  rework() {
    return implement(contract.episodes.rework).handler(async ({ input }) => {
      try {
        return await this.episodesService.rework(input);
      } catch (error) {
        mapEpisodeError(error);
      }
    });
  }

  @Implement(contract.episodes.retry)
  retry() {
    return implement(contract.episodes.retry).handler(async ({ input }) => {
      try {
        return await this.episodesService.retry(input);
      } catch (error) {
        mapEpisodeError(error);
      }
    });
  }

  @Implement(contract.episodes.cancel)
  cancel() {
    return implement(contract.episodes.cancel).handler(async ({ input }) => {
      try {
        return await this.episodesService.cancel(input);
      } catch (error) {
        mapEpisodeError(error);
      }
    });
  }

  @Implement(contract.episodes.events)
  events() {
    return implement(contract.episodes.events).handler(async ({ input, signal }) => {
      try {
        return await this.episodesService.events(input, signal);
      } catch (error) {
        mapEpisodeError(error);
      }
    });
  }

  @Implement(contract.episodes.composition)
  composition() {
    return implement(contract.episodes.composition).handler(async ({ input }) => {
      try {
        return await this.episodesService.composition(input);
      } catch (error) {
        mapEpisodeError(error);
      }
    });
  }
}

@Controller()
export class ProductionController {
  constructor(
    @Inject(PRODUCTION_SETTINGS_SERVICE)
    private readonly productionSettingsService: ProductionSettingsService,
  ) {}

  @Implement(contract.production.getSettings)
  getSettings() {
    return implement(contract.production.getSettings).handler(async () => {
      try {
        return await this.productionSettingsService.getSettings();
      } catch (error) {
        mapEpisodeError(error);
      }
    });
  }

  @Implement(contract.production.updateSettings)
  updateSettings() {
    return implement(contract.production.updateSettings).handler(async ({ input }) => {
      try {
        return await this.productionSettingsService.updateSettings(input);
      } catch (error) {
        mapEpisodeError(error);
      }
    });
  }
}
