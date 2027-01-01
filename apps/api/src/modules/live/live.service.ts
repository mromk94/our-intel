import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { Prisma, User } from '@prisma/client';
import { assertNotRestricted } from '../../common/restrictions';
import { LIVE_STAFF } from '../../common/auth/staff-roles';
import { idOrPublicRef } from '../../common/identifiers';
import { PrismaService } from '../../prisma/prisma.service';
import { DiplomaticService } from '../diplomatic/diplomatic.service';
import { RealtimeService } from '../realtime/realtime.service';
import { LiveKitProvider } from './live.provider';


type GeoPrecision = 'HIDDEN' | 'AREA' | 'LOCALITY' | 'EXACT';

const BROADCAST_SELECT = {
  id: true, publicRef: true, title: true, description: true,
  status: true, precision: true, lat: true, lng: true,
  access: true, anonymousDisplay: true,
  recordingEnabled: true, allowReplay: true, replayUrl: true,
  viewerCount: true, peakViewers: true,
  startedAt: true, endedAt: true, createdAt: true,
  provider: true, roomName: true,
  country: { select: { id: true, iso2: true, name: true } },
  adminArea: { select: { id: true, name: true } },
  locality: { select: { id: true, name: true } },
  category: { select: { key: true, label: true } },
  linkedReport: { select: { id: true, publicRef: true, title: true, verificationStatus: true } },
  host: {
    select: {
      id: true, handle: true,
      profile: { select: { displayName: true, avatarUrl: true, isVerified: true } },
    },
  },
} satisfies Prisma.LiveBroadcastSelect;

type BroadcastRow = Prisma.LiveBroadcastGetPayload<{ select: typeof BROADCAST_SELECT }>;

/** Snap lat/lng to a display grid — never leak finer than permitted. */
function snap(v: number, deg: number): number {
  return Math.round(v / deg) * deg;
}

@Injectable()
export class LiveService {
  private readonly log = new Logger(LiveService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly diplomatic: DiplomaticService,
    private readonly realtime: RealtimeService,
    private readonly provider: LiveKitProvider,
  ) {}

  /** Strip/geo-degrade a row for output at the broadcaster's precision. */
  private present(row: BroadcastRow, viewer?: User) {
    const r = row as Record<string, unknown>;
    if (row.anonymousDisplay && row.host.id !== viewer?.id) r.host = null;
    const p: GeoPrecision = row.precision;
    if (p === 'HIDDEN' || row.lat == null || row.lng == null) {
      r.lat = null; r.lng = null;
    } else if (p === 'AREA') {
      r.lat = snap(row.lat, 0.5); r.lng = snap(row.lng, 0.5);
    } else if (p === 'LOCALITY') {
      r.lat = snap(row.lat, 0.01); r.lng = snap(row.lng, 0.01);
    }
    // roomName is provider plumbing — never expose it to viewers.
    delete r.roomName;
    delete r.provider;
    return row;
  }

  private async nextPublicRef(): Promise<string> {
    const year = new Date().getUTCFullYear();
    const [row] = await this.prisma.$queryRaw<[{ n: bigint }]>`
      SELECT count(*)::bigint AS n FROM live_broadcasts WHERE public_ref LIKE ${`LV-${year}-%`}`;
    return `LV-${year}-${String(Number(row.n) + 1).padStart(4, '0')}`;
  }

  private evt(type: string, payload: unknown) {
    return { id: randomUUID(), type, at: new Date().toISOString(), payload };
  }

