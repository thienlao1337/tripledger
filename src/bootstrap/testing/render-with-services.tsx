import { render } from '@testing-library/react-native';
import type { ReactElement, ReactNode } from 'react';

import { AppServicesContext } from '../services-context';
import { createTestServices } from './create-test-services';

/** Renders a screen inside a fresh, fully real service graph (see createTestServices). */
export async function renderWithServices(element: ReactElement, testServices = createTestServices()) {
  function Services({ children }: { children: ReactNode }) {
    return <AppServicesContext value={testServices.services}>{children}</AppServicesContext>;
  }
  const result = await render(element, { wrapper: Services });
  return { ...result, ...testServices };
}
