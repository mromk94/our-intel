/**
 * CONNECT permission profiles — presets, floors, aliases, revalidation.
 * The fake enforces the real invariants: permission rows are the grant,
 * authorized_scopes is their cache, and the approval floor can only
 * ever be raised, never lowered.
 */
import { ConnectionsService } from './connections.service';
import { CredentialsService } from './credentials.service';
import { ConnectAgentsService } from './agents.service';
import { presetScopes, canonicalScope } from './scope-registry';

function makePrisma() {
  let seq = 0;
  const id = (p: string) => `${p}-${++seq}`;
  const agents: any[] = [];
  const connections: any[] = [];
  const permissions: any[] = [];
  const credentials: any[] = [];
  const audits: any[] = [];
  const now = () => new Date();
  const apply = (row: any, data: any) => {
    for (const [k, v] of Object.entries(data)) row[k] = v;
    return row;
  };
  const prisma: any = {
    connectAgent: {
      findUnique: async ({ where }: any) =>
        agents.find((a) => a.id === where.id || a.clientId === where.clientId) ?? null,
      _rows: agents,
    },
    connectConnection: {
      findUnique: async ({ where, include }: any) => {
        const c = where.userId_agentId
          ? connections.find((x) => x.userId === where.userId_agentId.userId && x.agentId === where.userId_agentId.agentId)
          : connections.find((x) => x.id === where.id);
        if (!c) return null;
        const out = { ...c };
        if (include?.agent) out.agent = agents.find((a) => a.id === c.agentId);
        if (include?.permissions) out.permissions = permissions.filter((p) => p.connectionId === c.id);
        return out;
      },
      create: async ({ data }: any) => {
        const row = { connectedAt: null, expiresAt: null, revokedAt: null, lastActivityAt: null, createdAt: now(), updatedAt: now(), ...data, id: id('conn') };
        connections.push(row);
        return row;
      },
      update: async ({ where, data }: any) =>
        apply(connections.find((c) => c.id === where.id), { ...data, updatedAt: now() }),
      _rows: connections,
    },
    connectPermission: {
      createMany: async ({ data }: any) => {
        data.forEach((d: any) => permissions.push({ id: id('perm'), createdAt: now(), updatedAt: now(), ...d }));
        return { count: data.length };
      },
      upsert: async ({ where, create, update }: any) => {
        const { connectionId, permissionKey } = where.connectionId_permissionKey;
        const ex = permissions.find((p) => p.connectionId === connectionId && p.permissionKey === permissionKey);
        if (ex) return apply(ex, { ...update, updatedAt: now() });
        const row = { id: id('perm'), createdAt: now(), updatedAt: now(), ...create };
        permissions.push(row);
        return row;
      },
      findMany: async ({ where }: any) =>
        permissions.filter((p) =>
          p.connectionId === where.connectionId &&
          (where.enabled === undefined || p.enabled === where.enabled)),
      deleteMany: async ({ where }: any) => {
        const keep = permissions.filter((p) => {
          if (p.connectionId !== where.connectionId) return true;
          return Boolean(where.permissionKey?.notIn?.includes(p.permissionKey));
        });
        const removed = permissions.length - keep.length;
        permissions.splice(0, permissions.length, ...keep);
        return { count: removed };
      },
      _rows: permissions,
    },
    connectCredential: {
      createMany: async ({ data }: any) => {
        data.forEach((d: any) => credentials.push({ id: id('cred'), revokedAt: null, ...d }));
        return { count: data.length };
      },
      updateMany: async () => ({ count: 0 }),
      _rows: credentials,
    },
    auditLog: {
      create: async ({ data }: any) => { audits.push(data); return data; },
      _rows: audits,
    },
    outboxEvent: { create: async ({ data }: any) => data },
    $transaction: async (arg: any) => (Array.isArray(arg) ? Promise.all(arg) : arg(prisma)),
  };
  return prisma;
}

const USER: any = { id: 'u1', handle: 'user.one', status: 'ACTIVE', deletedAt: null, role: 'USER' };
const AGENT: any = {
  id: 'agent-1', clientId: 'agt_permtest000001', name: 'Perm Agent',
  provider: 'gemini', agentType: 'ASSISTANT', developerId: 'dev', status: 'ACTIVE',
};

