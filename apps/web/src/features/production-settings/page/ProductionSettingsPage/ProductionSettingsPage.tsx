import { Alert, Button, Skeleton, Stack, Title } from '@mantine/core';
import { useQuery } from '@tanstack/react-query';
import { useApi } from '../../../../shared/api';
import { TID, UI } from '../../../../shared/ui';
import { NewItemDefaultsSection } from '../../components/NewItemDefaultsSection';
import { ProductionSection } from '../../components/ProductionSection';

/** The owner's settings, one titled section per area. */
export function ProductionSettingsPage() {
  const { orpc } = useApi();
  const settingsQuery = useQuery(orpc.production.getSettings.queryOptions());

  return (
    <Stack>
      {!settingsQuery.isPending && <Title order={1}>{UI.settingsHeading.name}</Title>}
      {settingsQuery.isPending ? (
        <Skeleton h={120} data-testid={TID.settingsLoading} />
      ) : settingsQuery.isError ? (
        <Alert data-testid={TID.settingsLoadError} color="red">
          <Stack>
            {`Could not load settings: ${settingsQuery.error.message}`}
            <Button variant="default" onClick={() => void settingsQuery.refetch()}>
              Retry
            </Button>
          </Stack>
        </Alert>
      ) : (
        <ProductionSection stored={settingsQuery.data} />
      )}
      {!settingsQuery.isPending && <NewItemDefaultsSection />}
    </Stack>
  );
}
