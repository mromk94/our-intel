import { BadRequestException, NotFoundException } from '@nestjs/common';
import { Prisma, type User } from '@prisma/client';
import { CollectionsService, validateRefreshSpec } from './collections.service';

const OWNER = { id: 'u-owner', role: 'USER', handle: 'owner.one' } as User;
const MEMBER = { id: 'u-member', role: 'USER', handle: 'member.two' } as User;
const STRANGER = { id: 'u-stranger', role: 'USER', handle: 'stranger.three' } as User;

interface CollectionRow {
  id: string; ownerId: string; name: string; kind: string;
  visibility: string; deletedAt: Date | null;
  authoredVia: string; authorAgentId: string | null;
  refreshSpec: unknown; refreshIntervalMin: number | null;
  nextRefreshAt: Date | null; lastRefreshAt: Date | null;
}
interface MemberRow { id: string; collectionId: string; userId: string; role: string }
interface ItemRow { id: string; collectionId: string; reportId: string; addedAt: Date; addedVia: string; addedByAgentId: string | null; addedById: string | null }
interface EventRow { id: string; collectionId: string; actorId: string | null; agentId: string | null; action: string; metadata: unknown; createdAt: Date }

function makeDb() {
  const collections: CollectionRow[] = [];
  const members: MemberRow[] = [];
  const items: ItemRow[] = [];
  const events: EventRow[] = [];
  const reports = new Map<string, { id: string; publicRef: string; visibility: string; lifecycle: string; deletedAt: null }>();
  const users = new Map<string, { id: string; handle: string }>();
  let n = 0;
  const id = (p: string) => `${p}-${++n}`;

  const matchesVisibility = (c: CollectionRow, cond: any): boolean => {
    if (cond.deletedAt === null && c.deletedAt !== null) return false;
    if (cond.id && c.id !== cond.id) return false;
    if (cond.ownerId && c.ownerId !== cond.ownerId) return false;
    if (cond.kind && c.kind !== cond.kind) return false;
    if (cond.visibility && c.visibility !== cond.visibility) return false;
    if (cond.members?.some) {
      const want = cond.members.some;
      if (!members.some((m) => m.collectionId === c.id && m.userId === want.userId && (!want.role || m.role === want.role))) return false;
    }
    if (cond.OR) {
      return cond.OR.some((sub: any) => matchesVisibility(c, { ...cond, OR: undefined, ...sub }));
    }
    return true;
  };

  const prisma = {
    collection: {
      create: jest.fn(async ({ data }: any) => {
        const row: CollectionRow = {
          id: id('col'), ownerId: data.ownerId, name: data.name, kind: data.kind ?? 'CUSTOM',
          visibility: data.visibility ?? 'RESTRICTED', deletedAt: null,
          authoredVia: data.authoredVia ?? 'HUMAN', authorAgentId: data.authorAgentId ?? null,
          refreshSpec: data.refreshSpec ?? null, refreshIntervalMin: data.refreshIntervalMin ?? null,
          nextRefreshAt: data.nextRefreshAt ?? null, lastRefreshAt: null,
        };
        collections.push(row);
        return row;
      }),
      findFirst: jest.fn(async ({ where }: any) =>
        collections.find((c) => matchesVisibility(c, where)) ?? null),
      findUniqueOrThrow: jest.fn(async ({ where }: any) => {
        const c = collections.find((x) => x.id === where.id);
        if (!c) throw new Error('nf');
        return { ...c, members, items, events };
      }),
      findUnique: jest.fn(async ({ where }: any) => collections.find((x) => x.id === where.id) ?? null),
      findMany: jest.fn(async ({ where }: any) =>
        collections.filter((c) => {
          if (c.deletedAt) return false;
          if (where?.nextRefreshAt?.lte && (!c.nextRefreshAt || c.nextRefreshAt > where.nextRefreshAt.lte)) return false;
          return true;
        })),
      update: jest.fn(async ({ where, data }: any) => {
        const c = collections.find((x) => x.id === where.id)!;
        for (const [k, v] of Object.entries(data)) {
          (c as any)[k] = v === Prisma.DbNull ? null : v;
        }
        return c;
      }),
      updateMany: jest.fn(async ({ where, data }: any) => {
        let count = 0;
        for (const c of collections) {
          if (c.id !== where.id) continue;
          if (where.nextRefreshAt?.lte && (!c.nextRefreshAt || c.nextRefreshAt > where.nextRefreshAt.lte)) continue;
          for (const [k, v] of Object.entries(data)) {
            (c as any)[k] = v === Prisma.DbNull ? null : v;
          }
          count += 1;
        }
        return { count };
      }),
    },
    collectionMember: {
      upsert: jest.fn(async ({ where, create, update }: any) => {
        const found = members.find((m) => m.collectionId === where.collectionId_userId.collectionId && m.userId === where.collectionId_userId.userId);
        if (found) { Object.assign(found, update); return found; }
        const row = { id: id('mem'), ...create };
        members.push(row);
        return row;
      }),
      deleteMany: jest.fn(async ({ where }: any) => {
        const before = members.length;
        for (let i = members.length - 1; i >= 0; i--) {
          if (members[i].collectionId === where.collectionId && members[i].userId === where.userId) members.splice(i, 1);
        }
        return { count: before - members.length };
      }),
    },
    collectionItem: {
      findMany: jest.fn(async ({ where }: any) =>
        items.filter((i) =>
          i.collectionId === where?.collectionId &&
          (!where?.reportId?.in || where.reportId.in.includes(i.reportId)))),
      upsert: jest.fn(async ({ where, create }: any) => {
        const found = items.find((i) => i.collectionId === where.collectionId_reportId.collectionId && i.reportId === where.collectionId_reportId.reportId);
        if (found) return found;
        const row: ItemRow = { id: id('item'), addedAt: new Date(), addedVia: 'HUMAN', addedByAgentId: null, addedById: null, ...create };
        items.push(row);
        return row;
      }),
      deleteMany: jest.fn(async ({ where }: any) => {
        const before = items.length;
        for (let i = items.length - 1; i >= 0; i--) {
          if (items[i].collectionId === where.collectionId && items[i].reportId === where.reportId) items.splice(i, 1);
        }
        return { count: before - items.length };
      }),
    },
    collectionEvent: {
      create: jest.fn(async ({ data }: any) => {
        const row: EventRow = { id: id('evt'), createdAt: new Date(), metadata: null, ...data };
        events.push(row);
        return row;
      }),
    },
    intelReport: {
      findMany: jest.fn(async ({ where }: any) => {
        // Flatten nested idOrPublicRef ORs into flat {id}|{publicRef} conds.
        const flat: { id?: string; publicRef?: string }[] = [];
        for (const c of (where?.OR ?? [])) {
          if (c.OR) flat.push(...c.OR); else flat.push(c);
        }
        const hits = [...reports.values()].filter((r) =>
          flat.some((c) => (c.id && c.id === r.id) || (c.publicRef && c.publicRef === r.publicRef)));
        return hits.filter((r) => !r.deletedAt);
      }),
      findFirst: jest.fn(async ({ where }: any) =>
        [...reports.values()].find((r) => r.id === where?.id || r.publicRef === where?.publicRef) ?? null),
    },
    user: {
      findFirst: jest.fn(async ({ where }: any) =>
        [...users.values()].find((u) => u.handle === where?.handle) ?? null),
      findUnique: jest.fn(async ({ where }: any) =>
        [...users.values()].find((u) => u.id === where?.id) ?? null),
    },
    geoFollow: { findFirst: jest.fn(), create: jest.fn(), update: jest.fn(), deleteMany: jest.fn() },
  };

  const search = { run: jest.fn(async (): Promise<{ reports: { id: string; publicRef: string }[] }> => ({ reports: [] })) };
  const svc = new CollectionsService(prisma as never, search as never);
  return { prisma, svc, search, collections, members, items, events, reports, users };
}