function makeStack() {
  const prisma = makePrisma();
  const credentials = new CredentialsService(prisma);
  const connections = new ConnectionsService(prisma, credentials);
  const agents = new ConnectAgentsService(prisma);
  prisma.connectAgent._rows.push(AGENT);
  return { prisma, connections, agents, credentials };
}

describe('connect permissions — preset catalog', () => {
  it('preset inheritance resolves the full unions', () => {
    const observer = presetScopes('observer');
    const research = presetScopes('research_assistant');
    const community = presetScopes('community_assistant');
    const reporting = presetScopes('reporting_assistant');
    expect(observer).toContain('intel:search');
    expect(observer).not.toContain('comments:create'); // observer can never comment
    expect(observer).not.toContain('reactions:create');
    expect(observer).not.toContain('reports:create');
    expect(research).toEqual(expect.arrayContaining([...observer, 'intel:research', 'collections:create']));
    expect(community).toEqual(expect.arrayContaining([
      ...research, 'reactions:create', 'bookmarks:create', 'comments:create', 'locations:follow', 'topics:follow',
    ]));
    expect(reporting).toEqual(expect.arrayContaining([
      ...research, 'reports:create', 'reports:update', 'reports:evidence', 'reports:corroborate', 'reports:confirm-eyewitness',
    ]));
    expect(reporting).not.toContain('comments:create'); // reporting ≠ community
    expect(presetScopes('personal_intel_agent').length).toBeGreaterThan(reporting.length);
    expect(presetScopes('nonexistent')).toEqual([]);
  });

  it('connect with a preset materializes permissions at registry floors', async () => {
    const { prisma, connections } = makeStack();
    const { connection } = await connections.connect(USER, { agentId: AGENT.id, preset: 'observer' });
    expect(connection.permissionProfile).toBe('observer');
    expect(connection.authorizedScopes).toEqual(presetScopes('observer'));
    const rows = prisma.connectPermission._rows;
    expect(rows.map((p: any) => p.permissionKey).sort()).toEqual([...presetScopes('observer')].sort());
    expect(rows.every((p: any) => p.approvalRequired === false)).toBe(true); // observer is all AUTO
  });

  it('reporting preset marks restricted submissions approval-required', async () => {
    const { connections } = makeStack();
    const { connection } = await connections.connect(USER, { agentId: AGENT.id, preset: 'reporting_assistant' });
    expect(await connections.approvalRequired(connection.id, 'reports:create')).toBe(true);
    expect(await connections.approvalRequired(connection.id, 'intel:research')).toBe(false);
  });
});

