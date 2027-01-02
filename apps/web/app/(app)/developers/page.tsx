'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { Button, EmptyState, useToast } from '@our-intel/ui';
import { api, getToken } from '../../../lib/api';

/* ---- types ---- */

interface DevProfile {
  id: string; orgName: string; website?: string | null; supportEmail?: string | null;
  status: string; verifiedAt?: string | null;
  verifiedBy?: { id: string; handle: string } | null;
}
interface Application {
  id: string; name: string; description?: string | null; website?: string | null;
  logoUrl?: string | null; category: string; requestedScopes: string[];
  redirectUris: string[]; environment: 'DEVELOPMENT' | 'PRODUCTION';
  status: string; rateLimitPerMin?: number | null;
  agents?: { id: string; clientId: string; name: string; status: string; redirectUris: string[] }[];
  _count?: { agents: number };
}
interface Agent {
  id: string; clientId: string; name: string; description?: string | null;
  provider: string; status: string; applicationId?: string | null;
  redirectUris: string[]; clientSecretHash?: string | null;
  _count?: { connections: number };
}
interface Analytics {
  windowDays: number;
  totals: { requests: number; successful: number; failed: number };
  perDay: { day: string; ok: number; fail: number }[];
  topEndpoints: { endpoint: string; ok: number; fail: number }[];
  agents: {
    id: string; name: string; clientId: string; status: string;
    requests: { ok: number; fail: number };
    connections: { active: number; total: number };
    rateLimitUsedThisMinute: number;
  }[];
}

const CATEGORIES = [
  'assistant', 'automation', 'productivity', 'travel', 'safety',
  'research', 'integration', 'other',
];
const SCOPE_CHOICES = [
  'intel:search', 'intel:read', 'map:read', 'locations:read', 'locations:precise',
  'routes:analyze', 'routes:read', 'routes:monitor', 'tasks:manage',
  'routines:manage', 'webhooks:read', 'webhooks:manage',
  'reports:create', 'verification:corroborate', 'confirmations:prepare',
];

const ENV_TONE: Record<string, string> = {
  DEVELOPMENT: 'var(--oi-warn, #d9a441)', PRODUCTION: 'var(--oi-success, #3fb96c)',
};
const STATUS_TONE: Record<string, string> = {
  ACTIVE: 'var(--oi-success, #3fb96c)', SUSPENDED: 'var(--oi-warn, #d9a441)',
  REVOKED: 'var(--oi-text-tertiary)',
};
const badge = (tone?: string) => ({
  color: tone ?? 'inherit', borderColor: 'currentColor',
});
const fdate = (s?: string | null) => (s ? new Date(s).toLocaleDateString() : '—');

