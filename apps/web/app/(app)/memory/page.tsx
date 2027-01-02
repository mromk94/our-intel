'use client';

import { useCallback, useEffect, useState } from 'react';
import { Button, EmptyState, FilterChip, SkeletonCard } from '@our-intel/ui';
import { api } from '../../../lib/api';
import { friendlyError } from '../../../lib/plain';

type MemoryKind = 'ROUTE' | 'LOCATION' | 'AREA' | 'TOPIC' | 'CHANNEL' | 'MONITORING' | 'NOTE';

interface MemoryRow {
  id: string;
  kind: MemoryKind;
  text: string;
  data: Record<string, unknown>;
  precise: boolean;
  refType?: string | null;
  refId?: string | null;
  authoredVia?: string;
  authorAgent?: { id: string; name: string } | null;
  sourceInstruction?: string | null;
  updatedAt: string;
}

interface AccessRow {
  id: string;
  action: 'READ' | 'WRITE' | 'UPDATE' | 'DELETE';
  detail?: Record<string, unknown> | null;
  createdAt: string;
  agent?: { id: string; name: string } | null;
  memory?: { id: string; kind: MemoryKind; text: string } | null;
}

const KIND_LABEL: Record<MemoryKind, string> = {
  ROUTE: 'Routes',
  LOCATION: 'Places',
  AREA: 'Areas',
  TOPIC: 'Topics',
  CHANNEL: 'Channels',
  MONITORING: 'Monitoring',
  NOTE: 'Notes',
};

const KIND_HINT: Record<MemoryKind, string> = {
  ROUTE: 'e.g. I usually commute between Lekki and Victoria Island',
  LOCATION: 'e.g. my office is on Admiralty Way',
  AREA: 'e.g. keep an eye on Ikoyi and Lekki Phase 1',
  TOPIC: 'e.g. I care about power-grid and flood reports',
  CHANNEL: 'e.g. message me on Telegram for urgent alerts',
  MONITORING: 'e.g. watch my commute route on weekday mornings',
  NOTE: 'any other context your AI should keep in mind',
};

const VIA_LABEL: Record<string, string> = {
  AI_ASSISTED: 'AI-assisted',
  AI_PREPARED_HUMAN_APPROVED: 'AI-assisted · you approved',
  AGENT_SUBMITTED: 'saved by your AI',
  AGENT_SCHEDULED: 'saved by your AI · scheduled',
};

const ACTION_LABEL: Record<string, string> = {
  READ: 'read your memory',
  WRITE: 'remembered',
  UPDATE: 'updated',
  DELETE: 'forgot',
};

