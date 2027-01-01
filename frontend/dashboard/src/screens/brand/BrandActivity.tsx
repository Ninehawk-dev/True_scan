import ActivityFeed from '../../components/ActivityFeed';
import { PageHead } from '../../components/ui';
import { useBrandApi } from '../../lib/hooks';
import type { BrandActivity as Feed } from '../../lib/types';

const KINDS: [string, string][] = [
  ['', 'All activity'],
  ['team.', 'Team changes'],
  ['engagement.,vendor.create', 'Printing vendors'],
  ['printjob.,artwork.', 'Print jobs'],
  ['label.,alert.,report.', 'Labels & alerts'],
  ['recall.,offer.,shopper_screen.', 'Recalls & offers'],
  ['auth.', 'Sign-ins'],
];

export default function BrandActivity() {
  const api = useBrandApi();
  return (
    <>
      <PageHead title="Activity" description="Who did what in your brand: team, vendors, print jobs, labels, recalls, offers and sign-ins. Newest first." />
      <ActivityFeed
        scope={api}
        kinds={KINDS}
        reader="brand"
        load={(query, signal) => api.get<Feed>('/api/brand/activity', { ...query }, signal)}
      />
    </>
  );
}
