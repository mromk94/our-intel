import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { ConnectWebhook, ConnectWebhookDelivery } from '@prisma/client';
import dns from 'node:dns';
import http from 'node:http';
import https from 'node:https';
import { PrismaService } from '../../prisma/prisma.service';
import type { AppConfig } from '../../config/configuration';
import { NotificationDispatchService } from '../notifications/dispatch.service';
import { OutboxRelayService } from '../notifications/outbox-relay.service';
import {
  AUTO_DISABLE_SENTINEL, DELIVERY_BACKOFF_MIN, DELIVERY_MAX_ATTEMPTS,
  WebhooksService, isPrivateIp,
} from './webhooks.service';

const TICK_MS = 15_000;
const BATCH = 30;
/** Tick count between authorization_expiring sweeps (≈ hourly at 15s). */
const EXPIRY_SWEEP_EVERY = 240;

/**
 * Webhook delivery worker — sibling tick to the outbox relay. The relay
 * fans events out into connect_webhook_deliveries; this worker POSTs each
 * delivery, HMAC-signed (t,v1 in X-OI-Signature), with exponential
 * backoff. Nothing is silently dropped: terminal states are DELIVERED or
 * FAILED with the last error kept for the management surface. A webhook
 * failing persistently trips to AUTO_DISABLED (+ one owner notification).
 */
