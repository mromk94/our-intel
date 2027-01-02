import { BadRequestException, ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { OutboxEvent, Prisma, User } from '@prisma/client';
import { createHash, createHmac, randomUUID } from 'node:crypto';
import dns from 'node:dns';
import net from 'node:net';
import { PrismaService } from '../../prisma/prisma.service';
import type { AppConfig } from '../../config/configuration';
import { DiplomaticService } from '../diplomatic/diplomatic.service';
import { ConnectionsService } from './connections.service';
import type { AgentContext } from './credentials.service';

/** External event taxonomy — what agents subscribe to. */
export const WEBHOOK_EVENTS = [
  'report.created', 'report.updated', 'report.status_changed', 'report.verified',
  'report.resolved', 'report.needs_corroboration',
  'incident.created', 'incident.updated', 'incident.resolved',
  'location.alert', 'location.incident_detected',
  'agent.connected', 'agent.disconnected', 'agent.permission_changed',
  'agent.authorization_expiring', 'agent.task_completed', 'agent.task_failed',
] as const;
export type WebhookEventName = (typeof WEBHOOK_EVENTS)[number];

const EVENT_SET = new Set<string>(WEBHOOK_EVENTS);
/** Location events are meaningless without a geo filter — enforced at registration. */
const GEO_EVENTS = new Set(['location.alert', 'location.incident_detected']);
/** Agent lifecycle events only ever reach the connection's own webhooks. */
const AGENT_EVENTS = new Set(WEBHOOK_EVENTS.filter((e) => e.startsWith('agent.')));

/** Internal outbox type → external names (location fan-out rides the same row). */
const EVENT_MAP: Record<string, WebhookEventName[]> = {
  'intel.report.published':               ['report.created', 'location.alert'],
  'intel.report.updated':                 ['report.updated', 'location.alert'],
  'intel.report.removed':                 ['report.status_changed', 'location.alert'],
  'intel.report.verification_changed':    ['report.status_changed', 'location.alert'],
  'intel.report.corroboration_requested': ['report.needs_corroboration', 'location.alert'],
  'incident.created':          ['incident.created', 'location.incident_detected'],
  'incident.update_posted':    ['incident.updated'],
  'incident.status_changed':   ['incident.updated'],
  'incident.report_linked':    ['incident.updated'],
  'incident.comment.added':    ['incident.updated'],
  'incident.resolved':         ['incident.resolved'],
  'connect.agent.connected':            ['agent.connected'],
  'connect.agent.disconnected':         ['agent.disconnected'],
  'connect.agent.permission_changed':   ['agent.permission_changed'],
  'connect.agent.authorization_expiring': ['agent.authorization_expiring'],
  'connect.agent.task_completed':       ['agent.task_completed'],
  'connect.agent.task_failed':          ['agent.task_failed'],
};

export interface WebhookFilters {
  countryIds?: string[];
  adminAreaIds?: string[];
  localityIds?: string[];
  landmarkIds?: string[];
  categoryKeys?: string[];
  q?: string;
}

const MAX_PER_CONNECTION = 10;
const MAX_PER_USER = 20;
const MAX_EVENTS_PER_WEBHOOK = WEBHOOK_EVENTS.length;
const MAX_URL_LEN = 2048;

/** Retry schedule after the Nth failed attempt (minutes). */
export const DELIVERY_BACKOFF_MIN = [1, 5, 15, 60, 240, 720, 1440, 2880];
export const DELIVERY_MAX_ATTEMPTS = DELIVERY_BACKOFF_MIN.length;
/** Consecutive delivery failures before the circuit breaker trips. */
export const AUTO_DISABLE_SENTINEL = 20;

/** Public-IP check — SSRF guard shared by registration + delivery. */
export function isPrivateIp(ip: string): boolean {
  if (net.isIPv4(ip)) {
    const o = ip.split('.').map(Number);
    return (
      o[0] === 0 || o[0] === 10 || o[0] === 127 ||
      (o[0] === 169 && o[1] === 254) ||
      (o[0] === 172 && o[1] >= 16 && o[1] <= 31) ||
      (o[0] === 192 && o[1] === 168) ||
      (o[0] === 192 && o[1] === 0 && o[2] === 0) ||
      (o[0] === 100 && o[1] >= 64 && o[1] <= 127) ||
      (o[0] === 198 && (o[1] === 18 || o[1] === 19)) ||
      o[0] === 192 && o[1] === 0 && o[2] === 2 ||
      (o[0] === 198 && o[1] === 51 && o[2] === 100) ||
      (o[0] === 203 && o[1] === 0 && o[2] === 113) ||
      o[0] >= 224
    );
  }
  if (net.isIPv6(ip)) {
    const low = ip.toLowerCase();
    if (low === '::' || low === '::1') return true;
    if (low.startsWith('::ffff:')) return isPrivateIp(low.slice(7));
    const first = parseInt(low.split(':')[0] || '0', 16);
    // fc00::/7 unique-local, fe80::/10 link-local, 2001:db8::/32 documentation
    if ((first & 0xfe00) === 0xfc00) return true;
    if ((first & 0xffc0) === 0xfe80) return true;
    if (first === 0x2001 && low.split(':')[1] === 'db8') return true;
    return false;
  }
  return true; // unparseable → treat as unsafe
}

/**
 * Parse + validate a webhook endpoint. HTTPS-only outside development;
 * no credentials, no IP literals, and every resolved address must be
 * public. Delivery re-checks DNS at send time (fresh resolution → the
 * SSRF guard can't be bypassed by re-pointing after registration).
 */
export async function assertSafeEndpoint(raw: string, devOk: boolean): Promise<URL> {
  if (!raw || raw.length > MAX_URL_LEN) {
    throw new BadRequestException('Endpoint URL is required (max 2048 chars)');
  }
  let url: URL;
  try { url = new URL(raw); } catch {
    throw new BadRequestException('Endpoint URL is not a valid URL');
  }
  if (url.username || url.password) {
    throw new BadRequestException('Endpoint URL must not contain credentials');
  }
  const host = url.hostname.toLowerCase();
  const loopback = host === 'localhost' || host === '127.0.0.1' || host === '::1' || host === '[::1]';
  if (url.protocol === 'https:') {
    // fine
  } else if (url.protocol === 'http:' && devOk && loopback) {
    // dev-only plaintext loopback
  } else {
    throw new BadRequestException(devOk
      ? 'Endpoint must use HTTPS (HTTP is allowed only for localhost in development)'
      : 'Endpoint must use HTTPS');
  }
  // Dev loopback shortcuts the DNS gate — local receivers resolve private by design.
  if (devOk && loopback) return url;
  if (net.isIP(host.replace(/^\[|\]$/g, ''))) {
    const ip = host.replace(/^\[|\]$/g, '');
    if (isPrivateIp(ip)) {
      throw new BadRequestException('Endpoint resolves to a private or reserved address');
    }
  }
  // Resolve once at registration — fail fast on dead/private endpoints.
  const addrs = await dns.promises.lookup(host, { all: true }).catch(() => [] as { address: string }[]);
  if (!addrs.length) throw new BadRequestException('Endpoint hostname does not resolve');
  if (addrs.every((a) => isPrivateIp(a.address))) {
    throw new BadRequestException('Endpoint resolves to a private or reserved address');
  }
  return url;
}

const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');

/**
 * Webhook subscriptions — agents register push endpoints for platform
 * events instead of polling. Delivery rides the transactional outbox:
 * an outbox listener fans each platform event out to matching
 * subscriptions; a sibling worker signs + POSTs with exponential backoff.
 *
 * Privacy contract: payloads carry public report/incident fields only.
 * Coordinates ship only when the subscription was registered with
 * precise:true AND the connection still holds locations:precise.
 * Agent-lifecycle events are scoped — only the connection's own
 * webhooks ever see its connect/disconnect/permission events.
 * The delegating user's diplomatic restrictions apply to every delivery.
 */
@Injectable()
export class WebhooksService {
  private readonly log = new Logger(WebhooksService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService<AppConfig, true>,
    private readonly diplomatic: DiplomaticService,
    private readonly connections: ConnectionsService,
  ) {}

  /* ------------------------------------------------------ management */

  private get devOk() {
    return this.config.get('env', { infer: true }) !== 'production';
  }

  /** Deterministic per-webhook signing secret — recomputed from the master
   *  key, never stored. Hash on the row verifies a presented secret. */
  private signingSecretFor(webhookId: string) {
    const master = this.config.get('webhooks', { infer: true }).signingSecret;
    return `oi_whsec_${createHmac('sha256', master).update(`whsec:${webhookId}`).digest('hex')}`;
  }

  signatureHeader(webhookId: string, timestamp: number, body: string) {
    const secret = this.signingSecretFor(webhookId);
    const sig = createHmac('sha256', secret).update(`${timestamp}.${body}`).digest('hex');
    return `t=${timestamp},v1=${sig}`;
  }

  private validateFilters(f: WebhookFilters | undefined, events: string[]) {
    const filters: WebhookFilters = {};
    if (!f) {
      if (events.some((e) => GEO_EVENTS.has(e))) {
        throw new BadRequestException('location.* subscriptions require a geographic filter (countryIds/adminAreaIds/localityIds/landmarkIds)');
      }
      return null;
    }
    for (const k of ['countryIds', 'adminAreaIds', 'localityIds', 'landmarkIds'] as const) {
      const v = f[k];
      if (v !== undefined) {
        if (!Array.isArray(v) || v.length > 50 || v.some((x) => typeof x !== 'string' || !x)) {
          throw new BadRequestException(`${k} must be an array of up to 50 ids`);
        }
        filters[k] = v;
      }
    }
    if (f.categoryKeys !== undefined) {
      if (!Array.isArray(f.categoryKeys) || f.categoryKeys.length > 50 || f.categoryKeys.some((x) => typeof x !== 'string')) {
        throw new BadRequestException('categoryKeys must be an array of up to 50 keys');
      }
      filters.categoryKeys = f.categoryKeys;
    }
    if (f.q !== undefined) {
      if (typeof f.q !== 'string' || f.q.length > 100) {
        throw new BadRequestException('q must be a string of up to 100 chars');
      }
      if (f.q.trim()) filters.q = f.q.trim().toLowerCase();
    }
    const geoKeys = ['countryIds', 'adminAreaIds', 'localityIds', 'landmarkIds'] as const;
    if (events.some((e) => GEO_EVENTS.has(e)) && !geoKeys.some((k) => filters[k]?.length)) {
      throw new BadRequestException('location.* subscriptions require a geographic filter (countryIds/adminAreaIds/localityIds/landmarkIds)');
    }
    return filters;
  }

  private validateEvents(events: string[]) {
    if (!Array.isArray(events) || !events.length) {
      throw new BadRequestException('At least one event subscription is required');
    }
    if (events.length > MAX_EVENTS_PER_WEBHOOK) {
      throw new BadRequestException(`At most ${MAX_EVENTS_PER_WEBHOOK} event subscriptions per webhook`);
    }
    const unknown = events.filter((e) => !EVENT_SET.has(e));
    if (unknown.length) {
      throw new BadRequestException(`Unknown event names: ${unknown.join(', ')} — supported: ${WEBHOOK_EVENTS.join(', ')}`);
    }
    return [...new Set(events)];
  }

  private async assertCaps(userId: string, connectionId: string) {
    const [perConn, perUser] = await Promise.all([
      this.prisma.connectWebhook.count({ where: { connectionId, status: { not: 'DISABLED' } } }),
      this.prisma.connectWebhook.count({ where: { userId, status: { not: 'DISABLED' } } }),
    ]);
    if (perConn >= MAX_PER_CONNECTION) {
      throw new BadRequestException(`At most ${MAX_PER_CONNECTION} webhooks per connection`);
    }
    if (perUser >= MAX_PER_USER) {
      throw new BadRequestException(`At most ${MAX_PER_USER} webhooks per account`);
    }
  }

  private async ownedByUser(user: User, id: string) {
    const wh = await this.prisma.connectWebhook.findUnique({
      where: { id }, include: { agent: { select: { clientId: true, name: true, provider: true } } },
    });
    if (!wh || wh.userId !== user.id) throw new NotFoundException('Webhook not found');
    return wh;
  }

  private async ownedByAgent(ctx: AgentContext, id: string) {
    const wh = await this.prisma.connectWebhook.findUnique({ where: { id } });
    if (!wh || wh.connectionId !== ctx.connection.id) throw new NotFoundException('Webhook not found');
    return wh;
  }

  private present(wh: {
    id: string; endpointUrl: string; events: string[]; filters: unknown; precise: boolean;
    status: string; consecutiveFailures: number; lastSuccessAt: Date | null;
    lastFailureAt: Date | null; createdAt: Date; updatedAt: Date;
    agent?: { clientId: string; name: string; provider: string } | null;
  }) {
    return {
      id: wh.id, endpointUrl: wh.endpointUrl, events: wh.events,
      filters: wh.filters ?? null, precise: wh.precise, status: wh.status,
      consecutiveFailures: wh.consecutiveFailures,
      lastSuccessAt: wh.lastSuccessAt, lastFailureAt: wh.lastFailureAt,
      createdAt: wh.createdAt, updatedAt: wh.updatedAt,
      ...(wh.agent ? { agent: wh.agent } : {}),
    };
  }

  /**
   * Register — user path owns the connection; agent path IS the
   * connection. Returns the signing secret exactly once.
   */
  async register(
    owner: { userId: string; agentId: string; connectionId: string },
    input: { endpointUrl: string; events: string[]; filters?: WebhookFilters; precise?: boolean },
  ) {
    const events = this.validateEvents(input.events);
    const filters = this.validateFilters(input.filters, events);
    if (input.precise && !(await this.connections.checkScope(owner.connectionId, 'locations:precise'))) {
      throw new ForbiddenException('precise payloads require the locations:precise grant on this connection');
    }
    await this.assertCaps(owner.userId, owner.connectionId);
    await assertSafeEndpoint(input.endpointUrl, this.devOk);

    // Client-side id — the signing secret derives from it, so it must be
    // known before insert (single write, no placeholder row).
    const id = randomUUID();
    const secret = this.signingSecretFor(id);
    const wh = await this.prisma.connectWebhook.create({
      data: {
        id,
        userId: owner.userId, agentId: owner.agentId, connectionId: owner.connectionId,
        endpointUrl: input.endpointUrl,
        events, filters: (filters ?? undefined) as Prisma.InputJsonValue | undefined,
        precise: Boolean(input.precise),
        secretHash: sha256(secret),
      },
    });
    return { ...this.present(wh), signingSecret: secret };
  }

  registerForUser(user: User, connectionId: string, input: Parameters<WebhooksService['register']>[1]) {
    return this.connections.getOwned(user, connectionId).then((conn) =>
      this.register({ userId: user.id, agentId: conn.agentId, connectionId: conn.id }, input));
  }

  registerForAgent(ctx: AgentContext, input: Parameters<WebhooksService['register']>[1]) {
    return this.register(
      { userId: ctx.user.id, agentId: ctx.agent.id, connectionId: ctx.connection.id }, input);
  }

  listMine(userId: string) {
    return this.prisma.connectWebhook.findMany({
      where: { userId },
      include: { agent: { select: { clientId: true, name: true, provider: true } } },
      orderBy: { createdAt: 'desc' },
    }).then((rows) => rows.map((r) => this.present(r)));
  }

  async listForAgent(ctx: AgentContext) {
    const rows = await this.prisma.connectWebhook.findMany({
      where: { connectionId: ctx.connection.id }, orderBy: { createdAt: 'desc' },
    });
    return rows.map((r) => this.present(r));
  }

  private async patch(
    wh: { id: string; connectionId: string },
    input: { endpointUrl?: string; events?: string[]; filters?: WebhookFilters; precise?: boolean; status?: string },
  ) {
    const data: Record<string, unknown> = {};
    if (input.endpointUrl !== undefined) {
      await assertSafeEndpoint(input.endpointUrl, this.devOk);
      data.endpointUrl = input.endpointUrl;
    }
    if (input.events !== undefined) data.events = this.validateEvents(input.events);
    if (input.filters !== undefined) {
      data.filters = (this.validateFilters(
        input.filters, (input.events ?? await this.currentEvents(wh.id)) as string[],
      ) ?? null) as Prisma.InputJsonValue | null;
    }
    if (input.precise !== undefined) {
      if (input.precise && !(await this.connections.checkScope(wh.connectionId, 'locations:precise'))) {
        throw new ForbiddenException('precise payloads require the locations:precise grant on this connection');
      }
      data.precise = input.precise;
    }
    if (input.status !== undefined) {
      if (!['ACTIVE', 'DISABLED'].includes(input.status)) {
        throw new BadRequestException('status must be ACTIVE or DISABLED');
      }
      data.status = input.status;
      if (input.status === 'ACTIVE') data.consecutiveFailures = 0;
    }
    if (!Object.keys(data).length) throw new BadRequestException('Nothing to update');
    return this.present(await this.prisma.connectWebhook.update({ where: { id: wh.id }, data }));
  }

  private async currentEvents(id: string) {
    const wh = await this.prisma.connectWebhook.findUnique({ where: { id }, select: { events: true } });
    return wh?.events ?? [];
  }

  async updateForUser(user: User, id: string, input: Parameters<WebhooksService['patch']>[1]) {
    return this.patch(await this.ownedByUser(user, id), input);
  }

  async updateForAgent(ctx: AgentContext, id: string, input: Parameters<WebhooksService['patch']>[1]) {
    return this.patch(await this.ownedByAgent(ctx, id), input);
  }

  async removeForUser(user: User, id: string) {
    const wh = await this.ownedByUser(user, id);
    await this.prisma.connectWebhook.delete({ where: { id: wh.id } });
    return { deleted: true };
  }

  async removeForAgent(ctx: AgentContext, id: string) {
    const wh = await this.ownedByAgent(ctx, id);
    await this.prisma.connectWebhook.delete({ where: { id: wh.id } });
    return { deleted: true };
  }

  private async deliveriesFor(webhookId: string, limit = 50) {
    return this.prisma.connectWebhookDelivery.findMany({
      where: { webhookId },
      orderBy: { createdAt: 'desc' },
      take: Math.min(limit, 200),
      select: {
        id: true, eventId: true, eventType: true, status: true, attempts: true,
        responseStatus: true, error: true, nextAttemptAt: true, deliveredAt: true, createdAt: true,
      },
    });
  }

  async historyForUser(user: User, id: string, limit?: number) {
    const wh = await this.ownedByUser(user, id);
    return { webhook: this.present(wh), deliveries: await this.deliveriesFor(wh.id, limit) };
  }

  async historyForAgent(ctx: AgentContext, id: string, limit?: number) {
    const wh = await this.ownedByAgent(ctx, id);
    return { webhook: this.present(wh), deliveries: await this.deliveriesFor(wh.id, limit) };
  }

  /** Synthetic ping — rides the same worker, proves the pipeline end-to-end. */
  async test(webhookId: string) {
    const wh = await this.prisma.connectWebhook.findUnique({ where: { id: webhookId } });
    if (!wh) throw new NotFoundException('Webhook not found');
    const body = {
      id: `test:${wh.id}:${Date.now()}`,
      event: 'webhook.test',
      created: new Date().toISOString(),
      data: { webhookId: wh.id, message: 'OUR INTEL webhook test delivery' },
    };
    const d = await this.prisma.connectWebhookDelivery.create({
      data: {
        webhookId: wh.id, eventId: body.id, eventType: 'webhook.test',
        payload: body as unknown as Prisma.InputJsonValue, nextAttemptAt: new Date(),
      },
    });
    return { queued: true, deliveryId: d.id };
  }

  async testForUser(user: User, id: string) {
    const wh = await this.ownedByUser(user, id);
    return this.test(wh.id);
  }

  async testForAgent(ctx: AgentContext, id: string) {
    const wh = await this.ownedByAgent(ctx, id);
    return this.test(wh.id);
  }

  /* ------------------------------------------------- event fan-out */

  /** External names an outbox event expands to (payload-conditional). */
  private externalNames(evt: OutboxEvent): WebhookEventName[] {
    const base = [...(EVENT_MAP[evt.eventType] ?? [])];
    const p = evt.payload as Record<string, unknown> | null;
    if (evt.eventType === 'intel.report.verification_changed' && p?.to === 'VERIFIED') {
      base.push('report.verified');
    }
    return base;
  }

  /**
   * Outbox listener — for every platform event, enqueue one delivery per
   * matching subscription. The (webhook, eventId, eventType) unique index
   * makes retries idempotent: a relay retry can never double-enqueue.
   */
  async onOutboxEvent(evt: OutboxEvent) {
    const externals = this.externalNames(evt);
    if (!externals.length) return;
    const webhooks = await this.prisma.connectWebhook.findMany({
      where: { status: 'ACTIVE', events: { hasSome: externals } },
    });
    if (!webhooks.length) return;

    // Hydrate the resource once per event — cached across webhooks.
    let resource: ResourceSnapshot | null | undefined;
    const hydrate = async () => {
      if (resource === undefined) resource = await this.hydrate(evt);
      return resource;
    };
    // Per-user diplomatic restrictions — cached per event.
    const restrictedBy = new Map<string, Promise<string[]>>();
    const restrictedFor = (userId: string) => {
      if (!restrictedBy.has(userId)) {
        restrictedBy.set(userId, (async () => {
          const u = await this.prisma.user.findUnique({ where: { id: userId } });
          return this.diplomatic.restrictedCountryIds(u);
        })());
      }
      return restrictedBy.get(userId)!;
    };

    for (const wh of webhooks) {
      const isAgentEvent = evt.eventType.startsWith('connect.');
      if (isAgentEvent) {
        // Scoped — only the involved connection's webhooks hear its lifecycle.
        const connId = evt.aggregateType === 'CONNECT_CONNECTION'
          ? evt.aggregateId : (evt.payload as Record<string, unknown>)?.connectionId;
        if (wh.connectionId !== connId) continue;
        const externalsForWh = externals.filter((e) => wh.events.includes(e));
        await this.enqueue(wh, evt, externalsForWh, { agentEvent: true });
        continue;
      }
      const snap = await hydrate();
      if (!snap) continue;
      // The delegating user's diplomatic restrictions gate every delivery.
      if (snap.countryId && (await restrictedFor(wh.userId)).includes(snap.countryId)) continue;
      const externalsForWh = externals.filter((e) => {
        if (!wh.events.includes(e)) return false;
        if (GEO_EVENTS.has(e) && !this.geoMatch(wh.filters as WebhookFilters | null, snap)) return false;
        return this.filtersMatch(wh.filters as WebhookFilters | null, snap);
      });
      await this.enqueue(wh, evt, externalsForWh, { snap });
    }
  }

  private geoMatch(f: WebhookFilters | null | undefined, snap: ResourceSnapshot) {
    if (!f) return false;
    return Boolean(
      (f.countryIds?.length && snap.countryId && f.countryIds.includes(snap.countryId)) ||
      (f.adminAreaIds?.length && snap.adminAreaId && f.adminAreaIds.includes(snap.adminAreaId)) ||
      (f.localityIds?.length && snap.localityId && f.localityIds.includes(snap.localityId)) ||
      (f.landmarkIds?.length && snap.landmarkId && f.landmarkIds.includes(snap.landmarkId))
    );
  }

  private filtersMatch(f: WebhookFilters | null | undefined, snap: ResourceSnapshot) {
    if (!f) return true;
    const geoKeys = ['countryIds', 'adminAreaIds', 'localityIds', 'landmarkIds'] as const;
    const hasGeo = geoKeys.some((k) => f[k]?.length);
    if (hasGeo && !this.geoMatch(f, snap)) return false;
    if (f.categoryKeys?.length && !(snap.categoryKey && f.categoryKeys.includes(snap.categoryKey))) return false;
    if (f.q) {
      const hay = `${snap.title ?? ''} ${snap.excerpt ?? ''}`.toLowerCase();
      if (!hay.includes(f.q)) return false;
    }
    return true;
  }

  private async enqueue(
    wh: { id: string; connectionId: string; precise: boolean },
    evt: OutboxEvent,
    externals: WebhookEventName[],
    ctx: { snap?: ResourceSnapshot | null; agentEvent?: boolean },
  ) {
    if (!externals.length) return;
    const includeCoords = wh.precise
      && await this.connections.checkScope(wh.connectionId, 'locations:precise');
    for (const name of externals) {
      const data = ctx.agentEvent
        ? this.agentEventData(evt)
        : this.resourceData(evt, ctx.snap ?? null, includeCoords);
      const body = { id: evt.id, event: name, created: evt.occurredAt.toISOString(), data };
      // createMany+skipDuplicates isn't available per-row for differing
      // payloads — upsert keeps it idempotent without a try/catch.
      await this.prisma.connectWebhookDelivery.upsert({
        where: {
          webhookId_eventId_eventType: { webhookId: wh.id, eventId: evt.id, eventType: name },
        },
        create: {
          webhookId: wh.id, eventId: evt.id, eventType: name,
          payload: body as unknown as Prisma.InputJsonValue, nextAttemptAt: new Date(),
        },
        update: {},
      });
    }
  }

  private agentEventData(evt: OutboxEvent) {
    const p = (evt.payload ?? {}) as Record<string, unknown>;
    return {
      resourceType: 'connect_connection',
      resourceId: evt.aggregateType === 'CONNECT_CONNECTION' ? evt.aggregateId : (p.connectionId ?? null),
      agent: {
        id: p.agentId ?? null, clientId: p.agentClientId ?? null,
        name: p.agentName ?? null, provider: p.provider ?? null,
      },
      detail: p,
    };
  }

  private resourceData(evt: OutboxEvent, snap: ResourceSnapshot | null, includeCoords: boolean) {
    const p = (evt.payload ?? {}) as Record<string, unknown>;
    if (!snap) return { resourceType: evt.aggregateType.toLowerCase(), resourceId: evt.aggregateId, detail: p };
    return {
      resourceType: snap.resourceType,
      resourceId: snap.id,
      publicRef: snap.publicRef,
      title: snap.title,
      excerpt: snap.excerpt,
      status: snap.status,
      verificationStatus: snap.verificationStatus ?? undefined,
      incidentStatus: snap.incidentStatus ?? undefined,
      lifecycle: snap.lifecycle ?? undefined,
      category: snap.categoryKey ? { key: snap.categoryKey } : undefined,
      area: {
        countryId: snap.countryId ?? null, adminAreaId: snap.adminAreaId ?? null,
        localityId: snap.localityId ?? null, landmarkId: snap.landmarkId ?? null,
      },
      authorHandle: snap.authorHandle ?? undefined,
      location: includeCoords && snap.lng != null && snap.lat != null
        ? { lng: snap.lng, lat: snap.lat } : undefined,
      detail: p,
      publishedAt: snap.publishedAt?.toISOString(),
    };
  }

  /* ------------------------------------------------------ hydration */

  /**
   * Fetch the public projection of the aggregate — only fields already
   * visible on the public platform surface. Coordinates stay out of the
   * prisma row (geometry); a raw side-query pulls lng/lat only for
   * subscriptions the grant allows precise payloads on.
   */
  private async hydrate(evt: OutboxEvent): Promise<ResourceSnapshot | null> {
    if (evt.aggregateType === 'INTEL_REPORT') {
      const r = await this.prisma.intelReport.findUnique({
        where: { id: evt.aggregateId },
        select: {
          id: true, publicRef: true, title: true, description: true,
          verificationStatus: true, incidentStatus: true, lifecycle: true,
          countryId: true, adminAreaId: true, localityId: true, landmarkId: true,
          publishedAt: true,
          category: { select: { key: true } },
          author: { select: { handle: true } },
        },
      });
      if (!r) return null;
      const [pt] = await this.prisma.$queryRaw<{ lng: number; lat: number }[]>`
        SELECT ST_X(public_location::geometry) AS lng, ST_Y(public_location::geometry) AS lat
        FROM intel_reports WHERE id = ${r.id}::uuid AND public_location IS NOT NULL`;
      return {
        resourceType: 'intel_report', id: r.id, publicRef: r.publicRef,
        title: r.title, excerpt: r.description?.slice(0, 280) ?? null,
        status: r.verificationStatus,
        verificationStatus: r.verificationStatus, incidentStatus: r.incidentStatus,
        lifecycle: r.lifecycle, categoryKey: r.category?.key ?? null,
        countryId: r.countryId, adminAreaId: r.adminAreaId,
        localityId: r.localityId, landmarkId: r.landmarkId,
        authorHandle: r.author?.handle ?? null,
        lng: pt?.lng ?? null, lat: pt?.lat ?? null,
        publishedAt: r.publishedAt,
      };
    }
    if (evt.aggregateType === 'INCIDENT') {
      const i = await this.prisma.incident.findUnique({
        where: { id: evt.aggregateId },
        select: {
          id: true, publicRef: true, title: true, summary: true, status: true,
          countryId: true, adminAreaId: true,
          category: { select: { key: true } },
        },
      });
      if (!i) return null;
      return {
        resourceType: 'incident', id: i.id, publicRef: i.publicRef,
        title: i.title, excerpt: i.summary?.slice(0, 280) ?? null,
        status: i.status, categoryKey: i.category?.key ?? null,
        countryId: i.countryId, adminAreaId: i.adminAreaId,
        localityId: null, landmarkId: null, authorHandle: null,
        lng: null, lat: null, publishedAt: null,
      };
    }
    // CONNECT_* aggregates carry their own payload — no hydration needed.
    return { resourceType: evt.aggregateType.toLowerCase(), id: evt.aggregateId } as ResourceSnapshot;
  }

  /* ------------------------------------------------- expiry sweep */

  /**
   * authorization_expiring — stamped once per connection so the warning
   * is delivered exactly once (expiryWarnedAt marker survives restarts).
   */
  async sweepExpiring(now = new Date()) {
    const days = this.config.get('webhooks', { infer: true }).expiryWarnDays;
    const horizon = new Date(now.getTime() + days * 86_400_000);
    const conns = await this.prisma.connectConnection.findMany({
      where: {
        status: 'ACTIVE', expiryWarnedAt: null,
        expiresAt: { not: null, lte: horizon },
      },
      include: { agent: { select: { id: true, clientId: true, name: true, provider: true } } },
      take: 100,
    });
    for (const conn of conns) {
      await this.prisma.$transaction([
        this.prisma.connectConnection.update({
          where: { id: conn.id }, data: { expiryWarnedAt: now },
        }),
        this.prisma.outboxEvent.create({
          data: {
            aggregateType: 'CONNECT_CONNECTION', aggregateId: conn.id,
            eventType: 'connect.agent.authorization_expiring',
            payload: {
              userId: conn.userId, agentId: conn.agentId,
              agentClientId: conn.agent.clientId, agentName: conn.agent.name,
              provider: conn.agent.provider, expiresAt: conn.expiresAt?.toISOString(),
            },
          },
        }),
      ]);
    }
    return conns.length;
  }
}

interface ResourceSnapshot {
  resourceType: string;
  id: string;
  publicRef?: string | null;
  title?: string | null;
  excerpt?: string | null;
  status?: string;
  verificationStatus?: string | null;
  incidentStatus?: string | null;
  lifecycle?: string | null;
  categoryKey?: string | null;
  countryId?: string | null;
  adminAreaId?: string | null;
  localityId?: string | null;
  landmarkId?: string | null;
  authorHandle?: string | null;
  lng?: number | null;
  lat?: number | null;
  publishedAt?: Date | null;
}
