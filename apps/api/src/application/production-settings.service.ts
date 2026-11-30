import type { ProductionSettings, UpdateProductionSettingsInput } from '@aio/contract';
import type {
  Clock,
  EpisodeJobQueue,
  ProductionSettingsRepository,
} from '../domain/ports.js';

export interface ProductionSettingsServiceDeps {
  productionSettingsRepository: ProductionSettingsRepository;
  episodeJobQueue: EpisodeJobQueue;
  clock: Clock;
}

/**
 * Reads and writes the episodes-in-production cap. A raise admits waiting episodes immediately
 * (REQ-video-002 M4); an out-of-range value is refused by the repository under its row lock.
 */
export class ProductionSettingsService {
  constructor(private readonly deps: ProductionSettingsServiceDeps) {}

  async getSettings(): Promise<ProductionSettings> {
    return this.deps.productionSettingsRepository.getSettings();
  }

  async updateSettings(input: UpdateProductionSettingsInput): Promise<ProductionSettings> {
    const updated = await this.deps.productionSettingsRepository.updateSettings(
      { episodesInProduction: input.episodesInProduction },
      this.deps.clock.now(),
    );
    await this.deps.episodeJobQueue.enqueueEpisodeAdmit({});
    return updated;
  }
}
