import { AdminService } from './admin.service';

/** Minimal tx-aware prisma stub — captures creates/updates per model. */
function makePrisma() {
  const calls: { model: string; op: string; args: unknown }[] = [];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- mock flexibility
  const modelProxy = (model: string) => new Proxy({} as Record<string, any>, {
    get: (t, op) => {
      if (typeof op === 'symbol') return undefined;
      return t[op] ?? ((args: { data?: Record<string, unknown> }) => {
        calls.push({ model, op, args });
        return Promise.resolve({ id: 'x1', ...(args?.data ?? {}) });
      });
    },
    set: (t, op, v) => { if (typeof op === 'string') t[op] = v; return true; },
  });
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- mock flexibility
  const prisma = new Proxy({} as Record<string, any>, {
    get: (t, prop) => {
      if (typeof prop === 'symbol') return undefined;
      if (prop in t) return t[prop];
      if (prop === '$transaction') {
        return (arg: unknown) =>
          Array.isArray(arg) ? Promise.all(arg) : (arg as (tx: unknown) => unknown)(prisma);
      }
      if (prop === '$queryRaw') return () => Promise.resolve([{ lng: 3.4, lat: 6.45 }]);
      return (t[prop] = modelProxy(prop));
    },
    set: (t, p, v) => { if (typeof p === 'string') t[p] = v; return true; },
  });
  prisma.intelReport.findFirst = jest.fn().mockResolvedValue({
    id: 'r1', anonymousDisplay: true, authorId: 'u-author',
    visibility: 'PUBLIC', sensitiveTags: [], lifecycle: 'PUBLISHED',
    author: { handle: 'ghost', profile: { displayName: 'Ghost' } },
  });
  prisma.user.findUnique = jest.fn();
  prisma.user.findMany = jest.fn().mockResolvedValue([{ id: 'u1' }, { id: 'u2' }]);
  prisma.userRestriction.findUnique = jest.fn();
  prisma.appeal.findUnique = jest.fn();
  return { prisma, calls };
}

const dispatch = { notify: jest.fn().mockResolvedValue({ id: 'n1' }) };

function svc(prisma: unknown) {
  return new AdminService(prisma as never, dispatch as never);
}

describe('AdminService.setUserRole — hierarchy', () => {
  it('platform admin can grant MODERATOR', async () => {
    const { prisma } = makePrisma();
    prisma.user.findUnique.mockResolvedValue({ id: 'u2', role: 'USER' });
    const r = await svc(prisma).setUserRole({ id: 'a1', role: 'PLATFORM_ADMIN' }, 'u2', 'MODERATOR');
    expect(r.role).toBe('MODERATOR');
  });

  it('cannot grant at/above own rank', async () => {
    const { prisma } = makePrisma();
    prisma.user.findUnique.mockResolvedValue({ id: 'u2', role: 'USER' });
    await expect(
      svc(prisma).setUserRole({ id: 'a1', role: 'PLATFORM_ADMIN' }, 'u2', 'PLATFORM_ADMIN'),
    ).rejects.toThrow('at or above your own rank');
  });

  it('cannot modify a peer or superior', async () => {
    const { prisma } = makePrisma();
    prisma.user.findUnique.mockResolvedValue({ id: 'u2', role: 'TRUST_SAFETY_LEAD' });
    await expect(
      svc(prisma).setUserRole({ id: 'a1', role: 'PLATFORM_ADMIN' }, 'u2', 'SUPER_ADMIN'),
    ).rejects.toThrow('at or above your own rank');
  });

  it('ELECTORAL_ADMIN cannot mint staff roles — refused at service level', async () => {
    const { prisma } = makePrisma();
    prisma.user.findUnique.mockResolvedValue({ id: 'u2', role: 'USER' });
    // rank(ELECTORAL_ADMIN) > rank(MODERATOR): the rank check alone would
    // allow this. The PLATFORM-tier service guard is what stops it.
    await expect(
      svc(prisma).setUserRole({ id: 'a1', role: 'ELECTORAL_ADMIN' }, 'u2', 'MODERATOR'),
    ).rejects.toThrow('platform administration');
    // And it certainly can't grant its own tier to others.
    await expect(
      svc(prisma).setUserRole({ id: 'a1', role: 'ELECTORAL_ADMIN' }, 'u2', 'ELECTORAL_ADMIN'),
    ).rejects.toThrow('platform administration');
  });

  it('SUPER_ADMIN bypasses the hierarchy', async () => {
    const { prisma } = makePrisma();
    prisma.user.findUnique.mockResolvedValue({ id: 'u2', role: 'PLATFORM_ADMIN' });
    const r = await svc(prisma).setUserRole({ id: 'a1', role: 'SUPER_ADMIN' }, 'u2', 'USER');
    expect(r.role).toBe('USER');
  });

  it('writes a security.audit entry', async () => {
    const { prisma, calls } = makePrisma();
    prisma.user.findUnique.mockResolvedValue({ id: 'u2', role: 'USER' });
    await svc(prisma).setUserRole({ id: 'a1', role: 'SUPER_ADMIN' }, 'u2', 'ANALYST');
    const audit = calls.find((c) => c.model === 'auditLog');
    expect((audit?.args as { data: { action: string } }).data.action).toBe('security.user_role_changed');
  });
});