const col = (
  db: ReturnType<typeof makeDb>, over: Partial<CollectionRow> = {},
): CollectionRow => {
  const row: CollectionRow = {
    id: `col-${db.collections.length + 1}`, ownerId: OWNER.id, name: 'Set',
    kind: 'CUSTOM', visibility: 'RESTRICTED', deletedAt: null,
    authoredVia: 'HUMAN', authorAgentId: null,
    refreshSpec: null, refreshIntervalMin: null, nextRefreshAt: null, lastRefreshAt: null,
    ...over,
  };
  db.collections.push(row);
  return row;
};

const rep = (
  db: ReturnType<typeof makeDb>, over: Partial<{ visibility: string; lifecycle: string }> = {},
) => {
  const r = {
    id: `a0000000-0000-4000-8000-${String(db.reports.size + 1).padStart(12, '0')}`,
    publicRef: `OI-2027-${String(db.reports.size + 1).padStart(4, '0')}`,
    visibility: 'PUBLIC', lifecycle: 'PUBLISHED', deletedAt: null, ...over,
  };
  db.reports.set(r.id, r);
  return r;
};

/* --------------------------------------------------------------- spec */

describe('CollectionsService — access control', () => {
  it('members + owner can read; strangers cannot on RESTRICTED', async () => {
    const db = makeDb();
    const c = col(db, { visibility: 'RESTRICTED' });
    db.members.push({ id: 'm1', collectionId: c.id, userId: MEMBER.id, role: 'VIEWER' });
    await expect(db.svc.get(MEMBER.id, c.id)).resolves.toBeTruthy();
    await expect(db.svc.get(OWNER.id, c.id)).resolves.toBeTruthy();
    await expect(db.svc.get(STRANGER.id, c.id)).rejects.toBeInstanceOf(NotFoundException);
  });

  it('PUBLIC collections are readable by anyone, writable only by owner/EDITOR', async () => {
    const db = makeDb();
    const c = col(db, { visibility: 'PUBLIC' });
    await expect(db.svc.get(STRANGER.id, c.id)).resolves.toBeTruthy();
    await expect(db.svc.addItems(STRANGER.id, c.id, ['rep-1']))
      .rejects.toBeInstanceOf(NotFoundException);
    db.members.push({ id: 'm1', collectionId: c.id, userId: MEMBER.id, role: 'EDITOR' });
    await expect(db.svc.addItems(MEMBER.id, c.id, [])).resolves.toBeTruthy();
  });

  it('VIEWER members cannot add items; EDITORs can', async () => {
    const db = makeDb();
    const c = col(db);
    db.members.push({ id: 'm1', collectionId: c.id, userId: MEMBER.id, role: 'VIEWER' });
    await expect(db.svc.addItems(MEMBER.id, c.id, ['rep-1'])).rejects.toBeInstanceOf(NotFoundException);
  });

  it('only the owner can share; members cannot grant access', async () => {
    const db = makeDb();
    const c = col(db);
    db.users.set(MEMBER.handle, { id: MEMBER.id, handle: MEMBER.handle });
    db.members.push({ id: 'm1', collectionId: c.id, userId: MEMBER.id, role: 'EDITOR' });
    await expect(db.svc.share(MEMBER, c.id, 'stranger.three', 'VIEWER'))
      .rejects.toBeInstanceOf(NotFoundException);
  });
});

