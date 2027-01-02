import { createHmac } from 'node:crypto';
import dns from 'node:dns';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { BadRequestException, ForbiddenException } from '@nestjs/common';
import {
  AUTO_DISABLE_SENTINEL, DELIVERY_MAX_ATTEMPTS, WEBHOOK_EVENTS,
  WebhooksService, assertSafeEndpoint, isPrivateIp,
} from './webhooks.service';
import { WebhooksWorker } from './webhooks.worker';

/**
 * CONNECT-12 — webhooks + event subscriptions. Pins the SSRF guard,
 * subscription validation, the internal→external event mapping,
 * scoped/filtered fan-out, idempotent enqueue, HMAC signing, and the
 * worker's retry/circuit-breaker bookkeeping. The success path delivers
 * to a real loopback HTTP receiver — the whole signing pipeline runs.
 */

const USER_ID = '11111111-1111-4111-8111-111111111111';
const CONN_ID = '22222222-2222-4222-8222-222222222222';
const AGENT_ID = '33333333-3333-4333-8333-333333333333';
const WH_ID = '44444444-4444-4444-8444-444444444444';
const REPORT_ID = '55555555-5555-4555-8555-555555555555';
const COUNTRY_ID = '66666666-6666-4666-8666-666666666666';

// Deterministic DNS — public addr for everything, loopback for localhost.
// assertSafeEndpoint tests override this per-test (restored after each).
beforeEach(() => {
  jest.spyOn(dns.promises, 'lookup').mockImplementation((async (hostname: string, opts?: { all?: boolean }) => {
    if (opts?.all) {
      return hostname === 'localhost'
        ? [{ address: '127.0.0.1', family: 4 }]
        : [{ address: '93.184.216.34', family: 4 }];
    }
    return '93.184.216.34';
  }) as never);
});
afterEach(() => jest.restoreAllMocks());

const ctx: any = { user: { id: USER_ID }, agent: { id: AGENT_ID }, connection: { id: CONN_ID } };
const config: any = { get: (k: string) => k === 'webhooks'
  ? { signingSecret: 'test_master', timeoutMs: 3000, expiryWarnDays: 7 }
  : 'development' };

const REPORT_ROW = {
  id: REPORT_ID, publicRef: 'OI-2027-0001', title: 'Flooded road',
  description: 'Water up to knee height at the junction and rising',
  verificationStatus: 'UNVERIFIED', incidentStatus: 'DEVELOPING', lifecycle: 'PUBLISHED',
  countryId: COUNTRY_ID, adminAreaId: null, localityId: 'loc-1', landmarkId: null,
  publishedAt: new Date('2027-02-18T08:00:00Z'),
  category: { key: 'weather' }, author: { handle: 'watcher' },
};

