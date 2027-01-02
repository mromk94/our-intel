'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { Button, EmptyState, FilterChip, SkeletonCard } from '@our-intel/ui';
import { api } from '../../../../lib/api';

type TaskStatus = 'PENDING' | 'ACCEPTED' | 'DECLINED' | 'RUNNING' | 'DONE' | 'FAILED' | 'CANCELLED';
type CollabStatus = 'OPEN' | 'RUNNING' | 'COMPLETED' | 'FAILED' | 'CANCELLED';

interface AgentMini { id: string; name: string; provider?: string }
interface Participant {
  id: string; agentId: string; connectionId: string; role: 'COORDINATOR' | 'WORKER';
  agent: AgentMini;
}
interface CollabTask {
  id: string; parentTaskId?: string | null; title: string;
  status: TaskStatus; result?: Record<string, unknown> | null; error?: string | null;
  depth: number; completedAt?: string | null;
  toAgent: AgentMini;
  fromConnection: { agent: AgentMini };
}
interface Collab {
  id: string; objective: string; status: CollabStatus;
  context?: Record<string, unknown>; summary?: Record<string, unknown> | null;
  maxTasks: number; maxDepth: number; createdAt: string; completedAt?: string | null;
  coordinatorAgent: AgentMini;
  participants: Participant[];
  tasks: CollabTask[];
}
interface CollabListItem {
  id: string; objective: string; status: CollabStatus; createdAt: string;
  coordinatorAgent: AgentMini;
  participants: Participant[];
  _count: { tasks: number };
}
interface PendingApproval {
  id: string; requestedAction: string; createdAt: string; expiresAt: string;
  agent: AgentMini;
}
interface CollabEvent {
  id: string; action: string; createdAt: string; metadata?: Record<string, unknown> | null;
  agent?: AgentMini | null; task?: { id: string; title: string } | null;
}

const STATUS_TONE: Record<string, { color: string; label: string }> = {
  OPEN: { color: 'var(--oi-info, #4d9de0)', label: 'Open' },
  RUNNING: { color: 'var(--oi-info, #4d9de0)', label: 'Running' },
  COMPLETED: { color: 'var(--oi-ok, #3fb27f)', label: 'Completed' },
  FAILED: { color: 'var(--oi-danger, #e06666)', label: 'Failed' },
  CANCELLED: { color: 'var(--oi-text-dim, #888)', label: 'Cancelled' },
};

const TASK_TONE: Record<TaskStatus, string> = {
  PENDING: 'var(--oi-warn, #d9a441)', ACCEPTED: 'var(--oi-info, #4d9de0)',
  RUNNING: 'var(--oi-info, #4d9de0)', DONE: 'var(--oi-ok, #3fb27f)',
  FAILED: 'var(--oi-danger, #e06666)', CANCELLED: 'var(--oi-text-dim, #888)',
  DECLINED: 'var(--oi-danger, #e06666)',
};

const EVENT_LABEL: Record<string, string> = {
  'collab.created': 'Collaboration opened',
  'collab.completed': 'Consolidated — completed',
  'collab.failed': 'Consolidated — failed',
  'collab.cancelled': 'Cancelled',
  'participant.added': 'Agent joined',
  'task.delegated': 'Sub-task delegated',
  'task.accepted': 'Sub-task accepted',
  'task.declined': 'Sub-task declined',
  'task.started': 'Sub-task started',
  'task.done': 'Sub-task done',
  'task.failed': 'Sub-task failed',
  'message.sent': 'Message',
};