describe('CollectionsService — provenance + events', () => {
  it('agent creation stamps authoredVia + records an event', async () => {
    const db = makeDb();
    const c = await db.svc.create(OWNER.id, { name: 'Lagos infra', isPrivate: true },
      { agentId: 'ag-1', approved: true });
    expect(c.authoredVia).toBe('AI_PREPARED_HUMAN_APPROVED');
    expect(c.authorAgentId).toBe('ag-1');
    expect(db.events[0]).toMatchObject({ action: 'created', agentId: 'ag-1', actorId: OWNER.id });
  });

  it('human creation stamps HUMAN', async () => {
    const db = makeDb();
    const c = await db.svc.create(OWNER.id, { name: 'mine' });
    expect(c.authoredVia).toBe('HUMAN');
    expect(c.authorAgentId).toBeNull();
  });

  it('bulk add stamps items + writes items.added with counts', async () => {
    const db = makeDb();
    const c = col(db);
    const r1 = rep(db), r2 = rep(db), r3 = rep(db, { visibility: 'RESTRICTED' });
    const out = await db.svc.addItems(OWNER.id, c.id, [r1.id, r2.id, r3.publicRef],
      { agentId: 'ag-1' });
    expect(out).toMatchObject({ added: 2, skipped: 1, dupes: 0 });
    expect(db.items.find((i) => i.reportId === r1.id)).toMatchObject({
      addedVia: 'AGENT_SUBMITTED', addedByAgentId: 'ag-1', addedById: OWNER.id,
    });
    expect(db.events.at(-1)).toMatchObject({ action: 'items.added', agentId: 'ag-1' });
    // restricted-visibility report never lands in the collection
    expect(db.items.find((i) => i.reportId === r3.id)).toBeUndefined();
  });

  it('re-adding the same report dedupes — no double item, no event', async () => {
    const db = makeDb();
    const c = col(db);
    const r1 = rep(db);
    await db.svc.addItems(OWNER.id, c.id, [r1.id]);
    const eventsAfter = db.events.length;
    const out = await db.svc.addItems(OWNER.id, c.id, [r1.id]);
    expect(out).toMatchObject({ added: 0, dupes: 1 });
    expect(db.items.filter((i) => i.reportId === r1.id)).toHaveLength(1);
    expect(db.events.length).toBe(eventsAfter);
  });

  it('share records member.added with the resolved handle', async () => {
    const db = makeDb();
    const c = col(db);
    db.users.set(MEMBER.handle, { id: MEMBER.id, handle: MEMBER.handle });
    const m = await db.svc.share(OWNER, c.id, '@member.two', 'EDITOR', { agentId: 'ag-9', approved: true });
    expect(m.role).toBe('EDITOR');
    expect(db.events.at(-1)).toMatchObject({ action: 'member.added', agentId: 'ag-9' });
  });
});