  /**
   * Start broadcasting — the broadcast row is the source of truth;
   * the provider room mirrors it. Exact GPS is never mandatory: the
   * broadcaster picks HIDDEN/AREA/LOCALITY/EXACT and the API honors it
   * for every viewer-facing read.
   */
  async start(user: User, dto: {
    title: string; description?: string;
    categoryId?: string; countryId: string;
    adminAreaId?: string; localityId?: string;
    lat?: number; lng?: number;
    precision?: GeoPrecision;
    access?: 'PUBLIC' | 'AUTHENTICATED' | 'VERIFIED_ONLY';
    anonymousDisplay?: boolean;
    recordingEnabled?: boolean; allowReplay?: boolean;
    linkedReportId?: string;
  }) {
    await assertNotRestricted(this.prisma, user.id, 'POST_INTEL', {
      countryId: dto.countryId, adminAreaId: dto.adminAreaId, localityId: dto.localityId,
    });

    if (dto.linkedReportId) {
      const linked = await this.prisma.intelReport.findFirst({
        where: { ...idOrPublicRef(dto.linkedReportId), deletedAt: null },
        select: { id: true },
      });
      if (!linked) throw new BadRequestException('Linked Intel Report not found');
      dto.linkedReportId = linked.id;
    }

    const roomName = `live_${randomUUID().replace(/-/g, '')}`;
    const broadcast = await this.prisma.liveBroadcast.create({
      data: {
        publicRef: await this.nextPublicRef(),
        hostId: user.id,
        title: dto.title,
        description: dto.description ?? null,
        categoryId: dto.categoryId ?? null,
        countryId: dto.countryId,
        adminAreaId: dto.adminAreaId ?? null,
        localityId: dto.localityId ?? null,
        lat: dto.lat ?? null,
        lng: dto.lng ?? null,
        precision: dto.precision ?? 'LOCALITY',
        access: dto.access ?? 'PUBLIC',
        anonymousDisplay: dto.anonymousDisplay ?? false,
        recordingEnabled: dto.recordingEnabled ?? false,
        allowReplay: dto.allowReplay ?? true,
        linkedReportId: dto.linkedReportId ?? null,
        roomName,
      },
      select: BROADCAST_SELECT,
    });

    if (this.provider.isConfigured()) {
      try {
        await this.provider.createRoom(roomName, { emptyTimeoutSec: 600 });
        if (broadcast.recordingEnabled) {
          const egressId = await this.provider.startRecording(
            roomName, `live/${broadcast.id}/replay.mp4`,
          );
          if (egressId) {
            await this.prisma.liveBroadcast.update({
              where: { id: broadcast.id }, data: { egressId },
            });
          }
        }
      } catch (e) {
        this.log.warn(`provider room create failed: ${(e as Error).message}`);
      }
    }

    const out = this.present(broadcast, user) as Record<string, unknown>;
    this.realtime.emitToRoom('live', 'live:global', this.evt('broadcast.live', {
      ...out, host: broadcast.host,
    }));
    return { ...out, providerConfigured: this.provider.isConfigured() };
  }

  /** Host join token — re-fetchable while the broadcast is LIVE. */
  async hostToken(id: string, user: User) {
    const b = await this.findBroadcast(id);
    if (b.hostId !== user.id) throw new ForbiddenException('Only the host can publish this broadcast');
    if (b.status !== 'LIVE') throw new BadRequestException('Broadcast is not live');
    if (!this.provider.isConfigured()) {
      return { configured: false as const, token: null, url: null, room: null };
    }
    const grant = this.provider.grantToken({
      room: b.roomName, identity: user.id,
      displayName: `@${user.handle}`, role: 'host',
    });
    return { configured: true as const, ...grant, room: b.roomName };
  }

  /** Discovery feed — LIVE broadcasts + recent replays. */
  async feed(q: {
    cursor?: string; limit?: number;
    category?: string; country?: string; search?: string;
    status?: 'live' | 'replays' | 'all';
  }, viewer?: User) {
    const restricted = await this.diplomatic.restrictedCountryIds(viewer);
    const where: Prisma.LiveBroadcastWhereInput = {
      status: q.status === 'replays'
        ? { in: ['ENDED'] }
        : q.status === 'all' ? undefined : 'LIVE',
      ...(q.category ? { category: { key: q.category } } : {}),
      ...(q.country ? { country: { iso2: q.country.toUpperCase() } } : {}),
      ...(q.search ? { title: { contains: q.search, mode: 'insensitive' as const } } : {}),
      ...(restricted.length ? { OR: [{ countryId: { notIn: restricted } }, { countryId: null }] } : {}),
      ...(q.status === 'replays' ? { allowReplay: true, replayUrl: { not: null } } : {}),
    };
    const items = await this.prisma.liveBroadcast.findMany({
      where,
      select: BROADCAST_SELECT,
      orderBy: [{ viewerCount: 'desc' }, { createdAt: 'desc' }],
      take: (q.limit ?? 20) + 1,
      ...(q.cursor ? { cursor: { id: q.cursor }, skip: 1 } : {}),
    });
    const page = items.slice(0, q.limit ?? 20);
    return {
      items: page.map((r) => this.present(r, viewer)),
      nextCursor: items.length > (q.limit ?? 20) ? page[page.length - 1]?.id ?? null : null,
    };
  }

  /** Live map — broadcasts with coordinates degraded to precision. */
  async map(viewer?: User) {
    const restricted = await this.diplomatic.restrictedCountryIds(viewer);
    const items = await this.prisma.liveBroadcast.findMany({
      where: {
        status: 'LIVE', lat: { not: null }, lng: { not: null },
        precision: { not: 'HIDDEN' },
        ...(restricted.length ? { OR: [{ countryId: { notIn: restricted } }, { countryId: null }] } : {}),
      },
      select: BROADCAST_SELECT,
      take: 500,
    });
    return { items: items.map((r) => this.present(r, viewer)) };
  }

  private async findBroadcast(id: string) {
    const b = await this.prisma.liveBroadcast.findFirst({
      where: idOrPublicRef(id),
    });
    if (!b) throw new NotFoundException('Broadcast not found');
    return b;
  }

