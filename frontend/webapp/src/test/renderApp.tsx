import { render } from '@testing-library/react';
import { RouterProvider, createMemoryRouter } from 'react-router-dom';
import { routerFuture, routes } from '../routes';
import { VerificationServiceProvider } from '../services/VerificationServiceProvider';
import { createMockVerificationService, type VerificationService } from '../services/verificationService';
import { memoryHistory } from './memoryHistory';

/** Render the whole app at `path` with an instant, isolated mock service. */
export function renderApp(
  path: string,
  service: VerificationService = createMockVerificationService({ delayMs: 0, history: memoryHistory() }),
) {
  const router = createMemoryRouter(routes, { initialEntries: [path], future: routerFuture });
  render(
    <VerificationServiceProvider service={service}>
      <RouterProvider router={router} future={{ v7_startTransition: true }} />
    </VerificationServiceProvider>,
  );
  return { router, service };
}
