import { BadRequestException, NotFoundException } from '@nestjs/common';
import { MemoryService } from './memory.service';

const USER = { id: 'u-1', handle: 'ada.u' };
const AGENT = { agentId: 'agent-1', connectionId: 'conn-1' };

interface MemRow {
  id: string; userId: string; kind: string; text: string;
  data: Record<string, unknown>; precise: boolean;
  refType: string | null; refId: string | null;
  authoredVia: string; authorAgentId: string | null;
  sourceInstruction: string | null;
  createdAt: Date; updatedAt: Date; deletedAt: Date | null;
}
interface AccessRow {
  id: string; memoryId: string | null; userId: string;
  agentId: string | null; connectionId: string | null;
  action: string; detail: unknown; createdAt: Date;
}

function makeDb() {
  const memories: MemRow[] = [];
  const access: AccessRow[] = [];
  let n = 0;
  const id = (p: string) => `${p}-${++n}`;

  const prisma = {
    personalMemory: {
      create: jest.fn(async ({ data }: any) => {
        const row: MemRow = {
          id: id('mem'), userId: data.userId, kind: data.kind,
          text: data.text, data: data.data ?? {}, precise: data.precise ?? false,
          refType: data.refType ?? null, refId: data.refId ?? null,
          authoredVia: data.authoredVia ?? 'HUMAN',
          authorAgentId: data.authorAgentId ?? null,
          sourceInstruction: data.sourceInstruction ?? null,
          createdAt: new Date(), updatedAt: new Date(), deletedAt: null,
        };
        memories.push(row);
        return row;
      }),
      findFirst: jest.fn(async ({ where }: any) =>
        memories.find((m) =>
          m.userId === where.userId &&
          (where.id === undefined || m.id === where.id) &&
          (where.kind === undefined || m.kind === where.kind) &&
          (where.deletedAt === null ? m.deletedAt === null : true) &&
          (where.text?.equals === undefined ||
            m.text.toLowerCase() === (where.text.mode === 'insensitive'
              ? where.text.equals.toLowerCase() : where.text.equals))) ?? null),
      findMany: jest.fn(async ({ where }: any) =>
        memories.filter((m) =>
          m.userId === where.userId && m.deletedAt === null &&
          (where.kind === undefined || m.kind === where.kind) &&
          (where.precise === undefined || m.precise === where.precise))),
      update: jest.fn(async ({ where, data }: any) => {
        const m = memories.find((x) => x.id === where.id)!;
        Object.assign(m, data);
        m.updatedAt = new Date();
        return m;
      }),
    },
    personalMemoryAccess: {
      create: jest.fn(async ({ data }: any) => {
        const row: AccessRow = {
          id: id('acc'), createdAt: new Date(),
          memoryId: null, agentId: null, connectionId: null, detail: null,
          ...data,
        };
        access.push(row);
        return row;
      }),
      findMany: jest.fn(async ({ where, take }: any) =>
        access.filter((a) => a.userId === where?.userId).slice(0, take ?? 20)),
    },
  };
  const routes = { save: jest.fn(async (_u: string, input: any) => ({ id: 'route-1', ...input })) };
  const svc = new MemoryService(prisma as never, routes as never);
  return { prisma, svc, routes, memories, access };
}