const mkPrisma = () => {
  const webhooks = new Map<string, any>();
  const deliveries = new Map<string, any>();
  let seq = 0;
  const prisma: any = {
    _webhooks: webhooks, _deliveries: deliveries,
    connectWebhook: {
      create: jest.fn(async ({ data }: any) => {
        const w = { status: 'ACTIVE', consecutiveFailures: 0, precise: false, createdAt: new Date(), updatedAt: new Date(), ...data };
        webhooks.set(w.id, w); return { ...w };
      }),
      findUnique: jest.fn(async ({ where }: any) => {
        const w = webhooks.get(where.id); return w ? { ...w } : null;
      }),
      findMany: jest.fn(async ({ where }: any = {}) => [...webhooks.values()]
        .filter((w) => !where?.status || w.status === where.status
          || (where.status?.not && w.status !== where.status.not)
          || (Array.isArray(where.status?.in) && where.status.in.includes(w.status)))
        .filter((w) => !where?.events?.hasSome || w.events.some((e: string) => where.events.hasSome.includes(e)))
        .filter((w) => !where?.connectionId || w.connectionId === where.connectionId)
        .filter((w) => !where?.userId || w.userId === where.userId)),
      count: jest.fn(async ({ where }: any = {}) => [...webhooks.values()]
        .filter((w) => (!where?.connectionId || w.connectionId === where.connectionId)
          && (!where?.userId || w.userId === where.userId)
          && (!where?.status?.not || w.status !== where.status.not)).length),
      update: jest.fn(async ({ where, data }: any) => {
        const w = webhooks.get(where.id); Object.assign(w, data); return { ...w };
      }),
      delete: jest.fn(async ({ where }: any) => { webhooks.delete(where.id); }),
    },
    connectWebhookDelivery: {
      create: jest.fn(async ({ data }: any) => {
        const d = { id: `del-${++seq}`, status: 'QUEUED', attempts: 0, createdAt: new Date(), ...data };
        deliveries.set(d.id, d); return { ...d };
      }),
      upsert: jest.fn(async ({ where, create }: any) => {
        const key = `${create.webhookId}:${create.eventId}:${create.eventType}`;
        const existing = [...deliveries.values()].find((x) =>
          `${x.webhookId}:${x.eventId}:${x.eventType}` === key);
        if (existing) return existing;
        const d = { id: `del-${++seq}`, status: 'QUEUED', attempts: 0, createdAt: new Date(), ...create };
        deliveries.set(d.id, d); return { ...d };
      }),
      findMany: jest.fn(async ({ where }: any = {}) => [...deliveries.values()]
        .filter((d) => (!where?.webhookId || d.webhookId === where.webhookId)
          && (!where?.status || (Array.isArray(where.status?.in) ? where.status.in.includes(d.status) : d.status === where.status))
          && (!where?.nextAttemptAt?.lte || d.nextAttemptAt <= where.nextAttemptAt.lte))
        .map((d) => ({ ...d, webhook: webhooks.get(d.webhookId) ? { ...webhooks.get(d.webhookId) } : undefined }))),
      update: jest.fn(async ({ where, data }: any) => {
        const d = deliveries.get(where.id); Object.assign(d, data); return { ...d };
      }),
      updateMany: jest.fn(async ({ where, data }: any) => {
        const d = deliveries.get(where.id);
        if (!d || !where.status.in.includes(d.status)) return { count: 0 };
        Object.assign(d, data); return { count: 1 };
      }),
    },
    connectConnection: {
      findMany: jest.fn(async () => []),
      update: jest.fn(async ({ where, data }: any) => ({ id: where.id, ...data })),
    },
    intelReport: { findUnique: jest.fn(async () => REPORT_ROW) },
    incident: { findUnique: jest.fn(async () => null) },
    user: { findUnique: jest.fn(async () => ({ id: USER_ID, role: 'CITIZEN' })) },
    outboxEvent: { create: jest.fn(async ({ data }: any) => ({ id: 'oe-1', ...data })) },
    auditLog: { create: jest.fn(async () => ({})) },
    $queryRaw: jest.fn(async () => [{ lng: 3.4, lat: 6.4 }]),
    $transaction: jest.fn(async (p: any) => Array.isArray(p) ? Promise.all(p) : p(prisma)),
  };
  return prisma;
};

const mkService = (opts: { scopeOk?: boolean; restricted?: string[] } = {}) => {
  const prisma = mkPrisma();
  const connections: any = {
    checkScope: jest.fn(async () => opts.scopeOk ?? true),
    getOwned: jest.fn(async () => ({ id: CONN_ID, agentId: AGENT_ID })),
  };
  const diplomatic: any = { restrictedCountryIds: jest.fn(async () => opts.restricted ?? []) };
  const svc = new WebhooksService(prisma, config, diplomatic, connections);
  return { prisma, svc, connections };
};

const outboxEvt = (over: Partial<any> = {}): any => ({
  id: 'evt-1', eventType: 'intel.report.published', aggregateType: 'INTEL_REPORT',
  aggregateId: REPORT_ID, payload: { publicRef: 'OI-2027-0001' },
  occurredAt: new Date('2027-02-18T09:00:00Z'), ...over,
});

/* ------------------------------------------------- pure guards */

describe('isPrivateIp', () => {
  it.each([
    '10.0.0.1', '172.16.0.1', '192.168.1.1', '127.0.0.1', '169.254.0.1',
    '100.64.0.1', '198.51.100.5', '203.0.113.9', '0.1.2.3', '224.0.0.1',
    '::1', '::', 'fc00::1', 'fd12:3456::1', 'fe80::1', '2001:db8::1',
    '::ffff:10.1.2.3',
  ])('flags %s', (ip) => expect(isPrivateIp(ip)).toBe(true));
  it.each(['8.8.8.8', '93.184.216.34', '1.1.1.1', '2606:4700:4700::1111'])(
    'allows %s', (ip) => expect(isPrivateIp(ip)).toBe(false));
});

