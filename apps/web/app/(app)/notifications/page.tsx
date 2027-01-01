'use client';

import { useCallback, useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { EmptyState, FilterChip } from '@our-intel/ui';
import { ScreenStub } from '../../../components/screen-stub';
import { api, getToken } from '../../../lib/api';
import { onEvent } from '../../../lib/realtime';
import {
  IAlert, IBell, ICheckCircle, ICheck, IDigest, IExclaimCircle, IFeed,
  IMessages, IPin, IProfile, IRepost, IUpvote,
} from '../../../components/icons';

interface NotificationItem {
  id: string;
  kind: string;
  title: string;
  body?: string | null;
  targetType?: string | null;
  targetId?: string | null;
  readAt?: string | null;
  createdAt: string;
}

const KIND_ICON: Record<string, () => ReactNode> = {
  REPORT_UPDATE: () => <IFeed size={16} />,
  CONFIRMATION: () => <ICheck size={16} />,
  COMMENT: () => <IMessages size={16} />,
  REPLY: () => <IMessages size={16} />,
  FOLLOW: () => <IProfile size={16} />,
  SYSTEM: () => <IExclaimCircle size={16} />,
  INCIDENT: () => <IAlert size={16} />,
  REACTION: () => <IUpvote size={16} />,
  REPOST: () => <IRepost size={16} />,
  VERIFICATION: () => <ICheckCircle size={16} />,
  LOCATION_ALERT: () => <IPin size={16} />,
  TOPIC_ALERT: () => <IDigest size={16} />,
  INCIDENT_RESOLVED: () => <ICheckCircle size={16} />,
  EMERGENCY: () => <IAlert size={16} />,
};

const FILTERS = [
  { key: 'all', label: 'All' },
  { key: 'unread', label: 'Unread' },
] as const;

function relTime(iso?: string | null) {
  if (!iso) return '';
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 60) return 'now';
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 86400) return `${Math.floor(s / 3600)}h`;
  return `${Math.floor(s / 86400)}d`;
}

/**
 * Notifications — real list + live push over the /notifications socket
 * namespace. Incoming socket events prepend instantly; deliveries are
 * acked so the server can mark them DELIVERED.
 */
