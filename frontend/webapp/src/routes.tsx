import { Navigate, type RouteObject } from 'react-router-dom';
import { AppShell } from './components/AppShell';
import { PlainLayout } from './components/PlainLayout';
import { TabLayout } from './components/TabLayout';
import { AppError } from './screens/AppError';
import { Calibrate } from './screens/Calibrate';
import { History } from './screens/History';
import { Home } from './screens/Home';
import { Journey } from './screens/Journey';
import { ManualCode } from './screens/ManualCode';
import { ProductDetails } from './screens/ProductDetails';
import { QrPage } from './screens/QrPage';
import { Report } from './screens/Report';
import { ReportSuccess } from './screens/ReportSuccess';
import { Result } from './screens/Result';
import { Scan } from './screens/Scan';
import { SeamCheck } from './screens/SeamCheck';
import { Verifying } from './screens/Verifying';
import { Warranty } from './screens/Warranty';

/** Opt in to React Router v7 behaviour now, which also silences the v6 deprecation warnings. */
export const routerFuture = {
  v7_relativeSplatPath: true,
  v7_fetcherPersist: true,
  v7_normalizeFormMethod: true,
  v7_partialHydration: true,
  v7_skipActionErrorRevalidation: true,
} as const;

/** Route table: truescan-spec.md §3. Screens 5 and 6 share /result/:code. */
export const routes: RouteObject[] = [
  {
    element: <AppShell />,
    errorElement: <AppError />,
    children: [
      {
        element: <TabLayout />,
        children: [
          { path: '/', element: <Home /> },
          { path: '/scan', element: <Scan /> },
          { path: '/result/:code', element: <Result /> },
          { path: '/product/:id', element: <ProductDetails /> },
          { path: '/product/:id/journey', element: <Journey /> },
          { path: '/product/:id/warranty', element: <Warranty /> },
          { path: '/history', element: <History /> },
          { path: '/calibrate', element: <Calibrate /> },
        ],
      },
      {
        element: <PlainLayout />,
        children: [
          { path: '/scan/manual', element: <ManualCode /> },
          { path: '/verify/:code', element: <Verifying /> },
          { path: '/q/:token', element: <QrPage /> },
          { path: '/report', element: <Report /> },
          { path: '/report/success', element: <ReportSuccess /> },
          { path: '/calibrate/seal', element: <SeamCheck /> },
        ],
      },
      { path: '*', element: <Navigate to="/" replace /> },
    ],
  },
];
