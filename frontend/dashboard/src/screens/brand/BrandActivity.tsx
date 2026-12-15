import ActivityFeed, { BRAND_ACTIONS } from '../../components/ActivityFeed';
import { PageHead } from '../../components/ui';
import { useBrandApi } from '../../lib/hooks';
import type { BrandActivity as Feed } from '../../lib/types';

const KINDS: [string, string][] = [
  ['', 'All activity'],
  ['team.', 'Team changes'],
  ['engagement.', 'Printing vendors'],
  ['printjob.', 'Print jobs'],
  ['auth.', 'Sign-ins'],
];

export default function BrandActivity() {
  const api = useBrandApi();
  return (
    <>
      <PageHead title="Activity" description="Who did what in your brand: team changes, vendors, print jobs and sign-ins. Newest first." />
      <ActivityFeed
        scope={api}
        kinds={KINDS}
        actions={BRAND_ACTIONS}
        load={(query, signal) => api.get<Feed>('/api/brand/activity', { ...query }, signal)}
      />
    </>
  );
}