describe('assertSafeEndpoint', () => {
  const dnsSpy = () => jest.spyOn(dns.promises, 'lookup')
    .mockResolvedValue([{ address: '93.184.216.34', family: 4 }] as never);

  it('accepts a public https endpoint', async () => {
    dnsSpy();
    const u = await assertSafeEndpoint('https://hooks.example.com/incoming', false);
    expect(u.hostname).toBe('hooks.example.com');
  });
  it('rejects http outside development', async () => {
    await expect(assertSafeEndpoint('http://hooks.example.com/x', false))
      .rejects.toThrow(BadRequestException);
  });
  it('rejects credentials in the URL', async () => {
    await expect(assertSafeEndpoint('https://user:pass@hooks.example.com/x', false))
      .rejects.toThrow(BadRequestException);
  });
  it('rejects a private IP literal', async () => {
    await expect(assertSafeEndpoint('https://10.0.0.9/hook', false))
      .rejects.toThrow('private');
  });
  it('rejects a host resolving only to private space', async () => {
    jest.spyOn(dns.promises, 'lookup')
      .mockResolvedValue([{ address: '169.254.10.10', family: 4 }] as never);
    await expect(assertSafeEndpoint('https://internal.corp/hook', false))
      .rejects.toThrow('private');
  });
  it('dev allows plain http://localhost receivers', async () => {
    const u = await assertSafeEndpoint('http://localhost:9917/hook', true);
    expect(u.protocol).toBe('http:');
  });
});

/* ------------------------------------------------- registration */

describe('WebhooksService.register', () => {
  it('creates a subscription and returns the signing secret once', async () => {
    const { svc } = mkService();
    const wh = await svc.registerForAgent(ctx, {
      endpointUrl: 'https://hooks.example.com/x', events: ['report.created'],
    });
    expect(wh.events).toEqual(['report.created']);
    expect(wh.signingSecret).toMatch(/^oi_whsec_[0-9a-f]{64}$/);
    // stored as sha256 — the plaintext is never persisted
    const stored = (svc['prisma']['connectWebhook']['create'] as jest.Mock).mock.calls[0][0].data;
    expect(stored.secretHash).toMatch(/^[0-9a-f]{64}$/);
    expect(stored.secretHash).not.toBe(wh.signingSecret);
  });

  it('rejects unknown event names with the supported list', async () => {
    const { svc } = mkService();
    await expect(svc.registerForAgent(ctx, {
      endpointUrl: 'https://hooks.example.com/x', events: ['report.exploded'],
    })).rejects.toThrow('Unknown event names');
  });

  it('location.* subscriptions require a geo filter', async () => {
    const { svc } = mkService();
    await expect(svc.registerForAgent(ctx, {
      endpointUrl: 'https://hooks.example.com/x', events: ['location.alert'],
    })).rejects.toThrow('geographic filter');
    const ok = await svc.registerForAgent(ctx, {
      endpointUrl: 'https://hooks.example.com/x',
      events: ['location.alert'], filters: { countryIds: [COUNTRY_ID] },
    });
    expect(ok.events).toEqual(['location.alert']);
  });

  it('precise payloads require the locations:precise grant', async () => {
    const { svc } = mkService({ scopeOk: false });
    await expect(svc.registerForAgent(ctx, {
      endpointUrl: 'https://hooks.example.com/x', events: ['report.created'], precise: true,
    })).rejects.toThrow(ForbiddenException);
  });

  it('caps subscriptions per connection', async () => {
    const { svc, prisma } = mkService();
    for (let i = 0; i < 10; i++) {
      prisma._webhooks.set(`w${i}`, { id: `w${i}`, userId: USER_ID, connectionId: CONN_ID, status: 'ACTIVE', events: [] });
    }
    await expect(svc.registerForAgent(ctx, {
      endpointUrl: 'https://hooks.example.com/x', events: ['report.created'],
    })).rejects.toThrow('10 webhooks per connection');
  });
});

/* ------------------------------------------------- signing */

describe('signatureHeader', () => {
  it('produces t,v1 — v1 = HMAC(secret, "t.body")', () => {
    const { svc } = mkService();
    const header = svc.signatureHeader(WH_ID, 1700000000, '{"a":1}');
    const [t, v1] = header.split(',');
    expect(t).toBe('t=1700000000');
    const secret = svc['signingSecretFor'](WH_ID);
    expect(v1).toBe(`v1=${createHmac('sha256', secret).update('1700000000.{"a":1}').digest('hex')}`);
  });
});

/* ------------------------------------------------- fan-out */