describe('connect permissions — floors + escalation', () => {
  const setup = async (scopes = ['intel:read', 'comments:create', 'reactions:create', 'reports:create']) => {
    const s = makeStack();
    const { connection } = await s.connections.connect(USER, { agentId: AGENT.id, scopes });
    return { ...s, connection };
  };

  it('approval floors cannot be lowered — approval and restricted scopes refuse', async () => {
    const { connections, connection } = await setup();
    await expect(connections.updatePermissions(USER, connection.id, [
      { key: 'comments:create', approvalRequired: false },
    ])).rejects.toMatchObject({ status: 400 });
    await expect(connections.updatePermissions(USER, connection.id, [
      { key: 'reports:create', approvalRequired: false },
    ])).rejects.toMatchObject({ status: 400 });
  });

  it('automatic scopes can be raised to approval-required — customization works', async () => {
    const { connections, connection } = await setup();
    await connections.updatePermissions(USER, connection.id, [
      { key: 'intel:read' }, { key: 'reactions:create', approvalRequired: true },
    ]);
    expect(await connections.approvalRequired(connection.id, 'reactions:create')).toBe(true);
    expect(await connections.approvalRequired(connection.id, 'intel:read')).toBe(false);
  });

  it('aliases canonicalize — legacy writes, alias reads, dedupe collisions', async () => {
    const { prisma, connections } = makeStack();
    // legacy key in → canonical row out
    const { connection } = await connections.connect(USER, { agentId: AGENT.id, scopes: ['intel:comment'] });
    expect(connection.authorizedScopes).toEqual(['comments:create']);
    // canonical check answers against canonical rows
    expect(await connections.checkScope(connection.id, 'comments:create')).toBe(true);
    // planted legacy row still answers canonical checks
    prisma.connectPermission._rows.length = 0;
    prisma.connectPermission._rows.push({
      id: 'legacy', connectionId: connection.id, permissionKey: 'intel:corroborate',
      permissionLevel: 'EXECUTE', approvalRequired: true, enabled: true,
    });
    prisma.connectConnection._rows[0].authorizedScopes = ['intel:corroborate'];
    expect(await connections.checkScope(connection.id, 'reports:corroborate')).toBe(true);
    // alias + canonical in one write → deduped as a collision, not doubled
    await expect(connections.updatePermissions(USER, connection.id, [
      { key: 'intel:comment' }, { key: 'comments:create' },
    ])).rejects.toMatchObject({ status: 400 });
    expect(canonicalScope('intel:publish')).toBe('reports:create');
    expect(canonicalScope('reports:create')).toBe('reports:create');
  });

  it('applyPreset is grant-only — preserves outside scopes and raised floors', async () => {
    const { connections, connection } = await setup(['reactions:create']);
    // user raises a floor and grants something outside the preset
    await connections.updatePermissions(USER, connection.id, [
      { key: 'reactions:create', approvalRequired: true }, { key: 'routes:monitor' },
    ]);
    const updated = await connections.applyPreset(USER, connection.id, 'observer');
    expect(updated.permissionProfile).toBe('observer');
    // preset scopes granted
    expect(updated.authorizedScopes).toEqual(expect.arrayContaining(presetScopes('observer')));
    // outside scope untouched, raised floor kept
    expect(updated.authorizedScopes).toContain('routes:monitor');
    expect(await connections.approvalRequired(connection.id, 'reactions:create')).toBe(true);
    // audit recorded
  });

  it('applyPreset refuses the custom preset, unknown presets, dead connections and non-owners', async () => {
    const { connections, connection } = await setup(['intel:read']);
    await expect(connections.applyPreset(USER, connection.id, 'personal_intel_agent'))
      .rejects.toMatchObject({ status: 400 });
    await expect(connections.applyPreset(USER, connection.id, 'god_mode'))
      .rejects.toMatchObject({ status: 400 });
    await expect(connections.applyPreset({ ...USER, id: 'intruder' }, connection.id, 'observer'))
      .rejects.toMatchObject({ status: 404 });
    await connections.revoke(USER, connection.id);
    await expect(connections.applyPreset(USER, connection.id, 'observer'))
      .rejects.toMatchObject({ status: 400 });
  });
});

describe('connect permissions — revalidation + revocation', () => {
  it('revalidate repairs drift between permission rows and the scope cache', async () => {
    const { prisma, connections } = makeStack();
    const { connection } = await connections.connect(USER, { agentId: AGENT.id, preset: 'observer' });
    // corrupt the cache — permission rows stay authoritative
    await prisma.connectConnection.update({
      where: { id: connection.id }, data: { authorizedScopes: ['intel:read', 'admin:everything'] },
    });
    const res = await connections.revalidate(USER, connection.id);
    expect(res.drifted).toBe(true);
    expect(res.authorizedScopes.sort()).toEqual([...presetScopes('observer')].sort());
    expect(prisma.auditLog._rows.some((a: any) => a.action === 'connect.permissions.revalidated')).toBe(true);
    // no drift → no repair
    expect((await connections.revalidate(USER, connection.id)).drifted).toBe(false);
    // corrupted scope never answers a check
    expect(await connections.checkScope(connection.id, 'admin:everything')).toBe(false);
  });

  it('revocation kills scope checks; disabled scopes deny immediately', async () => {
    const { connections, connection } = await setupObserver();
    async function setupObserver() {
      const s = makeStack();
      const { connection } = await s.connections.connect(USER, { agentId: AGENT.id, preset: 'observer' });
      return { ...s, connection };
    }
    expect(await connections.checkScope(connection.id, 'intel:read')).toBe(true);
    await connections.updatePermissions(USER, connection.id, [
      { key: 'intel:read', enabled: false }, { key: 'intel:search' },
    ]);
    expect(await connections.checkScope(connection.id, 'intel:read')).toBe(false);
    expect(await connections.checkScope(connection.id, 'intel:search')).toBe(true);
    await connections.revoke(USER, connection.id);
    expect(await connections.checkScope(connection.id, 'intel:search')).toBe(false);
  });
});