  async get(id: string, viewer?: User) {
    const b = await this.prisma.liveBroadcast.findFirst({
      where: idOrPublicRef(id),
      select: { ...BROADCAST_SELECT, hostId: true },
    });
    if (!b) throw new NotFoundException('Broadcast not found');
    await this.assertAccess(b, viewer);
    return this.present(b, viewer);
  }

  /** Access rules — AUTHENTICATED requires a session; VERIFIED_ONLY requires a verified profile. */
  private async assertAccess(b: { access: string; hostId: string }, viewer?: User) {
    if (viewer && b.hostId === viewer.id) return;
    if (b.access === 'AUTHENTICATED' && !viewer) {
      throw new ForbiddenException('Sign in to watch this broadcast');
    }
    if (b.access === 'VERIFIED_ONLY') {
      if (!viewer) throw new ForbiddenException('Sign in to watch this broadcast');
      const profile = await this.prisma.userProfile.findUnique({
        where: { userId: viewer.id }, select: { isVerified: true },
      });
      const staff = LIVE_STAFF.includes(viewer.role);
      if (!profile?.isVerified && !staff) {
        throw new ForbiddenException('This broadcast is limited to verified correspondents');
      }
    }
  }

  /** Viewer join — access-checked, returns a subscribe-only grant. */
  async join(id: string, viewer?: User) {
    const b = await this.findBroadcast(id);
    if (b.status !== 'LIVE') {
      // Replay path — no room to join; the URL is the answer.
      if (b.status === 'ENDED' && b.allowReplay && b.replayUrl) {
        return { status: 'REPLAY' as const, replayUrl: b.replayUrl };
      }
      throw new BadRequestException('Broadcast is not live');
    }
    await this.assertAccess(b, viewer);
    if (!this.provider.isConfigured()) {
      return { status: 'LIVE' as const, configured: false as const, token: null, url: null, room: null };
    }
    const grant = this.provider.grantToken({
      room: b.roomName,
      identity: viewer?.id ?? `anon-${randomUUID().slice(0, 8)}`,
      displayName: viewer ? `@${viewer.handle}` : 'viewer',
      role: 'viewer',
    });
    return { status: 'LIVE' as const, configured: true as const, ...grant, room: null };
  }

  /** Host ends their own broadcast — room deleted, replay materializes via egress webhook. */
  async end(id: string, user: User) {
    const b = await this.findBroadcast(id);
    if (b.hostId !== user.id) throw new ForbiddenException('Only the host can end this broadcast');
    if (b.status !== 'LIVE') return { status: b.status };
    return this.finishBroadcast(b.id, user.id, 'Host ended the broadcast');
  }

  /** Emergency termination — moderator intervention, staff-only, audited. */
  async terminate(id: string, staff: User, reason: string) {
    const b = await this.findBroadcast(id);
    if (b.status !== 'LIVE') return { status: b.status };
    const out = await this.finishBroadcast(b.id, staff.id, reason, true);
    await this.prisma.auditLog.create({
      data: {
        actorId: staff.id, action: 'moderation.broadcast_terminated',
        targetType: 'BROADCAST', targetId: b.id,
        metadata: { reason, publicRef: b.publicRef },
      },
    });
    return out;
  }

  private async finishBroadcast(id: string, actorId: string, reason: string, terminated = false) {
    const b = await this.prisma.liveBroadcast.update({
      where: { id },
      data: {
        status: terminated ? 'TERMINATED' : 'ENDED',
        endedAt: new Date(),
        ...(terminated ? { terminatedById: actorId, terminateReason: reason } : {}),
      },
    });
    if (this.provider.isConfigured()) {
      try {
        if (b.egressId) await this.provider.stopRecording(b.egressId);
        await this.provider.endRoom(b.roomName);
      } catch (e) {
        this.log.warn(`provider room end failed: ${(e as Error).message}`);
      }
    }
    this.realtime.emitToRoom('live', 'live:global',
      this.evt(terminated ? 'broadcast.terminated' : 'broadcast.ended', {
        id: b.id, publicRef: b.publicRef, reason: terminated ? reason : undefined,
      }));
    this.realtime.emitToRoom('live', `live:${b.id}`,
      this.evt(terminated ? 'broadcast.terminated' : 'broadcast.ended', {
        id: b.id, reason: terminated ? reason : undefined,
      }));
    return { status: b.status };
  }

