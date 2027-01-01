'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { Button, EmptyState, useToast } from '@our-intel/ui';
import { api, getToken } from '../../../lib/api';

/* ---- types ---- */

interface ScopeDef {
  key: string; level: 'READ' | 'WRITE' | 'EXECUTE';
  tier: 'AUTO' | 'APPROVAL' | 'RESTRICTED';
  approvalRequired: boolean; description: string;
}
interface Preset {
  key: string; name: string; description: string;
  custom: boolean; scopes: ScopeDef[];
}
interface Agent {
  id: string; clientId: string; name: string; description?: string | null;
  provider: string; agentType: string; status?: string;
  clientSecretHash?: string | null; redirectUris?: string[];
  _count?: { connections: number };
}
interface Perm {
  permissionKey: string; permissionLevel: string;
  approvalRequired: boolean; enabled: boolean;
}
interface Connection {
  id: string; status: string; permissionProfile?: string | null;
  connectedAt?: string | null; lastActivityAt?: string | null;
  expiresAt?: string | null; authorizedScopes: string[];
  agent: Agent; permissions: Perm[];
}
interface Approval {
  id: string; status: string; requestedAction: string;
  actionPayload: unknown; reason?: string | null;
  createdAt: string; expiresAt: string;
  agent?: { clientId: string; name: string } | null;
}
interface Activity {
  id: string; action: string; resourceType?: string | null;
  executionStatus: string; createdAt: string;
  agent?: { clientId: string; name: string } | null;
}

const fdate = (s?: string | null) =>
  s ? new Date(s).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' }) : 'never';
const fago = (s?: string | null) => {
  if (!s) return 'never';
  const m = Math.floor((Date.now() - new Date(s).getTime()) / 60000);
  if (m < 1) return 'just now';
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 48) return `${h}h ago`;
  return `${Math.floor(h / 24)}d ago`;
};

const STATUS_TONE: Record<string, string> = {
  ACTIVE: 'var(--oi-success, #3fb96c)',
  PENDING: 'var(--oi-warn, #d9a441)',
  SUSPENDED: 'var(--oi-warn, #d9a441)',
  REVOKED: 'var(--oi-text-tertiary)',
  EXPIRED: 'var(--oi-text-tertiary)',
};
const LEVEL_TONE: Record<string, string> = {
  READ: 'var(--oi-text-tertiary)',
  WRITE: 'var(--oi-warn, #d9a441)',
  EXECUTE: 'var(--oi-danger, #e05252)',
};

