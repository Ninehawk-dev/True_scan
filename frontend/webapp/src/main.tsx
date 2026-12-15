import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { RouterProvider, createBrowserRouter } from 'react-router-dom';
import './index.css';
import { routerFuture, routes } from './routes';
import { createCalibratedVerificationService } from './services/calibratedVerificationService';
import { defaultService } from './services/defaultService';
import { isCalibratedDemo } from './services/demoMode';
import { VerificationServiceProvider } from './services/VerificationServiceProvider';

// BASE_URL is '/' normally; when the app is built to live under a sub-path (e.g. --base=/shop/) the router follows it.
const router = createBrowserRouter(routes, {
  future: routerFuture,
  basename: import.meta.env.BASE_URL.replace(/\/+$/, '') || '/',
});

// Normally the shopper's own service. In calibrated demo mode the same screens run against the
// calibration instead — nothing about the screens themselves changes.
const engineUrl = import.meta.env.VITE_API_BASE_URL?.trim();
const demo = isCalibratedDemo() && Boolean(engineUrl);
const service = demo && engineUrl ? createCalibratedVerificationService(engineUrl) : defaultService;

const rootElement = document.getElementById('root');
if (!rootElement) throw new Error('Missing #root element');

createRoot(rootElement).render(
  <StrictMode>
    <VerificationServiceProvider service={service}>
      <RouterProvider router={router} future={{ v7_startTransition: true }} />
    </VerificationServiceProvider>
  </StrictMode>,
);