export default function DevelopersPage() {
  const { toast } = useToast();
  const [loading, setLoading] = useState(true);
  const [profile, setProfile] = useState<DevProfile | null>(null);
  const [apps, setApps] = useState<Application[]>([]);
  const [agents, setAgents] = useState<Agent[]>([]);
  const [analytics, setAnalytics] = useState<Analytics | null>(null);
  const [days, setDays] = useState('30');

  // forms
  const [orgName, setOrgName] = useState('');
  const [orgWebsite, setOrgWebsite] = useState('');
  const [orgEmail, setOrgEmail] = useState('');
  const [editingProfile, setEditingProfile] = useState(false);
  const [appForm, setAppForm] = useState(false);
  const [appName, setAppName] = useState('');
  const [appDesc, setAppDesc] = useState('');
  const [appWebsite, setAppWebsite] = useState('');
  const [appCategory, setAppCategory] = useState('assistant');
  const [appScopes, setAppScopes] = useState<Set<string>>(new Set(['intel:search']));
  const [appUris, setAppUris] = useState('');
  const [appEdit, setAppEdit] = useState<Application | null>(null);
  const [agentName, setAgentName] = useState('');
  const [agentApp, setAgentApp] = useState('');
  const [secret, setSecret] = useState<{ agentId: string; value: string } | null>(null);
  const [uriAgent, setUriAgent] = useState<string | null>(null);
  const [uriText, setUriText] = useState('');

  const load = useCallback(async () => {
    if (!getToken()) { setLoading(false); return; }
    const safe = async <T,>(p: Promise<{ ok: boolean; data?: T }>, set: (d: T) => void) => {
      const r = await p.catch(() => ({ ok: false as const }));
      if (r.ok && (r as { data?: T }).data !== undefined) set((r as { data: T }).data);
    };
    await Promise.all([
      safe(api.get<DevProfile | null>('/v1/connect/developer/profile'), (d) => {
        setProfile(d);
        if (d) { setOrgName(d.orgName); setOrgWebsite(d.website ?? ''); setOrgEmail(d.supportEmail ?? ''); }
      }),
      safe(api.get<Application[]>('/v1/connect/developer/applications'), setApps),
      safe(api.get<Agent[]>('/v1/connect/agents/mine'), setAgents),
      safe(api.get<Analytics>(`/v1/connect/developer/analytics?days=${days}`), setAnalytics),
    ]);
    setLoading(false);
  }, [days]);
  useEffect(() => { void load(); }, [load]);

  const registerDev = async () => {
    const r = await api.post('/v1/connect/developer/profile', {
      orgName, website: orgWebsite || undefined, supportEmail: orgEmail || undefined,
    });
    if (r.ok) { toast('Developer profile registered'); setEditingProfile(false); void load(); }
    else toast(r.error ?? 'Registration failed');
  };

  const createApp = async () => {
    const r = await api.post('/v1/connect/developer/applications', {
      name: appName, description: appDesc || undefined,
      website: appWebsite || undefined, category: appCategory,
      requestedScopes: [...appScopes],
      redirectUris: appUris.split('\n').map((u) => u.trim()).filter(Boolean),
    });
    if (r.ok) {
      toast('Application registered'); setAppForm(false);
      setAppName(''); setAppDesc(''); setAppWebsite(''); setAppUris('');
      void load();
    } else toast(r.error ?? 'Create failed');
  };

  const updateApp = async () => {
    if (!appEdit) return;
    const r = await api.patch(`/v1/connect/developer/applications/${appEdit.id}`, {
      description: appDesc || undefined, website: appWebsite || undefined,
      category: appCategory, requestedScopes: [...appScopes],
      redirectUris: appUris.split('\n').map((u) => u.trim()).filter(Boolean),
    });
    if (r.ok) { toast('Application updated'); setAppEdit(null); void load(); }
    else toast(r.error ?? 'Update failed');
  };

  const setEnv = async (id: string, environment: 'DEVELOPMENT' | 'PRODUCTION') => {
    const r = await api.post(`/v1/connect/developer/applications/${id}/environment`, { environment });
    if (r.ok) { toast(environment === 'PRODUCTION' ? 'Application is live' : 'Back to development'); void load(); }
    else toast(r.error ?? 'Environment change failed');
  };

  const setAppStatus = async (id: string, status: 'ACTIVE' | 'SUSPENDED') => {
    const r = await api.post(`/v1/connect/developer/applications/${id}/status`, {
      status, reason: status === 'SUSPENDED' ? 'Suspended by developer' : 'Reactivated by developer',
    });
    if (r.ok) { toast(status === 'SUSPENDED' ? 'Application suspended — its agents stopped' : 'Application reactivated'); void load(); }
    else toast(r.error ?? 'Status change failed');
  };

  const registerAgent = async () => {
    const r = await api.post('/v1/connect/agents', { name: agentName });
    if (!r.ok) { toast(r.error ?? 'Agent registration failed'); return; }
    const agent = (r as { data?: Agent }).data;
    if (agent && agentApp) {
      await api.post(`/v1/connect/developer/applications/${agentApp}/agents/${agent.id}`);
    }
    toast('Agent registered — mint a secret to start calling');
    setAgentName(''); void load();
  };

  const attach = async (appId: string, agentId: string) => {
    const r = await api.post(`/v1/connect/developer/applications/${appId}/agents/${agentId}`);
    if (r.ok) { toast('Agent attached'); void load(); }
    else toast(r.error ?? 'Attach failed');
  };

  const detach = async (appId: string, agentId: string) => {
    const r = await api.del(`/v1/connect/developer/applications/${appId}/agents/${agentId}`);
    if (r.ok) { toast('Agent detached — it keeps its own credentials'); void load(); }
    else toast(r.error ?? 'Detach failed');
  };

  const mintSecret = async (agentId: string) => {
    const r = await api.post(`/v1/connect/agents/${agentId}/secret`);
    if (r.ok) setSecret({ agentId, value: (r as { data?: { clientSecret: string } }).data!.clientSecret });
    else toast(r.error ?? 'Mint failed');
  };

  const revokeSecret = async (agentId: string) => {
    const r = await api.del(`/v1/connect/agents/${agentId}/secret`);
    if (r.ok) { toast('Client secret revoked — confidential auth disabled'); setSecret(null); void load(); }
    else toast(r.error ?? 'Revoke failed');
  };

  const saveUris = async (agentId: string) => {
    const r = await api.put(`/v1/connect/agents/${agentId}/redirect-uris`, {
      uris: uriText.split('\n').map((u) => u.trim()).filter(Boolean),
    });
    if (r.ok) { toast('Redirect URIs updated'); setUriAgent(null); void load(); }
    else toast(r.error ?? 'Update failed');
  };

  const suspendAgent = async (id: string, status: 'ACTIVE' | 'SUSPENDED' | 'REVOKED') => {
    const r = await api.post(`/v1/connect/agents/${id}/status`, { status });
    if (r.ok) { toast(`Agent ${status.toLowerCase()}`); void load(); }
    else toast(r.error ?? 'Status change failed');
  };

  const maxDay = Math.max(1, ...(analytics?.perDay.map((d) => d.ok + d.fail) ?? [1]));

  return (
    <div className="oi-page">
      <header className="oi-page__head">
        <p className="oi-overline">BUILD WITH OUR INTEL</p>
        <h1>Developer portal</h1>
        <p className="oi-text-secondary">
          Register your organization, create applications and agents, mint
          credentials, and watch real usage — everything your integration needs
          to build on OUR INTEL CONNECT.{' '}
          <Link href="/developers/docs"><b>Read the docs →</b></Link>
        </p>
      </header>

      {/* Developer profile */}
      <section className="oi-card oi-conn__section">
        <div className="oi-conn__head"><h2>Developer profile</h2></div>
        {!profile && !loading ? (
          <div>
            <p className="oi-text-secondary">
              Register your organization to create applications and attach agents.
            </p>
            <div style={{ display: 'grid', gap: 8, margin: '8px 0' }}>
              <input className="oi-input" placeholder="Organization name" value={orgName}
                onChange={(e) => setOrgName(e.target.value)} />
              <input className="oi-input" placeholder="Website (optional)" value={orgWebsite}
                onChange={(e) => setOrgWebsite(e.target.value)} />
              <input className="oi-input" placeholder="Support email (optional)" value={orgEmail}
                onChange={(e) => setOrgEmail(e.target.value)} />
              <Button onClick={registerDev} disabled={!orgName.trim()}>Register as a developer</Button>
            </div>
          </div>
        ) : profile ? (
          <div>
            <div className="oi-conn__row" style={{ flexWrap: 'wrap' }}>
              <strong>{profile.orgName}</strong>
              <span className="oi-badge" style={badge(STATUS_TONE[profile.status])}>{profile.status}</span>
              {profile.verifiedAt ? (
                <span className="oi-badge" style={badge('var(--oi-success, #3fb96c)')}>verified · {fdate(profile.verifiedAt)}</span>
              ) : (
                <span className="oi-badge" style={badge()}>unverified — required for production</span>
              )}
            </div>
            <p className="oi-caption oi-text-secondary">
              {profile.website ?? 'no website'} {profile.supportEmail ? `· ${profile.supportEmail}` : ''}
            </p>
            {editingProfile ? (
              <div style={{ display: 'grid', gap: 8, margin: '8px 0' }}>
                <input className="oi-input" value={orgName} onChange={(e) => setOrgName(e.target.value)} />
                <input className="oi-input" placeholder="Website" value={orgWebsite}
                  onChange={(e) => setOrgWebsite(e.target.value)} />
                <input className="oi-input" placeholder="Support email" value={orgEmail}
                  onChange={(e) => setOrgEmail(e.target.value)} />
                <div className="oi-conn__row">
                  <Button onClick={registerDev}>Save</Button>
                  <Button variant="ghost" onClick={() => setEditingProfile(false)}>Cancel</Button>
                </div>
              </div>
            ) : (
              <Button variant="ghost" onClick={() => setEditingProfile(true)}>Edit profile</Button>
            )}
          </div>
        ) : null}
      </section>

      {/* Applications */}
      <section className="oi-card oi-conn__section">
        <div className="oi-conn__head">
          <h2>Applications</h2>
          {profile ? <Button onClick={() => setAppForm((v) => !v)}>New application</Button> : null}
        </div>
        <p className="oi-caption oi-text-secondary" style={{ marginTop: 0 }}>
          An application is your product — it declares the scope ceiling its agents
          may request, the redirect-URI ceiling, and its environment. Promoting to
          production requires a verified developer profile.
        </p>
        {(appForm || appEdit) ? (
          <div style={{ display: 'grid', gap: 8, margin: '8px 0' }}>
            <input className="oi-input" placeholder="Application name" value={appName}
              disabled={!!appEdit} onChange={(e) => setAppName(e.target.value)} />
            <input className="oi-input" placeholder="Description" value={appDesc}
              onChange={(e) => setAppDesc(e.target.value)} />
            <input className="oi-input" placeholder="Website" value={appWebsite}
              onChange={(e) => setAppWebsite(e.target.value)} />
            <select className="oi-input" value={appCategory} onChange={(e) => setAppCategory(e.target.value)}>
              {CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
            <div>
              <p className="oi-caption">Requested scopes</p>
              <div className="oi-conn__row" style={{ flexWrap: 'wrap', gap: 6 }}>
                {SCOPE_CHOICES.map((s) => (
                  <button key={s} type="button"
                    className="oi-chip"
                    style={appScopes.has(s) ? { color: 'var(--oi-accent, #6ea8fe)', borderColor: 'currentColor' } : undefined}
                    onClick={() => setAppScopes((prev) => {
                      const n = new Set(prev);
                      n.has(s) ? n.delete(s) : n.add(s);
                      return n;
                    })}>
                    {s}
                  </button>
                ))}
              </div>
            </div>
            <textarea className="oi-input" rows={3} value={appUris}
              placeholder={'Redirect URIs, one per line (https://… or http://localhost:…)'}
              onChange={(e) => setAppUris(e.target.value)} />
            <div className="oi-conn__row">
              <Button onClick={appEdit ? updateApp : createApp}
                disabled={!appEdit && !appName.trim()}>
                {appEdit ? 'Save changes' : 'Register application'}
              </Button>
              <Button variant="ghost" onClick={() => { setAppForm(false); setAppEdit(null); }}>Cancel</Button>
            </div>
          </div>
        ) : null}
        {apps.length === 0 && !loading ? (
          <EmptyState title="No applications yet" body="Register one to group your agents and declare their scope ceiling." />
        ) : (
          apps.map((a) => (
            <div key={a.id} className="oi-conn__approval" style={{ flexDirection: 'column', alignItems: 'stretch' }}>
              <div className="oi-conn__row" style={{ flexWrap: 'wrap' }}>
                <strong>{a.name}</strong>
                <span className="oi-badge" style={badge(ENV_TONE[a.environment])}>{a.environment}</span>
                <span className="oi-badge" style={badge(STATUS_TONE[a.status])}>{a.status}</span>
                <span className="oi-caption oi-text-secondary">{a.category}</span>
              </div>
              {a.description ? <p className="oi-caption oi-text-secondary">{a.description}</p> : null}
              <p className="oi-caption oi-text-secondary">
                {a.requestedScopes.length} scope{a.requestedScopes.length === 1 ? '' : 's'} declared
                {a.redirectUris.length > 0 ? ` · ${a.redirectUris.length} redirect URI${a.redirectUris.length === 1 ? '' : 's'}` : ' · redirect URIs unconstrained'}
                {a.rateLimitPerMin ? ` · ${a.rateLimitPerMin}/min` : ''}
                {a.website ? ` · ${a.website}` : ''}
              </p>
              <div className="oi-conn__row" style={{ flexWrap: 'wrap' }}>
                {a.environment === 'DEVELOPMENT' ? (
                  <Button variant="ghost" onClick={() => void setEnv(a.id, 'PRODUCTION')}
                    disabled={!profile?.verifiedAt}>
                    {profile?.verifiedAt ? 'Promote to production' : 'Production (needs verification)'}
                  </Button>
                ) : (
                  <Button variant="ghost" onClick={() => void setEnv(a.id, 'DEVELOPMENT')}>Back to development</Button>
                )}
                <Button variant="ghost" onClick={() => {
                  setAppEdit(a); setAppName(a.name); setAppDesc(a.description ?? '');
                  setAppWebsite(a.website ?? ''); setAppCategory(a.category);
                  setAppScopes(new Set(a.requestedScopes)); setAppUris(a.redirectUris.join('\n'));
                }}>Edit</Button>
                {a.status === 'ACTIVE' ? (
                  <Button variant="ghost" onClick={() => void setAppStatus(a.id, 'SUSPENDED')}>Suspend</Button>
                ) : (
                  <Button variant="ghost" onClick={() => void setAppStatus(a.id, 'ACTIVE')}>Reactivate</Button>
                )}
              </div>
              {/* attached agents */}
              {agents.filter((g) => g.applicationId === a.id).map((g) => (
                <div key={g.id} className="oi-conn__row" style={{ paddingLeft: 12 }}>
                  <span>↳ {g.name}</span>
                  <span className="oi-caption oi-text-secondary">{g.clientId}</span>
                  <span className="oi-badge" style={badge(STATUS_TONE[g.status])}>{g.status}</span>
                  <Button variant="ghost" onClick={() => void detach(a.id, g.id)}>Detach</Button>
                </div>
              ))}
            </div>
          ))
        )}
      </section>

      {/* Agents + credentials */}
      <section className="oi-card oi-conn__section">
        <div className="oi-conn__head"><h2>Agents &amp; credentials</h2></div>
        <p className="oi-caption oi-text-secondary" style={{ marginTop: 0 }}>
          An agent is the OAuth client your users connect to — it carries the
          client id, optional client secret and redirect allowlist. Attach it to
          an application to inherit the app's scope and URI ceilings.
        </p>
        <div style={{ display: 'grid', gap: 8, margin: '8px 0' }}>
          <div className="oi-conn__row">
            <input className="oi-input" placeholder="New agent name" value={agentName}
              onChange={(e) => setAgentName(e.target.value)} style={{ flex: 1 }} />
            <select className="oi-input" value={agentApp} onChange={(e) => setAgentApp(e.target.value)}>
              <option value="">standalone</option>
              {apps.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
            </select>
            <Button onClick={registerAgent} disabled={!agentName.trim()}>Register agent</Button>
          </div>
        </div>
        {agents.length === 0 && !loading ? (
          <EmptyState title="No agents registered" body="Agents are the OAuth clients users authorize — register one to get a client id." />
        ) : (
          agents.map((g) => (
            <div key={g.id} className="oi-conn__approval" style={{ flexDirection: 'column', alignItems: 'stretch' }}>
              <div className="oi-conn__row" style={{ flexWrap: 'wrap' }}>
                <strong>{g.name}</strong>
                <code className="oi-caption">{g.clientId}</code>
                <span className="oi-badge" style={badge(STATUS_TONE[g.status])}>{g.status}</span>
                {g.applicationId ? (
                  <span className="oi-badge" style={badge('var(--oi-accent, #6ea8fe)')}>{apps.find((a) => a.id === g.applicationId)?.name ?? 'attached'}</span>
                ) : (
                  <span className="oi-badge" style={badge()}>standalone</span>
                )}
                <span className="oi-caption oi-text-secondary">
                  {g._count?.connections ?? 0} connection{g._count?.connections === 1 ? '' : 's'}
                </span>
              </div>
              <p className="oi-caption oi-text-secondary">
                secret: {g.clientSecretHash ? 'set (hashed)' : 'public client (PKCE only)'}
                {' · '}{g.redirectUris.length} redirect URI{g.redirectUris.length === 1 ? '' : 's'}
              </p>
              {secret?.agentId === g.id ? (
                <div className="oi-card" style={{ padding: 10, margin: '4px 0' }}>
                  <p className="oi-caption"><b>Client secret — shown once, store it now:</b></p>
                  <code style={{ wordBreak: 'break-all' }}>{secret.value}</code>
                </div>
              ) : null}
              <div className="oi-conn__row" style={{ flexWrap: 'wrap' }}>
                <Button variant="ghost" onClick={() => void mintSecret(g.id)}>
                  {g.clientSecretHash ? 'Rotate secret' : 'Mint secret'}
                </Button>
                {g.clientSecretHash ? (
                  <Button variant="ghost" onClick={() => void revokeSecret(g.id)}>Revoke secret</Button>
                ) : null}
                <Button variant="ghost" onClick={() => {
                  setUriAgent(uriAgent === g.id ? null : g.id);
                  setUriText(g.redirectUris.join('\n'));
                }}>Redirect URIs</Button>
                {!g.applicationId && apps.length > 0 ? (
                  <select className="oi-input" style={{ width: 'auto' }} defaultValue=""
                    onChange={(e) => e.target.value && void attach(e.target.value, g.id)}>
                    <option value="">Attach to app…</option>
                    {apps.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
                  </select>
                ) : null}
                {g.status === 'ACTIVE' ? (
                  <Button variant="ghost" onClick={() => void suspendAgent(g.id, 'SUSPENDED')}>Suspend</Button>
                ) : g.status === 'SUSPENDED' ? (
                  <Button variant="ghost" onClick={() => void suspendAgent(g.id, 'ACTIVE')}>Reactivate</Button>
                ) : null}
                {g.status !== 'REVOKED' ? (
                  <Button variant="ghost" onClick={() => void suspendAgent(g.id, 'REVOKED')}>Revoke</Button>
                ) : null}
              </div>
              {uriAgent === g.id ? (
                <div style={{ display: 'grid', gap: 8, margin: '8px 0' }}>
                  <textarea className="oi-input" rows={3} value={uriText}
                    placeholder={'https://your.app/callback\nhttp://localhost:3000/callback'}
                    onChange={(e) => setUriText(e.target.value)} />
                  <div className="oi-conn__row">
                    <Button onClick={() => void saveUris(g.id)}>Save URIs</Button>
                    <Button variant="ghost" onClick={() => setUriAgent(null)}>Cancel</Button>
                  </div>
                </div>
              ) : null}
            </div>
          ))
        )}
      </section>

      {/* Analytics */}
      <section className="oi-card oi-conn__section">
        <div className="oi-conn__head">
          <h2>Usage analytics</h2>
          <select className="oi-input" style={{ width: 'auto' }} value={days}
            onChange={(e) => setDays(e.target.value)}>
            <option value="7">7 days</option>
            <option value="30">30 days</option>
            <option value="90">90 days</option>
          </select>
        </div>
        {analytics ? (
          <div>
            <div className="oi-conn__row" style={{ gap: 18, flexWrap: 'wrap' }}>
              <div><b>{analytics.totals.requests.toLocaleString()}</b><p className="oi-caption oi-text-secondary">requests</p></div>
              <div><b>{analytics.totals.successful.toLocaleString()}</b><p className="oi-caption oi-text-secondary">successful</p></div>
              <div><b>{analytics.totals.failed.toLocaleString()}</b><p className="oi-caption oi-text-secondary">failed</p></div>
              <div><b>{analytics.agents.reduce((n, a) => n + a.connections.active, 0)}</b><p className="oi-caption oi-text-secondary">active connections</p></div>
            </div>
            {analytics.perDay.length > 0 ? (
              <div style={{ display: 'flex', alignItems: 'flex-end', gap: 3, height: 64, margin: '12px 0' }}>
                {analytics.perDay.map((d) => (
                  <div key={d.day} title={`${d.day}: ${d.ok} ok / ${d.fail} fail`}
                    style={{ flex: 1, minWidth: 3 }}>
                    <div style={{ height: Math.max(2, ((d.ok + d.fail) / maxDay) * 60), background: 'var(--oi-accent, #4f8ef7)', borderRadius: 2, opacity: 0.85 }} />
                  </div>
                ))}
              </div>
            ) : (
              <p className="oi-caption oi-text-secondary">No agent-plane requests in this window yet.</p>
            )}
            {analytics.topEndpoints.length > 0 ? (
              <div>
                <p className="oi-caption"><b>Most-used endpoints</b></p>
                {analytics.topEndpoints.map((e) => (
                  <div key={e.endpoint} className="oi-conn__row">
                    <code className="oi-caption">{e.endpoint}</code>
                    <span className="oi-caption oi-text-secondary">{e.ok + e.fail} ({e.ok} ok)</span>
                  </div>
                ))}
              </div>
            ) : null}
            {analytics.agents.length > 0 ? (
              <div style={{ marginTop: 12 }}>
                <p className="oi-caption"><b>Per agent</b></p>
                {analytics.agents.map((a) => (
                  <div key={a.id} className="oi-conn__row" style={{ flexWrap: 'wrap' }}>
                    <span>{a.name}</span>
                    <code className="oi-caption">{a.clientId}</code>
                    <span className="oi-caption oi-text-secondary">
                      {a.requests.ok + a.requests.fail} req · {a.connections.active} active conn · {a.rateLimitUsedThisMinute}/min now
                    </span>
                  </div>
                ))}
              </div>
            ) : null}
          </div>
        ) : (
          <p className="oi-caption oi-text-secondary">Loading analytics…</p>
        )}
      </section>

      {/* Rate limits + quickstart */}
      <section className="oi-card oi-conn__section">
        <div className="oi-conn__head"><h2>Rate limits</h2></div>
        <p className="oi-text-secondary">
          Agent-plane calls are capped <b>per connection</b> at 240 requests/minute
          (your apps can declare a lower override). A throttled call returns{' '}
          <code>429</code> with <code>{`{ "code": "RATE_LIMITED" }`}</code> — back
          off for the remainder of the minute. Agent calls also consume the
          delegating user's global 600/min budget. See{' '}
          <Link href="/developers/docs#rate-limits"><b>docs → rate limits</b></Link>.
        </p>
      </section>
    </div>
  );
}