const relShort = (iso?: string) => {
  if (!iso) return '—';
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86400)}d ago`;
};

/** Personal Intel Memory — what your AI is allowed to know about you. */
export default function MemoryPage() {
  const [items, setItems] = useState<MemoryRow[] | null>(null);
  const [access, setAccess] = useState<AccessRow[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const [kind, setKind] = useState<MemoryKind>('NOTE');
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const [editText, setEditText] = useState('');
  const [logOpen, setLogOpen] = useState(false);

  const load = useCallback(async () => {
    const [m, a] = await Promise.all([
      api.get<{ items: MemoryRow[] }>('/v1/memory'),
      api.get<{ items: AccessRow[] }>('/v1/memory/access?limit=25'),
    ]);
    if (m.ok && m.data) setItems(m.data.items);
    else setErr(friendlyError(m.error));
    if (a.ok && a.data) setAccess(a.data.items);
  }, []);

  useEffect(() => { void load(); }, [load]);

  const remember = async () => {
    const t = text.trim();
    if (t.length < 3 || busy) return;
    setBusy(true);
    const r = await api.post<MemoryRow>('/v1/memory', { kind, text: t });
    setBusy(false);
    if (r.ok) { setText(''); void load(); }
    else setErr(friendlyError(r.error));
  };

  const saveEdit = async (id: string) => {
    const r = await api.patch(`/v1/memory/${id}`, { text: editText.trim() });
    if (r.ok) { setEditing(null); void load(); }
    else setErr(friendlyError(r.error));
  };

  const forget = async (id: string) => {
    await api.del(`/v1/memory/${id}`);
    void load();
  };

  const grouped = (items ?? []).reduce<Record<string, MemoryRow[]>>((acc, m) => {
    (acc[m.kind] ??= []).push(m);
    return acc;
  }, {});

  return (
    <div className="oi-page">
      <header style={{ marginBottom: 'var(--oi-space-5)' }}>
        <h1 className="oi-title">Memory</h1>
        <p className="oi-caption">
          What your connected AI assistants are allowed to remember — routes, places,
          topics and preferences. Everything here is visible, editable and erasable.
        </p>
      </header>

      {err && <p className="oi-caption" role="alert" style={{ color: 'var(--oi-danger)' }}>{err}</p>}

      <section className="oi-card" style={{ padding: 'var(--oi-space-4)', marginBottom: 'var(--oi-space-5)' }}>
        <p className="oi-card-title" style={{ marginTop: 0 }}>Remember something</p>
        <div className="oi-row" style={{ gap: 'var(--oi-space-2)', marginBottom: 'var(--oi-space-2)', flexWrap: 'wrap' }}>
          {(Object.keys(KIND_LABEL) as MemoryKind[]).map((k) => (
            <FilterChip key={k} active={kind === k} onClick={() => setKind(k)}>{KIND_LABEL[k]}</FilterChip>
          ))}
        </div>
        <div className="oi-row" style={{ gap: 'var(--oi-space-2)' }}>
          <input
            className="oi-input" style={{ flex: 1 }}
            placeholder={KIND_HINT[kind]}
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') void remember(); }}
          />
          <Button onClick={() => void remember()} disabled={busy || text.trim().length < 3}>
            Remember
          </Button>
        </div>
        <p className="oi-caption" style={{ marginTop: 'var(--oi-space-2)', marginBottom: 0 }}>
          Tip — you can also just tell your AI: “remember that I usually commute between
          Lekki and Victoria Island.” Entries with precise coordinates stay hidden from
          agents unless you grant <code>memory:precise</code>.
        </p>
      </section>

      {!items && <SkeletonCard />}
      {items && items.length === 0 && (
        <EmptyState
          title="Nothing remembered yet"
          body="Saved places, routes and preferences your AI may use show up here."
        />
      )}

      {items && (Object.keys(KIND_LABEL) as MemoryKind[]).map((k) => {
        const rows = grouped[k];
        if (!rows?.length) return null;
        return (
          <section key={k} style={{ marginBottom: 'var(--oi-space-4)' }}>
            <h2 className="oi-card-title" style={{ margin: '0 0 var(--oi-space-2)' }}>
              {KIND_LABEL[k]} <span className="oi-caption">· {rows.length}</span>
            </h2>
            <div className="oi-stack" style={{ gap: 2 }}>
              {rows.map((m) => (
                <div key={m.id} className="oi-row" style={{
                  justifyContent: 'space-between', gap: 'var(--oi-space-3)',
                  padding: 'var(--oi-space-2) 0', borderBottom: '1px solid var(--oi-border-subtle)',
                }}>
                  <span style={{ minWidth: 0 }}>
                    {editing === m.id ? (
                      <span className="oi-row" style={{ gap: 'var(--oi-space-2)' }}>
                        <input className="oi-input" value={editText}
                          onChange={(e) => setEditText(e.target.value)}
                          onKeyDown={(e) => { if (e.key === 'Enter') void saveEdit(m.id); if (e.key === 'Escape') setEditing(null); }} />
                        <Button size="sm" onClick={() => void saveEdit(m.id)}>Save</Button>
                        <Button size="sm" variant="ghost" onClick={() => setEditing(null)}>Cancel</Button>
                      </span>
                    ) : (
                      <>
                        <span>{m.text}</span>
                        <span className="oi-caption">
                          {m.precise && ' · precise location'}
                          {m.refType === 'saved_route' && ' · saved route'}
                          {m.authoredVia && m.authoredVia !== 'HUMAN' && (
                            <> · {VIA_LABEL[m.authoredVia] ?? 'AI'}{m.authorAgent ? ` · ${m.authorAgent.name}` : ''}</>
                          )}
                          {' · '}{relShort(m.updatedAt)}
                        </span>
                      </>
                    )}
                  </span>
                  {editing !== m.id && (
                    <span className="oi-row" style={{ gap: 'var(--oi-space-2)' }}>
                      <Button size="sm" variant="ghost" onClick={() => { setEditing(m.id); setEditText(m.text); }}>Edit</Button>
                      <Button size="sm" variant="ghost" onClick={() => void forget(m.id)}>Forget</Button>
                    </span>
                  )}
                </div>
              ))}
            </div>
          </section>
        );
      })}

      {access.length > 0 && (
        <section style={{ marginTop: 'var(--oi-space-6)' }}>
          <button type="button" className="oi-card-title" style={{
            background: 'none', border: 'none', padding: 0, font: 'inherit',
            cursor: 'pointer', marginBottom: 'var(--oi-space-2)',
          }} onClick={() => setLogOpen(!logOpen)}>
            Access log {logOpen ? '▾' : '▸'} <span className="oi-caption">· who read or changed your memory</span>
          </button>
          {logOpen && (
            <div className="oi-stack" style={{ gap: 2 }}>
              {access.map((a) => (
                <p key={a.id} className="oi-caption" style={{ margin: 0, padding: '3px 0' }}>
                  {a.agent?.name ?? 'You'} {ACTION_LABEL[a.action] ?? a.action}
                  {a.memory ? ` “${a.memory.text.length > 60 ? a.memory.text.slice(0, 57) + '…' : a.memory.text}”` : ''}
                  {' · '}{relShort(a.createdAt)}
                </p>
              ))}
            </div>
          )}
        </section>
      )}
    </div>
  );
}
