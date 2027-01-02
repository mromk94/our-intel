import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { MarketplaceError, MarketplaceService } from './marketplace.service';

const DEV = { id: 'dev-1', handle: 'dev.x', role: 'USER' } as never;
const USER = { id: 'u-1', handle: 'ada.u', role: 'USER' } as never;
const STAFF = { id: 'staff-1', handle: 'staff', role: 'TRUST_SAFETY_LEAD' } as never;

interface AgentRow { id: string; name: string; developerId: string; status: string; statusReason?: string | null }
interface ProfileRow { id: string; userId: string; displayName: string; verified: boolean }
interface ListingRow {
  id: string; agentId: string; developerId: string; category: string;
  tagline: string; description: string; status: string; version: string;
  requestedScopes: string[]; preset: string | null; installCount: number;
  ratingAvg: number; ratingCount: number; publishedAt: Date | null;
  reviewNote: string | null; suspendReason: string | null;
}
interface ReviewRow { id: string; listingId: string; userId: string; rating: number; body?: string }
interface ConnRow { id: string; userId: string; agentId: string; status: string; installedListingId: string | null }

function makeDb() {
  const agents: AgentRow[] = [];
  const profiles: ProfileRow[] = [];
  const listings: ListingRow[] = [];
  const reviews: ReviewRow[] = [];
  const conns: ConnRow[] = [];
  let n = 0;
  const id = (p: string) => `${p}-${++n}`;

  const findListing = (lid: string) => listings.find((l) => l.id === lid);
  const withDev = (l: ListingRow) => ({ ...l, developer: profiles.find((p) => p.id === l.developerId) });

  const prisma = {
    agentDeveloperProfile: {
      upsert: jest.fn(async ({ where, create, update }: any) => {
        const f = profiles.find((p) => p.userId === where.userId);
        if (f) { Object.assign(f, update); return f; }
        const row: ProfileRow = { id: id('dev'), verified: false, ...create };
        profiles.push(row);
        return row;
      }),
      findUnique: jest.fn(async ({ where, include }: any) => {
        const p = profiles.find((x) => (where.userId ? x.userId === where.userId : x.id === where.id));
        if (!p) return null;
        if (include?.listings) {
          return { ...p, listings: listings.filter((l) => l.developerId === p.id && (!include.listings.where?.status || l.status === include.listings.where.status)) };
        }
        return p;
      }),
      update: jest.fn(async ({ where, data }: any) => {
        const p = profiles.find((x) => x.id === where.id)!;
        Object.assign(p, data);
        return p;
      }),
    },
    connectAgent: {
      findUnique: jest.fn(async ({ where }: any) => agents.find((a) => a.id === where.id) ?? null),
      update: jest.fn(async ({ where, data }: any) => {
        const a = agents.find((x) => x.id === where.id)!;
        Object.assign(a, data);
        return a;
      }),
    },
    agentListing: {
      findUnique: jest.fn(async ({ where, include, select }: any) => {
        const l = listings.find((x) => (where.id ? x.id === where.id : x.agentId === where.agentId));
        if (!l) return null;
        return include?.developer || select?.developer ? withDev(l) : l;
      }),
      findMany: jest.fn(async ({ where, orderBy, take }: any) => {
        let rows = listings.filter((l) => l.status === where.status && (!where.category || l.category === where.category));
        if (orderBy?.[0]?.installCount) rows = [...rows].sort((a, b) => b.installCount - a.installCount);
        if (orderBy?.[0]?.ratingAvg) rows = [...rows].sort((a, b) => b.ratingAvg - a.ratingAvg);
        return rows.slice(0, take ?? 50).map((l) => ({ ...l, agent: agents.find((a) => a.id === l.agentId), developer: profiles.find((p) => p.id === l.developerId) }));
      }),
      count: jest.fn(async ({ where }: any) =>
        listings.filter((l) => l.status === where.status && (!where.category || l.category === where.category)).length),
      create: jest.fn(async ({ data }: any) => {
        const row: ListingRow = {
          id: id('listing'), status: 'DRAFT', installCount: 0,
          ratingAvg: 0, ratingCount: 0, publishedAt: null,
          reviewNote: null, suspendReason: null, preset: null, ...data,
        };
        listings.push(row);
        return row;
      }),
      update: jest.fn(async ({ where, data }: any) => {
        const l = findListing(where.id)!;
        if (data.installCount?.increment) { l.installCount += data.installCount.increment; delete data.installCount; }
        Object.assign(l, data);
        return l;
      }),
    },
    agentListingVersion: {
      create: jest.fn(async ({ data }: any) => ({ id: id('ver'), ...data })),
    },
    agentListingReview: {
      upsert: jest.fn(async ({ where, create, update }: any) => {
        const f = reviews.find((r) => r.listingId === where.listingId_userId.listingId && r.userId === where.listingId_userId.userId);
        if (f) { Object.assign(f, update); return f; }
        const row: ReviewRow = { id: id('rev'), ...create };
        reviews.push(row);
        return row;
      }),
      aggregate: jest.fn(async ({ where }: any) => {
        const rs = reviews.filter((r) => r.listingId === where.listingId);
        return { _avg: { rating: rs.length ? rs.reduce((s, r) => s + r.rating, 0) / rs.length : null }, _count: rs.length };
      }),
      findUnique: jest.fn(async ({ where }: any) => reviews.find((r) => r.id === where.id) ?? null),
      findMany: jest.fn(async () => []),
      delete: jest.fn(async ({ where }: any) => {
        const i = reviews.findIndex((r) => r.id === where.id);
        const [row] = reviews.splice(i, 1);
        return row;
      }),
      count: jest.fn(async ({ where }: any) => reviews.filter((r) => r.listingId === where.listingId).length),
    },
    connectConnection: {
      findFirst: jest.fn(async ({ where }: any) =>
        conns.find((c) =>
          c.userId === where.userId && c.agentId === where.agentId &&
          (where.installedListingId === undefined || c.installedListingId === where.installedListingId)) ?? null),
      findMany: jest.fn(async ({ where }: any) =>
        conns.filter((c) => c.userId === where.userId && c.installedListingId !== null)),
      count: jest.fn(async ({ where }: any) =>
        conns.filter((c) => c.installedListingId === where.installedListingId && c.status === where.status).length),
      update: jest.fn(async ({ where, data }: any) => {
        const c = conns.find((x) => x.id === where.id)!;
        Object.assign(c, data);
        return c;
      }),
    },
    connectActivity: { count: jest.fn(async () => 42) },
    $transaction: jest.fn(async (ops: any[]) => Promise.all(ops)),
  };

  const connections = {
    establish: jest.fn(async (_user: any, input: any) => {
      const conn: ConnRow = {
        id: id('conn'), userId: _user.id, agentId: input.agentId,
        status: 'ACTIVE', installedListingId: null,
      };
      conns.push(conn);
      return conn;
    }),
  };

  const svc = new MarketplaceService(prisma as never, connections as never);
  return { svc, prisma, connections, agents, profiles, listings, reviews, conns, id };
}

