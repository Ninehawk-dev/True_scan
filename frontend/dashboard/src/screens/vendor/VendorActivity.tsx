import ActivityFeed, { VENDOR_ACTIONS } from '../../components/ActivityFeed';
import { PageHead } from '../../components/ui';
import { request } from '../../lib/api';
import type { BrandActivity as Feed } from '../../lib/types';

const KINDS: [string, string][] = [
  ['', 'All activity'],
  ['printjob.', 'Print jobs'],
  ['press.', 'Presses'],
  ['vendor.team.', 'Team changes'],
  ['engagement.', 'Brands'],
  ['auth.', 'Sign-ins'],
];

export default function VendorActivity() {
  return (
    <>
      <PageHead
        title="Activity"
        description="Who did what at your company: print jobs, presses and team changes, plus what brands and the platform did that affects you. Newest first."
      />
      <ActivityFeed kinds={KINDS} actions={VENDOR_ACTIONS} load={(query, signal) => request<Feed>('GET', '/api/vendor/activity', { query: { ...query }, signal })} />
    </>
  );
}
