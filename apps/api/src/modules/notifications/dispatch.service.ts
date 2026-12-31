import { Inject, Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { NotificationFrequency, NotificationKind, TargetType } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { PrismaService } from '../../prisma/prisma.service';
import { RealtimeService } from '../realtime/realtime.service';
import { PUSH_PROVIDER, type PushProvider } from './push.provider';
import { allowsDelivery, parsePrefs } from './prefs';

export interface NotifyOpts {
  userId: string;
  kind: NotificationKind;
  title: string;
  body?: string;
  targetType?: TargetType;
  targetId?: string;
  /** Required for event-driven notifications — retried events can't double-notify. */
  dedupeKey?: string;
  /** Recipient-level preference (from their geo/topic follow row). */
  frequency?: NotificationFrequency;
}

const MAX_DELIVERY_ATTEMPTS = 5;
const DIGEST_PERIOD_MS = 3600_000;

/**
 * Notification dispatcher — creates the notification row + per-channel
 * deliveries, honoring per-kind toggles, mute, quiet hours (defer), digest
 * batching and emergency bypass. In-app rows appear immediately; deliveries
 * gate socket emit + push.
 */
@Injectable()
export class NotificationDispatchService {
  private readonly log = new Logger(NotificationDispatchService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly realtime: RealtimeService,
    @Inject(PUSH_PROVIDER) private readonly push: PushProvider,
  ) {}

  async notify(opts: NotifyOpts) {
    const prefs = parsePrefs(
      (await this.prisma.userPreferences.findUnique({
        where: { userId: opts.userId }, select: { notifications: true },
      }))?.notifications,
    );
    const { allowed, deferUntil } = allowsDelivery(prefs, opts.kind, opts.frequency ?? 'INSTANT');
    if (!allowed) return null;

    const notification = await this.prisma.notification.create({
      data: {
        userId: opts.userId, kind: opts.kind, title: opts.title,
        body: opts.body ?? null, targetType: opts.targetType ?? null,
        targetId: opts.targetId ?? null, dedupeKey: opts.dedupeKey ?? null,
      },
    }).catch((e: unknown) => {
      // Unique dedupe_key hit → this event was already delivered.
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') return null;
      throw e;
    });
    if (!notification) return null;

    const channels = await this.channelsFor(opts.userId);
    const deliverAfter = deferUntil
      ?? (opts.frequency === 'DIGEST' ? nextDigestTick() : null);
    for (const channel of channels) {
      await this.prisma.notificationDelivery.create({
        data: {
          notificationId: notification.id, channel,
          eventId: `evt_${randomUUID()}`, deliverAfter,
        },
      });
    }
    return notification;
  }

  /** SOCKET for everyone; PUSH when the user has a registered device token. */
  private async channelsFor(userId: string): Promise<string[]> {
    const devices = await this.prisma.userDevice.count({
      where: { userId, pushToken: { not: null } },
    });
    return devices > 0 ? ['SOCKET', 'PUSH'] : ['SOCKET'];
  }

  /**
   * Deliver everything due — called on every relay tick and after notify()
   * for instant rows. Retries failures up to MAX_DELIVERY_ATTEMPTS.
   */
  async deliverDue(now = new Date()): Promise<{ sent: number; failed: number }> {
    const due = await this.prisma.notificationDelivery.findMany({
      where: {
        status: 'QUEUED',
        OR: [{ deliverAfter: null }, { deliverAfter: { lte: now } }],
      },
      take: 100,
      include: { notification: { select: { userId: true, kind: true, title: true, body: true, targetType: true, targetId: true } } },
    });
    let sent = 0, failed = 0;
    for (const d of due) {
      try {
        if (d.channel === 'SOCKET') {
          const n = d.notification;
          const reached = this.realtime.emitToUser('notifications', n.userId, {
            id: d.eventId, type: 'notification', at: new Date().toISOString(),
            payload: {
              notificationId: d.notificationId, kind: n.kind, title: n.title,
              body: n.body, targetType: n.targetType, targetId: n.targetId,
            },
          });
          // No live socket → stays meaningful: mark SENT (in-app row exists;
          // socket emit is best-effort), not a failure.
          void reached;
        } else {
          const devices = await this.prisma.userDevice.findMany({
            where: { userId: d.notification.userId, pushToken: { not: null } },
            select: { pushToken: true },
          });
          for (const dev of devices) {
            const res = await this.push.send(dev.pushToken!, {
              title: d.notification.title, body: d.notification.body ?? undefined,
              data: { notificationId: d.notificationId, eventId: d.eventId },
            });
            if (!res.ok) throw new Error(res.error ?? 'push_failed');
          }
        }
        await this.prisma.notificationDelivery.update({
          where: { id: d.id }, data: { status: 'SENT', attempts: { increment: 1 } },
        });
        sent++;
      } catch (e) {
        const attempts = d.attempts + 1;
        await this.prisma.notificationDelivery.update({
          where: { id: d.id },
          data: {
            attempts,
            lastError: (e as Error).message,
            status: attempts >= MAX_DELIVERY_ATTEMPTS ? 'FAILED' : 'QUEUED',
          },
        });
        failed++;
      }
    }
    return { sent, failed };
  }

  /** Client ack → DELIVERED. Only the owning user can ack. */
  async ackDelivery(eventId: string, userId: string) {
    const d = await this.prisma.notificationDelivery.findFirst({
      where: { eventId },
      include: { notification: { select: { userId: true } } },
    });
    if (!d || d.notification.userId !== userId) return false;
    await this.prisma.notificationDelivery.update({
      where: { id: d.id },
      data: { status: 'DELIVERED', ackedAt: new Date() },
    });
    return true;
  }

  /** Queue + delivery monitoring surface. */
  async queueStats() {
    const [pending, deliveries, oldest] = await Promise.all([
      this.prisma.outboxEvent.count({ where: { processedAt: null } }),
      this.prisma.notificationDelivery.groupBy({ by: ['status'], _count: true }),
      this.prisma.outboxEvent.findFirst({
        where: { processedAt: null },
        orderBy: { occurredAt: 'asc' },
        select: { occurredAt: true },
      }),
    ]);
    return {
      outboxPending: pending,
      outboxOldestPendingAt: oldest?.occurredAt ?? null,
      deliveries: Object.fromEntries(deliveries.map((d) => [d.status, d._count])),
      sockets: this.realtime.stats(),
    };
  }
}

/** Digest deliveries fire on the next hour boundary. */
function nextDigestTick(): Date {
  return new Date(Math.ceil(Date.now() / DIGEST_PERIOD_MS) * DIGEST_PERIOD_MS);
}