export default function ConnectPage() {
  const { toast } = useToast();
  const [scopes, setScopes] = useState<ScopeDef[]>([]);
  const [profiles, setProfiles] = useState<Preset[]>([]);
  const [presetPick, setPresetPick] = useState('observer');
  const [connections, setConnections] = useState<Connection[]>([]);
  const [approvals, setApprovals] = useState<Approval[]>([]);
  const [directory, setDirectory] = useState<Agent[]>([]);
  const [myAgents, setMyAgents] = useState<Agent[]>([]);
  const [activity, setActivity] = useState<Activity[]>([]);
  const [loading, setLoading] = useState(true);

  // connect flow state
  const [connecting, setConnecting] = useState<string | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set(['profile:read']));
  const [days, setDays] = useState('90');
  // permission editor
  const [editing, setEditing] = useState<string | null>(null);
  const [editPicked, setEditPicked] = useState<Set<string>>(new Set());
  // developer state
  const [agentName, setAgentName] = useState('');
  const [agentProvider, setAgentProvider] = useState('');
  const [secret, setSecret] = useState<{ agentId: string; value: string } | null>(null);
  const [uriAgent, setUriAgent] = useState<string | null>(null);
  const [uriText, setUriText] = useState('');

  const load = useCallback(async () => {
    if (!getToken()) { setLoading(false); return; }
    const safe = async <T,>(p: Promise<{ ok: boolean; data?: T }>, set: (d: T) => void) => {
      const r = await p.catch(() => ({ ok: false as const }));
      if (r.ok && (r as { data?: T }).data) set((r as { data: T }).data);
    };
    await Promise.all([
      safe(api.get<ScopeDef[]>('/v1/connect/scopes'), setScopes),
      safe(api.get<Preset[]>('/v1/connect/profiles'), setProfiles),
      safe(api.get<Connection[]>('/v1/connect/connections'), setConnections),
      safe(api.get<Approval[]>('/v1/connect/approvals?status=PENDING'), setApprovals),
      safe(api.get<Agent[]>('/v1/connect/agents/directory'), setDirectory),
      safe(api.get<Agent[]>('/v1/connect/agents/mine'), setMyAgents),
      safe(api.get<Activity[]>('/v1/connect/activity?limit=20'), setActivity),
    ]);
    setLoading(false);
  }, []);
  useEffect(() => { void load(); }, [load]);

  const connect = async (agentId: string) => {
    const preset = profiles.find((p) => p.key === presetPick);
    const r = await api.post('/v1/connect/connections', {
      agentId,
      ...(preset?.custom ? { scopes: [...picked] } : { preset: presetPick }),
      ...(Number(days) > 0 ? { expiresInDays: Number(days) } : {}),
    });
    if (r.ok) {
      toast('Agent connected — it can now act under your delegation');
      setConnecting(null); setPicked(new Set(['profile:read']));
      void load();
    } else toast(r.error ?? 'Connection failed');
  };

  const disconnect = async (id: string) => {
    const r = await api.post(`/v1/connect/connections/${id}/revoke`);
    if (r.ok) { toast('Disconnected — every credential was revoked'); void load(); }
    else toast(r.error ?? 'Disconnect failed');
  };

  const resume = async (id: string) => {
    const r = await api.post(`/v1/connect/connections/${id}/resume`);
    if (r.ok) { toast('Connection resumed'); void load(); }
    else toast(r.error ?? 'Resume failed');
  };

  const decide = async (id: string, approve: boolean) => {
    const r = await api.post(`/v1/connect/approvals/${id}/decide`, { approve });
    if (r.ok) { toast(approve ? 'Approved' : 'Rejected'); void load(); }
    else toast(r.error ?? 'Decision failed');
  };

  const applyPreset = async (conn: Connection, preset: string) => {
    const r = await api.post(`/v1/connect/connections/${conn.id}/preset`, { preset });
    if (r.ok) { toast(`Preset applied — permissions can only widen, never loosen`); void load(); }
    else toast(r.error ?? 'Preset failed');
  };

  const savePermissions = async (conn: Connection) => {
    const r = await api.put(`/v1/connect/connections/${conn.id}/permissions`, {
      permissions: [...editPicked].map((key) => ({ key })),
    });
    if (r.ok) { toast('Permissions updated'); setEditing(null); void load(); }
    else toast(r.error ?? 'Update failed');
  };

  const registerAgent = async () => {
    if (!agentName.trim()) return;
    const r = await api.post<Agent>('/v1/connect/agents', {
      name: agentName.trim(),
      ...(agentProvider.trim() ? { provider: agentProvider.trim() } : {}),
    });
    if (r.ok) { toast(`Agent registered — ${r.data?.clientId}`); setAgentName(''); setAgentProvider(''); void load(); }
    else toast(r.error ?? 'Registration failed');
  };

  const mintSecret = async (agent: Agent) => {
    const r = await api.post<{ clientSecret: string }>(`/v1/connect/agents/${agent.id}/secret`);
    if (r.ok && r.data) setSecret({ agentId: agent.id, value: r.data.clientSecret });
    else toast(r.error ?? 'Could not mint secret');
  };

  const saveUris = async (agent: Agent) => {
    const uris = uriText.split('\n').map((u) => u.trim()).filter(Boolean);
    const r = await api.put(`/v1/connect/agents/${agent.id}/redirect-uris`, { uris });
    if (r.ok) { toast('Redirect URIs saved'); setUriAgent(null); void load(); }
    else toast(r.error ?? 'Save failed');
  };

  const scopeByKey = (key: string) => scopes.find((s) => s.key === key);

  return (
    <div className="oi-page">
      <header className="oi-page__head">
        <p className="oi-overline">OUR INTEL CONNECT</p>
        <h1>Connect AI</h1>
        <p className="oi-text-secondary">
          Delegate scoped access to external AI agents. An agent never becomes you —
          it acts under permissions you grant, every action is recorded, and you can
          disconnect instantly.
        </p>
      </header>

      {/* Pending approvals */}
      {approvals.length > 0 ? (
        <section className="oi-card oi-conn__section">
          <div className="oi-conn__head"><h2>Awaiting your decision</h2></div>
          {approvals.map((a) => (
            <div key={a.id} className="oi-conn__approval">
              <div style={{ flex: 1, minWidth: 0 }}>
                <strong>{a.agent?.name ?? 'Agent'}</strong>
                <span className="oi-caption oi-text-secondary">
                  {' '}wants to <b>{a.requestedAction.replace(/[.:]/g, ' ')}</b>
                  {a.reason ? ` — “${a.reason}”` : ''}
                </span>
                <p className="oi-caption oi-text-tertiary" style={{ margin: '2px 0 0' }}>
                  expires {fdate(a.expiresAt)}
                </p>
              </div>
              <div className="oi-conn__row">
                <Button size="sm" onClick={() => void decide(a.id, true)}>Approve</Button>
                <Button size="sm" variant="secondary" onClick={() => void decide(a.id, false)}>Reject</Button>
              </div>
            </div>
          ))}
        </section>
      ) : null}

      {/* Connected agents */}
      <section className="oi-card oi-conn__section">
        <div className="oi-conn__head"><h2>Connected agents</h2></div>
        {loading ? <p className="oi-caption">Loading…</p> : null}
        {!loading && connections.length === 0 ? (
          <EmptyState
            title="No agents connected"
            body="Connect an agent from the directory below, approve an authorization request, or enter a device code."
          />
        ) : null}
        {connections.map((c) => (
          <article key={c.id} className="oi-conn__conn">
            <div className="oi-conn__conn-main">
              <div className="oi-conn__row" style={{ justifyContent: 'space-between' }}>
                <div>
                  <strong>{c.agent.name}</strong>
                  <span className="oi-caption oi-text-tertiary"> · {c.agent.provider} · {c.agent.clientId}</span>
                </div>
                <span className="oi-badge" style={{ color: STATUS_TONE[c.status] ?? 'inherit', borderColor: 'currentColor' }}>
                  {c.status.toLowerCase()}
                </span>
              </div>
              <div className="oi-conn__meta">
                <span>connected {fdate(c.connectedAt)}</span>
                <span>last activity {fago(c.lastActivityAt)}</span>
                <span>{c.expiresAt ? `expires ${fdate(c.expiresAt)}` : 'no expiry'}</span>
              </div>
              <div className="oi-conn__chips">
                {c.authorizedScopes.map((key) => {
                  const def = scopeByKey(key);
                  const perm = c.permissions.find((p) => p.permissionKey === key);
                  return (
                    <span key={key} className="oi-conn__chip" title={def?.description}>
                      <span style={{ color: LEVEL_TONE[perm?.permissionLevel ?? 'READ'] }}>●</span> {key}
                      {perm?.approvalRequired ? ' · per-call approval' : ''}
                    </span>
                  );
                })}
              </div>
              {editing === c.id ? (
                <div className="oi-conn__edit">
                  {scopes.map((s) => (
                    <label key={s.key} className="oi-conn__scope">
                      <input
                        type="checkbox"
                        checked={editPicked.has(s.key)}
                        onChange={(e) => {
                          const next = new Set(editPicked);
                          if (e.target.checked) next.add(s.key); else next.delete(s.key);
                          setEditPicked(next);
                        }}
                      />
                      <span>
                        <b>{s.key}</b> — {s.description}
                        {s.tier === 'RESTRICTED' ? <em> (always needs approval)</em>
                          : s.approvalRequired ? <em> (asks each time)</em> : null}
                      </span>
                    </label>
                  ))}
                  <div className="oi-conn__row">
                    <Button size="sm" onClick={() => void savePermissions(c)} disabled={editPicked.size === 0}>
                      Save permissions
                    </Button>
                    <Button size="sm" variant="secondary" onClick={() => setEditing(null)}>Cancel</Button>
                  </div>
                </div>
              ) : null}
            </div>
            <div className="oi-conn__actions">
              {c.status === 'ACTIVE' ? (
                <>
                  <Button size="sm" variant="secondary" onClick={() => {
                    setEditing(editing === c.id ? null : c.id);
                    setEditPicked(new Set(c.authorizedScopes));
                  }}>
                    Permissions
                  </Button>
                  <select
                    className="oi-select oi-conn__preset-sel"
                    value=""
                    onChange={(e) => { if (e.target.value) void applyPreset(c, e.target.value); }}
                  >
                    <option value="">Apply preset…</option>
                    {profiles.filter((p) => !p.custom).map((p) => (
                      <option key={p.key} value={p.key}>{p.name}</option>
                    ))}
                  </select>
                  <Button size="sm" variant="secondary" onClick={() => void disconnect(c.id)}>Disconnect</Button>
                </>
              ) : null}
              {c.status === 'SUSPENDED' ? (
                <Button size="sm" variant="secondary" onClick={() => void resume(c.id)}>Resume</Button>
              ) : null}
            </div>
          </article>
        ))}
      </section>

      {/* Connect a new agent */}
      <section className="oi-card oi-conn__section">
        <div className="oi-conn__head">
          <h2>Connect an agent</h2>
          <Link href="/connect/device" className="oi-conn__link">Have a device code? Enter it →</Link>
        </div>
        <p className="oi-caption oi-text-secondary" style={{ marginTop: 0 }}>
          Pick an agent, choose exactly what it may do, set an expiry — the connection
          is yours to revoke at any moment.
        </p>
        {directory.filter((a) => !connections.some((c) => c.agent.id === a.id && c.status === 'ACTIVE')).length === 0 ? (
          <EmptyState title="Directory is empty" body="Compatible agents appear here as they're registered." />
        ) : (
          <div className="oi-conn__dir">
            {directory
              .filter((a) => !connections.some((c) => c.agent.id === a.id && c.status === 'ACTIVE'))
              .map((a) => (
                <article key={a.id} className="oi-conn__agent">
                  <strong>{a.name}</strong>
                  <span className="oi-caption oi-text-tertiary">{a.provider} · {a.agentType.toLowerCase()}</span>
                  {a.description ? <p className="oi-caption oi-text-secondary">{a.description}</p> : null}
                  {connecting === a.id ? (
                    <div className="oi-conn__edit">
                      <label className="oi-conn__scope">
                        <span style={{ minWidth: 90 }}>Profile</span>
                        <select className="oi-select" value={presetPick}
                          onChange={(e) => setPresetPick(e.target.value)}>
                          {profiles.map((p) => (
                            <option key={p.key} value={p.key}>{p.name}</option>
                          ))}
                        </select>
                      </label>
                      <p className="oi-caption oi-text-secondary" style={{ margin: 0 }}>
                        {profiles.find((p) => p.key === presetPick)?.description}
                      </p>
                      {profiles.find((p) => p.key === presetPick)?.custom ? (
                        scopes.map((s) => (
                          <label key={s.key} className="oi-conn__scope">
                            <input
                              type="checkbox"
                              checked={picked.has(s.key)}
                              onChange={(e) => {
                                const next = new Set(picked);
                                if (e.target.checked) next.add(s.key); else next.delete(s.key);
                                setPicked(next);
                              }}
                            />
                            <span>
                              <b>{s.key}</b> — {s.description}
                              {s.tier === 'RESTRICTED' ? <em> (always needs approval)</em>
                                : s.approvalRequired ? <em> (asks each time)</em> : null}
                            </span>
                          </label>
                        ))
                      ) : (
                        <div className="oi-conn__chips">
                          {profiles.find((p) => p.key === presetPick)?.scopes.map((s) => (
                            <span key={s.key} className="oi-conn__chip" title={s.description}>
                              <span style={{ color: LEVEL_TONE[s.level] }}>●</span> {s.key}
                              {s.tier === 'RESTRICTED' ? ' · always asks' : s.approvalRequired ? ' · asks' : ''}
                            </span>
                          ))}
                        </div>
                      )}
                      <label className="oi-conn__scope">
                        <span style={{ minWidth: 90 }}>Expires in</span>
                        <select className="oi-select" value={days} onChange={(e) => setDays(e.target.value)}>
                          <option value="30">30 days</option>
                          <option value="90">90 days</option>
                          <option value="365">1 year</option>
                          <option value="0">never</option>
                        </select>
                      </label>
                      <div className="oi-conn__row">
                        <Button size="sm" onClick={() => void connect(a.id)}
                          disabled={Boolean(profiles.find((p) => p.key === presetPick)?.custom) && picked.size === 0}>
                          Connect
                        </Button>
                        <Button size="sm" variant="secondary" onClick={() => setConnecting(null)}>Cancel</Button>
                      </div>
                    </div>
                  ) : (
                    <Button size="sm" variant="secondary" onClick={() => setConnecting(a.id)}>Connect…</Button>
                  )}
                </article>
              ))}
          </div>
        )}
      </section>

      {/* Developer agents */}
      <section className="oi-card oi-conn__section">
        <div className="oi-conn__head"><h2>Your agents</h2></div>
        <p className="oi-caption oi-text-secondary" style={{ marginTop: 0 }}>
          Register your own integration to get a client id, a client secret for
          confidential flows, and an OAuth redirect allowlist.
        </p>
        <div className="oi-conn__reg">
          <input className="oi-input" placeholder="Agent name" value={agentName}
            onChange={(e) => setAgentName(e.target.value)} maxLength={120} />
          <input className="oi-input" placeholder="Provider (e.g. chatgpt, claude, gemini)" value={agentProvider}
            onChange={(e) => setAgentProvider(e.target.value)} maxLength={60} />
          <Button size="sm" onClick={() => void registerAgent()} disabled={!agentName.trim()}>Register agent</Button>
        </div>
        {secret ? (
          <div className="oi-conn__secret">
            <p className="oi-caption" style={{ margin: 0 }}>
              <b>Client secret — shown once. Store it somewhere safe:</b>
            </p>
            <code>{secret.value}</code>
            <div className="oi-conn__row">
              <Button size="sm" variant="secondary"
                onClick={() => { void navigator.clipboard?.writeText(secret.value); toast('Copied'); }}>
                Copy
              </Button>
              <Button size="sm" variant="secondary" onClick={() => setSecret(null)}>Done</Button>
            </div>
          </div>
        ) : null}
        {myAgents.map((a) => (
          <article key={a.id} className="oi-conn__agent" style={{ marginTop: 10 }}>
            <div className="oi-conn__row" style={{ justifyContent: 'space-between' }}>
              <div>
                <strong>{a.name}</strong>
                <span className="oi-caption oi-text-tertiary"> · <code>{a.clientId}</code> · {a.provider}</span>
              </div>
              <span className="oi-caption oi-text-secondary">{a._count?.connections ?? 0} connections</span>
            </div>
            <div className="oi-conn__row">
              <Button size="sm" variant="secondary" onClick={() => void mintSecret(a)}>
                {a.clientSecretHash ? 'Rotate secret' : 'Mint secret'}
              </Button>
              <Button size="sm" variant="secondary" onClick={() => {
                setUriAgent(uriAgent === a.id ? null : a.id);
                setUriText((a.redirectUris ?? []).join('\n'));
              }}>
                Redirect URIs
              </Button>
            </div>
            {uriAgent === a.id ? (
              <div className="oi-conn__edit">
                <textarea className="oi-input" rows={3} value={uriText}
                  placeholder={'https://your-agent.example/oauth/callback\n(one per line — https, or http://localhost for dev)'}
                  onChange={(e) => setUriText(e.target.value)} />
                <div className="oi-conn__row">
                  <Button size="sm" onClick={() => void saveUris(a)}>Save allowlist</Button>
                  <Button size="sm" variant="secondary" onClick={() => setUriAgent(null)}>Cancel</Button>
                </div>
              </div>
            ) : null}
          </article>
        ))}
      </section>

      {/* Activity */}
      <section className="oi-card oi-conn__section">
        <div className="oi-conn__head"><h2>Agent activity</h2></div>
        {activity.length === 0 ? (
          <EmptyState title="Nothing yet" body="Everything your agents attempt — allowed or denied — lands here." />
        ) : (
          <div>
            {activity.map((a) => (
              <div key={a.id} className="oi-conn__act">
                <span className="oi-conn__act-dot" style={{
                  background: a.executionStatus === 'SUCCEEDED'
                    ? 'var(--oi-success, #3fb96c)'
                    : a.executionStatus === 'DENIED' ? 'var(--oi-danger, #e05252)' : 'var(--oi-warn, #d9a441)',
                }} />
                <span className="oi-conn__act-what">
                  <b>{a.agent?.name ?? 'agent'}</b> {a.action}
                  {a.resourceType ? ` · ${a.resourceType}` : ''}
                </span>
                <span className="oi-caption oi-text-tertiary">{fago(a.createdAt)}</span>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
