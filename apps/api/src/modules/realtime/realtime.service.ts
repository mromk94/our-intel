import { Injectable, Logger } from '@nestjs/common';
import type { Namespace, Server, Socket } from 'socket.io';

export const REALTIME_NAMESPACES = [
  'feed', 'intel', 'notifications', 'messaging', 'live',
] as const;
export type RealtimeNamespace = (typeof REALTIME_NAMESPACES)[number];

/** Every realtime event carries an id — clients dedupe on it. */
export interface RealtimeEvent<T = unknown> {
  id: string;
  type: string;
  at: string;
  payload: T;
}

/**
 * Transport-neutral emit surface — the notifications dispatcher and outbox
 * relay publish through here; the gateway owns the actual sockets.
 * `emitToUser` returns whether a live socket received the event so the
 * dispatcher can mark deliveries SENT vs leave them QUEUED.
 */
@Injectable()
export class RealtimeService {
  private readonly log = new Logger(RealtimeService.name);
  private io: Server | null = null;
  private ackHandler: ((eventId: string, userId: string) => void) | null = null;

  bind(io: Server) {
    this.io = io;
  }

  onAck(fn: (eventId: string, userId: string) => void) {
    this.ackHandler = fn;
  }

  /** Gateway calls this on a client 'ack' frame. */
  handleAck(eventId: string, userId: string) {
    this.ackHandler?.(eventId, userId);
  }

  emitToUser(ns: RealtimeNamespace, userId: string, event: RealtimeEvent): boolean {
    const n = this.ns(ns);
    if (!n) return false;
    const room = `user:${userId}`;
    const sockets = n.adapter.rooms.get(room);
    if (!sockets?.size) return false;
    n.to(room).emit(event.type, event);
    return true;
  }

  emitToRoom(ns: RealtimeNamespace, room: string, event: RealtimeEvent) {
    this.ns(ns)?.to(room).emit(event.type, event);
  }

  /** Fan-out to many users; returns userIds that had no live socket. */
  emitToUsers(ns: RealtimeNamespace, userIds: Iterable<string>, event: RealtimeEvent): string[] {
    const offline: string[] = [];
    for (const id of new Set(userIds)) {
      if (!this.emitToUser(ns, id, event)) offline.push(id);
    }
    return offline;
  }

  ns(name: RealtimeNamespace): Namespace | null {
    return this.io?.of(`/${name}`) ?? null;
  }

  /** Connection counts per namespace — queue/monitoring surface. */
  stats() {
    const out: Record<string, number> = {};
    for (const name of REALTIME_NAMESPACES) {
      out[name] = this.ns(name)?.sockets.size ?? 0;
    }
    return out;
  }
}

export type AuthedSocket = Socket & { data: { userId: string } };