describe('onOutboxEvent — subscription matching', () => {
  const seedWebhook = async (svc: WebhooksService, over: any = {}) => {
    const wh = await svc.registerForAgent(ctx, {
      endpointUrl: 'https://hooks.example.com/x',
      events: ['report.created', 'report.verified'],
      ...over,
    });
    return wh;
  };

  it('enqueues report.created to a subscribed webhook', async () => {
    const { svc, prisma } = mkService();
    const wh = await seedWebhook(svc);
    await svc.onOutboxEvent(outboxEvt());
    const calls = prisma.connectWebhookDelivery.upsert.mock.calls;
    expect(calls).toHaveLength(1);
    expect(calls[0][0].create.webhookId).toBe(wh.id);
    expect(calls[0][0].create.eventType).toBe('report.created');
    const body = calls[0][0].create.payload;
    expect(body.event).toBe('report.created');
    expect(body.data.publicRef).toBe('OI-2027-0001');
    expect(body.data.authorHandle).toBe('watcher');
    // coordinates stay out without precise+scope
    expect(body.data.location).toBeUndefined();
  });

  it('verification_changed → VERIFIED fans out report.status_changed + report.verified', async () => {
    const { svc, prisma } = mkService();
    await seedWebhook(svc);
    await svc.onOutboxEvent(outboxEvt({
      eventType: 'intel.report.verification_changed',
      payload: { from: 'UNVERIFIED', to: 'VERIFIED' },
    }));
    const types = prisma.connectWebhookDelivery.upsert.mock.calls
      .map((c: any) => c[0].create.eventType);
    expect(types).toEqual(['report.verified']); // webhook subscribes verified, not status_changed
  });

  it('geo filter mismatch skips the delivery', async () => {
    const { svc, prisma } = mkService();
    await seedWebhook(svc, { filters: { countryIds: ['other-country'] } });
    await svc.onOutboxEvent(outboxEvt());
    expect(prisma.connectWebhookDelivery.upsert).not.toHaveBeenCalled();
  });

  it('topic q filter matches on title/excerpt', async () => {
    const { svc, prisma } = mkService();
    await seedWebhook(svc, { filters: { q: 'flooded' } });
    await svc.onOutboxEvent(outboxEvt());
    expect(prisma.connectWebhookDelivery.upsert).toHaveBeenCalled();
  });

  it('delegating user\'s diplomatic restrictions gate delivery', async () => {
    const { svc, prisma } = mkService({ restricted: [COUNTRY_ID] });
    await seedWebhook(svc);
    await svc.onOutboxEvent(outboxEvt());
    expect(prisma.connectWebhookDelivery.upsert).not.toHaveBeenCalled();
  });

  it('agent.* events only reach the involved connection\'s webhooks', async () => {
    const { svc, prisma } = mkService();
    // own-connection webhook
    await svc.registerForAgent(ctx, {
      endpointUrl: 'https://hooks.example.com/x', events: ['agent.connected'],
    });
    // another connection's webhook, same user
    prisma._webhooks.set('other-wh', {
      id: 'other-wh', userId: USER_ID, agentId: AGENT_ID, connectionId: 'other-conn',
      status: 'ACTIVE', events: ['agent.connected'], filters: null, precise: false,
    });
    await svc.onOutboxEvent(outboxEvt({
      id: 'evt-conn', eventType: 'connect.agent.connected',
      aggregateType: 'CONNECT_CONNECTION', aggregateId: CONN_ID,
      payload: { userId: USER_ID, agentId: AGENT_ID, agentClientId: 'agt_x' },
    }));
    const calls = prisma.connectWebhookDelivery.upsert.mock.calls;
    expect(calls).toHaveLength(1);
    expect(calls[0][0].create.eventType).toBe('agent.connected');
    expect(calls[0][0].create.payload.data.agent.clientId).toBe('agt_x');
  });

  it('fan-out is idempotent — same event enqueued twice yields one row', async () => {
    const { svc, prisma } = mkService();
    await seedWebhook(svc);
    await svc.onOutboxEvent(outboxEvt());
    await svc.onOutboxEvent(outboxEvt());
    expect(prisma._deliveries.size).toBe(1);
  });
});

/* ------------------------------------------------- expiry sweep */

describe('sweepExpiring', () => {
  it('warns once — stamps expiryWarnedAt and emits the outbox event', async () => {
    const { svc, prisma } = mkService();
    prisma.connectConnection.findMany.mockResolvedValueOnce([{
      id: CONN_ID, userId: USER_ID, agentId: AGENT_ID,
      expiresAt: new Date(Date.now() + 3 * 86_400_000),
      agent: { id: AGENT_ID, clientId: 'agt_x', name: 'Bot', provider: 'custom' },
    }]);
    const n = await svc.sweepExpiring();
    expect(n).toBe(1);
    const emit = prisma.outboxEvent.create.mock.calls[0][0].data;
    expect(emit.eventType).toBe('connect.agent.authorization_expiring');
    expect(emit.aggregateId).toBe(CONN_ID);
    // second sweep sees none (expiryWarnedAt filters it)
    expect(await svc.sweepExpiring()).toBe(0);
  });
});

