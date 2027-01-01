import { useEffect, type ReactNode } from 'react';
import { Link, Navigate, Outlet, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import Shell, { BRAND_LINKS } from './components/Shell';
import StepUpPrompt from './components/StepUpPrompt';
import { Loading, NoAccess, RegMark, useToast } from './components/ui';
import UnsavedGuard from './components/UnsavedGuard';
import { errorText, request } from './lib/api';
import { brandOfThisPage, noteBrandOfThisPage } from './lib/pageBrand';
import { useSession } from './lib/session';
import type { Permission, Role } from './lib/types';
import Alerts from './screens/brand/Alerts';
import BrandActivity from './screens/brand/BrandActivity';
import BrandArtwork from './screens/brand/BrandArtwork';
import BrandJob from './screens/brand/BrandJob';
import Bulk from './screens/brand/Bulk';
import JobArtwork from './screens/brand/JobArtwork';
import NewRun from './screens/brand/NewRun';
import Offers from './screens/brand/Offers';
import Overview from './screens/brand/Overview';
import Products from './screens/brand/Products';
import Recalls from './screens/brand/Recalls';
import ShopperScreen from './screens/brand/ShopperScreen';
import Scans from './screens/brand/Scans';
import Team from './screens/brand/Team';
import Warranties from './screens/brand/Warranties';
import ChangePassword from './screens/ChangePassword';
import Activity from './screens/godmode/Activity';
import BrandDetail from './screens/godmode/BrandDetail';
import Brands from './screens/godmode/Brands';
import GodmodeHome from './screens/godmode/Home';
import PressApprovals from './screens/godmode/PressApprovals';
import People from './screens/godmode/People';
import PrintJobs from './screens/godmode/PrintJobs';
import Signals from './screens/godmode/Signals';
import System from './screens/godmode/System';
import Tools from './screens/godmode/Tools';
import VendorDetail from './screens/godmode/VendorDetail';
import Vendors from './screens/brand/Vendors';
import GodmodeVendors from './screens/godmode/Vendors';
import MfaSetup from './screens/MfaSetup';
import SignIn from './screens/SignIn';
import Presses from './screens/vendor/Presses';
import VendorActivity from './screens/vendor/VendorActivity';
import VendorHome from './screens/vendor/VendorHome';
import VendorJob from './screens/vendor/VendorJob';
import VendorJobs from './screens/vendor/VendorJobs';
import VendorTeam from './screens/vendor/VendorTeam';

function RequireAccount() {
  const { status, account, refresh } = useSession();
  const location = useLocation();
  if (status === 'loading') {
    return (
      <div className="center-page">
        <Loading label="Connecting to TrueScan… If the engine was asleep this can take up to a minute." />
      </div>
    );
  }
  if (status === 'unreachable') {
    return (
      <div className="center-page">
        <div className="signin panel" style={{ padding: 24 }}>
          <div className="mark">
            <RegMark />
            <h1>TrueScan</h1>
          </div>
          <h2>Can't reach TrueScan</h2>
          <p className="small muted">The engine didn't respond. Check your connection, then try again.</p>
          <button type="button" className="btn primary" onClick={() => void refresh()}>
            Try again
          </button>
        </div>
      </div>
    );
  }
  if (status === 'signed-out' || !account) {
    return <Navigate to="/sign-in" replace state={{ from: location.pathname + location.search }} />;
  }
  // One step at a time, in the order the engine enforces: a temporary password is replaced first,
  // and only then is the authenticator linked. (Checking both at once sent an account that had both
  // to and fro between the two pages, which showed as a blank screen.)
  if (account.must_change_password) {
    if (location.pathname !== '/change-password') return <Navigate to="/change-password" replace />;
  } else if (account.mfa_required && !account.mfa_enrolled && location.pathname !== '/mfa-setup') {
    // Admin roles must link an authenticator app before anything else works (the engine refuses
    // every other call until then), so send them straight to it.
    return <Navigate to="/mfa-setup" replace />;
  }
  return <Outlet />;
}

function RequireRole({ roles }: { roles: Role[] }) {
  const { account } = useSession();
  if (!account || !roles.includes(account.role)) return <Navigate to="/" replace />;
  return <Outlet />;
}

function RequireBrand() {
  const { account } = useSession();
  if (!account) return null;
  if (account.role === 'vendor_admin' || account.role === 'vendor_operator') return <Navigate to="/vendor/home" replace />;
  return account.role === 'godmode' ? <OpenBrand /> : <Outlet />;
}

/**
 * Godmode inside a brand. The address doesn't say which brand, so each page in the browser's history
 * remembers it: going back to a page of another brand opens that brand again, never the wrong one.
 */
function OpenBrand() {
  const { viewBrand, setViewBrand } = useSession();
  const location = useLocation();
  const navigate = useNavigate();
  const toast = useToast();
  const noted = brandOfThisPage();
  const other = noted && noted.id !== viewBrand?.id ? noted : null;
  useEffect(() => {
    if (!other) {
      if (viewBrand) noteBrandOfThisPage(viewBrand);
      return;
    }
    let left = false;
    request('POST', '/api/godmode/view-as', { body: { brand_id: other.id } })
      .then(() => {
        if (!left) setViewBrand(other);
      })
      .catch((err: unknown) => {
        if (left) return;
        toast(errorText(err));
        navigate('/godmode/brands', { replace: true });
      });
    return () => {
      left = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [location.key, other?.id, viewBrand?.id]);
  if (other) return <Loading label={`Opening ${other.name}…`} />;
  if (!viewBrand) return <Navigate to="/godmode/brands" replace state={{ note: 'Open a brand first. That page belongs to one brand.' }} />;
  return <Outlet key={viewBrand.id} />;
}

function Need({ permission, adminOnly, what, children }: { permission?: Permission; adminOnly?: boolean; what: string; children: ReactNode }) {
  const { can, isBrandAdmin } = useSession();
  const allowed = adminOnly ? isBrandAdmin : permission ? can(permission) : true;
  return allowed ? <>{children}</> : <NoAccess what={what} adminOnly={adminOnly} />;
}

function Home() {
  const { account, viewBrand, can, isBrandAdmin } = useSession();
  if (!account) return null;
  if (account.role === 'godmode') return <Navigate to={viewBrand ? '/brand/overview' : '/godmode'} replace />;
  if (account.role === 'vendor_admin' || account.role === 'vendor_operator') return <Navigate to="/vendor/home" replace />;
  const first = BRAND_LINKS.find((link) => (link.adminOnly ? isBrandAdmin : link.permission ? can(link.permission) : true));
  return first ? <Navigate to={first.to} replace /> : <NoAccess what="any part of the dashboard yet" />;
}

function NotFound() {
  return (
    <div className="panel">
      <h3>This page doesn't exist</h3>
      <p className="small muted" style={{ margin: '6px 0 12px' }}>
        The link may be old, or it points to something your account can't open.
      </p>
      <Link className="btn" to="/">
        Go to your dashboard
      </Link>
    </div>
  );
}

export default function App() {
  return (
    <>
    <StepUpPrompt />
    <UnsavedGuard />
    <Routes>
      <Route path="/sign-in" element={<SignIn />} />
      <Route element={<RequireAccount />}>
        <Route path="/change-password" element={<ChangePassword />} />
        <Route path="/mfa-setup" element={<MfaSetup />} />
        <Route element={<Shell />}>
          <Route index element={<Home />} />
          <Route path="godmode" element={<RequireRole roles={['godmode']} />}>
            <Route index element={<GodmodeHome />} />
            <Route path="brands" element={<Brands />} />
            <Route path="brands/:id" element={<BrandDetail />} />
            <Route path="vendors" element={<GodmodeVendors />} />
            <Route path="vendors/:id" element={<VendorDetail />} />
            <Route path="print-jobs" element={<PrintJobs />} />
            <Route path="signals" element={<Signals />} />
            <Route path="presses" element={<PressApprovals />} />
            <Route path="activity" element={<Activity />} />
            <Route path="people" element={<People />} />
            <Route path="system" element={<System />} />
            <Route path="tools" element={<Tools />} />
          </Route>
          <Route path="brand" element={<RequireBrand />}>
            <Route index element={<Navigate to="/" replace />} />
            <Route path="overview" element={<Need permission="scans" what="scans"><Overview /></Need>} />
            <Route path="scans" element={<Need permission="scans" what="scans"><Scans /></Need>} />
            <Route path="alerts" element={<Need permission="scans" what="alerts and reports"><Alerts /></Need>} />
            <Route path="products" element={<Need permission="labels" what="labels"><Products /></Need>} />
            <Route path="recalls" element={<Need permission="labels" what="recalls"><Recalls /></Need>} />
            <Route path="bulk" element={<Need permission="labels" what="print jobs"><Bulk /></Need>} />
            <Route path="bulk/new" element={<Need permission="labels" what="print jobs"><NewRun /></Need>} />
            <Route path="bulk/artwork/:id" element={<Need permission="labels" what="artwork"><BrandArtwork /></Need>} />
            <Route path="bulk/jobs/:id" element={<Need permission="labels" what="print jobs"><BrandJob /></Need>} />
            <Route path="bulk/jobs/:id/artwork" element={<Need permission="labels" what="artwork"><JobArtwork /></Need>} />
            <Route path="warranties" element={<Need permission="warranties" what="warranties"><Warranties /></Need>} />
            <Route path="offers" element={<Need permission="offers" what="offers and ads"><Offers /></Need>} />
            <Route path="shopper-screen" element={<Need permission="offers" what="the shopper screen"><ShopperScreen /></Need>} />
            <Route path="team" element={<Need adminOnly what="the team page"><Team /></Need>} />
            <Route path="vendors" element={<Need adminOnly what="the printing vendors page"><Vendors /></Need>} />
            <Route path="activity" element={<Need adminOnly what="the activity log"><BrandActivity /></Need>} />
          </Route>
          <Route path="vendor" element={<RequireRole roles={['vendor_admin', 'vendor_operator']} />}>
            <Route index element={<Navigate to="/vendor/home" replace />} />
            <Route path="home" element={<VendorHome />} />
            <Route path="jobs" element={<VendorJobs />} />
            <Route path="jobs/:id" element={<VendorJob />} />
            <Route path="presses" element={<Presses />} />
            <Route path="team" element={<RequireRole roles={['vendor_admin']} />}>
              <Route index element={<VendorTeam />} />
            </Route>
            <Route path="activity" element={<RequireRole roles={['vendor_admin']} />}>
              <Route index element={<VendorActivity />} />
            </Route>
          </Route>
          <Route path="*" element={<NotFound />} />
        </Route>
      </Route>
    </Routes>
    </>
  );
}
