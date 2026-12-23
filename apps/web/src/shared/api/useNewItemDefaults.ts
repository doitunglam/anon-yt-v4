import { NEW_ITEM_DEFAULTS, type NewItemDefaults } from '@aio/contract';
import { useQuery } from '@tanstack/react-query';
import { useApi } from './ApiProvider';

/** What a creation window starts with: the owner's defaults, or the built-in ones without them. */
export function useNewItemDefaults(): NewItemDefaults {
  const { orpc } = useApi();
  const query = useQuery(orpc.newItemDefaults.get.queryOptions());
  return query.data ?? NEW_ITEM_DEFAULTS;
}
