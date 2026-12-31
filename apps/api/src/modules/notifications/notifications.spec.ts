import { allowsDelivery, inQuietHours, quietHoursEnd, validatePrefs } from './prefs';
import { NotificationDispatchService } from './dispatch.service';
import { OutboxRelayService } from './outbox-relay.service';
import { Prisma } from '@prisma/client';

const at = (h: number, m = 0) => {
  const d = new Date('2026-12-31T00:00:00');
  d.setHours(h, m, 0, 0);
  return d;
};

describe('quiet hours', () => {
  const quiet = { start: '22:00', end: '07:00' };

  it('wraps midnight correctly', () => {
    expect(inQuietHours(quiet, at(23))).toBe(true);
    expect(inQuietHours(quiet, at(3))).toBe(true);
    expect(inQuietHours(quiet, at(12))).toBe(false);
    expect(inQuietHours(quiet, at(21, 59))).toBe(false);
    expect(inQuietHours(quiet, at(7, 0))).toBe(false);
  });

  it('computes the next window end', () => {
    const end = quietHoursEnd(quiet, at(23));
    expect(end.getHours()).toBe(7);
    expect(end.getMinutes()).toBe(0);
    expect(end.getTime()).toBeGreaterThan(at(23).getTime()); // rolls to next day
    const sameDay = quietHoursEnd(quiet, at(3));
    expect(sameDay.getDate()).toBe(at(3).getDate());
  });

  it('validates HH:MM and rejects degenerate windows', () => {
    expect(validatePrefs({ quietHours: { start: '25:00', end: '07:00' } })).toBeTruthy();
    expect(validatePrefs({ quietHours: { start: '22:00', end: '22:00' } })).toBeTruthy();
    expect(validatePrefs({ quietHours: { start: '22:00', end: '07:00' } })).toBeNull();
  });
});

describe('allowsDelivery', () => {
  it('per-kind off switch wins', () => {
    expect(allowsDelivery({ kinds: { COMMENT: false } }, 'COMMENT').allowed).toBe(false);
    expect(allowsDelivery({ kinds: { COMMENT: false } }, 'REPLY').allowed).toBe(true);
  });

  it('mute blocks everything except opted-in emergencies', () => {
    expect(allowsDelivery({ muted: true }, 'COMMENT').allowed).toBe(false);
    expect(allowsDelivery({ muted: true, emergencyAlerts: true }, 'EMERGENCY').allowed).toBe(true);
    expect(allowsDelivery({ muted: true, emergencyAlerts: false }, 'EMERGENCY').allowed).toBe(false);
  });

  it('MUTED frequency suppresses; quiet hours defer instead of blocking', () => {
    expect(allowsDelivery({}, 'LOCATION_ALERT', 'MUTED').allowed).toBe(false);
    jest.useFakeTimers().setSystemTime(at(23));
    const r = allowsDelivery({ quietHours: { start: '22:00', end: '07:00' } }, 'LOCATION_ALERT');
    expect(r.allowed).toBe(true);
    expect(r.deferUntil).toBeInstanceOf(Date);
    jest.useRealTimers();
  });
});

function makeDispatch() {
  const deliveries: unknown[] = [];
  const prisma = {
    userPreferences: { findUnique: jest.fn().mockResolvedValue(null) },
    notification: { create: jest.fn().mockResolvedValue({ id: 'n1' }) },
    notificationDelivery: {
      create: jest.fn((a: { data: Record<string, unknown> }) => { deliveries.push(a.data); return Promise.resolve({ id: 'd1', ...a.data }); }),
      findMany: jest.fn().mockResolvedValue([]),
      findFirst: jest.fn().mockResolvedValue(null),
      update: jest.fn(),
      groupBy: jest.fn().mockResolvedValue([]),
    },
    userDevice: { count: jest.fn().mockResolvedValue(0) },
    outboxEvent: { count: jest.fn().mockResolvedValue(0), findFirst: jest.fn().mockResolvedValue(null) },
  };
  const realtime = { emitToUser: jest.fn().mockReturnValue(true), stats: jest.fn().mockReturnValue({}) };
  const push = { send: jest.fn().mockResolvedValue({ ok: true }) };
  const svc = new NotificationDispatchService(prisma as never, realtime as never, push as never);
  return { svc, prisma, realtime, push, deliveries };
}

