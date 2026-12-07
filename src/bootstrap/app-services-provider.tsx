import { type ReactNode, useEffect, useState } from 'react';

import { createAppServices } from './create-app-services';
import { AppServicesContext } from './services-context';

/** Builds the service graph once (after migrations) and wires the sync triggers. */
export function AppServicesProvider({ children }: { children: ReactNode }) {
  const [services] = useState(createAppServices);
  useEffect(() => services.start(), [services]);
  return <AppServicesContext value={services}>{children}</AppServicesContext>;
}
