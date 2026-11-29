import { contract } from '@aio/contract';

export const webPlaceholder = {
  service: '@aio/web',
  procedures: Object.keys(contract),
};
