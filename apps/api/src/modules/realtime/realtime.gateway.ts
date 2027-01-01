import {
  OnGatewayConnection,
  OnGatewayDisconnect,
  OnGatewayInit,
  WebSocketGateway,
  WebSocketServer,
} from '@nestjs/websockets';
import { Logger, UnauthorizedException } from '@nestjs/common';
import { createHash, randomUUID } from 'node:crypto';
import type { Server, Socket } from 'socket.io';
import { PrismaService } from '../../prisma/prisma.service';
import { DiplomaticService } from '../diplomatic/diplomatic.service';
import { RealtimeService, REALTIME_NAMESPACES, type AuthedSocket, type RealtimeNamespace } from './realtime.service';

/**
 * Realtime gateway — one socket.io server, five authenticated namespaces:
 *   /feed          room: feed:global            (+ user:{id})
 *   /intel         rooms: intel:{reportId}      — diplomatic-checked on join
 *   /notifications room: user:{id} (auto)       — 'ack' frames recorded
 *   /messaging     rooms: conv:{conversationId} — membership-checked on join
 *   /live          room: live:global            — emergency/live broadcasts
 *
 * Auth mirrors AuthGuard: `auth.token` → sha256 → user_sessions.
 */
@WebSocketGateway({ path: '/rt', cors: { origin: true, credentials: true } })
export class RealtimeGateway implements OnGatewayInit, OnGatewayConnection, OnGatewayDisconnect {
  private readonly log = new Logger(RealtimeGateway.name);

  @WebSocketServer() server!: Server;

  constructor(
    private readonly prisma: PrismaService,
    private readonly diplomatic: DiplomaticService,
    private readonly realtime: RealtimeService,
  ) {}

  afterInit() {
    this.realtime.bind(this.server);
    for (const name of REALTIME_NAMESPACES) {
      const ns = this.server.of(`/${name}`);
      ns.use((socket, next) =>
        this.authenticate(socket).then(() => next(), (e) => next(e)));
      ns.on('connection', (socket) => this.onConnect(name, socket as AuthedSocket));
    }
  }

  private async authenticate(socket: Socket): Promise<void> {
    const token = (socket.handshake.auth?.token as string | undefined)
      ?? socket.handshake.headers.authorization?.replace(/^Bearer /, '');
    if (!token) throw new UnauthorizedException('Missing token');
    const session = await this.prisma.userSession.findUnique({
      where: { tokenHash: createHash('sha256').update(token).digest('hex') },
      include: { user: { select: { id: true, status: true, deletedAt: true } } },
    });
    if (!session || session.revokedAt || session.expiresAt < new Date()
      || session.user.status !== 'ACTIVE' || session.user.deletedAt) {
      throw new UnauthorizedException('Invalid session');
    }
    socket.data.userId = session.user.id;
  }

  private onConnect(ns: RealtimeNamespace, socket: AuthedSocket) {
    const userId = socket.data.userId;
    socket.join(`user:${userId}`);

    switch (ns) {
      case 'notifications':
        socket.on('ack', (p: { eventId?: string }) => {
          if (p?.eventId) this.realtime.handleAck(p.eventId, userId);
        });
        break;
      case 'feed':
        socket.join('feed:global');
        break;
      case 'live': {
        socket.join('live:global');
        // Per-broadcast rooms — access-checked; membership drives the
        // viewer count when no provider webhook is feeding it.
        // incidentId targets incident:{id} — the Incident Rooms channel.
        socket.on('subscribe', async (p: { broadcastId?: string; incidentId?: string }, ack?: (ok: unknown) => void) => {
          if (p?.incidentId) {
            const allowed = await this.canSeeIncident(p.incidentId, userId);
            if (allowed) socket.join(`incident:${p.incidentId}`);
            ack?.(allowed ? { ok: true } : { ok: false, error: 'not_permitted' });
            return;
          }
          const allowed = p?.broadcastId ? await this.canSeeBroadcast(p.broadcastId, userId) : false;
          if (allowed) {
            socket.join(`live:${p.broadcastId}`);
            await this.bumpViewer(p.broadcastId!, +1);
            socket.data.liveRooms = [...(socket.data.liveRooms ?? []), p.broadcastId];
          }
          ack?.(allowed ? { ok: true } : { ok: false, error: 'not_permitted' });
        });
        socket.on('unsubscribe', async (p: { broadcastId?: string; incidentId?: string }) => {
          if (p?.incidentId) {
            socket.leave(`incident:${p.incidentId}`);
            return;
          }
          if (!p?.broadcastId) return;
          socket.leave(`live:${p.broadcastId}`);
          socket.data.liveRooms = (socket.data.liveRooms ?? []).filter((r: string) => r !== p.broadcastId);
          await this.bumpViewer(p.broadcastId, -1);
        });
        break;
      }
      case 'intel':
        socket.on('subscribe', async (p: { reportId?: string }, ack?: (ok: unknown) => void) => {
          const allowed = p?.reportId ? await this.canSeeReport(p.reportId, userId) : false;
          if (allowed) socket.join(`intel:${p.reportId}`);
          ack?.(allowed ? { ok: true } : { ok: false, error: 'not_permitted' });
        });
        break;
      case 'messaging':
        socket.on('subscribe', async (p: { conversationId?: string }, ack?: (ok: unknown) => void) => {
          const member = p?.conversationId
            ? await this.prisma.conversationMember.findUnique({
                where: { conversationId_userId: { conversationId: p.conversationId, userId } },
                select: { id: true },
              })
            : null;
          if (member) socket.join(`conv:${p.conversationId}`);
          ack?.(member ? { ok: true } : { ok: false, error: 'not_a_member' });
        });
        break;
    }

    socket.emit('hello', {
      id: randomUUID(), type: 'session.ready', at: new Date().toISOString(),
      payload: { namespace: ns, userId },
    });
  }