export default function NotificationsPage() {
  const router = useRouter();
  const [items, setItems] = useState<NotificationItem[]>([]);
  const [unread, setUnread] = useState(0);
  const [filter, setFilter] = useState<'all' | 'unread'>('all');
  const [cursor, setCursor] = useState<string | null>(null);
  const [signedIn, setSignedIn] = useState(false);
  const [live, setLive] = useState(false);

  const load = useCallback(async (cur?: string | null) => {
    const p = new URLSearchParams();
    if (cur) p.set('cursor', cur);
    const res = await api.get<{ items: NotificationItem[]; meta: { nextCursor?: string | null; unreadCount: number } }>(
      `/v1/notifications?${p}`);
    if (!res.ok || !res.data) return;
    setItems((prev) => {
      const merged = cur ? [...prev, ...res.data!.items] : res.data!.items;
      const seen = new Set<string>();
      return merged.filter((i) => (seen.has(i.id) ? false : (seen.add(i.id), true)));
    });
    setCursor(res.data.meta?.nextCursor ?? null);
    setUnread(res.data.meta?.unreadCount ?? 0);
  }, []);

  useEffect(() => {
    setSignedIn(!!getToken());
    void load();
    // Live channel — new notifications arrive without polling; ack each.
    const off = onEvent('notifications', 'notification', (e) => {
      setLive(true);
      const p = e.payload as { notificationId: string; kind: string; title: string; body?: string | null; targetType?: string | null; targetId?: string | null };
      setItems((prev) => prev.some((n) => n.id === p.notificationId) ? prev : [{
        id: p.notificationId, kind: p.kind, title: p.title, body: p.body,
        targetType: p.targetType, targetId: p.targetId,
        readAt: null, createdAt: e.at,
      }, ...prev]);
      setUnread((u) => u + 1);
      void api.post('/v1/notifications/deliveries/ack', { eventId: e.id });
    });
    return off;
  }, [load]);

  const markRead = async (n: NotificationItem) => {
    if (n.readAt) return;
    setItems((prev) => prev.map((i) => i.id === n.id ? { ...i, readAt: new Date().toISOString() } : i));
    setUnread((u) => Math.max(0, u - 1));
    await api.post(`/v1/notifications/${n.id}/read`);
  };

  const markAll = async () => {
    setItems((prev) => prev.map((i) => ({ ...i, readAt: i.readAt ?? new Date().toISOString() })));
    setUnread(0);
    await api.post('/v1/notifications/read-all');
  };

  const open = async (n: NotificationItem) => {
    await markRead(n);
    if (n.targetType === 'REPORT' && n.targetId) router.push(`/intel/${n.targetId}`);
    else if (n.targetType === 'USER' && n.targetId) router.push(`/u/${n.targetId}`);
    else if (n.targetType === 'INCIDENT' && n.targetId) router.push(`/incidents/${n.targetId}`);
    else if (n.targetType === 'BRIEFING') router.push('/briefing');
  };

  const visible = filter === 'unread' ? items.filter((i) => !i.readAt) : items;

  if (!signedIn) {
    return (
      <ScreenStub title="Notifications" purpose="Updates on your reports, areas and network.">
        <EmptyState icon={<IBell size={30} />} title="Sign in to see notifications"
          body="Report updates, confirmations, follows and area alerts land here."
          action={{ label: 'Sign in', onPress: () => router.push('/auth') }} />
      </ScreenStub>
    );
  }

  return (
    <ScreenStub
      title="Notifications"
      purpose="Updates on your reports, areas and network."
      actions={<>
        {live && <span className="oi-caption" title="Live socket connected">● live</span>}
        {unread > 0 && (
          <button className="oi-caption" style={{ border: 'none', background: 'none', cursor: 'pointer', color: 'var(--oi-accent-primary)' }}
            onClick={() => void markAll()}>
            Mark all read ({unread})
          </button>
        )}
      </>}
    >
      <div className="oi-row" style={{ marginBottom: 'var(--oi-space-3)' }}>
        {FILTERS.map((f) => (
          <FilterChip key={f.key} active={filter === f.key} onClick={() => setFilter(f.key)}>
            {f.label}{f.key === 'unread' && unread ? ` (${unread})` : ''}
          </FilterChip>
        ))}
      </div>

      {visible.length === 0 ? (
        <EmptyState icon={<IBell size={30} />} title="All caught up"
          body="Report updates, confirmations, follows and area alerts appear here." />
      ) : (
        <div className="oi-stack">
          {visible.map((n) => (
            <button
              key={n.id}
              className="oi-row"
              style={{
                justifyContent: 'space-between', textAlign: 'left', width: '100%',
                padding: 'var(--oi-space-3) 0', border: 'none', background: 'none',
                borderBottom: '1px solid var(--oi-border-subtle)', cursor: 'pointer',
                opacity: n.readAt ? 0.55 : 1,
              }}
              onClick={() => void open(n)}
            >
              <span aria-hidden="true" style={{ display: 'inline-flex', color: 'var(--oi-text-secondary)', alignSelf: 'center' }}>
                {(KIND_ICON[n.kind] ?? KIND_ICON.SYSTEM)()}
              </span>
              <span className="oi-stack" style={{ flex: 1, gap: 2 }}>
                <span className="oi-body-sm" style={{ fontWeight: n.readAt ? 400 : 600 }}>{n.title}</span>
                {n.body && <span className="oi-caption">{n.body}</span>}
              </span>
              <span className="oi-caption">{relTime(n.createdAt)}</span>
            </button>
          ))}
          {cursor && (
            <button className="oi-caption" style={{ border: 'none', background: 'none', cursor: 'pointer', color: 'var(--oi-accent-primary)', padding: 'var(--oi-space-3)' }}
              onClick={() => void load(cursor)}>
              Load older…
            </button>
          )}
        </div>
      )}
    </ScreenStub>
  );
}