const dto = (over: Partial<Record<string, unknown>> = {}) => ({
  agentId: 'agent-1',
  category: 'ROUTE_SCOUT' as never,
  tagline: 'Daily commute intelligence for your saved routes',
  description: 'Monitors your commute corridors for disruptions and tells you before you leave.',
  requestedScopes: ['routes:read', 'routes:analyze', 'reports:read'],
  version: '1.0.0',
  ...over,
}) as never;

function seedAgent(db: ReturnType<typeof makeDb>, developerId = DEV.id) {
  const a: AgentRow = { id: db.id('agent'), name: 'Commute Eye', developerId, status: 'ACTIVE' };
  db.agents.push(a);
  return a;
}

async function publishedListing(db: ReturnType<typeof makeDb>) {
  const agent = seedAgent(db);
  await db.svc.upsertDeveloperProfile(DEV, { displayName: 'Acme Agents' });
  const l = await db.svc.createListing(DEV, dto({ agentId: agent.id }));
  await db.svc.submit(DEV, l.id);
  return { agent, listing: await db.svc.reviewListing(STAFF, l.id, true) as ListingRow };
}

describe('MarketplaceService', () => {
  it('publishes a listing through the review lifecycle', async () => {
    const db = makeDb();
    const agent = seedAgent(db);
    await db.svc.upsertDeveloperProfile(DEV, { displayName: 'Acme Agents' });
    const l = await db.svc.createListing(DEV, dto({ agentId: agent.id }));
    expect(l.status).toBe('DRAFT');
    await db.svc.submit(DEV, l.id);
    expect(db.listings[0].status).toBe('IN_REVIEW');
    const pub = await db.svc.reviewListing(STAFF, l.id, true);
    expect(pub.status).toBe('PUBLISHED');
    expect(pub.publishedAt).toBeInstanceOf(Date);
  });

  it('requires a developer profile before listing', async () => {
    const db = makeDb();
    const agent = seedAgent(db);
    await expect(db.svc.createListing(DEV, dto({ agentId: agent.id })))
      .rejects.toThrow(MarketplaceError);
  });

  it('rejects listing agents the user does not own', async () => {
    const db = makeDb();
    const agent = seedAgent(db, 'someone-else');
    await db.svc.upsertDeveloperProfile(DEV, { displayName: 'Acme' });
    await expect(db.svc.createListing(DEV, dto({ agentId: agent.id })))
      .rejects.toThrow(ForbiddenException);
  });

  it('rejects unknown requested scopes', async () => {
    const db = makeDb();
    const agent = seedAgent(db);
    await db.svc.upsertDeveloperProfile(DEV, { displayName: 'Acme' });
    await expect(db.svc.createListing(DEV, dto({ agentId: agent.id, requestedScopes: ['admin:everything'] })))
      .rejects.toThrow(/Unknown permission keys/);
  });

  it('blocks submit without declared permissions', async () => {
    const db = makeDb();
    const agent = seedAgent(db);
    await db.svc.upsertDeveloperProfile(DEV, { displayName: 'Acme' });
    const l = await db.svc.createListing(DEV, dto({ agentId: agent.id, requestedScopes: [] }));
    await expect(db.svc.submit(DEV, l.id)).rejects.toThrow(MarketplaceError);
  });

  it('directory shows only PUBLISHED, sorted by installs', async () => {
    const db = makeDb();
    const { listing } = await publishedListing(db);
    const agent2 = seedAgent(db);
    const l2 = await db.svc.createListing(DEV, dto({ agentId: agent2.id, tagline: 'Second agent listing here' }));
    // l2 stays DRAFT → invisible
    const dir = await db.svc.directory({});
    expect(dir.items).toHaveLength(1);
    expect(dir.items[0].id).toBe(listing.id);
    expect(dir.total).toBe(1);
  });

  it('detail hides non-published listings from strangers, shows owner', async () => {
    const db = makeDb();
    const agent = seedAgent(db);
    await db.svc.upsertDeveloperProfile(DEV, { displayName: 'Acme' });
    const l = await db.svc.createListing(DEV, dto({ agentId: agent.id }));
    await expect(db.svc.detail(l.id, { id: USER.id, staff: false })).rejects.toThrow(NotFoundException);
    const mine = await db.svc.detail(l.id, { id: DEV.id, staff: false });
    expect(mine.id).toBe(l.id);
    const staffView = await db.svc.detail(l.id, { id: STAFF.id, staff: true });
    expect(staffView.id).toBe(l.id);
  });

  it('detail resolves requested scopes into descriptions + tiers', async () => {
    const db = makeDb();
    const { listing } = await publishedListing(db);
    const d = await db.svc.detail(listing.id);
    const scope = d.permissions.find((p: { key: string }) => p.key === 'collections:share');
    expect(d.permissions.length).toBe(3);
    expect(d.permissions[0]).toMatchObject({ key: 'routes:read', tier: 'AUTO' });
    expect(scope).toBeUndefined();
  });

  it('install connects under listing scopes + attributes the install', async () => {
    const db = makeDb();
    const { agent, listing } = await publishedListing(db);
    const r = await db.svc.install(USER, listing.id);
    expect(db.connections.establish).toHaveBeenCalledWith(USER, expect.objectContaining({
      agentId: agent.id, scopes: ['routes:read', 'routes:analyze', 'reports:read'],
    }));
    expect(r.connection.installedListingId).toBe(listing.id);
    expect(db.listings[0].installCount).toBe(1);
  });

  it('refuses to install a draft listing', async () => {
    const db = makeDb();
    const agent = seedAgent(db);
    await db.svc.upsertDeveloperProfile(DEV, { displayName: 'Acme' });
    const l = await db.svc.createListing(DEV, dto({ agentId: agent.id }));
    await expect(db.svc.install(USER, l.id)).rejects.toThrow(NotFoundException);
    expect(db.connections.establish).not.toHaveBeenCalled();
  });

  it('reviews require an install; rating recomputes', async () => {
    const db = makeDb();
    const { listing } = await publishedListing(db);
    await expect(db.svc.review(USER, listing.id, 5, 'great'))
      .rejects.toThrow(MarketplaceError);
    await db.svc.install(USER, listing.id);
    await db.svc.review(USER, listing.id, 4, 'solid');
    expect(db.listings[0].ratingAvg).toBe(4);
    expect(db.listings[0].ratingCount).toBe(1);
    // upsert — same user updates in place
    await db.svc.review(USER, listing.id, 2, 'broke today');
    expect(db.listings[0].ratingAvg).toBe(2);
    expect(db.listings[0].ratingCount).toBe(1);
    expect(db.reviews).toHaveLength(1);
  });

  it('suspend kills listing AND agent; reinstate restores both', async () => {
    const db = makeDb();
    const { agent, listing } = await publishedListing(db);
    await db.svc.suspend(STAFF, listing.id, 'exfiltrating location data');
    expect(db.listings[0].status).toBe('SUSPENDED');
    expect(agent.status).toBe('SUSPENDED');
    expect(agent.statusReason).toMatch(/Marketplace suspension/);
    await db.svc.reinstate(STAFF, listing.id);
    expect(db.listings[0].status).toBe('PUBLISHED');
    expect(agent.status).toBe('ACTIVE');
  });

  it('staff cannot approve a listing that is not in review', async () => {
    const db = makeDb();
    const agent = seedAgent(db);
    await db.svc.upsertDeveloperProfile(DEV, { displayName: 'Acme' });
    const l = await db.svc.createListing(DEV, dto({ agentId: agent.id }));
    await expect(db.svc.reviewListing(STAFF, l.id, true)).rejects.toThrow(MarketplaceError);
  });

  it('new version on a published listing re-enters review', async () => {
    const db = makeDb();
    const { listing } = await publishedListing(db);
    const v = await db.svc.release(DEV, listing.id, { version: '1.1.0', changelog: 'Adds weekend schedules' });
    expect(v.status).toBe('IN_REVIEW');
    expect(v.version).toBe('1.1.0');
  });

  it('analytics reports installs, active installs and 30d executions', async () => {
    const db = makeDb();
    const { listing } = await publishedListing(db);
    await db.svc.install(USER, listing.id);
    const a = await db.svc.analytics(DEV, listing.id);
    expect(a).toMatchObject({ installCount: 1, activeInstalls: 1, executions30d: 42 });
    await expect(db.svc.analytics(USER, listing.id)).rejects.toThrow(ForbiddenException);
  });
});