describe('CollectionsService — auto-refresh', () => {
  it('validateRefreshSpec enforces the interval bounds', () => {
    expect(() => validateRefreshSpec({ intervalMin: 5 })).toThrow(BadRequestException);
    expect(() => validateRefreshSpec({ intervalMin: 99999 })).toThrow(BadRequestException);
    expect(validateRefreshSpec({ intervalMin: 60, q: 'infra' }).intervalMin).toBe(60);
    expect(() => validateRefreshSpec({ intervalMin: 60, maxItems: 51 })).toThrow(BadRequestException);
  });

  it('configureRefresh stores the spec + schedules next run', async () => {
    const db = makeDb();
    const c = col(db);
    const out = await db.svc.configureRefresh(OWNER.id, c.id, { intervalMin: 60, q: 'roads' });
    const stored = db.collections.find((x) => x.id === c.id)!;
    expect(stored.refreshIntervalMin).toBe(60);
    expect(stored.nextRefreshAt).toBeInstanceOf(Date);
    expect(out.refresh).toMatchObject({ intervalMin: 60 });
    expect(db.events.at(-1)).toMatchObject({ action: 'refresh.configured' });
  });

  it('null disables refresh', async () => {
    const db = makeDb();
    const c = col(db, { refreshSpec: { intervalMin: 60 }, refreshIntervalMin: 60, nextRefreshAt: new Date() });
    await db.svc.configureRefresh(OWNER.id, c.id, null);
    const stored = db.collections.find((x) => x.id === c.id)!;
    expect(stored.refreshSpec).toBeNull();
    expect(stored.nextRefreshAt).toBeNull();
    expect(db.events.at(-1)).toMatchObject({ action: 'refresh.disabled' });
  });

  it('runRefresh adds new matches stamped AGENT_SCHEDULED and reschedules', async () => {
    const db = makeDb();
    const c = col(db, {
      authorAgentId: 'ag-1',
      refreshSpec: { intervalMin: 60, q: 'roads' },
      refreshIntervalMin: 60,
      nextRefreshAt: new Date(Date.now() - 1000),
    });
    db.users.set('owner.one', { id: OWNER.id, handle: 'owner.one' });
    const r1 = rep(db);
    db.search.run.mockResolvedValue({ reports: [{ id: r1.id, publicRef: r1.publicRef }] });
    const out = await db.svc.runRefresh(c.id);
    expect(out).toMatchObject({ ran: true, scanned: 1, added: 1 });
    expect(db.items[0]).toMatchObject({ addedVia: 'AGENT_SCHEDULED', addedByAgentId: 'ag-1' });
    expect(db.events.at(-1)).toMatchObject({ action: 'refresh.ran', agentId: 'ag-1' });
    const stored = db.collections.find((x) => x.id === c.id)!;
    expect(stored.nextRefreshAt!.getTime()).toBeGreaterThan(Date.now());
  });

  it('a not-due collection does not run (claim check)', async () => {
    const db = makeDb();
    const c = col(db, {
      refreshSpec: { intervalMin: 60 }, refreshIntervalMin: 60,
      nextRefreshAt: new Date(Date.now() + 60_000),
    });
    const out = await db.svc.runRefresh(c.id);
    expect(out.ran).toBe(false);
    expect(db.search.run).not.toHaveBeenCalled();
  });
});
