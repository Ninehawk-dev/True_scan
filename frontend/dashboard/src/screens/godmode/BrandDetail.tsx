import { useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import ScanChart from '../../components/ScanChart';
import Tabs, { TabPanel } from '../../components/Tabs';
import { Chip, DetailHeader, Empty, ErrorNote, Loading } from '../../components/ui';
import { request } from '../../lib/api';
import { formatDate, formatNumber, formatPercent } from '../../lib/format';
import { useLoad } from '../../lib/hooks';
import type { BrandRecord } from '../../lib/types';
import ActivityLog from './ActivityLog';
import { useOrgActions } from './orgActions';
import { JobsTable, OrgStatusChip, plural, TeamPanel, useOpenBrand } from './parts';

type Tab = 'summary' | 'team' | 'vendors' | 'jobs' | 'activity';

export default function BrandDetail() {
  const { id } = useParams();
  const brandId = Number(id);
  const record = useLoad((signal) => request<BrandRecord>('GET', `/api/godmode/brands/${brandId}`, { signal }), [brandId]);
  const wanted = useSearchParams()[0].get('tab');
  const [tab, setTab] = useState<Tab>(['team', 'vendors', 'jobs', 'activity'].includes(wanted ?? '') ? (wanted as Tab) : 'summary');
  const openBrand = useOpenBrand();
  const data = record.data;
  const actions = useOrgActions({
    kind: 'brand',
    id: brandId,
    name: data?.brand.name ?? '',
    status: data?.brand.status ?? 'active',
    onChanged: record.reload,
  });

  if (record.error && !data) {
    return (
      <>
        <DetailHeader back="All brands" backTo="/godmode/brands" title="Brand" />
        {Number.isInteger(brandId) ? <ErrorNote message={record.error} onRetry={record.reload} /> : <ErrorNote message="Brand not found" />}
      </>
    );
  }
  if (!data) return <Loading />;

  const { brand, stats, team, vendors, jobs } = data;
  const suspended = brand.status === 'suspended';
  const activeAdmins = team.filter((a) => a.role === 'brand_admin' && a.status !== 'suspended').length;

  return (
    <>
      <DetailHeader
        back="All brands"
        backTo="/godmode/brands"
        title={brand.name}
        status={<OrgStatusChip status={brand.status} />}
        meta={`Created ${formatDate(brand.created_at)} · ${plural(team.length, 'person', 'people')} · ${plural(vendors.length, 'printing vendor')}`}
        actions={
          <>
            <button type="button" className="btn primary" onClick={() => void openBrand({ id: brand.id, name: brand.name })}>
              Open dashboard
            </button>
            {actions.buttons}
          </>
        }
      />
      {actions.panel}
      {suspended ? (
        <div className="notice warn" role="status" style={{ marginBottom: 14 }}>
          This brand is suspended. Its team can't sign in. Shoppers scanning its labels are not affected.
        </div>
      ) : null}
      <Tabs<Tab>
        label="Brand sections"
        value={tab}
        onChange={setTab}
        items={[
          { key: 'summary', label: 'Summary' },
          { key: 'team', label: 'Team', badge: team.length },
          { key: 'vendors', label: 'Printing vendors', badge: vendors.length },
          { key: 'jobs', label: 'Print jobs', badge: stats.jobs_open || undefined },
          { key: 'activity', label: 'Activity' },
        ]}
      />
      {tab === 'summary' ? (
        <TabPanel id="summary">
          <div className="kpis four" style={{ marginBottom: 0 }}>
            <div className="kpi">
              <span className="k">Labels made</span>
              <span className="v">{formatNumber(stats.labels)}</span>
              <span className="d">all time</span>
            </div>
            <div className="kpi">
              <span className="k">Shopper scans</span>
              <span className="v">{formatNumber(stats.scans_30d)}</span>
              <span className="d">last 30 days · {formatPercent(stats.genuine_30d, stats.scans_30d)} matched · {formatNumber(stats.qr_checks_30d ?? 0)} QR page checks</span>
            </div>
            <div className="kpi">
              <span className="k">Open reports</span>
              <span className="v">{formatNumber(stats.open_reports)}</span>
              <span className="d">from shoppers</span>
            </div>
            <div className="kpi">
              <span className="k">Print jobs in progress</span>
              <span className="v">{formatNumber(stats.jobs_open)}</span>
              <span className="d">not closed yet</span>
            </div>
          </div>
          {activeAdmins === 0 ? (
            <div className="notice warn" role="status">
              This brand has no active admin. <button type="button" className="link-btn" onClick={() => setTab('team')}>Add one</button> so someone can manage it.
            </div>
          ) : null}
          <section className="panel" aria-labelledby="brand-scans-title">
            <header>
              <h3 id="brand-scans-title">Scans per day</h3>
              <span className="muted">Last 30 days</span>
            </header>
            <ScanChart series={data.series} />
          </section>
        </TabPanel>
      ) : null}
      {tab === 'team' ? (
        <TabPanel id="team">
          <TeamPanel kind="brand" orgId={brand.id} orgName={brand.name} orgStatus={brand.status} team={team} reload={record.reload} />
        </TabPanel>
      ) : null}
      {tab === 'vendors' ? (
        <TabPanel id="vendors">
          <section className="panel scroll" aria-label="Printing vendors">
            {vendors.length === 0 ? (
              <Empty>This brand doesn't work with a printing vendor yet. Its admin can choose one, or you can.</Empty>
            ) : (
              <table>
                <thead>
                  <tr>
                    <th>Vendor</th>
                    <th>Working together</th>
                    <th>Since</th>
                    <th>Jobs for this brand</th>
                  </tr>
                </thead>
                <tbody>
                  {vendors.map((v) => (
                    <tr key={v.vendor_id}>
                      <td>
                        <Link to={`/godmode/vendors/${v.vendor_id}`}>{v.vendor_name ?? `Vendor ${v.vendor_id}`}</Link>
                      </td>
                      <td>
                        <Chip tone={v.status === 'active' ? 'ok' : 'neutral'}>{v.status === 'active' ? 'Active' : 'Ended'}</Chip>
                      </td>
                      <td>{formatDate(v.since)}</td>
                      <td className="num">{v.jobs}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            <div className="actions" style={{ marginTop: 10 }}>
              <button type="button" className="btn" onClick={() => void openBrand({ id: brand.id, name: brand.name }, '/brand/vendors')}>
                Choose a printing vendor
              </button>
            </div>
          </section>
        </TabPanel>
      ) : null}
      {tab === 'jobs' ? (
        <TabPanel id="jobs">
          <section className="panel" aria-label="Print jobs">
            <JobsTable jobs={jobs} showBrand={false} empty="No print jobs yet." />
            {jobs.length >= 20 ? <p className="small muted" style={{ marginTop: 8 }}>Showing the 20 newest. See all of them under Print jobs.</p> : null}
          </section>
        </TabPanel>
      ) : null}
      {tab === 'activity' ? (
        <TabPanel id="activity">
          <ActivityLog brandId={brand.id} />
        </TabPanel>
      ) : null}
    </>
  );
}