const rel = (iso?: string | null) => {
  if (!iso) return '—';
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86400)}d ago`;
};

function CollabDetail({ id, onChanged }: { id: string; onChanged: () => void }) {
  const [c, setC] = useState<Collab | null>(null);
  const [approvals, setApprovals] = useState<PendingApproval[]>([]);
  const [events, setEvents] = useState<CollabEvent[]>([]);
  const [tab, setTab] = useState<'tasks' | 'activity'>('tasks');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const [d, a, e] = await Promise.all([
      api.get<Collab>(`/v1/connect/collaborations/${id}`),
      api.get<{ items: PendingApproval[] }>(`/v1/connect/collaborations/${id}/approvals`),
      api.get<{ items: CollabEvent[] }>(`/v1/connect/collaborations/${id}/events?limit=15`),
    ]);
    if (d.ok && d.data) setC(d.data);
    if (a.ok && a.data) setApprovals(a.data.items);
    if (e.ok && e.data) setEvents(e.data.items);
  }, [id]);
  useEffect(() => { void load(); }, [load]);

  if (!c) return <SkeletonCard />;

  const decide = async (approvalId: string, approve: boolean) => {
    await api.post(`/v1/connect/approvals/${approvalId}/decide`, { approve });
    void load();
  };
  const cancel = async () => {
    if (!confirm('Cancel this collaboration? Open sub-tasks stop too.')) return;
    setBusy(true);
    await api.post(`/v1/connect/collaborations/${id}/cancel`, {});
    setBusy(false);
    void load(); onChanged();
  };

  const live = c.status === 'OPEN' || c.status === 'RUNNING';

  return (
    <div style={{
      margin: 'var(--oi-space-2) 0 var(--oi-space-4)',
      border: '1px solid var(--oi-border-subtle)', borderRadius: 'var(--oi-radius-md)',
      padding: 'var(--oi-space-4)',
    }}>
      <p className="oi-caption" style={{ margin: '0 0 var(--oi-space-3)' }}>
        Coordinated by <Link href={`/connect/agents/${c.coordinatorAgent.id}`}>{c.coordinatorAgent.name}</Link>
        {' · '}{c.participants.length} agent{c.participants.length === 1 ? '' : 's'}
        {' · '}{rel(c.createdAt)}
        {c.completedAt ? ` · closed ${rel(c.completedAt)}` : ''}
      </p>

      {approvals.length > 0 && (
        <div className="oi-card" style={{
          padding: 'var(--oi-space-3)', marginBottom: 'var(--oi-space-3)',
          borderLeft: '3px solid var(--oi-warn, #d9a441)',
        }}>
          <p className="oi-card-title" style={{ margin: '0 0 var(--oi-space-2)' }}>
            Waiting on you — {approvals.length} approval{approvals.length === 1 ? '' : 's'}
          </p>
          {approvals.map((a) => (
            <div key={a.id} className="oi-row" style={{ justifyContent: 'space-between', padding: 'var(--oi-space-1) 0' }}>
              <span>
                <code style={{ fontSize: '0.85em' }}>{a.requestedAction}</code>
                <span className="oi-caption"> · {a.agent.name} · expires {rel(a.expiresAt)}</span>
              </span>
              <span className="oi-row" style={{ gap: 'var(--oi-space-2)' }}>
                <Button size="sm" onClick={() => void decide(a.id, true)}>Approve</Button>
                <Button size="sm" variant="ghost" onClick={() => void decide(a.id, false)}>Deny</Button>
              </span>
            </div>
          ))}
        </div>
      )}

      <div className="oi-row" style={{ gap: 'var(--oi-space-2)', marginBottom: 'var(--oi-space-3)' }}>
        <FilterChip active={tab === 'tasks'} onClick={() => setTab('tasks')}>Sub-tasks ({c.tasks.length})</FilterChip>
        <FilterChip active={tab === 'activity'} onClick={() => setTab('activity')}>Activity</FilterChip>
        {live && (
          <span style={{ marginLeft: 'auto' }}>
            <Button size="sm" variant="ghost" disabled={busy} onClick={() => void cancel()}>Cancel collaboration</Button>
          </span>
        )}
      </div>

      {tab === 'tasks' && (
        c.tasks.length === 0
          ? <p className="oi-caption">No sub-tasks delegated yet.</p>
          : <div className="oi-stack" style={{ gap: 2 }}>
              {c.tasks.map((t) => (
                <div key={t.id} className="oi-row" style={{
                  justifyContent: 'space-between', gap: 'var(--oi-space-3)',
                  padding: 'var(--oi-space-2) 0', borderBottom: '1px solid var(--oi-border-subtle)',
                  marginLeft: t.depth * 16,
                }}>
                  <span style={{ minWidth: 0 }}>
                    <span>{t.title}</span>
                    <span className="oi-caption">
                      {' · '}{t.fromConnection.agent.name} → {t.toAgent.name}
                      {t.error ? ` · ${t.error}` : ''}
                      {t.result ? ' · result attached' : ''}
                    </span>
                  </span>
                  <span className="oi-badge" style={{ color: TASK_TONE[t.status], borderColor: 'currentColor', flex: 'none' }}>
                    {t.status.toLowerCase()}
                  </span>
                </div>
              ))}
            </div>
      )}

      {tab === 'activity' && (
        events.length === 0
          ? <p className="oi-caption">No activity yet.</p>
          : <div className="oi-stack" style={{ gap: 2 }}>
              {events.map((e) => (
                <p key={e.id} className="oi-caption" style={{ margin: 0, padding: '3px 0' }}>
                  {EVENT_LABEL[e.action] ?? e.action}
                  {e.task ? ` — ${e.task.title}` : ''}
                  {' · '}{e.agent?.name ?? 'system'} · {rel(e.createdAt)}
                </p>
              ))}
            </div>
      )}

      {c.summary && (
        <p className="oi-caption" style={{ marginTop: 'var(--oi-space-3)' }}>
          Summary: {JSON.stringify(c.summary)}
        </p>
      )}
    </div>
  );
}

/** Multi-agent collaborations — swarms of your authorized agents. */
export default function CollaborationsPage() {
  const [items, setItems] = useState<CollabListItem[] | null>(null);
  const [open, setOpen] = useState<string | null>(null);

  const load = useCallback(async () => {
    const r = await api.get<{ items: CollabListItem[] }>('/v1/connect/collaborations');
    if (r.ok && r.data) setItems(r.data.items);
  }, []);
  useEffect(() => { void load(); }, [load]);

  return (
    <div className="oi-page">
      <header style={{ marginBottom: 'var(--oi-space-5)' }}>
        <h1 className="oi-title">Collaborations</h1>
        <p className="oi-caption">
          Your authorized agents cooperating on one objective — every participant
          works under its own permissions, and every approval they need waits
          for you in one place.
        </p>
      </header>

      {!items && <SkeletonCard />}
      {items && items.length === 0 && (
        <EmptyState
          title="No collaborations yet"
          body="Ask a connected AI assistant to open an investigation — it can delegate bounded sub-tasks to your other agents."
        />
      )}

      {items?.map((c) => {
        const tone = STATUS_TONE[c.status];
        return (
          <div key={c.id}>
            <div className="oi-row" style={{
              justifyContent: 'space-between', gap: 'var(--oi-space-3)',
              padding: 'var(--oi-space-3) 0', borderBottom: '1px solid var(--oi-border-subtle)',
            }}>
              <span style={{ minWidth: 0 }}>
                <button type="button" className="oi-card-title" style={{
                  background: 'none', border: 'none', padding: 0, font: 'inherit',
                  cursor: 'pointer', textAlign: 'left',
                }} onClick={() => setOpen(open === c.id ? null : c.id)}>
                  {c.objective}
                </button>
                <span className="oi-caption">
                  {' · '}{c.coordinatorAgent.name} · {c._count.tasks} sub-task{c._count.tasks === 1 ? '' : 's'}
                  {' · '}{c.participants.length} agent{c.participants.length === 1 ? '' : 's'} · {rel(c.createdAt)}
                </span>
              </span>
              <span className="oi-row" style={{ gap: 'var(--oi-space-2)', flex: 'none' }}>
                <span className="oi-badge" style={{ color: tone.color, borderColor: 'currentColor' }}>{tone.label}</span>
                <Button variant="ghost" size="sm" onClick={() => setOpen(open === c.id ? null : c.id)}>
                  {open === c.id ? 'Close' : 'Open'}
                </Button>
              </span>
            </div>
            {open === c.id && <CollabDetail id={c.id} onChanged={load} />}
          </div>
        );
      })}
    </div>
  );
}
