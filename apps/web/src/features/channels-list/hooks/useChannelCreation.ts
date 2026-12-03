import { useMutation } from '@tanstack/react-query';
import { useApi, useChannelCache } from '../../../shared/api';
import type { NormalizedCreateForm } from '../modals/NewChannelModal';

/** Creates channels and refreshes their list after either a response or a lost response. */
export function useChannelCreation() {
  const { orpc } = useApi();
  const create = useMutation(orpc.channels.create.mutationOptions());
  const { invalidateAll } = useChannelCache();
  return {
    createChannel: (form: NormalizedCreateForm, requestId: string) =>
      create.mutateAsync({ ...form, requestId }),
    refreshList: invalidateAll,
  };
}
