import { useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import Tabs, { TabPanel } from '../../components/Tabs';
import { Chip, DetailHeader, Empty, ErrorNote, Loading } from '../../components/ui';
import { request } from '../../lib/api';
import { formatDate, formatNumber } from '../../lib/format';
import { useLoad } from '../../lib/hooks';
import type { VendorRecord } from '../../lib/types';
import ActivityLog from './ActivityLog';
import { useOrgActions } from './orgActions';
import { JobsTable, OrgStatusChip, plural, TeamPanel } from './parts';
import { PressQueue } from './Vendors';

type Tab = 'summary' | 'team' | 'presses' | 'brands' | 'jobs' | 'activity';

export default function VendorDetail() {
  const { id } = useParams();
  const vendorId = Number(id);
  const record = useLoad((signal) => request<VendorRecord>('GET', `/api/godmode/vendors/${vendorId}`, { signal }), [vendorId]);
  const wanted = useSearchParams()[0].get('tab');
  const [tab, setTab] = useState<Tab>(['team', 'presses', 'brands', 'jobs', 'activity'].includes(wanted ?? '') ? (wanted as Tab) : 'summary');
  const data = record.data;
  const actions = useOrgActions({
    kind: 'vendor',
    id: vendorId,
    name: data?.vendor.name ?? '',
    status: data?.vendor.status ?? 'active',
    onChanged: record.reload,
  });

  if (record.error && !data) {
    return (
      <>
        <DetailHeader back="Printing vendors" backTo="/godmode/vendors" title="Printing vendor" />
        {Number.isInteger(vendorId) ? <ErrorNote message={record.error} onRetry={record.reload} /> : <ErrorNote message="Vendor not found" />}
      </>
    );
  }
  if (!data) return <Loading />;

  const { vendor, stats, team, brands, jobs } = data;
  const activeAdmins = team.filter((a) => a.role === 'vendor_admin' && a.status !== 'suspended').length;

  return (
    <>
      <DetailHeader
        back="Printing vendors"
        backTo="/godmode/vendors"
        title={vendor.name}
        status={<OrgStatusChip status={vendor.status} />}
        meta={`Added ${formatDate(vendor.created_at)}${vendor.added_by_brand_name ? ` by ${vendor.added_by_brand_name}` : ''} · ${plural(team.length, 'person', 'people')} · ${plural(stats.presses, 'press', 'presses')}`}
        actions={actions.buttons}
      />
      {actions.panel}
      {vendor.status === 'suspended' ? (
        <div className="notice warn" role="status" style={{ marginBottom: 14 }}>
          This vendor is suspended. Its team can't sign in and brands can't offer it new jobs.
        </div>
      ) : null}
      <Tabs<Tab>
        label="Vendor sections"
        value={tab}
        onChange={setTab}
        items={[
          { key: 'summary', label: 'Summary' },
          { key: 'team', label: 'Team', badge: team.length },
          { key: 'presses', label: 'Presses', badge: stats.presses_pending || undefined },
          { key: 'brands', label: 'Brands', badge: brands.length },
          { key: 'jobs', label: 'Print jobs', badge: stats.jobs_open || undefined },
          { key: 'activity', label: 'Activity' },
        ]}
      />
      {tab === 'summary' ? (
        <TabPanel id="summary">
          <div className="kpis four" style={{ marginBottom: 0 }}>
            <div className="kpi">
              <span className="k">Brands</span>
              <span className="v">{formatNumber(stats.brands)}</span>
              <span className="d">working with it</span>
            </div>
            <div className="kpi">
              <span className="k">Presses</span>
              <span className="v">{formatNumber(stats.presses)}</span>
              <span className="d">{stats.presses_pending ? `${stats.presses_pending} waiting for approval` : 'none waiting'}</span>
            </div>
            <div className="kpi">
              <span className="k">Print jobs</span>
              <span className="v">{formatNumber(stats.jobs)}</span>
              <span className="d">all time</span>
            </div>
            <div className="kpi">
              <span className="k">In progress</span>
              <span className="v">{formatNumber(stats.jobs_open)}</span>
              <span className="d">not closed yet</span>
            </div>
          </div>
          {activeAdmins === 0 ? (
            <div className="notice warn" role="status">
              This vendor has no active admin. <button type="button" className="link-btn" onClick={() => setTab('team')}>Add one</button> so someone can manage it.
            </div>
          ) : null}
          {stats.presses_pending > 0 ? (
            <div className="notice warn" role="status">
              {plural(stats.presses_pending, 'press', 'presses')} waiting for your approval. A vendor can't accept jobs until a press is approved.{' '}
              <button type="button" className="link-btn" onClick={() => setTab('presses')}>
                Review
              </button>
            </div>
          ) : null}
        </TabPanel>
      ) : null}
      {tab === 'team' ? (
        <TabPanel id="team">
          <TeamPanel kind="vendor" orgId={vendor.id} orgName={vendor.name} orgStatus={vendor.status} team={team} reload={record.reload} />
        </TabPanel>
      ) : null}
      {tab === 'presses' ? (
        <TabPanel id="presses">
          <PressQueue vendorId={vendor.id} onDecided={record.reload} />
        </TabPanel>
      ) : null}
      {tab === 'brands' ? (
        <TabPanel id="brands">
          <section className="panel scroll" aria-label="Brands">
            {brands.length === 0 ? (
              <Empty>
                No brand works with this vendor yet. <Link to="/godmode/brands">Open a brand</Link> to connect it, under its Printing vendors.
              </Empty>
            ) : (
              <table>
                <thead>
                  <tr>
                    <th>Brand</th>
                    <th>Working together</th>
                    <th>Since</th>
                  </tr>
                </thead>
                <tbody>
                  {brands.map((b) => (
                    <tr key={b.brand_id}>
                      <td>
                        <Link to={`/godmode/brands/${b.brand_id}`}>{b.brand_name ?? `Brand ${b.brand_id}`}</Link>
                      </td>
                      <td>
                        <Chip tone={b.status === 'active' ? 'ok' : 'neutral'}>{b.status === 'active' ? 'Active' : 'Ended'}</Chip>
                      </td>
                      <td>{formatDate(b.since)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>
        </TabPanel>
      ) : null}
      {tab === 'jobs' ? (
        <TabPanel id="jobs">
          <section className="panel" aria-label="Print jobs">
            <JobsTable jobs={jobs} showVendor={false} empty="No print jobs have been offered to this vendor yet." />
            {jobs.length >= 20 ? <p className="small muted" style={{ marginTop: 8 }}>Showing the 20 newest. See all of them under Print jobs.</p> : null}
          </section>
        </TabPanel>
      ) : null}
      {tab === 'activity' ? (
        <TabPanel id="activity">
          <ActivityLog vendorId={vendor.id} />
        </TabPanel>
      ) : null}
    </>
  );
}
