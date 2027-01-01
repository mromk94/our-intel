'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { api } from '../../../../lib/api';

interface OrgDetail {
  id: string; publicRef: string; name: string; kind: string;
  verificationStatus: string;
  country: { name: string } | null;
  members: Array<{ role: string; user: { id: string; handle: string; profile?: { displayName?: string } } }>;
  subscription: { plan: string; status: string; monthlyQuota: number } | null;
}

interface Overview {
  total: number;
  byVerification: Record<string, number>;
  byCategory: Array<{ key: string; label: string; count: number }>;
  byArea: Array<{ name: string; count: number }>;
}

interface Incident {
  ref: string; title: string; status: string; linkedReports: number; updatedAt: string;
  geo: { country: string | null; adminArea: string | null };
}

interface Monitor { id: string; name: string; filter: Record<string, unknown> }
interface ApiKeyRow { id: string; name: string; prefix: string; scopes: string[]; ratePerMin: number; dailyQuota: number; revokedAt: string | null; lastUsedAt: string | null }
interface Usage { recent: Array<{ endpoint: string; statusCode: number; createdAt: string; key: { prefix: string } }>; byEndpoint: Array<{ endpoint: string; count: number }> }

const TABS = ['overview', 'incidents', 'monitors', 'reports', 'history', 'members', 'keys & usage'] as const;
type Tab = (typeof TABS)[number];

const VERIFY_STYLE: Record<string, string> = {
  VERIFIED: '#34d399', CORROBORATED: '#60a5fa', UNVERIFIED: '#9ca3af',
  DISPUTED: '#fbbf24', FALSE_OR_RETRACTED: '#f87171',
};