  /** Report visibility — same diplomatic rule the REST layer enforces. */
  private async canSeeReport(reportId: string, userId: string): Promise<boolean> {
    const report = await this.prisma.intelReport.findFirst({
      where: { id: reportId, deletedAt: null },
      select: { countryId: true, visibility: true, authorId: true },
    });
    if (!report) return false;
    if (report.authorId === userId) return true;
    if (report.visibility !== 'PUBLIC') return false;
    const restricted = await this.diplomatic.restrictedCountryIds({ id: userId } as never);
    return !(report.countryId && restricted.includes(report.countryId));
  }

  /** Broadcast visibility — access tier + diplomatic fence. */
  private async canSeeBroadcast(broadcastId: string, userId: string): Promise<boolean> {
    const b = await this.prisma.liveBroadcast.findFirst({
      where: { id: broadcastId }, select: { access: true, hostId: true, countryId: true },
    });
    if (!b) return false;
    if (b.hostId === userId) return true;
    if (b.access === 'VERIFIED_ONLY') {
      const profile = await this.prisma.userProfile.findUnique({
        where: { userId }, select: { isVerified: true },
      });
      if (!profile?.isVerified) return false;
    }
    if (b.countryId) {
      const restricted = await this.diplomatic.restrictedCountryIds({ id: userId } as never);
      if (restricted.includes(b.countryId)) return false;
    }
    return true;
  }

  /** Incident-room visibility — the incident's country gates the fence. */
  private async canSeeIncident(incidentId: string, userId: string): Promise<boolean> {
    const i = await this.prisma.incident.findFirst({
      where: { id: incidentId, deletedAt: null },
      select: { countryId: true },
    });
    if (!i) return false;
    if (!i.countryId) return true;
    const restricted = await this.diplomatic.restrictedCountryIds({ id: userId } as never);
    return !restricted.includes(i.countryId);
  }

  private async bumpViewer(broadcastId: string, delta: number) {
    const b = await this.prisma.liveBroadcast.findFirst({
      where: { id: broadcastId }, select: { viewerCount: true, peakViewers: true, status: true },
    });
    if (!b || b.status !== 'LIVE') return;
    const count = Math.max(0, b.viewerCount + delta);
    const peak = Math.max(b.peakViewers, count);
    await this.prisma.liveBroadcast.update({
      where: { id: broadcastId }, data: { viewerCount: count, peakViewers: peak },
    });
    this.realtime.emitToRoom('live', `live:${broadcastId}`, {
      id: randomUUID(), type: 'broadcast.viewers',
      at: new Date().toISOString(), payload: { count, peak },
    });
  }

  handleConnection(_socket: Socket) { /* per-namespace connect handles auth */ }
  handleDisconnect(socket: Socket) {
    // Viewer-count bookkeeping for live rooms this socket held.
    for (const room of socket.data?.liveRooms ?? []) {
      void this.bumpViewer(room, -1);
    }
    this.log.debug(`disconnect ${socket.id} (${socket.data?.userId ?? 'anon'})`);
  }
}