describe('AdminService.privilegedReveal — justification + audit', () => {
  it('rejects missing/short justification', async () => {
    const { prisma } = makePrisma();
    await expect(svc(prisma).privilegedReveal('a1', 'ANONYMOUS_AUTHOR', 'r1', 'x')).rejects.toThrow('at least 10 characters');
    await expect(svc(prisma).privilegedReveal('a1', 'EXACT_COORDINATES', 'r1', undefined)).rejects.toThrow('at least 10 characters');
  });

  it('logs privileged access + audit on reveal', async () => {
    const { prisma, calls } = makePrisma();
    const out = await svc(prisma).privilegedReveal('a1', 'EXACT_COORDINATES', 'r1', 'active kidnapping investigation #77');
    expect(out).toEqual({ restrictedLat: 6.45, restrictedLng: 3.4 });
    expect(calls.some((c) => c.model === 'privilegedAccessLog')).toBe(true);
    expect(calls.some((c) => c.model === 'auditLog')).toBe(true);
  });
});

describe('AdminService.restrictions + appeals', () => {
  it('liftRestriction stamps liftedAt + liftedBy', async () => {
    const { prisma, calls } = makePrisma();
    prisma.userRestriction.findUnique.mockResolvedValue({ id: 'r1', userId: 'u2', kind: 'COMMENT', liftedAt: null });
    await svc(prisma).liftRestriction('a1', 'r1');
    const upd = calls.find((c) => c.model === 'userRestriction' && c.op === 'update');
    expect((upd?.args as { data: { liftedById: string } }).data.liftedById).toBe('a1');
  });

  it('appeal approval lifts restrictions + reactivates', async () => {
    const { prisma, calls } = makePrisma();
    prisma.appeal.findUnique.mockResolvedValue({ id: 'ap1', userId: 'u2', status: 'OPEN' });
    await svc(prisma).decideAppeal('a1', 'ap1', true, 'verified identity');
    expect(calls.some((c) => c.model === 'userRestriction' && c.op === 'updateMany')).toBe(true);
    const u = calls.find((c) => c.model === 'user' && c.op === 'updateMany');
    expect((u?.args as { data: { status: string } }).data.status).toBe('ACTIVE');
  });

  it('decided appeals cannot be re-decided', async () => {
    const { prisma } = makePrisma();
    prisma.appeal.findUnique.mockResolvedValue({ id: 'ap1', userId: 'u2', status: 'REJECTED' });
    await expect(svc(prisma).decideAppeal('a1', 'ap1', true)).rejects.toThrow('already decided');
  });
});

describe('AdminService.broadcast', () => {
  it('fans out a deduped SYSTEM notification per user + audits', async () => {
    const { prisma, calls } = makePrisma();
    const out = await svc(prisma).broadcast('a1', { title: 'Maintenance at 02:00 UTC' });
    expect(dispatch.notify).toHaveBeenCalledTimes(2);
    expect(out.recipients).toBe(2);
    expect((dispatch.notify.mock.calls[0][0] as { dedupeKey: string }).dedupeKey).toContain('broadcast:a1:');
    expect(calls.some((c) => c.model === 'auditLog')).toBe(true);
  });
});