describe('MemoryService — authorized personal intel memory', () => {
  it('stores a route preference with provenance + access row', async () => {
    const db = makeDb();
    const r = await db.svc.remember(USER.id, {
      kind: 'ROUTE',
      text: 'I usually commute between Lekki and Victoria Island',
      data: { origin: { label: 'Lekki' }, destination: { label: 'Victoria Island' } },
      sourceInstruction: 'Remember that I usually commute between Lekki and Victoria Island',
    }, { agentId: AGENT.agentId }, AGENT);
    expect(r).toMatchObject({
      kind: 'ROUTE', authoredVia: 'AGENT_SUBMITTED', authorAgentId: 'agent-1',
      precise: false, updated: false,
    });
    expect(r.refId).toBeNull(); // no coordinates → no SavedRoute yet
    expect(db.routes.save).not.toHaveBeenCalled();
    expect(db.access.at(-1)).toMatchObject({ action: 'WRITE', agentId: 'agent-1', memoryId: r.id });
  });

  it('ROUTE + coordinates materializes a real SavedRoute and links it', async () => {
    const db = makeDb();
    const r = await db.svc.remember(USER.id, {
      kind: 'ROUTE',
      text: 'My commute is Lekki to Victoria Island',
      data: {
        origin: { label: 'Lekki', lat: 6.447, lng: 3.473 },
        destination: { label: 'Victoria Island', lat: 6.428, lng: 3.421 },
      },
    }, { agentId: AGENT.agentId }, AGENT);
    expect(db.routes.save).toHaveBeenCalledWith(USER.id, expect.objectContaining({
      originLat: 6.447, destLat: 6.428,
    }));
    expect(r).toMatchObject({ refType: 'saved_route', refId: 'route-1', precise: true });
  });

  it('same kind + same statement updates instead of duplicating', async () => {
    const db = makeDb();
    await db.svc.remember(USER.id, { kind: 'TOPIC', text: 'I care about power grid reports' });
    const r = await db.svc.remember(USER.id, {
      kind: 'TOPIC', text: 'i care about power grid reports',
      data: { categoryKey: 'infrastructure' },
    });
    expect(db.memories).toHaveLength(1);
    expect(r.updated).toBe(true);
    expect(r.data).toMatchObject({ categoryKey: 'infrastructure' });
  });

  it('rejects kinds outside the closed enum', async () => {
    const db = makeDb();
    await expect(db.svc.remember(USER.id, {
      kind: 'MEDICAL_HISTORY' as never, text: 'anything',
    })).rejects.toThrow(BadRequestException);
  });

  it.each([
    'I am hiv positive',
    'I am Muslim',
    "I'm gay",
    'my medical records are important',
    'I am a supporter of the APC',
  ])('refuses sensitive self-attribute assertions: %s', async (text) => {
    const db = makeDb();
    await expect(db.svc.remember(USER.id, { kind: 'NOTE', text }))
      .rejects.toThrow(BadRequestException);
    expect(db.memories).toHaveLength(0);
  });

  it('allows innocuous notes that merely mention places/groups', async () => {
    const db = makeDb();
    const r = await db.svc.remember(USER.id, {
      kind: 'NOTE', text: 'The mosque on Admiralty Way is a landmark I use',
    });
    expect(r.id).toBeDefined();
  });

  it('agent list withholds precise entries without memory:precise', async () => {
    const db = makeDb();
    await db.svc.remember(USER.id, { kind: 'NOTE', text: 'I work on Victoria Island' });
    await db.svc.remember(USER.id, {
      kind: 'LOCATION', text: 'My flat',
      data: { lat: 6.45, lng: 3.47 },
    });
    const unscoped = await db.svc.listForAgent(USER.id, false, AGENT);
    expect(unscoped.items.map((i) => i.text)).toEqual(['I work on Victoria Island']);
    const scoped = await db.svc.listForAgent(USER.id, true, AGENT);
    expect(scoped.items).toHaveLength(2);
    // every agent read logged
    expect(db.access.filter((a) => a.action === 'READ')).toHaveLength(2);
    expect(db.access.at(-1)).toMatchObject({
      action: 'READ', agentId: 'agent-1', connectionId: 'conn-1',
    });
  });

  it('owner session list is unfiltered — the user always sees everything', async () => {
    const db = makeDb();
    await db.svc.remember(USER.id, { kind: 'LOCATION', text: 'Home', data: { lat: 1, lng: 1 } });
    const r = await db.svc.list(USER.id);
    expect(r.items).toHaveLength(1);
    // owner reads are NOT access-logged (log exists for agent access)
    expect(db.access).toHaveLength(0);
  });

  it('update + remove write access rows and stamp provenance', async () => {
    const db = makeDb();
    const m = await db.svc.remember(USER.id, { kind: 'AREA', text: 'Ikoyi is my area' },
      { agentId: AGENT.agentId }, AGENT);
    await db.svc.update(USER.id, m.id, { text: 'Ikoyi and Lekki are my areas' },
      { agentId: AGENT.agentId }, AGENT);
    await db.svc.remove(USER.id, m.id, { agentId: AGENT.agentId }, AGENT);
    expect(db.access.map((a) => a.action)).toEqual(['WRITE', 'UPDATE', 'DELETE']);
    expect(db.memories[0].deletedAt).not.toBeNull();
    expect(db.memories[0].authoredVia).toBe('AGENT_SUBMITTED');
  });

  it('other users cannot touch the entry', async () => {
    const db = makeDb();
    const m = await db.svc.remember(USER.id, { kind: 'NOTE', text: 'mine' });
    await expect(db.svc.update('u-other', m.id, { text: 'x' })).rejects.toThrow(NotFoundException);
    await expect(db.svc.remove('u-other', m.id)).rejects.toThrow(NotFoundException);
  });

  it('payloadIsPrecise detects coordinates at any nesting level', () => {
    const db = makeDb();
    expect(db.svc.payloadIsPrecise({ origin: { lat: 6.4, lng: 3.4 } })).toBe(true);
    expect(db.svc.payloadIsPrecise({ route: { stops: [{ longitude: 3.4 }] } })).toBe(true);
    expect(db.svc.payloadIsPrecise({ origin: { label: 'Lekki' } })).toBe(false);
    expect(db.svc.payloadIsPrecise(undefined)).toBe(false);
  });

  it('accessLog returns the user-visible audit trail', async () => {
    const db = makeDb();
    await db.svc.remember(USER.id, { kind: 'NOTE', text: 'test' }, { agentId: 'a-9' }, AGENT);
    await db.svc.listForAgent(USER.id, false, AGENT);
    const r = await db.svc.accessLog(USER.id, { limit: 10 } as never);
    expect(r.items).toHaveLength(2);
  });
});
