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
  actionMeta?: {
    category: string; description: string; scope: string;
    tier: 'AUTO' | 'APPROVAL' | 'RESTRICTED'; resourceType: string | null;
  } | null;
}
interface TimelineItem {
  kind: 'EXECUTION' | 'ROUTINE_RUN' | 'DECISION' | 'SECURITY';
  provenance: 'AI_DELEGATED' | 'AI_PREPARED_HUMAN_APPROVED' | 'SCHEDULED' | 'HUMAN';
  agent?: { clientId: string; name: string } | null;
  action: string; resourceType?: string | null; resourceId?: string | null;
  status: string; detail?: string | null; approvalId?: string | null;
  at: string;
}
interface SecurityEvent {
  id: string; action: string; targetType?: string | null; targetId?: string | null;
  metadata?: Record<string, unknown> | null; ip?: string | null; createdAt: string;
}
interface Routine {
  id: string; name?: string | null; routineKind: string; status: string;
  recurrence?: {
    kind: string; everyMinutes?: number; hour?: number; minute?: number;
    weekday?: number; weekdays?: number[]; tz?: string;
  } | null;
  notify?: { frequency?: string; minDisruption?: string; cooldownMinutes?: number } | null;
  scheduledAt?: string | null;
  lastResult?: { summary?: string; findings?: number; notified?: number; at?: string } | null;
  lastError?: string | null; attempts?: number; createdAt: string;
  agent?: { clientId: string; name: string } | null;
}
interface RoutineRun {
  id: string; status: string; summary?: string | null; findings?: number | null;
  notified?: number | null; error?: string | null;
  startedAt: string; finishedAt?: string | null;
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
const funtil = (s?: string | null) => {
  if (!s) return 'no expiry';
  const m = Math.ceil((new Date(s).getTime() - Date.now()) / 60000);
  if (m <= 0) return 'expired';
  if (m < 60) return `in ${m}m`;
  const h = Math.floor(m / 60);
  if (h < 48) return `in ${h}h`;
  return `in ${Math.floor(h / 24)}d`;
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
const ROUTINE_TONE: Record<string, string> = {
  QUEUED: 'var(--oi-success, #3fb96c)',
  RUNNING: 'var(--oi-success, #3fb96c)',
  PAUSED: 'var(--oi-warn, #d9a441)',
  FAILED: 'var(--oi-danger, #e05252)',
  CANCELLED: 'var(--oi-text-tertiary)',
  COMPLETED: 'var(--oi-text-tertiary)',
};
const KIND_LABEL: Record<string, string> = {
  route_monitor: 'Route monitor',
  neighbourhood_watch: 'Neighbourhood watch',
  topic_monitor: 'Topic monitor',
  report_watch: 'Report watch',
  corroboration_scout: 'Corroboration scout',
  digest: 'Daily digest',
};
const PROV_LABEL: Record<TimelineItem['provenance'], string> = {
  AI_DELEGATED: 'agent · delegated',
  AI_PREPARED_HUMAN_APPROVED: 'agent · you approved',
  SCHEDULED: 'routine · scheduled',
  HUMAN: 'you',
};
const PROV_TONE: Record<TimelineItem['provenance'], string> = {
  AI_DELEGATED: 'var(--oi-text-tertiary)',
  AI_PREPARED_HUMAN_APPROVED: 'var(--oi-accent, #6ea8fe)',
  SCHEDULED: 'var(--oi-warn, #d9a441)',
  HUMAN: 'var(--oi-success, #3fb96c)',
};
const ACTION_LABEL: Record<string, string> = {
  'connect.connection.established': 'Connected an agent',
  'connect.connection.revoked': 'Disconnected an agent',
  'connect.connections.revoke_all': 'Disconnected every agent',
  'connect.connection.suspended': 'Suspended a connection',
  'connect.connection.resumed': 'Resumed a connection',
  'connect.permissions.updated': 'Changed permissions',
  'connect.permissions.preset_applied': 'Applied a permission preset',
  'connect.permissions.revalidated': 'Re-validated permissions',
  'connect.credentials.rotated': 'Rotated credentials',
  'connect.approval.approved': 'Approved an action',
  'connect.approval.rejected': 'Rejected an action',
  'connect.agent.created': 'Registered an agent',
  'connect.agent.updated': 'Updated an agent',
  'connect.agent.suspended': 'Suspended an agent',
};
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const frec = (r?: Routine['recurrence']) => {
  if (!r) return '—';
  if (r.kind === 'once') return 'one-off';
  if (r.kind === 'interval') return `every ${r.everyMinutes ?? 60}m`;
  const time = `${String(r.hour ?? 7).padStart(2, '0')}:${String(r.minute ?? 0).padStart(2, '0')}`;
  if (r.kind === 'weekly') return `${DAYS[r.weekday ?? 1]} at ${time}`;
  const days = r.weekdays?.length ? r.weekdays.map((d) => DAYS[d]).join(' ') : 'daily';
  return `${days} at ${time}`;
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
  const [timeline, setTimeline] = useState<TimelineItem[]>([]);
  const [secEvents, setSecEvents] = useState<SecurityEvent[]>([]);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [riskOk, setRiskOk] = useState<Set<string>>(new Set());
  const [confirmAll, setConfirmAll] = useState(false);
  const [routines, setRoutines] = useState<Routine[]>([]);
  const [routineEdit, setRoutineEdit] = useState<string | null>(null);
  const [reName, setReName] = useState('');
  const [reFreq, setReFreq] = useState('INSTANT');
  const [reMin, setReMin] = useState('SIGNIFICANT');
  const [reCooldown, setReCooldown] = useState('120');
  const [histFor, setHistFor] = useState<string | null>(null);
  const [history, setHistory] = useState<RoutineRun[]>([]);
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
      safe(api.get<TimelineItem[]>('/v1/connect/activity/timeline?limit=60'), setTimeline),
      safe(api.get<SecurityEvent[]>('/v1/connect/security-events?limit=50'), setSecEvents),
      safe(api.get<Routine[]>('/v1/connect/routines'), setRoutines),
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

  const suspend = async (id: string) => {
    const r = await api.post(`/v1/connect/connections/${id}/suspend`);
    if (r.ok) { toast('Suspended — the agent can no longer act; resume anytime'); void load(); }
    else toast(r.error ?? 'Suspend failed');
  };

  const resume = async (id: string) => {
    const r = await api.post(`/v1/connect/connections/${id}/resume`);
    if (r.ok) { toast('Connection resumed'); void load(); }
    else toast(r.error ?? 'Resume failed');
  };

  const revalidate = async (id: string) => {
    const r = await api.post(`/v1/connect/connections/${id}/revalidate`);
    if (r.ok) { toast('Permissions re-validated against the current registry'); void load(); }
    else toast(r.error ?? 'Re-validation failed');
  };

  const disconnectAll = async () => {
    const r = await api.post<{ revoked: number }>('/v1/connect/connections/revoke-all');
    if (r.ok) {
      toast(`Disconnected ${r.data?.revoked ?? 0} agent${(r.data?.revoked ?? 0) === 1 ? '' : 's'} — all credentials revoked`);
      setConfirmAll(false); void load();
    } else toast(r.error ?? 'Disconnect failed');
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

  const routineOp = async (id: string, op: 'pause' | 'resume') => {
    const r = await api.post(`/v1/connect/routines/${id}/${op}`);
    if (r.ok) { toast(op === 'pause' ? 'Routine paused' : 'Routine resumed'); void load(); }
    else toast(r.error ?? 'Routine update failed');
  };

  const delRoutine = async (id: string) => {
    const r = await api.del(`/v1/connect/routines/${id}`);
    if (r.ok) { toast('Routine deleted'); if (histFor === id) { setHistFor(null); setHistory([]); } void load(); }
    else toast(r.error ?? 'Delete failed');
  };

  const saveRoutine = async (r: Routine) => {
    const res = await api.patch(`/v1/connect/routines/${r.id}`, {
      name: reName.trim() || undefined,
      notify: {
        ...(r.notify ?? {}),
        frequency: reFreq,
        ...(r.routineKind === 'route_monitor' ? { minDisruption: reMin } : {}),
        cooldownMinutes: Math.max(0, Math.min(1440, Number(reCooldown) || 0)),
      },
    });
    if (res.ok) { toast('Routine updated'); setRoutineEdit(null); void load(); }
    else toast(res.error ?? 'Update failed');
  };

  const toggleHistory = async (id: string) => {
    if (histFor === id) { setHistFor(null); setHistory([]); return; }
    setHistFor(id); setHistory([]);
    const r = await api.get<RoutineRun[]>(`/v1/connect/routines/${id}/history`);
    if (r.ok && r.data) setHistory(r.data);
    else toast(r.error ?? 'Could not load history');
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
          <div className="oi-conn__head"><h2>Pending approvals</h2></div>
          <p className="oi-caption oi-text-secondary" style={{ marginTop: 0 }}>
            Agents asked for your confirmation on these. Approving lets the
            agent execute exactly what you see — once.
          </p>
          {approvals.map((a) => {
            const restricted = a.actionMeta?.tier === 'RESTRICTED';
            const payload = (a.actionPayload ?? {}) as { action?: string; input?: Record<string, unknown> };
            const target = payload.input
              ? Object.entries(payload.input).find(([k]) => /id$/i.test(k) && typeof payload.input?.[k] === 'string')
              : undefined;
            const open = expanded === a.id;
            return (
              <div key={a.id} className="oi-conn__approval" style={{ flexDirection: 'column', alignItems: 'stretch' }}>
                <div style={{ display: 'flex', gap: 12, alignItems: 'flex-start' }}>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div className="oi-conn__row" style={{ flexWrap: 'wrap' }}>
                      <strong>{a.agent?.name ?? 'Agent'}</strong>
                      <span className="oi-caption oi-text-secondary">
                        wants to <b>{a.requestedAction}</b>
                      </span>
                      {a.actionMeta ? (
                        <span className="oi-badge" style={{
                          color: a.actionMeta.tier === 'RESTRICTED' ? 'var(--oi-danger, #e05252)' : 'var(--oi-warn, #d9a441)',
                          borderColor: 'currentColor',
                        }}>
                          {a.actionMeta.tier === 'RESTRICTED' ? 'high-risk' : 'approval'} · {a.actionMeta.category.toLowerCase()}
                        </span>
                      ) : null}
                    </div>
                    {a.actionMeta?.description ? (
                      <p className="oi-caption oi-text-secondary" style={{ margin: '4px 0 0' }}>
                        {a.actionMeta.description}
                      </p>
                    ) : null}
                    <p className="oi-caption oi-text-tertiary" style={{ margin: '2px 0 0' }}>
                      scope {a.actionMeta?.scope ?? '—'}
                      {a.actionMeta?.resourceType ? ` · targets ${a.actionMeta.resourceType}` : ''}
                      {target ? ` · ${target[0]}: ${String(target[1]).slice(0, 24)}` : ''}
                      {' '}· requested {fago(a.createdAt)} · expires {funtil(a.expiresAt)}
                    </p>
                    {a.reason ? (
                      <p className="oi-caption oi-text-secondary" style={{ margin: '4px 0 0' }}>
                        Reason — “{a.reason}”
                      </p>
                    ) : null}
                  </div>
                  <div className="oi-conn__row">
                    <Button size="sm" variant="secondary" onClick={() => setExpanded(open ? null : a.id)}>
                      {open ? 'Hide details' : 'Details'}
                    </Button>
                    <Button
                      size="sm"
                      disabled={restricted && !riskOk.has(a.id)}
                      onClick={() => void decide(a.id, true)}
                    >Approve</Button>
                    <Button size="sm" variant="secondary" onClick={() => void decide(a.id, false)}>Reject</Button>
                  </div>
                </div>
                {open ? (
                  <pre className="oi-conn__payload">{JSON.stringify(a.actionPayload, null, 2)}</pre>
                ) : null}
                {restricted ? (
                  <label className="oi-conn__scope" style={{ marginTop: 6 }}>
                    <input
                      type="checkbox"
                      checked={riskOk.has(a.id)}
                      onChange={(e) => {
                        const next = new Set(riskOk);
                        if (e.target.checked) next.add(a.id); else next.delete(a.id);
                        setRiskOk(next);
                      }}
                    />
                    <span className="oi-caption">
                      This is a <b>high-risk action</b> under your name — I have reviewed the
                      full details above and confirm the agent may execute it once.
                    </span>
                  </label>
                ) : null}
              </div>
            );
          })}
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
                <span>profile <b>{c.permissionProfile ?? 'custom'}</b></span>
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
                  <Button size="sm" variant="secondary" onClick={() => void revalidate(c.id)}>Re-validate</Button>
                  <Button size="sm" variant="secondary" onClick={() => void suspend(c.id)}>Suspend</Button>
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

      {/* Standing routines */}
      <section className="oi-card oi-conn__section">
        <div className="oi-conn__head"><h2>Your routines</h2></div>
        <p className="oi-caption oi-text-secondary" style={{ marginTop: 0 }}>
          Standing intelligence work your agents set up — it runs on OUR INTEL's
          servers even while you're offline, and every run is recorded. Pause,
          retune or delete anything here.
        </p>
        {!loading && routines.length === 0 ? (
          <EmptyState
            title="No routines yet"
            body="Ask a connected agent to watch a route, neighbourhood, topic or report — it'll appear here."
          />
        ) : null}
        {routines.map((r) => (
          <article key={r.id} className="oi-conn__conn">
            <div className="oi-conn__conn-main">
              <div className="oi-conn__row" style={{ justifyContent: 'space-between' }}>
                <div>
                  <strong>{r.name ?? KIND_LABEL[r.routineKind] ?? r.routineKind}</strong>
                  <span className="oi-caption oi-text-tertiary">
                    {' '}· {KIND_LABEL[r.routineKind] ?? r.routineKind} · by {r.agent?.name ?? 'agent'}
                  </span>
                </div>
                <span className="oi-badge" style={{ color: ROUTINE_TONE[r.status] ?? 'inherit', borderColor: 'currentColor' }}>
                  {r.status.toLowerCase()}
                </span>
              </div>
              <div className="oi-conn__meta">
                <span>{frec(r.recurrence)}</span>
                {r.status !== 'CANCELLED' && r.status !== 'COMPLETED' && r.scheduledAt
                  ? <span>next run {fago(r.scheduledAt) === 'just now' ? 'now' : `in ${fago(r.scheduledAt).replace(' ago', '')}`}</span>
                  : null}
                {r.notify?.frequency === 'MUTED' ? <span>muted</span>
                  : r.notify?.frequency === 'DIGEST' ? <span>digest notifications</span> : null}
              </div>
              {r.lastResult?.summary ? (
                <p className="oi-caption oi-text-secondary" style={{ margin: '4px 0 0' }}>
                  Last run — {r.lastResult.summary}
                  {typeof r.lastResult.notified === 'number' && r.lastResult.notified > 0
                    ? ` · ${r.lastResult.notified} notification${r.lastResult.notified === 1 ? '' : 's'} sent` : ''}
                </p>
              ) : null}
              {r.lastError ? (
                <p className="oi-caption" style={{ margin: '4px 0 0', color: 'var(--oi-danger, #e05252)' }}>
                  {r.lastError}
                </p>
              ) : null}
              {routineEdit === r.id ? (
                <div className="oi-conn__edit">
                  <label className="oi-conn__scope">
                    <span style={{ minWidth: 90 }}>Name</span>
                    <input className="oi-input" value={reName} maxLength={120}
                      placeholder={KIND_LABEL[r.routineKind]}
                      onChange={(e) => setReName(e.target.value)} />
                  </label>
                  <label className="oi-conn__scope">
                    <span style={{ minWidth: 90 }}>Notify</span>
                    <select className="oi-select" value={reFreq} onChange={(e) => setReFreq(e.target.value)}>
                      <option value="INSTANT">Instant</option>
                      <option value="DIGEST">Digest</option>
                      <option value="MUTED">Muted</option>
                    </select>
                  </label>
                  {r.routineKind === 'route_monitor' ? (
                    <label className="oi-conn__scope">
                      <span style={{ minWidth: 90 }}>Alert at</span>
                      <select className="oi-select" value={reMin} onChange={(e) => setReMin(e.target.value)}>
                        <option value="MINOR">Minor disruption</option>
                        <option value="SIGNIFICANT">Significant disruption</option>
                        <option value="SEVERE">Severe only</option>
                      </select>
                    </label>
                  ) : null}
                  <label className="oi-conn__scope">
                    <span style={{ minWidth: 90 }}>Cooldown</span>
                    <select className="oi-select" value={reCooldown} onChange={(e) => setReCooldown(e.target.value)}>
                      <option value="0">No cooldown</option>
                      <option value="60">1 hour</option>
                      <option value="120">2 hours</option>
                      <option value="360">6 hours</option>
                      <option value="720">12 hours</option>
                    </select>
                  </label>
                  <div className="oi-conn__row">
                    <Button size="sm" onClick={() => void saveRoutine(r)}>Save</Button>
                    <Button size="sm" variant="secondary" onClick={() => setRoutineEdit(null)}>Cancel</Button>
                  </div>
                </div>
              ) : null}
              {histFor === r.id ? (
                <div className="oi-conn__edit">
                  {history.length === 0 ? (
                    <p className="oi-caption oi-text-secondary" style={{ margin: 0 }}>No runs recorded yet.</p>
                  ) : history.map((run) => (
                    <div key={run.id} className="oi-conn__act">
                      <span className="oi-conn__act-dot" style={{
                        background: run.status === 'SUCCEEDED'
                          ? 'var(--oi-success, #3fb96c)' : 'var(--oi-danger, #e05252)',
                      }} />
                      <span className="oi-conn__act-what">
                        {run.summary ?? run.status.toLowerCase()}
                        {run.notified ? ` · ${run.notified} sent` : ''}
                        {run.error ? ` · ${run.error}` : ''}
                      </span>
                      <span className="oi-caption oi-text-tertiary">{fago(run.startedAt)}</span>
                    </div>
                  ))}
                </div>
              ) : null}
            </div>
            <div className="oi-conn__actions">
              {r.status === 'QUEUED' || r.status === 'RUNNING' ? (
                <Button size="sm" variant="secondary" onClick={() => void routineOp(r.id, 'pause')}>Pause</Button>
              ) : null}
              {r.status === 'PAUSED' || r.status === 'FAILED' ? (
                <Button size="sm" variant="secondary" onClick={() => void routineOp(r.id, 'resume')}>Resume</Button>
              ) : null}
              {r.status !== 'CANCELLED' && r.status !== 'COMPLETED' ? (
                <Button size="sm" variant="secondary" onClick={() => {
                  setRoutineEdit(routineEdit === r.id ? null : r.id);
                  setReName(r.name ?? '');
                  setReFreq(r.notify?.frequency ?? 'INSTANT');
                  setReMin(r.notify?.minDisruption ?? 'SIGNIFICANT');
                  setReCooldown(String(r.notify?.cooldownMinutes ?? 120));
                }}>Edit</Button>
              ) : null}
              <Button size="sm" variant="secondary" onClick={() => void toggleHistory(r.id)}>
                {histFor === r.id ? 'Hide history' : 'History'}
              </Button>
              {r.status !== 'CANCELLED' ? (
                <Button size="sm" variant="secondary" onClick={() => void delRoutine(r.id)}>Delete</Button>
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

      {/* Agent activity — merged provenance timeline */}
      <section className="oi-card oi-conn__section">
        <div className="oi-conn__head"><h2>Agent activity</h2></div>
        <p className="oi-caption oi-text-secondary" style={{ marginTop: 0 }}>
          One timeline — what agents did under their grants, what ran on a
          schedule, and what you decided yourself.
        </p>
        {timeline.length === 0 ? (
          <EmptyState title="Nothing yet" body="Everything your agents attempt — allowed or denied — lands here." />
        ) : (
          <div>
            {timeline.map((t, i) => (
              <div key={`${t.kind}-${i}`} className="oi-conn__act">
                <span className="oi-conn__act-dot" style={{
                  background: t.status === 'SUCCEEDED'
                    ? 'var(--oi-success, #3fb96c)'
                    : t.status === 'DENIED' || t.status === 'FAILED' ? 'var(--oi-danger, #e05252)' : 'var(--oi-warn, #d9a441)',
                }} />
                <span className="oi-conn__act-what">
                  <b>{t.agent?.name ?? (t.provenance === 'HUMAN' ? 'You' : 'agent')}</b> {t.action}
                  {t.resourceType ? ` · ${t.resourceType}` : ''}
                  {t.detail ? <span className="oi-text-tertiary"> — {t.detail}</span> : null}
                </span>
                <span className="oi-badge oi-conn__prov" style={{ color: PROV_TONE[t.provenance], borderColor: 'currentColor' }}>
                  {PROV_LABEL[t.provenance]}
                </span>
                <span className="oi-caption oi-text-tertiary">{fago(t.at)}</span>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Security */}
      <section className="oi-card oi-conn__section">
        <div className="oi-conn__head"><h2>Security</h2></div>
        <p className="oi-caption oi-text-secondary" style={{ marginTop: 0 }}>
          Authorization events on your delegation surface — connects, grants,
          permission changes, decisions and credential rotations.
        </p>
        {secEvents.length === 0 ? (
          <EmptyState title="No security events yet" body="Connections, permission changes and approval decisions land here." />
        ) : (
          <div>
            {secEvents.map((e) => (
              <div key={e.id} className="oi-conn__act">
                <span className="oi-conn__act-dot" style={{ background: 'var(--oi-text-tertiary)' }} />
                <span className="oi-conn__act-what">
                  {ACTION_LABEL[e.action] ?? e.action}
                  {e.ip ? <span className="oi-text-tertiary"> · {e.ip}</span> : null}
                </span>
                <span className="oi-caption oi-text-tertiary">{fago(e.createdAt)}</span>
              </div>
            ))}
          </div>
        )}
        {connections.some((c) => c.status === 'ACTIVE' || c.status === 'SUSPENDED') ? (
          <div className="oi-conn__danger" style={{ marginTop: 14 }}>
            {confirmAll ? (
              <div className="oi-conn__row" style={{ flexWrap: 'wrap' }}>
                <span className="oi-caption" style={{ color: 'var(--oi-danger, #e05252)' }}>
                  Revoke every agent's access right now? This cannot be undone — agents will need fresh authorization.
                </span>
                <Button size="sm" onClick={() => void disconnectAll()}>Yes — disconnect all agents</Button>
                <Button size="sm" variant="secondary" onClick={() => setConfirmAll(false)}>Cancel</Button>
              </div>
            ) : (
              <Button size="sm" variant="secondary" onClick={() => setConfirmAll(true)}>
                Disconnect all agents
              </Button>
            )}
          </div>
        ) : null}
      </section>
    </div>
  );
}