export default function OrgDashboardPage() {
  const { id } = useParams<{ id: string }>();
  const [org, setOrg] = useState<OrgDetail | null>(null);
  const [tab, setTab] = useState<Tab>('overview');
  const [error, setError] = useState<string | null>(null);

  const [overview, setOverview] = useState<Overview | null>(null);
  const [incidents, setIncidents] = useState<Incident[]>([]);
  const [monitors, setMonitors] = useState<Monitor[]>([]);
  const [reports, setReports] = useState<{ items: Array<Record<string, unknown>>; nextCursor: string | null } | null>(null);
  const [history, setHistory] = useState<Array<{ day: string; reports: number; verified: number }>>([]);
  const [keys, setKeys] = useState<ApiKeyRow[]>([]);
  const [usage, setUsage] = useState<Usage | null>(null);
  const [newKey, setNewKey] = useState<{ secret: string; prefix: string } | null>(null);
  const [monitorForm, setMonitorForm] = useState({ name: '', category: '', localityName: '' });
  const [memberForm, setMemberForm] = useState({ handle: '', role: 'ANALYST' });

  const load = useCallback(async () => {
    const res = await api.get<OrgDetail>(`/v1/pro/orgs/${id}`);
    if (res.ok && res.data) setOrg(res.data); else setError(res.error ?? 'Not found');
  }, [id]);
  useEffect(() => { void load(); }, [load]);

  const loadTab = useCallback(async (t: Tab) => {
    const base = `/v1/pro/orgs/${id}`;
    if (t === 'overview') {
      const r = await api.get<Overview>(`${base}/overview`);
      if (r.ok && r.data) setOverview(r.data);
    } else if (t === 'incidents') {
      const r = await api.get<Incident[]>(`${base}/incidents`);
      if (r.ok) setIncidents((r.data as Incident[]) ?? []);
    } else if (t === 'monitors') {
      const r = await api.get<Monitor[]>(`${base}/monitors`);
      if (r.ok) setMonitors((r.data as Monitor[]) ?? []);
    } else if (t === 'reports') {
      const r = await api.get<typeof reports>(`${base}/reports?limit=25`);
      if (r.ok && r.data) setReports(r.data);
    } else if (t === 'history') {
      const r = await api.get<typeof history>(`${base}/history?days=30`);
      if (r.ok) setHistory((r.data as typeof history) ?? []);
    } else if (t === 'keys & usage') {
      const [k, u] = await Promise.all([
        api.get<ApiKeyRow[]>(`${base}/api-keys`),
        api.get<Usage>(`${base}/usage`),
      ]);
      if (k.ok) setKeys((k.data as ApiKeyRow[]) ?? []);
      if (u.ok && u.data) setUsage(u.data);
    }
  }, [id]);
  useEffect(() => { void loadTab(tab); }, [tab, loadTab]);

  async function addMember(e: React.FormEvent) {
    e.preventDefault();
    await api.post(`/v1/pro/orgs/${id}/members`, memberForm);
    setMemberForm({ handle: '', role: 'ANALYST' });
    void load();
  }

  async function createMonitor(e: React.FormEvent) {
    e.preventDefault();
    const filter: Record<string, unknown> = {};
    if (monitorForm.category) filter.categoryKey = monitorForm.category;
    if (monitorForm.localityName.trim()) filter.keywords = monitorForm.localityName.trim();
    await api.post(`/v1/pro/orgs/${id}/monitors`, { name: monitorForm.name, filter });
    setMonitorForm({ name: '', category: '', localityName: '' });
    void loadTab('monitors');
  }

  async function createKey(e: React.FormEvent) {
    e.preventDefault();
    const res = await api.post<ApiKeyRow & { secret: string }>(`/v1/pro/orgs/${id}/api-keys`, {
      name: 'Dashboard key',
      scopes: ['intel:read', 'geo:read', 'incidents:read', 'stats:read', 'history:read'],
    });
    if (res.ok && res.data) { setNewKey({ secret: res.data.secret, prefix: res.data.prefix }); void loadTab('keys & usage'); }
  }

  async function revokeKey(keyId: string) {
    await api.del(`/v1/pro/orgs/${id}/api-keys/${keyId}`);
    void loadTab('keys & usage');
  }

  if (error) return <div className="pro-page"><p className="pro-dim">{error}</p></div>;
  if (!org) return <div className="pro-page"><p className="pro-dim">Loading…</p></div>;

  return (
    <div className="pro-page">
      <div className="live-head">
        <div>
          <h1>{org.name}</h1>
          <p className="pro-dim">
            {org.publicRef} · {org.kind} · {org.country?.name ?? 'global'} ·{' '}
            {org.verificationStatus === 'VERIFIED' ? 'verified' : org.verificationStatus.toLowerCase()} ·{' '}
            plan {org.subscription?.plan ?? 'FREE'}
          </p>
        </div>
        <button className="live-golive" style={{ background: '#2563eb', border: 0, cursor: 'pointer' }}
          onClick={async () => {
            const r = await api.get<string>(`/v1/pro/orgs/${id}/export?format=csv`);
            if (!r.ok || !r.data) return;
            const blob = new Blob([r.data], { type: 'text/csv' });
            const a = document.createElement('a');
            a.href = URL.createObjectURL(blob);
            a.download = `our-intel-export-${id}.csv`;
            a.click();
            URL.revokeObjectURL(a.href);
          }}>
          Export CSV
        </button>
      </div>

      <div className="live-tabs" style={{ margin: '16px 0' }}>
        {TABS.map((t) => (
          <button key={t} className={t === tab ? 'on' : ''} onClick={() => setTab(t)}>{t}</button>
        ))}
      </div>

      {tab === 'overview' && overview && (
        <div>
          <div className="pro-stat-row">
            <div className="pro-stat"><strong>{overview.total}</strong><span>reports</span></div>
            {Object.entries(overview.byVerification).map(([k, v]) => (
              <div key={k} className="pro-stat">
                <strong style={{ color: VERIFY_STYLE[k] }}>{v}</strong><span>{k.toLowerCase()}</span>
              </div>
            ))}
          </div>
          <h3>By category</h3>
          <div className="pro-bars">
            {overview.byCategory.slice(0, 8).map((c) => (
              <div key={c.key} className="pro-bar-row">
                <span>{c.label}</span>
                <div className="pro-bar"><i style={{ width: `${Math.min(100, (c.count / Math.max(1, overview.byCategory[0]?.count ?? 1)) * 100)}%` }} /></div>
                <span>{c.count}</span>
              </div>
            ))}
          </div>
          <h3>Top areas</h3>
          {overview.byArea.slice(0, 10).map((a) => (
            <p key={a.name} className="pro-dim">{a.name} — {a.count} report{a.count === 1 ? '' : 's'}</p>
          ))}
        </div>
      )}

      {tab === 'incidents' && (
        <div className="pro-grid">
          {incidents.map((i) => (
            <div key={i.ref} className="pro-card">
              <div className="pro-card-top"><strong>{i.title}</strong><span className="live-badge">{i.status}</span></div>
              <p className="pro-card-meta">{i.ref} · {[i.geo.adminArea, i.geo.country].filter(Boolean).join(', ')} · {i.linkedReports} linked report{i.linkedReports === 1 ? '' : 's'}</p>
            </div>
          ))}
          {!incidents.length && <p className="pro-dim">No active incidents.</p>}
        </div>
      )}

      {tab === 'monitors' && (
        <div>
          <form className="pro-form" onSubmit={createMonitor}>
            <label>Monitor name<input required value={monitorForm.name} onChange={(e) => setMonitorForm({ ...monitorForm, name: e.target.value })} /></label>
            <label>Category key<input placeholder="e.g. emergency" value={monitorForm.category} onChange={(e) => setMonitorForm({ ...monitorForm, category: e.target.value })} /></label>
            <label>Keyword / place<input value={monitorForm.localityName} onChange={(e) => setMonitorForm({ ...monitorForm, localityName: e.target.value })} /></label>
            <button className="primary" type="submit">Save monitor</button>
          </form>
          <div className="pro-grid" style={{ marginTop: 16 }}>
            {monitors.map((m) => (
              <div key={m.id} className="pro-card">
                <div className="pro-card-top"><strong>{m.name}</strong>
                  <button className="pro-mini" onClick={() => void api.del(`/v1/pro/orgs/${id}/monitors/${m.id}`).then(() => loadTab('monitors'))}>delete</button>
                </div>
                <p className="pro-card-meta">{JSON.stringify(m.filter)}</p>
              </div>
            ))}
          </div>
        </div>
      )}

      {tab === 'reports' && reports && (
        <div>
          {reports.items.map((r) => {
            const rr = r as { ref: string; title: string | null; verificationStatus: string; excerpt: string; geo: { locality: string | null; adminArea: string | null; country: { name: string } | null }; publishedAt: string };
            return (
              <div key={rr.ref} className="pro-card" style={{ marginBottom: 10 }}>
                <div className="pro-card-top">
                  <Link href={`/intel/${rr.ref}`} className="pro-ref"><span className="dot" style={{ background: VERIFY_STYLE[rr.verificationStatus] }} />{rr.ref}</Link>
                  <span className="pro-card-meta">{rr.publishedAt ? new Date(rr.publishedAt).toLocaleString() : ''}</span>
                </div>
                <strong>{rr.title ?? '(untitled)'}</strong>
                <p className="pro-card-meta">{[rr.geo.locality, rr.geo.adminArea, rr.geo.country?.name].filter(Boolean).join(', ')}</p>
                <p className="pro-card-meta">{rr.excerpt.slice(0, 160)}{rr.excerpt.length > 160 ? '…' : ''}</p>
              </div>
            );
          })}
          {!reports.items.length && <p className="pro-dim">No reports match.</p>}
        </div>
      )}

      {tab === 'history' && (
        <div>
          {history.map((d) => (
            <div key={d.day} className="pro-bar-row">
              <span>{d.day}</span>
              <div className="pro-bar"><i style={{ width: `${Math.min(100, (d.reports / Math.max(1, history[0]?.reports ?? 1)) * 100)}%` }} /></div>
              <span>{d.reports} ({d.verified} verified)</span>
            </div>
          ))}
          {!history.length && <p className="pro-dim">No history in this window.</p>}
        </div>
      )}

      {tab === 'members' && (
        <div>
          <form className="pro-form" onSubmit={addMember}>
            <label>Add member by handle<input required placeholder="@handle" value={memberForm.handle} onChange={(e) => setMemberForm({ ...memberForm, handle: e.target.value })} /></label>
            <label>Role
              <select value={memberForm.role} onChange={(e) => setMemberForm({ ...memberForm, role: e.target.value })}>
                <option>ANALYST</option><option>VIEWER</option><option>ADMIN</option>
              </select>
            </label>
            <button className="primary" type="submit">Add member</button>
          </form>
          {org.members.map((m) => (
            <div key={m.user.id} className="pro-bar-row" style={{ marginTop: 8 }}>
              <span>{m.user.profile?.displayName ?? `@${m.user.handle}`}</span>
              <span className="pro-card-meta">{m.role}</span>
            </div>
          ))}
        </div>
      )}

      {tab === 'keys & usage' && (
        <div>
          <form onSubmit={createKey} className="pro-form">
            <button className="primary" type="submit">Mint API key (all read scopes)</button>
          </form>
          {newKey && (
            <div className="pro-key-reveal">
              <strong>Copy this key now — it will never be shown again:</strong>
              <code>{newKey.secret}</code>
            </div>
          )}
          <h3 style={{ marginTop: 16 }}>Keys</h3>
          {keys.map((k) => (
            <div key={k.id} className="pro-bar-row">
              <span><code>{k.prefix}…</code> {k.name}</span>
              <span className="pro-card-meta">{k.scopes.join(', ')} · {k.ratePerMin}/min · {k.dailyQuota}/day</span>
              {k.revokedAt ? <span className="pro-card-meta">revoked</span>
                : <button className="pro-mini" onClick={() => void revokeKey(k.id)}>revoke</button>}
            </div>
          ))}
          <h3 style={{ marginTop: 16 }}>Usage</h3>
          {usage?.byEndpoint.map((e) => (
            <p key={e.endpoint} className="pro-dim">{e.endpoint} — {e.count} calls</p>
          ))}
          {usage?.recent.slice(0, 10).map((r, i) => (
            <p key={i} className="pro-card-meta">{r.key.prefix}… · {r.endpoint} · {r.statusCode} · {new Date(r.createdAt).toLocaleTimeString()}</p>
          ))}
        </div>
      )}
    </div>
  );
}