  /** Recording controls — host toggles egress mid-broadcast. */
  async setRecording(id: string, user: User, enabled: boolean) {
    const b = await this.findBroadcast(id);
    if (b.hostId !== user.id) throw new ForbiddenException('Only the host controls recording');
    if (b.status !== 'LIVE') throw new BadRequestException('Broadcast is not live');
    if (enabled === b.recordingEnabled) return { recordingEnabled: enabled, egressId: b.egressId };

    let egressId = b.egressId;
    if (this.provider.isConfigured()) {
      try {
        if (enabled) {
          egressId = await this.provider.startRecording(b.roomName, `live/${b.id}/replay.mp4`);
        } else if (egressId) {
          await this.provider.stopRecording(egressId);
          egressId = null;
        }
      } catch (e) {
        this.log.warn(`provider egress toggle failed: ${(e as Error).message}`);
        throw new BadRequestException('Recording control unavailable — provider unreachable');
      }
    }
    await this.prisma.liveBroadcast.update({
      where: { id: b.id }, data: { recordingEnabled: enabled, egressId },
    });
    return { recordingEnabled: enabled, egressId };
  }

  /* ----------------------------- chat ----------------------------- */

  async postMessage(id: string, user: User | undefined, body: string, kind: 'CHAT' | 'QUESTION' = 'CHAT') {
    const b = await this.findBroadcast(id);
    if (b.status !== 'LIVE') throw new BadRequestException('Broadcast has ended');
    await this.assertAccess(b, user);
    const msg = await this.prisma.liveMessage.create({
      data: { broadcastId: b.id, authorId: user?.id ?? null, body, kind },
      include: { author: { select: { handle: true } } },
    });
    this.realtime.emitToRoom('live', `live:${b.id}`, this.evt(
      kind === 'QUESTION' ? 'broadcast.question' : 'broadcast.chat',
      { id: msg.id, kind, body, author: msg.author?.handle ?? null, at: msg.createdAt },
    ));
    return msg;
  }

  async messages(id: string, viewer?: User, limit = 50) {
    const b = await this.findBroadcast(id);
    await this.assertAccess(b, viewer);
    return this.prisma.liveMessage.findMany({
      where: { broadcastId: b.id, hiddenAt: null },
      orderBy: { createdAt: 'desc' },
      take: Math.min(limit, 200),
      include: { author: { select: { handle: true } } },
    });
  }

  /** Moderator: hide a chat message (audit trail preserved). */
  async hideMessage(messageId: string, staff: User) {
    const msg = await this.prisma.liveMessage.findUnique({ where: { id: messageId } });
    if (!msg) throw new NotFoundException('Message not found');
    await this.prisma.liveMessage.update({
      where: { id: messageId },
      data: { hiddenAt: new Date(), hiddenById: staff.id },
    });
    this.realtime.emitToRoom('live', `live:${msg.broadcastId}`,
      this.evt('broadcast.chat.hidden', { id: messageId }));
    return { id: messageId, hidden: true };
  }

  /** Moderator: eject a participant from the provider room. */
  async eject(id: string, staff: User, identity: string) {
    const b = await this.findBroadcast(id);
    if (!this.provider.isConfigured()) return { ejected: false, configured: false };
    await this.provider.removeParticipant(b.roomName, identity);
    await this.prisma.auditLog.create({
      data: {
        actorId: staff.id, action: 'moderation.broadcast_eject',
        targetType: 'BROADCAST', targetId: b.id, metadata: { identity },
      },
    });
    return { ejected: true };
  }

  /* ---------------------------- webhooks ---------------------------- */

  /** LiveKit webhook → viewer counts + room lifecycle. */
  async handleWebhook(event: {
    event?: string;
    room?: { name?: string; numParticipants?: number };
    participant?: { identity?: string };
    egressInfo?: { status?: string; fileResults?: { location?: string; filename?: string }[] };
  }) {
    const room = event.room?.name;
    if (!room) return;
    const b = await this.prisma.liveBroadcast.findFirst({ where: { roomName: room } });
    if (!b) return;

    switch (event.event) {
      case 'participant_joined':
      case 'participant_left': {
        const count = event.room?.numParticipants ?? 0;
        const peak = Math.max(b.peakViewers, count);
        await this.prisma.liveBroadcast.update({
          where: { id: b.id }, data: { viewerCount: count, peakViewers: peak },
        });
        this.realtime.emitToRoom('live', `live:${b.id}`,
          this.evt('broadcast.viewers', { count, peak }));
        break;
      }
      case 'room_finished': {
        if (b.status === 'LIVE') await this.finishBroadcast(b.id, b.hostId, 'Room closed');
        break;
      }
      case 'egress_ended': {
        const file = event.egressInfo?.fileResults?.[0];
        const url = file?.location ?? file?.filename;
        if (url && b.recordingEnabled) {
          await this.prisma.liveBroadcast.update({
            where: { id: b.id },
            data: { replayUrl: url.startsWith('http') ? url : `${process.env.S3_PUBLIC_URL ?? ''}/${url}` },
          });
          this.realtime.emitToRoom('live', 'live:global',
            this.evt('broadcast.replay', { id: b.id, publicRef: b.publicRef }));
        }
        break;
      }
    }
  }
}

