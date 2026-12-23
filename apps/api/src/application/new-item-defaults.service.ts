import type { NewItemDefaults, UpdateNewItemDefaultsInput } from '@aio/contract';
import type { Clock, NewItemDefaultsRepository } from '../domain/ports.js';

export interface NewItemDefaultsServiceDeps {
  newItemDefaultsRepository: NewItemDefaultsRepository;
  clock: Clock;
}

/** Reads and writes what new channels and series start with; existing ones never change. */
export class NewItemDefaultsService {
  constructor(private readonly deps: NewItemDefaultsServiceDeps) {}

  getDefaults(): Promise<NewItemDefaults> {
    return this.deps.newItemDefaultsRepository.get();
  }

  updateDefaults(input: UpdateNewItemDefaultsInput): Promise<NewItemDefaults> {
    return this.deps.newItemDefaultsRepository.update(input, this.deps.clock.now());
  }
}
