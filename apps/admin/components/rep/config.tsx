'use client';

import { useCallback, useEffect, useState } from 'react';
import { api } from '../../lib/api';
import { TRUST_SAFETY, useAuth } from '../../lib/auth';
import { Badge, Btn, Card, Empty, Input, Modal, Notice, Select, Table, Td } from '../ui';

const fmt = (s?: string | null) => (s ?? '').replace(/_/g, ' ').toLowerCase();
const fdate = (s?: string | null) => (s ? new Date(s).toLocaleString() : '—');
const A = '/v1/admin/reputation';

function useLoad<T>(path: string, deps: unknown[] = []) {
  const [data, setData] = useState<T | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const load = useCallback(() => {
    api.get<T>(`${A}${path}`).then((r) => {
      if (r.ok && r.data) setData(r.data); else setErr(r.error ?? 'Failed');
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  useEffect(load, [load]);
  return { data, err, setErr, reload: load };
}

const write = async <T,>(method: 'post' | 'put', path: string, body: unknown): Promise<string | null> => {
  const r = method === 'post' ? await api.post<T>(`${A}${path}`, body) : await api.put<T>(`${A}${path}`, body);
  return r.ok ? null : r.error ?? 'Failed';
};

/* ---- Reward rules ---------------------------------------------------------- */

interface Rule {
  key: string; eventType: string; basePoints: number; dailyCap: number | null;
  sourceCap: number | null; requiredQuality?: string; minTrust?: string;
  streakBonus?: boolean; overridden: boolean;
}

export function RepRules() {
  const { can } = useAuth();
  const { data, err, setErr, reload } = useLoad<{ rules: Rule[] }>('/rules');
  const [edit, setEdit] = useState<Rule | null>(null);
  const [form, setForm] = useState({ basePoints: '', dailyCap: '', sourceCap: '', minTrust: '' });
  const cfg = can(TRUST_SAFETY);

  const open = (r: Rule) => {
    setEdit(r);
    setForm({
      basePoints: String(r.basePoints ?? ''),
      dailyCap: r.dailyCap == null ? '' : String(r.dailyCap),
      sourceCap: r.sourceCap == null ? '' : String(r.sourceCap),
      minTrust: r.minTrust ?? '',
    });
  };

  const save = async () => {
    if (!edit) return;
    const body: Record<string, unknown> = {};
    if (form.basePoints !== '') body.basePoints = parseInt(form.basePoints, 10);
    body.dailyCap = form.dailyCap === '' ? null : parseInt(form.dailyCap, 10);
    body.sourceCap = form.sourceCap === '' ? null : parseInt(form.sourceCap, 10);
    if (form.minTrust) body.minTrust = form.minTrust;
    const e = await write('put', `/rules/${encodeURIComponent(edit.key)}`, body);
    if (e) setErr(e); else { setEdit(null); reload(); }
  };

  return (
    <div style={{ display: 'grid', gap: 16 }}>
      {err ? <Notice kind="error">{err}</Notice> : null}
      <Card title="Reward rules — applied prospectively; history is never repriced">
        {!data ? <Empty>Loading…</Empty> : (
          <Table head={['Event', 'Base pts', 'Daily cap', 'Source cap', 'Min trust', 'Status', '']}>
            {data.rules.map((r) => (
              <tr key={r.key}>
                <Td>{fmt(r.eventType)}</Td>
                <Td mono>{r.basePoints}</Td>
                <Td>{r.dailyCap ?? '—'}</Td>
                <Td>{r.sourceCap ?? '—'}</Td>
                <Td>{r.minTrust ?? '—'}</Td>
                <Td>{r.overridden ? <Badge tone="warn">override</Badge> : <Badge>default</Badge>}</Td>
                <Td>{cfg ? <Btn sm onClick={() => open(r)}>Edit</Btn> : null}</Td>
              </tr>
            ))}
          </Table>
        )}
      </Card>
      <Modal open={!!edit} onClose={() => setEdit(null)} title={`Rule — ${edit ? fmt(edit.eventType) : ''}`}>
        <div style={{ display: 'grid', gap: 10 }}>
          <label className="oi-caption oi-text-secondary">Base points</label>
          <Input value={form.basePoints} onChange={(e) => setForm({ ...form, basePoints: e.target.value })} />
          <label className="oi-caption oi-text-secondary">Daily cap (blank = none)</label>
          <Input value={form.dailyCap} onChange={(e) => setForm({ ...form, dailyCap: e.target.value })} />
          <label className="oi-caption oi-text-secondary">Per-source cap (blank = none)</label>
          <Input value={form.sourceCap} onChange={(e) => setForm({ ...form, sourceCap: e.target.value })} />
          <label className="oi-caption oi-text-secondary">Min trust label (blank = none)</label>
          <Input value={form.minTrust} onChange={(e) => setForm({ ...form, minTrust: e.target.value })} />
          <Btn kind="primary" onClick={save}>Save rule</Btn>
        </div>
      </Modal>
    </div>
  );
}

/* ---- Ranks ------------------------------------------------------------------ */

interface Rank {
  key: string; name: string; position: number; description?: string | null;
  criteria: unknown; icon?: string | null; artwork?: string | null;
  accent?: string | null; publicVisible: boolean; active: boolean; version: number;
}

export function RepRanks() {
  const { can } = useAuth();
  const { data, err, setErr, reload } = useLoad<Rank[]>('/ranks');
  const [edit, setEdit] = useState<Rank | null>(null);
  const [form, setForm] = useState({ name: '', description: '', criteria: '', accent: '' });
  const [impact, setImpact] = useState<Record<string, unknown> | null>(null);
  const cfg = can(TRUST_SAFETY);

  const open = (r: Rank) => {
    setEdit(r);
    setForm({
      name: r.name, description: r.description ?? '',
      criteria: JSON.stringify(r.criteria, null, 2), accent: r.accent ?? '',
    });
    setImpact(null);
    api.get(`${A}/ranks/${r.key}/impact`).then((res) => { if (res.ok) setImpact(res.data as never); });
  };

  const save = async () => {
    if (!edit) return;
    let criteria: unknown;
    try { criteria = JSON.parse(form.criteria); } catch { setErr('criteria must be valid JSON'); return; }
    const e = await write('put', `/ranks/${edit.key}`, {
      name: form.name, description: form.description, criteria,
      accent: form.accent || undefined,
    });
    if (e) setErr(e); else { setEdit(null); reload(); }
  };

  return (
    <div style={{ display: 'grid', gap: 16 }}>
      {err ? <Notice kind="error">{err}</Notice> : null}
      <Card title="Rank catalogue — criteria edits bump version; earned holdings are never rewritten">
        {!data ? <Empty>Loading…</Empty> : (
          <Table head={['#', 'Rank', 'Accent', 'Visibility', 'Status', '']}>
            {data.map((r) => (
              <tr key={r.key}>
                <Td mono>{r.position}</Td>
                <Td>{r.name} <span className="oi-text-tertiary" style={{ fontSize: 11 }}>v{r.version}</span></Td>
                <Td>{r.accent ? <span style={{ display: 'inline-block', width: 12, height: 12, borderRadius: 3, background: r.accent, verticalAlign: 'middle', marginRight: 6 }} /> : null}{r.accent ?? '—'}</Td>
                <Td>{r.publicVisible ? 'public' : 'hidden'}</Td>
                <Td>{r.active ? <Badge tone="ok">active</Badge> : <Badge>disabled</Badge>}</Td>
                <Td>{cfg ? <Btn sm onClick={() => open(r)}>Edit</Btn> : null}</Td>
              </tr>
            ))}
          </Table>
        )}
      </Card>
      <Modal open={!!edit} onClose={() => setEdit(null)} title={`Rank — ${edit?.key ?? ''}`}>
        <div style={{ display: 'grid', gap: 10 }}>
          {impact ? <Notice kind="info">Impact: {JSON.stringify(impact).slice(0, 220)}</Notice> : null}
          <label className="oi-caption oi-text-secondary">Name</label>
          <Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
          <label className="oi-caption oi-text-secondary">Description</label>
          <Input value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
          <label className="oi-caption oi-text-secondary">Criteria (JSON — versioned on save)</label>
          <textarea className="oi-input" rows={8} value={form.criteria}
            onChange={(e) => setForm({ ...form, criteria: e.target.value })}
            style={{ fontFamily: 'ui-monospace, monospace', fontSize: 12 }} />
          <label className="oi-caption oi-text-secondary">Accent</label>
          <Input value={form.accent} onChange={(e) => setForm({ ...form, accent: e.target.value })} />
          <Btn kind="primary" onClick={save}>Save rank</Btn>
        </div>
      </Modal>
    </div>
  );
}

/* ---- Badges ------------------------------------------------------------------ */

interface BadgeRow {
  key: string; name: string; category: string; description?: string | null;
  artwork?: Record<string, string> | null; criteria?: unknown;
  issuingAuthority: string; uniqueTitle: boolean; allowMultiple: boolean;
  active: boolean; publicVisible: boolean;
}

export function RepBadges() {
  const { can } = useAuth();
  const { data, err, setErr, reload } = useLoad<BadgeRow[]>('/badges');
  const [edit, setEdit] = useState<BadgeRow | null>(null);
  const [form, setForm] = useState({ name: '', description: '', artwork: '', publicVisible: true, active: true });
  const [award, setAward] = useState<{ key: string; userId: string; reason: string } | null>(null);
  const cfg = can(TRUST_SAFETY);

  const open = (b: BadgeRow) => {
    setEdit(b);
    setForm({
    name: b.name, description: b.description ?? '',
    artwork: JSON.stringify(b.artwork ?? { active: '', historical: '', expired: '', revoked: '' }, null, 2),
    publicVisible: b.publicVisible, active: b.active,
    });
  };

  const save = async () => {
    if (!edit) return;
    let artwork: unknown;
    try { artwork = JSON.parse(form.artwork); } catch { setErr('artwork must be valid JSON'); return; }
    const e = await write('put', `/badges/${edit.key}`, {
      name: form.name, description: form.description, artwork,
      publicVisible: form.publicVisible, active: form.active,
    });
    if (e) setErr(e); else { setEdit(null); reload(); }
  };

  const grant = async () => {
    if (!award) return;
    if (award.reason.trim().length < 10) { setErr('Award reason required (10+ chars, audited)'); return; }
    const e = await write('post', `/badges/${award.key}/award`, { userId: award.userId, reason: award.reason });
    if (e) setErr(e); else setAward(null);
  };

  return (
    <div style={{ display: 'grid', gap: 16 }}>
      {err ? <Notice kind="error">{err}</Notice> : null}
      <Card title="Badge catalogue — artwork variants per award status">
        {!data ? <Empty>Loading…</Empty> : (
          <Table head={['Badge', 'Category', 'Authority', 'Artwork variants', 'Flags', '']}>
            {data.map((b) => (
              <tr key={b.key}>
                <Td>{b.name} <span className="oi-text-tertiary" style={{ fontSize: 11 }}>{b.key}</span></Td>
                <Td>{fmt(b.category)}</Td>
                <Td>{b.issuingAuthority}</Td>
                <Td mono>{Object.keys(b.artwork ?? {}).join(', ') || '—'}</Td>
                <Td>
                  {b.uniqueTitle ? <Badge tone="info">title</Badge> : null}{' '}
                  {b.allowMultiple ? <Badge>repeatable</Badge> : null}{' '}
                  {!b.active ? <Badge tone="danger">disabled</Badge> : null}
                  {!b.publicVisible ? <Badge tone="warn">hidden</Badge> : null}
                </Td>
                <Td>
                  {cfg ? (
                    <span style={{ display: 'flex', gap: 6 }}>
                      <Btn sm onClick={() => open(b)}>Edit</Btn>
                      <Btn sm onClick={() => setAward({ key: b.key, userId: '', reason: '' })}>Award</Btn>
                    </span>
                  ) : null}
                </Td>
              </tr>
            ))}
          </Table>
        )}
      </Card>
      <Modal open={!!edit} onClose={() => setEdit(null)} title={`Badge — ${edit?.key ?? ''}`}>
        <div style={{ display: 'grid', gap: 10 }}>
          <label className="oi-caption oi-text-secondary">Name</label>
          <Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
          <label className="oi-caption oi-text-secondary">Description</label>
          <Input value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
          <label className="oi-caption oi-text-secondary">
            Artwork variants (JSON — keys: active / historical / expired / revoked)
          </label>
          <textarea className="oi-input" rows={6} value={form.artwork}
            onChange={(e) => setForm({ ...form, artwork: e.target.value })}
            style={{ fontFamily: 'ui-monospace, monospace', fontSize: 12 }} />
          <div style={{ display: 'flex', gap: 16 }}>
            <label style={{ fontSize: 13 }}>
              <input type="checkbox" checked={form.publicVisible} onChange={(e) => setForm({ ...form, publicVisible: e.target.checked })} /> Public
            </label>
            <label style={{ fontSize: 13 }}>
              <input type="checkbox" checked={form.active} onChange={(e) => setForm({ ...form, active: e.target.checked })} /> Active
            </label>
          </div>
          <Btn kind="primary" onClick={save}>Save badge</Btn>
        </div>
      </Modal>
      <Modal open={!!award} onClose={() => setAward(null)} title={`Manual award — ${award?.key ?? ''}`}>
        <div style={{ display: 'grid', gap: 10 }}>
          <label className="oi-caption oi-text-secondary">User id</label>
          <Input value={award?.userId ?? ''} onChange={(e) => setAward(award && { ...award, userId: e.target.value })} />
          <label className="oi-caption oi-text-secondary">Reason (required — audited; self-award is blocked)</label>
          <Input value={award?.reason ?? ''} onChange={(e) => setAward(award && { ...award, reason: e.target.value })} />
          <Btn kind="primary" onClick={grant}>Grant badge</Btn>
        </div>
      </Modal>
    </div>
  );
}

/* ---- Champions ---------------------------------------------------------------- */

interface Term {
  id: string; scope: string; scopeId: string; status: string;
  periodStart: string; periodEnd: string;
  title?: { key: string; name: string } | null;
  user?: { handle: string; profile?: { displayName?: string | null } | null } | null;
}

export function RepChampions() {
  const { can } = useAuth();
  const { data, err, setErr, reload } = useLoad<Term[]>('/champions/terms');
  const cfg = can(TRUST_SAFETY);
  const [sel, setSel] = useState({ titleKey: '', scope: 'COUNTRY', scopeId: '', userId: '' });
  const [revokeId, setRevokeId] = useState('');
  const [reason, setReason] = useState('');

  const select = async () => {
    const e = await write('post', '/champions/select', sel);
    if (e) setErr(e); else { setSel({ titleKey: '', scope: 'COUNTRY', scopeId: '', userId: '' }); reload(); }
  };
  const revoke = async () => {
    if (reason.trim().length < 10) { setErr('Revocation requires a documented reason (10+ chars)'); return; }
    const e = await write('post', `/champions/terms/${revokeId}/revoke`, { reason });
    if (e) setErr(e); else { setRevokeId(''); setReason(''); reload(); }
  };
  const sweep = async () => {
    const e = await write('post', '/champions/sweep', {});
    if (e) setErr(e); else reload();
  };

  return (
    <div style={{ display: 'grid', gap: 16 }}>
      {err ? <Notice kind="error">{err}</Notice> : null}
      {cfg ? (
        <Card title="Select a champion + lifecycle">
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <Input placeholder="title key (e.g. community-champion)" value={sel.titleKey} style={{ width: 200 }}
              onChange={(e) => setSel({ ...sel, titleKey: e.target.value })} />
            <Select value={sel.scope} onChange={(e) => setSel({ ...sel, scope: e.target.value })}>
              {['COUNTRY', 'ADMIN_AREA', 'LOCALITY'].map((s) => <option key={s}>{s}</option>)}
            </Select>
            <Input placeholder="scope id" value={sel.scopeId} style={{ width: 240 }}
              onChange={(e) => setSel({ ...sel, scopeId: e.target.value })} />
            <Input placeholder="user id" value={sel.userId} style={{ width: 240 }}
              onChange={(e) => setSel({ ...sel, userId: e.target.value })} />
            <Btn kind="primary" onClick={select}>Select</Btn>
            <Btn onClick={sweep}>Run status sweep</Btn>
          </div>
          <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
            <Input placeholder="term id to revoke" value={revokeId} style={{ width: 240 }}
              onChange={(e) => setRevokeId(e.target.value)} />
            <Input placeholder="documented reason" value={reason} style={{ flex: 1, minWidth: 220 }}
              onChange={(e) => setReason(e.target.value)} />
            <Btn kind="danger" sm onClick={revoke} disabled={!revokeId}>Revoke term</Btn>
          </div>
        </Card>
      ) : null}
      <Card title="Champion terms — immutable; transitions only move status">
        {!data ? <Empty>Loading…</Empty> : (
          <Table head={['Title', 'Scope', 'Holder', 'Period', 'Status']}>
            {data.map((t) => (
              <tr key={t.id}>
                <Td>{t.title?.name ?? '—'}</Td>
                <Td>{fmt(t.scope)}</Td>
                <Td mono>{t.user?.profile?.displayName ?? t.user?.handle ?? '—'}</Td>
                <Td>{fdate(t.periodStart)} → {fdate(t.periodEnd)}</Td>
                <Td><Badge tone={t.status === 'ACTIVE' ? 'ok' : t.status === 'REVOKED' ? 'danger' : 'info'}>{fmt(t.status)}</Badge></Td>
              </tr>
            ))}
            {data.length === 0 ? <tr><Td>No terms recorded.</Td></tr> : null}
          </Table>
        )}
      </Card>
    </div>
  );
}

/* ---- Leaderboards -------------------------------------------------------------- */

interface Run {
  id: string; category: string; period: string; scope: string;
  entriesWritten: number; durationMs: number; computedAt: string;
}

export function RepLeaderboards() {
  const { can } = useAuth();
  const { data: runs, err, setErr, reload } = useLoad<Run[]>('/leaderboards/runs');
  const { data: periods, reload: reloadP } = useLoad<Record<string, boolean>>('/leaderboard-periods');
  const cfg = can(TRUST_SAFETY);
  const [compute, setCompute] = useState({ category: 'OVERALL', period: 'MONTHLY', scope: 'GLOBAL', scopeId: '' });

  const run = async () => {
    const e = await write('post', '/leaderboards/compute', {
      category: compute.category, period: compute.period, scope: compute.scope,
      ...(compute.scope !== 'GLOBAL' ? { scopeId: compute.scopeId } : {}),
    });
    if (e) setErr(e); else reload();
  };
  const togglePeriod = async (p: string, enabled: boolean) => {
    const e = await write('put', '/leaderboard-periods', { [p]: enabled });
    if (e) setErr(e); else reloadP();
  };

  return (
    <div style={{ display: 'grid', gap: 16 }}>
      {err ? <Notice kind="error">{err}</Notice> : null}
      <Card title="Period configuration — disabled periods refuse compute">
        {!periods ? <Empty>Loading…</Empty> : (
          <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap' }}>
            {Object.entries(periods).map(([p, on]) => (
              <label key={p} style={{ fontSize: 13 }}>
                <input type="checkbox" checked={on} disabled={!cfg}
                  onChange={(e) => togglePeriod(p, e.target.checked)} /> {fmt(p)}
              </label>
            ))}
          </div>
        )}
      </Card>
      {cfg ? (
        <Card title="Compute a snapshot">
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <Select value={compute.category} onChange={(e) => setCompute({ ...compute, category: e.target.value })}>
              {['OVERALL', 'REPORTERS', 'VALIDATORS', 'COMMUNITY_IMPACT', 'RISING', 'MONTHLY_CHAMPIONS'].map((c) => <option key={c}>{c}</option>)}
            </Select>
            <Select value={compute.period} onChange={(e) => setCompute({ ...compute, period: e.target.value })}>
              {['DAILY', 'WEEKLY', 'MONTHLY', 'QUARTERLY', 'SEASON', 'ANNUAL', 'ALL_TIME'].map((p) => <option key={p}>{p}</option>)}
            </Select>
            <Select value={compute.scope} onChange={(e) => setCompute({ ...compute, scope: e.target.value })}>
              {['GLOBAL', 'COUNTRY', 'ADMIN_AREA', 'LOCALITY'].map((s) => <option key={s}>{s}</option>)}
            </Select>
            {compute.scope !== 'GLOBAL' ? (
              <Input placeholder="scope id" value={compute.scopeId} style={{ width: 240 }}
                onChange={(e) => setCompute({ ...compute, scopeId: e.target.value })} />
            ) : null}
            <Btn kind="primary" onClick={run}>Compute</Btn>
          </div>
        </Card>
      ) : null}
      <Card title="Computation runs — closed windows are final">
        {!runs ? <Empty>Loading…</Empty> : (
          <Table head={['Board', 'Period', 'Scope', 'Rows', 'ms', 'Computed']}>
            {runs.map((r) => (
              <tr key={r.id}>
                <Td>{fmt(r.category)}</Td><Td>{fmt(r.period)}</Td><Td>{fmt(r.scope)}</Td>
                <Td>{r.entriesWritten}</Td><Td>{r.durationMs}</Td><Td>{fdate(r.computedAt)}</Td>
              </tr>
            ))}
            {runs.length === 0 ? <tr><Td>No runs yet.</Td></tr> : null}
          </Table>
        )}
      </Card>
    </div>
  );
}

/* ---- Campaigns ------------------------------------------------------------------ */

interface Camp {
  key: string; name: string; type: string; status: string; scope: string;
  startsAt: string; endsAt: string; pointMultiplier: number;
  entryCount?: number; awardCount?: number; visibility: string;
}

export function RepCampaigns() {
  const { can } = useAuth();
  const { data, err, setErr, reload } = useLoad<Camp[]>('/campaigns');
  const cfg = can(TRUST_SAFETY);
  const [mk, setMk] = useState({ key: '', type: 'MONTHLY_SEASON', name: '', description: '', startsAt: '', endsAt: '' });

  const create = async () => {
    const e = await write('post', '/campaigns', { ...mk, scope: 'GLOBAL' });
    if (e) setErr(e); else { setMk({ key: '', type: 'MONTHLY_SEASON', name: '', description: '', startsAt: '', endsAt: '' }); reload(); }
  };
  const transition = async (key: string, to: string) => {
    const e = await write('post', `/campaigns/${key}/transition`, { to });
    if (e) setErr(e); else reload();
  };
  const sweep = async () => {
    const e = await write('post', '/campaigns/sweep', {});
    if (e) setErr(e); else reload();
  };

  return (
    <div style={{ display: 'grid', gap: 16 }}>
      {err ? <Notice kind="error">{err}</Notice> : null}
      {cfg ? (
        <Card title="Create campaign">
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <Input placeholder="key" value={mk.key} style={{ width: 160 }}
              onChange={(e) => setMk({ ...mk, key: e.target.value })} />
            <Select value={mk.type} onChange={(e) => setMk({ ...mk, type: e.target.value })}>
              {['MONTHLY_SEASON', 'QUARTERLY_AWARDS', 'NATIONAL', 'REGIONAL', 'LOCAL', 'HERITAGE', 'AWARENESS'].map((t) => <option key={t}>{t}</option>)}
            </Select>
            <Input placeholder="name" value={mk.name} style={{ width: 200 }}
              onChange={(e) => setMk({ ...mk, name: e.target.value })} />
            <Input placeholder="description" value={mk.description} style={{ flex: 1, minWidth: 200 }}
              onChange={(e) => setMk({ ...mk, description: e.target.value })} />
            <Input placeholder="starts ISO" value={mk.startsAt} style={{ width: 170 }}
              onChange={(e) => setMk({ ...mk, startsAt: e.target.value })} />
            <Input placeholder="ends ISO" value={mk.endsAt} style={{ width: 170 }}
              onChange={(e) => setMk({ ...mk, endsAt: e.target.value })} />
            <Btn kind="primary" onClick={create}>Create</Btn>
            <Btn onClick={sweep}>Run sweep</Btn>
          </div>
        </Card>
      ) : null}
      <Card title="All campaigns — completed results are archived, never editable">
        {!data ? <Empty>Loading…</Empty> : (
          <Table head={['Campaign', 'Type', 'Status', 'Window', '×', 'Entries', 'Awards', '']}>
            {data.map((c) => (
              <tr key={c.key}>
                <Td>{c.name} <span className="oi-text-tertiary" style={{ fontSize: 11 }}>{c.key}</span></Td>
                <Td>{fmt(c.type)}</Td>
                <Td><Badge tone={c.status === 'ACTIVE' ? 'ok' : c.status === 'COMPLETED' ? 'info' : c.status === 'DRAFT' ? undefined : 'warn'}>{fmt(c.status)}</Badge></Td>
                <Td>{fdate(c.startsAt)} → {fdate(c.endsAt)}</Td>
                <Td mono>{c.pointMultiplier}</Td>
                <Td>{c.entryCount ?? '—'}</Td>
                <Td>{c.awardCount ?? '—'}</Td>
                <Td>
                  {cfg && (c.status === 'DRAFT' || c.status === 'SCHEDULED' || c.status === 'ACTIVE' || c.status === 'PAUSED') ? (
                    <span style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                      {c.status === 'DRAFT' ? <Btn sm onClick={() => transition(c.key, 'SCHEDULED')}>Schedule</Btn> : null}
                      {c.status === 'SCHEDULED' ? <Btn sm onClick={() => transition(c.key, 'ACTIVE')}>Activate</Btn> : null}
                      {c.status === 'ACTIVE' ? <Btn sm onClick={() => transition(c.key, 'PAUSED')}>Pause</Btn> : null}
                      {c.status === 'PAUSED' ? <Btn sm onClick={() => transition(c.key, 'ACTIVE')}>Resume</Btn> : null}
                      {c.status !== 'DRAFT' ? <Btn sm kind="danger" onClick={() => transition(c.key, 'CANCELLED')}>Cancel</Btn> : null}
                    </span>
                  ) : null}
                </Td>
              </tr>
            ))}
          </Table>
        )}
      </Card>
    </div>
  );
}

/* ---- Heritage programmes ----------------------------------------------------------- */

interface Programme {
  key: string; name: string; category: string; status?: string; active?: boolean;
  description?: string | null;
  missions?: { id: string; title: string; safetyNote?: string | null }[];
  localizations?: { id: string; status: string; countryId?: string | null }[];
}

export function RepHeritage() {
  const { can } = useAuth();
  const { data, err, setErr, reload } = useLoad<Programme[]>('/heritage/programmes');
  const cfg = can(TRUST_SAFETY);
  const [sel, setSel] = useState<Programme | null>(null);
  const [mission, setMission] = useState({ title: '', description: '', requirements: '', safetyNote: '' });
  const [loc, setLoc] = useState({ countryId: '', name: '', description: '', motif: '' });
  const [review, setReview] = useState({ id: '', status: 'REVIEWED', note: '' });

  const addMission = async () => {
    if (!sel) return;
    let requirements: unknown;
    try { requirements = JSON.parse(mission.requirements); } catch { setErr('requirements must be valid JSON'); return; }
    const e = await write('post', `/heritage/programmes/${sel.key}/missions`, {
      title: mission.title, description: mission.description, requirements, safetyNote: mission.safetyNote,
    });
    if (e) setErr(e); else { setMission({ title: '', description: '', requirements: '', safetyNote: '' }); reload(); }
  };
  const addLoc = async () => {
    if (!sel) return;
    const e = await write('post', `/heritage/programmes/${sel.key}/localizations`, loc);
    if (e) setErr(e); else { setLoc({ countryId: '', name: '', description: '', motif: '' }); reload(); }
  };
  const doReview = async () => {
    const e = await write('post', `/heritage/localizations/${review.id}/review`, { status: review.status, note: review.note });
    if (e) setErr(e); else { setReview({ id: '', status: 'REVIEWED', note: '' }); reload(); }
  };
  const sweep = async () => {
    const e = await write('post', '/heritage/milestones/sweep', {});
    if (e) setErr(e); else reload();
  };

  return (
    <div style={{ display: 'grid', gap: 16 }}>
      {err ? <Notice kind="error">{err}</Notice> : null}
      {cfg ? (
        <Card title="Localization review + milestone sweep">
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <Input placeholder="localization id" value={review.id} style={{ width: 260 }}
              onChange={(e) => setReview({ ...review, id: e.target.value })} />
            <Select value={review.status} onChange={(e) => setReview({ ...review, status: e.target.value })}>
              {['REVIEWED', 'REJECTED'].map((s) => <option key={s}>{s}</option>)}
            </Select>
            <Input placeholder="review note (required for rejection)" value={review.note} style={{ flex: 1, minWidth: 200 }}
              onChange={(e) => setReview({ ...review, note: e.target.value })} />
            <Btn kind="primary" onClick={doReview} disabled={!review.id}>Record review</Btn>
            <Btn onClick={sweep}>Milestone sweep</Btn>
          </div>
        </Card>
      ) : null}
      {!data ? <Empty>Loading…</Empty> : data.map((p) => (
        <Card key={p.key} title={`${p.name} — ${fmt(p.category)}`}
          right={cfg ? <Btn sm onClick={() => setSel(sel?.key === p.key ? null : p)}>{sel?.key === p.key ? 'Close' : 'Manage'}</Btn> : null}>
          {p.description ? <p className="oi-text-secondary" style={{ fontSize: 13, margin: '0 0 10px' }}>{p.description}</p> : null}
          <p className="oi-caption oi-text-tertiary" style={{ margin: '0 0 8px' }}>
            {(p.missions ?? []).length} missions · {(p.localizations ?? []).length} localizations
          </p>
          {(p.localizations ?? []).length > 0 ? (
            <Table head={['Localization', 'Status']}>
              {(p.localizations ?? []).map((l) => (
                <tr key={l.id}>
                  <Td mono>{l.countryId ?? 'neutral'} <span className="oi-text-tertiary" style={{ fontSize: 11 }}>{l.id.slice(0, 8)}</span></Td>
                  <Td><Badge tone={l.status === 'REVIEWED' ? 'ok' : l.status === 'REJECTED' ? 'danger' : 'warn'}>{fmt(l.status)}</Badge></Td>
                </tr>
              ))}
            </Table>
          ) : null}
          {sel?.key === p.key ? (
            <div style={{ display: 'grid', gap: 10, marginTop: 12, borderTop: '1px solid var(--oi-border-subtle)', paddingTop: 12 }}>
              <p className="oi-caption oi-text-tertiary" style={{ margin: 0 }}>New mission — safety note is mandatory</p>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <Input placeholder="title" value={mission.title} style={{ width: 220 }}
                  onChange={(e) => setMission({ ...mission, title: e.target.value })} />
                <Input placeholder="description" value={mission.description} style={{ flex: 1, minWidth: 220 }}
                  onChange={(e) => setMission({ ...mission, description: e.target.value })} />
                <Input placeholder='requirements JSON {contributionType,count,withinDays?,geoScoped?}' value={mission.requirements} style={{ flex: 1, minWidth: 260 }}
                  onChange={(e) => setMission({ ...mission, requirements: e.target.value })} />
                <Input placeholder="safety note (required)" value={mission.safetyNote} style={{ flex: 1, minWidth: 200 }}
                  onChange={(e) => setMission({ ...mission, safetyNote: e.target.value })} />
                <Btn sm kind="primary" onClick={addMission}>Add mission</Btn>
              </div>
              <p className="oi-caption oi-text-tertiary" style={{ margin: 0 }}>New localization — lands as DRAFT until culturally reviewed</p>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <Input placeholder="countryId (blank = neutral)" value={loc.countryId} style={{ width: 220 }}
                  onChange={(e) => setLoc({ ...loc, countryId: e.target.value })} />
                <Input placeholder="name" value={loc.name} style={{ width: 200 }}
                  onChange={(e) => setLoc({ ...loc, name: e.target.value })} />
                <Input placeholder="motif (craft / landscape / pattern)" value={loc.motif} style={{ width: 220 }}
                  onChange={(e) => setLoc({ ...loc, motif: e.target.value })} />
                <Input placeholder="description" value={loc.description} style={{ flex: 1, minWidth: 200 }}
                  onChange={(e) => setLoc({ ...loc, description: e.target.value })} />
                <Btn sm kind="primary" onClick={addLoc}>Add localization</Btn>
              </div>
            </div>
          ) : null}
        </Card>
      ))}
    </div>
  );
}

/* ---- Visibility (system-wide settings) ---------------------------------------------- */

export function RepVisibility() {
  const { can } = useAuth();
  const { data, err, setErr, reload } = useLoad<{ boards: boolean; champions: boolean; campaigns: boolean }>('/visibility');
  const platform = can(['PLATFORM_ADMIN']);
  const toggle = async (k: string, v: boolean) => {
    const e = await write('put', '/visibility', { [k]: v });
    if (e) setErr(e); else reload();
  };
  return (
    <Card title="Public visibility rules — PLATFORM-tier writes; audited with previous → next">
      {err ? <Notice kind="error">{err}</Notice> : null}
      {!data ? <Empty>Loading…</Empty> : (
        <div style={{ display: 'grid', gap: 10 }}>
          {(['boards', 'champions', 'campaigns'] as const).map((k) => (
            <label key={k} style={{ fontSize: 13, display: 'flex', gap: 8, alignItems: 'center' }}>
              <input type="checkbox" checked={data[k]} disabled={!platform} onChange={(e) => toggle(k, e.target.checked)} />
              {k === 'boards' ? 'Public leaderboards' : k === 'champions' ? 'Public champion walls' : 'Public campaigns + winners archive'}
              <Badge tone={data[k] ? 'ok' : 'warn'}>{data[k] ? 'public' : 'private'}</Badge>
            </label>
          ))}
          {!platform ? <p className="oi-caption oi-text-tertiary" style={{ margin: 0 }}>Read-only — visibility writes require PLATFORM_ADMIN.</p> : null}
        </div>
      )}
    </Card>
  );
}