@Injectable()
export class WebhooksWorker implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger(WebhooksWorker.name);
  private timer: NodeJS.Timeout | null = null;
  private running = false;
  private ticks = 0;

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService<AppConfig, true>,
    private readonly webhooks: WebhooksService,
    private readonly relay: OutboxRelayService,
    private readonly dispatch: NotificationDispatchService,
  ) {}

  onModuleInit() {
    // Subscribe to the platform event stream — the single poller is the
    // outbox relay; we only enqueue matching deliveries from its rows.
    this.relay.addListener((evt) => this.webhooks.onOutboxEvent(evt));
    this.timer = setInterval(() => void this.tick(), TICK_MS);
    void this.tick();
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  async tick() {
    if (this.running) return;
    this.running = true;
    try {
      this.ticks += 1;
      await this.deliverDue();
      if (this.ticks % EXPIRY_SWEEP_EVERY === 0) {
        await this.webhooks.sweepExpiring().catch((e) =>
          this.log.warn(`expiry sweep failed: ${(e as Error).message}`));
      }
    } finally {
      this.running = false;
    }
  }

  async deliverDue(now = new Date()) {
    const due = await this.prisma.connectWebhookDelivery.findMany({
      where: { status: { in: ['QUEUED', 'RETRYING'] }, nextAttemptAt: { lte: now } },
      orderBy: { nextAttemptAt: 'asc' },
      take: BATCH,
      include: { webhook: true },
    });
    for (const d of due) {
      // Claim — bump the due date so a racing replica skips this row.
      const claimed = await this.prisma.connectWebhookDelivery.updateMany({
        where: { id: d.id, status: { in: ['QUEUED', 'RETRYING'] } },
        data: { status: 'RETRYING', nextAttemptAt: new Date(now.getTime() + 10 * 60_000) },
      });
      if (!claimed.count) continue;
      await this.attempt(d, d.webhook, now).catch((e) =>
        this.log.warn(`delivery ${d.id} bookkeeping failed: ${(e as Error).message}`));
    }
    return due.length;
  }

  private async attempt(d: ConnectWebhookDelivery, wh: ConnectWebhook, now: Date) {
    if (wh.status !== 'ACTIVE') {
      await this.prisma.connectWebhookDelivery.update({
        where: { id: d.id },
        data: { status: 'FAILED', error: `webhook ${wh.status.toLowerCase()}`, nextAttemptAt: now },
      });
      return;
    }
    const body = JSON.stringify(d.payload);
    const ts = Math.floor(Date.now() / 1000);
    const result = await this.post(wh.endpointUrl, body, {
      'Content-Type': 'application/json',
      'User-Agent': 'our-intel-webhooks/1.0',
      'X-OI-Event': d.eventType,
      'X-OI-Delivery': d.id,
      'X-OI-Timestamp': String(ts),
      'X-OI-Signature': this.webhooks.signatureHeader(wh.id, ts, body),
    });
    const attempts = d.attempts + 1;

    if (result.ok) {
      await this.prisma.$transaction([
        this.prisma.connectWebhookDelivery.update({
          where: { id: d.id },
          data: {
            status: 'DELIVERED', attempts, responseStatus: result.status,
            deliveredAt: new Date(), error: null,
          },
        }),
        this.prisma.connectWebhook.update({
          where: { id: wh.id },
          data: { consecutiveFailures: 0, lastSuccessAt: new Date() },
        }),
      ]);
      return;
    }

    const dead = attempts >= DELIVERY_MAX_ATTEMPTS;
    const nextAt = dead ? now : new Date(now.getTime() + DELIVERY_BACKOFF_MIN[Math.min(attempts, DELIVERY_BACKOFF_MIN.length) - 1] * 60_000);
    const consecutiveFailures = wh.consecutiveFailures + 1;
    const breaker = consecutiveFailures >= AUTO_DISABLE_SENTINEL;
    await this.prisma.$transaction([
      this.prisma.connectWebhookDelivery.update({
        where: { id: d.id },
        data: {
          status: dead ? 'FAILED' : 'RETRYING',
          attempts, responseStatus: result.status ?? null,
          error: result.error ?? `HTTP ${result.status ?? 'n/a'}`,
          nextAttemptAt: nextAt,
        },
      }),
      this.prisma.connectWebhook.update({
        where: { id: wh.id },
        data: {
          consecutiveFailures,
          lastFailureAt: new Date(),
          ...(breaker ? { status: 'AUTO_DISABLED' } : {}),
        },
      }),
    ]);
    if (breaker) {
      await this.dispatch.notify({
        userId: wh.userId, kind: 'SYSTEM',
        title: 'Webhook auto-disabled',
        body: `${wh.endpointUrl} failed ${consecutiveFailures} consecutive deliveries — re-enable it from your agents dashboard once the endpoint is healthy.`,
        targetType: 'USER', targetId: wh.userId,
        dedupeKey: `webhook:auto-disabled:${wh.id}`,
      });
      await this.prisma.auditLog.create({
        data: {
          actorId: wh.userId, action: 'connect.webhook.auto_disabled',
          targetType: 'connect_webhook', targetId: wh.id,
          metadata: { endpointUrl: wh.endpointUrl, consecutiveFailures },
        },
      });
    }
  }

  /**
   * POST with a DNS-level SSRF guard — the endpoint host is resolved now
   * (never trust registration-time resolution: DNS can be re-pointed) and
   * the socket's lookup returns only a public address. Redirects are NOT
   * followed — a 3xx to an internal host is a classic SSRF pivot, and a
   * signed event has no business redirecting anyway.
   */
  private post(
    rawUrl: string, body: string, headers: Record<string, string>,
  ): Promise<{ ok: boolean; status?: number; error?: string }> {
    return (async () => {
      const u = new URL(rawUrl);
      const addrs = await dns.promises.lookup(u.hostname, { all: true }).catch(() => []);
      const safe = addrs.filter((a) => !isPrivateIp(a.address));
      // Dev keeps loopback reachable for local receivers; production filters hard.
      const devOk = this.config.get('env', { infer: true }) !== 'production';
      if (!safe.length && !(devOk && addrs.length)) {
        return { ok: false, error: 'endpoint resolves to a private or reserved address' };
      }
      const picked = safe[0] ?? addrs[0];
      const mod = u.protocol === 'https:' ? https : http;
      const timeoutMs = this.config.get('webhooks', { infer: true }).timeoutMs;

      return await new Promise<{ ok: boolean; status?: number; error?: string }>((resolve) => {
        const req = mod.request(
          {
            protocol: u.protocol, hostname: u.hostname, port: u.port || undefined,
            path: `${u.pathname}${u.search}`, method: 'POST',
            headers: { ...headers, 'Content-Length': Buffer.byteLength(body) },
            // Node calls this with {all:true} — the callback takes the
            // addresses ARRAY in that mode; the SSRF filter already ran.
            lookup: (_h, _o, cb) => cb(null, [{ address: picked.address, family: picked.family }]),
            timeout: timeoutMs,
          },
          (res) => {
            res.resume(); // drain — only the status matters
            resolve({ ok: (res.statusCode ?? 0) >= 200 && (res.statusCode ?? 0) < 300, status: res.statusCode });
          },
        );
        req.on('timeout', () => { req.destroy(new Error('timeout')); });
        req.on('error', (e) => resolve({ ok: false, error: e.message.slice(0, 300) }));
        req.end(body);
      });
    })().catch((e) => ({ ok: false, error: (e as Error).message.slice(0, 300) }));
  }
}
