import { createFileRoute } from '@tanstack/react-router';
import { ProductionSettingsPage } from '../../features/production-settings/ProductionSettingsPage';

export const Route = createFileRoute('/settings/')({
  component: ProductionSettingsRoute,
});

function ProductionSettingsRoute() {
  return <ProductionSettingsPage />;
}
