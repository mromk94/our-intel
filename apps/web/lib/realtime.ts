'use client';

import { io, type Socket } from 'socket.io-client';
import { getToken } from './api';

/**
 * Realtime client — connects to the API's authenticated socket.io
 * namespaces (/rt path). Reconnection + dedup are handled here; every event
 * carries `id` so late/duplicated deliveries can be dropped by the caller.
 */
const BASE =
  (typeof process !== 'undefined' && process.env.NEXT_PUBLIC_API_URL?.replace(/\/api$/, '')) ||
  'http://localhost:3001';

const sockets = new Map<string, Socket>();

export interface RealtimeEvent<T = unknown> {
  id: string;
  type: string;
  at: string;
  payload: T;
}

export function connect(
  namespace: 'feed' | 'intel' | 'notifications' | 'messaging' | 'live',
): Socket | null {
  const token = getToken();
  if (!token || typeof window === 'undefined') return null;
  const key = namespace;
  const existing = sockets.get(key);
  if (existing && !existing.disconnected) return existing;
  const s = io(`${BASE}/${namespace}`, {
    path: '/rt',
    auth: { token },
    transports: ['websocket'],
    reconnectionDelay: 1000,
    reconnectionDelayMax: 15000,
  });
  sockets.set(key, s);
  return s;
}

/** Subscribe with client-side event-id dedupe. Returns an unsubscribe fn. */
export function onEvent(
  namespace: 'feed' | 'intel' | 'notifications' | 'messaging' | 'live',
  event: string,
  handler: (e: RealtimeEvent) => void,
): () => void {
  const seen = new Set<string>();
  const s = connect(namespace);
  if (!s) return () => undefined;
  const listener = (e: RealtimeEvent) => {
    if (e?.id && seen.has(e.id)) return;
    if (e?.id) seen.add(e.id);
    handler(e);
  };
  s.on(event, listener);
  return () => { s.off(event, listener); };
}