/* ------------------------------------------------- worker */

describe('WebhooksWorker', () => {
  const mkWorker = (prisma: any, svc: WebhooksService) => {
    const relay: any = { addListener: jest.fn() };
    const dispatch: any = { notify: jest.fn(async () => true) };
    const worker = new WebhooksWorker(prisma, config, svc, relay, dispatch);
    return { worker, relay, dispatch };
  };
  const seed = async (svc: WebhooksService, url: string) => {
    const wh = await svc.registerForAgent(ctx, {
      endpointUrl: url, events: ['report.created'],
    });
    return wh;
  };

  it('registers itself as an outbox listener on init', () => {
    const { svc, prisma } = mkService();
    const { worker, relay } = mkWorker(prisma, svc);
    worker.onModuleInit();
    expect(relay.addListener).toHaveBeenCalled();
    worker.onModuleDestroy();
  });

  it('delivers a signed POST to a real loopback receiver (dev mode)', async () => {
    const seen: { sig?: string; ts?: string; evt?: string; body?: string } = {};
    const server = http.createServer((req, res) => {
      let body = '';
      req.on('data', (c) => { body += c; });
      req.on('end', () => {
        seen.sig = req.headers['x-oi-signature'] as string;
        seen.ts = req.headers['x-oi-timestamp'] as string;
        seen.evt = req.headers['x-oi-event'] as string;
        seen.body = body;
        res.writeHead(200).end();
      });
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const port = (server.address() as AddressInfo).port;
    try {
      const { svc, prisma } = mkService();
      const wh = await seed(svc, `http://localhost:${port}/hook`);
      const { worker } = mkWorker(prisma, svc);
      await svc.onOutboxEvent(outboxEvt());
      await worker.deliverDue();

      const d = [...prisma._deliveries.values()][0];
      expect(d.status).toBe('DELIVERED');
      expect(d.responseStatus).toBe(200);
      expect(seen.evt).toBe('report.created');
      // Receiver-side signature verification — the exact contract.
      const [t, v1] = seen.sig!.split(',');
      expect(t).toBe(`t=${seen.ts}`);
      const secret = svc['signingSecretFor'](wh.id);
      const expectSig = createHmac('sha256', secret).update(`${seen.ts}.${seen.body}`).digest('hex');
      expect(v1).toBe(`v1=${expectSig}`);
      expect(prisma._webhooks.get(wh.id).lastSuccessAt).toBeTruthy();
    } finally {
      server.close();
    }
  });

  it('failed delivery → RETRYING with backoff + failure bookkeeping', async () => {
    const { svc, prisma } = mkService();
    const wh = await seed(svc, 'http://localhost:1/hook'); // nothing listens
    const { worker } = mkWorker(prisma, svc);
    await svc.onOutboxEvent(outboxEvt());
    await worker.deliverDue();
    const d = [...prisma._deliveries.values()][0];
    expect(d.status).toBe('RETRYING');
    expect(d.attempts).toBe(1);
    expect(d.nextAttemptAt.getTime()).toBeGreaterThan(Date.now() + 30_000);
    expect(prisma._webhooks.get(wh.id).consecutiveFailures).toBe(1);
  });

  it('terminal failure at MAX_ATTEMPTS → FAILED, never silently dropped', async () => {
    const { svc, prisma } = mkService();
    await seed(svc, 'http://localhost:1/hook');
    const { worker } = mkWorker(prisma, svc);
    await svc.onOutboxEvent(outboxEvt());
    const d0 = [...prisma._deliveries.values()][0];
    d0.attempts = DELIVERY_MAX_ATTEMPTS - 1;
    await worker.deliverDue();
    const d = prisma._deliveries.get(d0.id);
    expect(d.status).toBe('FAILED');
    expect(d.error).toBeTruthy();
  });

  it('consecutive failures trip the circuit breaker → AUTO_DISABLED + owner notified', async () => {
    const { svc, prisma } = mkService();
    const wh = await seed(svc, 'http://localhost:1/hook');
    prisma._webhooks.get(wh.id).consecutiveFailures = AUTO_DISABLE_SENTINEL - 1;
    const { worker, dispatch } = mkWorker(prisma, svc);
    await svc.onOutboxEvent(outboxEvt());
    await worker.deliverDue();
    expect(prisma._webhooks.get(wh.id).status).toBe('AUTO_DISABLED');
    expect(dispatch.notify).toHaveBeenCalledWith(
      expect.objectContaining({ userId: USER_ID, kind: 'SYSTEM' }));
  });
});
