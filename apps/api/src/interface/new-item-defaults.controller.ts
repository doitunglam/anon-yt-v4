import { Controller, Inject } from '@nestjs/common';
import { Implement, implement } from '@orpc/nest';
import { contract } from '@aio/contract';
import type { NewItemDefaultsService } from '../application/new-item-defaults.service.js';
import { NEW_ITEM_DEFAULTS_SERVICE } from './tokens.js';

@Controller()
export class NewItemDefaultsController {
  constructor(
    @Inject(NEW_ITEM_DEFAULTS_SERVICE)
    private readonly newItemDefaultsService: NewItemDefaultsService,
  ) {}

  @Implement(contract.newItemDefaults.get)
  get() {
    return implement(contract.newItemDefaults.get).handler(() =>
      this.newItemDefaultsService.getDefaults(),
    );
  }

  @Implement(contract.newItemDefaults.update)
  update() {
    return implement(contract.newItemDefaults.update).handler(({ input }) =>
      this.newItemDefaultsService.updateDefaults(input),
    );
  }
}