describe('NotificationDispatchService.notify', () => {
  it('creates notification + socket delivery for a deviceless user', async () => {
    const { svc, prisma, deliveries } = makeDispatch();
    const n = await svc.notify({
      userId: 'u1', kind: 'COMMENT', title: 'hi', dedupeKey: 'k1', targetType: 'REPORT', targetId: 'r1',
    });
    expect(n?.id).toBe('n1');
    expect(prisma.notification.create).toHaveBeenCalled();
    expect(deliveries).toHaveLength(1);
    expect((deliveries[0] as { channel: string }).channel).toBe('SOCKET');
  });

  it('adds a PUSH delivery when the user has devices', async () => {
    const { svc, prisma, deliveries } = makeDispatch();
    prisma.userDevice.count.mockResolvedValue(2);
    await svc.notify({ userId: 'u1', kind: 'COMMENT', title: 'x' });
    expect((deliveries as Array<{ channel: string }>).map((d) => d.channel).sort()).toEqual(['PUSH', 'SOCKET']);
  });

  it('dedupe key P2002 → null, no deliveries', async () => {
    const { svc, prisma, deliveries } = makeDispatch();
    prisma.notification.create.mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError('dup', { code: 'P2002', clientVersion: '6' }),
    );
    const n = await svc.notify({ userId: 'u1', kind: 'FOLLOW', title: 'x', dedupeKey: 'dup' });
    expect(n).toBeNull();
    expect(deliveries).toHaveLength(0);
  });

  it('MUTED frequency records nothing', async () => {
    const { svc, prisma } = makeDispatch();
    const n = await svc.notify({ userId: 'u1', kind: 'LOCATION_ALERT', title: 'x', frequency: 'MUTED' });
    expect(n).toBeNull();
    expect(prisma.notification.create).not.toHaveBeenCalled();
  });

  it('DIGEST defers the delivery to the next hour boundary', async () => {
    const { svc, deliveries } = makeDispatch();
    await svc.notify({ userId: 'u1', kind: 'TOPIC_ALERT', title: 'x', frequency: 'DIGEST' });
    const d = deliveries[0] as { deliverAfter: Date };
    expect(d.deliverAfter.getMinutes()).toBe(0);
    expect(d.deliverAfter.getTime()).toBeGreaterThan(Date.now());
  });

  it('ack only succeeds for the owning user', async () => {
    const { svc, prisma } = makeDispatch();
    prisma.notificationDelivery.findFirst.mockResolvedValue({
      id: 'd1', notification: { userId: 'u1' },
    });
    expect(await svc.ackDelivery('evt_x', 'u2')).toBe(false);
    expect(await svc.ackDelivery('evt_x', 'u1')).toBe(true);
  });
});

function makeRelay() {
  const prisma = {
    intelReport: { findUnique: jest.fn() },
    comment: { findUnique: jest.fn() },
    user: { findUnique: jest.fn().mockResolvedValue({ handle: 'larryt', profile: null }) },
    outboxEvent: { findMany: jest.fn().mockResolvedValue([]), update: jest.fn() },
  };
  const diplomatic = { checkAccess: jest.fn().mockResolvedValue({ allowed: true }), restrictedCountryIds: jest.fn().mockResolvedValue([]) };
  const dispatch = { notify: jest.fn().mockResolvedValue({ id: 'n' }), deliverDue: jest.fn().mockResolvedValue({ sent: 0, failed: 0 }) };
  const realtime = { emitToRoom: jest.fn(), emitToUser: jest.fn() };
  const ai = { runTriage: jest.fn().mockResolvedValue({ resultId: 't1', publicRef: 'OI-2026-0001' }) };
  const svc = new OutboxRelayService(prisma as never, diplomatic as never, dispatch as never, realtime as never, ai as never);
  return { svc, prisma, dispatch, realtime };
}

describe('OutboxRelayService comment routing', () => {
  const evt = (payload: object) => ({
    id: 'e1', aggregateType: 'INTEL_REPORT', aggregateId: 'r1',
    eventType: 'intel.comment.added', payload, occurredAt: new Date(),
    processedAt: null, attempts: 0, lastError: null,
  }) as never;

  it('reply → REPLY to parent author, not COMMENT to report author', async () => {
    const { svc, prisma, dispatch } = makeRelay();
    prisma.intelReport.findUnique.mockResolvedValue({ id: 'r1', publicRef: 'OI-1', authorId: 'author' });
    prisma.comment.findUnique.mockResolvedValue({ body: 'a reply', parent: { authorId: 'parent-author' } });
    await (svc as never as { onCommentAdded(e: unknown): Promise<void> }).onCommentAdded(
      evt({ commentId: 'c2', authorId: 'replier', parentId: 'c1' }),
    );
    const kinds = (dispatch.notify as jest.Mock).mock.calls.map((c) => (c[0] as { kind: string }).kind);
    expect(kinds).toEqual(['REPLY']);
    expect((dispatch.notify as jest.Mock).mock.calls[0][0].userId).toBe('parent-author');
  });

  it('top-level comment → COMMENT to report author; self-comments notify nobody', async () => {
    const { svc, prisma, dispatch } = makeRelay();
    prisma.intelReport.findUnique.mockResolvedValue({ id: 'r1', publicRef: 'OI-1', authorId: 'author' });
    prisma.comment.findUnique.mockResolvedValue({ body: 'a comment', parent: null });
    await (svc as never as { onCommentAdded(e: unknown): Promise<void> }).onCommentAdded(
      evt({ commentId: 'c1', authorId: 'someone', parentId: null }),
    );
    expect((dispatch.notify as jest.Mock).mock.calls[0][0]).toMatchObject({ kind: 'COMMENT', userId: 'author' });

    (dispatch.notify as jest.Mock).mockClear();
    await (svc as never as { onCommentAdded(e: unknown): Promise<void> }).onCommentAdded(
      evt({ commentId: 'c2', authorId: 'author', parentId: null }),
    );
    expect(dispatch.notify).not.toHaveBeenCalled();
  });
});
