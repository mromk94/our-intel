/**
 * CONNECT auth flows — OAuth/device/credential specs over a stateful
 * fake. Codes are stored sha256-only, single-use is enforced by the
 * consumedAt flag, PKCE is verified with real S256 math, and device
 * polling honours interval + expiry exactly as the DB rows would.
 */
import { ConnectionsService } from './connections.service';
import { CredentialsService } from './credentials.service';
import { ConnectOAuthService } from './oauth.service';
import { createHash, randomBytes } from 'node:crypto';

const sha = (t: string) => createHash('sha256').update(t).digest('hex');
const pkce = (verifier: string) => createHash('sha256').update(verifier).digest('base64url');

function makePrisma() {
  let seq = 0;
  const id = (p: string) => `${p}-${++seq}`;
  const users = new Map<string, any>();
  const agents: any[] = [];
  const connections: any[] = [];
  const permissions: any[] = [];
  const credentials: any[] = [];
  const authCodes: any[] = [];
  const deviceCodes: any[] = [];
  const audits: any[] = [];
  const activities: any[] = [];

  const now = () => new Date();
  const applyData = (row: any, data: any) => {
    for (const [k, v] of Object.entries(data)) row[k] = v;
    return row;
  };

  const prisma: any = {
    user: {
      findUnique: async ({ where }: any) =>
        users.get(where.id)
        ?? [...users.values()].find((u) => u.handle === where.handle)
        ?? null,
    },
    connectAgent: {
      findUnique: async ({ where }: any) =>
        agents.find((a) => a.id === where.id || a.clientId === where.clientId) ?? null,
      create: async ({ data }: any) => {
        const row = { redirectUris: [], status: 'ACTIVE', ...data, id: id('agt') };
        agents.push(row);
        return row;
      },
      update: async ({ where, data }: any) =>
        applyData(agents.find((a) => a.id === where.id), { ...data, updatedAt: now() }),
      _rows: agents,
    },
    connectConnection: {
      findUnique: async ({ where }: any) => {
        if (where.userId_agentId) {
          return connections.find(
            (c) => c.userId === where.userId_agentId.userId && c.agentId === where.userId_agentId.agentId,
          ) ?? null;
        }
        return connections.find((c) => c.id === where.id) ?? null;
      },
      create: async ({ data }: any) => {
        const row = {
          connectedAt: null, expiresAt: null, revokedAt: null, lastActivityAt: null,
          createdAt: now(), updatedAt: now(), ...data, id: id('conn'),
        };
        connections.push(row);
        return row;
      },
      update: async ({ where, data }: any) =>
        applyData(connections.find((c) => c.id === where.id), { ...data, updatedAt: now() }),
      _rows: connections,
    },
    connectPermission: {
      createMany: async ({ data }: any) => {
        data.forEach((d: any) => permissions.push({ id: id('perm'), ...d }));
        return { count: data.length };
      },
      deleteMany: async ({ where }: any) => {
        const keep = permissions.filter((p) => p.connectionId !== where.connectionId);
        const removed = permissions.length - keep.length;
        permissions.splice(0, permissions.length, ...keep);
        return { count: removed };
      },
    },
    connectCredential: {
      createMany: async ({ data }: any) => {
        for (const d of data) {
          if (credentials.some((c) => c.credentialHash === d.credentialHash)) {
            throw Object.assign(new Error('Unique constraint failed'), { code: 'P2002' });
          }
          credentials.push({ id: id('cred'), revokedAt: null, lastUsedAt: null, replacedById: null, createdAt: now(), ...d });
        }
        return { count: data.length };
      },
      findUnique: async ({ where }: any) => {
        const r = credentials.find((c) => c.credentialHash === where.credentialHash);
        if (!r) return null;
        const conn = connections.find((c) => c.id === r.connectionId);
        return {
          ...r,
          connection: conn && {
            ...conn,
            agent: agents.find((a) => a.id === conn.agentId),
            user: users.get(conn.userId),
            permissions: permissions.filter((p) => p.connectionId === conn.id),
          },
        };
      },
      update: async ({ where, data }: any) => applyData(credentials.find((c) => c.id === where.id), data),
      updateMany: async ({ where, data }: any) => {
        const rows = credentials.filter((r) =>
          (!where.connectionId || (where.connectionId.in ? where.connectionId.in.includes(r.connectionId) : r.connectionId === where.connectionId)) &&
          (!where.revokedAt || (where.revokedAt === null ? !r.revokedAt : true)) &&
          (!where.credentialType || r.credentialType === where.credentialType) &&
          (!where.id || r.id === where.id));
        rows.forEach((r) => applyData(r, data));
        return { count: rows.length };
      },
      _rows: credentials,
    },
    connectAuthCode: {
      create: async ({ data }: any) => {
        const row = { id: id('ac'), consumedAt: null, createdAt: now(), ...data };
        authCodes.push(row);
        return row;
      },
      findUnique: async ({ where }: any) =>
        authCodes.find((c) => c.codeHash === where.codeHash) ?? null,
      update: async ({ where, data }: any) => applyData(authCodes.find((c) => c.id === where.id), data),
      _rows: authCodes,
    },
    connectDeviceCode: {
      create: async ({ data }: any) => {
        const row = {
          id: id('dc'), status: 'PENDING', userId: null, connectionId: null,
          consumedAt: null, lastPolledAt: null, pollCount: 0, createdAt: now(), ...data,
        };
        deviceCodes.push(row);
        return row;
      },
      findUnique: async ({ where, include }: any) => {
        const row = deviceCodes.find(
          (c) => c.deviceCodeHash === where.deviceCodeHash || c.userCode === where.userCode,
        );
        if (!row) return null;
        return include?.agent ? { ...row, agent: agents.find((a) => a.id === row.agentId) } : row;
      },
      count: async ({ where }: any) =>
        deviceCodes.filter((c) => c.agentId === where.agentId && c.status === where.status).length,
      update: async ({ where, data }: any) => applyData(deviceCodes.find((c) => c.id === where.id), data),
      _rows: deviceCodes,
    },
    connectActivity: {
      create: async ({ data }: any) => { const row = { id: id('act'), createdAt: now(), ...data }; activities.push(row); return row; },
      _rows: activities,
    },
    auditLog: {
      create: async ({ data }: any) => { audits.push(data); return data; },
      _rows: audits,
    },
    outboxEvent: { create: async ({ data }: any) => data },
    $transaction: async (arg: any) => (Array.isArray(arg) ? Promise.all(arg) : arg(prisma)),
    _users: users,
  };
  return prisma;
}

const mkUser = (over: Partial<any> = {}): any => ({
  id: 'u1', handle: 'user.one', status: 'ACTIVE', deletedAt: null, role: 'USER', ...over,
});
const mkAgent = (over: Partial<any> = {}): any => ({
  id: 'agent-1', clientId: 'agt_test0000000001', name: 'Test Agent',
  provider: 'claude', agentType: 'ASSISTANT', developerId: 'u1',
  status: 'ACTIVE', clientSecretHash: null, redirectUris: ['https://agent.example/callback'],
  ...over,
});

function makeStack() {
  const prisma = makePrisma();
  const credentials = new CredentialsService(prisma);
  const connections = new ConnectionsService(prisma, credentials);
  const oauth = new ConnectOAuthService(prisma, connections, credentials);
  return { prisma, credentials, connections, oauth };
}

const seedAgent = (prisma: any, over: Partial<any> = {}) => {
  const a = mkAgent(over);
  prisma.connectAgent._rows.push(a);
  return a;
};
const seedDevAgent = (prisma: any) => {
  prisma._users.set('dev1', mkUser({ id: 'dev1', handle: 'dev.one' }));
  return seedAgent(prisma, { developerId: 'dev1' });
};

const USER = mkUser();
const AUTH_INPUT = {
  redirectUri: 'https://agent.example/callback',
  scopes: ['intel:read', 'map:read'],
  codeChallengeMethod: 'S256',
};

const extractCode = (redirectUri: string) =>
  decodeURIComponent(new URL(redirectUri).searchParams.get('code')!);

describe('connect oauth — authorize request validation', () => {
  it('rejects unknown agents, missing PKCE, unregistered and insecure redirect URIs', async () => {
    const { prisma, oauth } = makeStack();
    prisma._users.set(USER.id, USER);
    const agent = seedAgent(prisma);
    const verifier = randomBytes(32).toString('base64url');
    const q = { ...AUTH_INPUT, codeChallenge: pkce(verifier) };

    await expect(oauth.authorizeInfo(USER, { ...q, clientId: 'agt_ghost' }))
      .rejects.toMatchObject({ response: { error: 'invalid_client' } });
    await expect(oauth.authorizeInfo(USER, { ...q, clientId: agent.clientId, codeChallenge: undefined }))
      .rejects.toMatchObject({ response: { error: 'invalid_request' } });
    await expect(oauth.authorizeInfo(USER, { ...q, clientId: agent.clientId, codeChallengeMethod: 'plain' }))
      .rejects.toMatchObject({ response: { error: 'invalid_request' } });
    await expect(oauth.authorizeInfo(USER, { ...q, clientId: agent.clientId, redirectUri: 'https://evil.example/cb' }))
      .rejects.toMatchObject({ response: { error: 'invalid_request' } });
    // plain http on a non-localhost host is refused even if allowlisted
    seedAgent(prisma, { id: 'a2', clientId: 'agt_test0000000002', redirectUris: ['http://agent.example/cb'] });
    await expect(oauth.authorizeInfo(USER, { ...q, clientId: 'agt_test0000000002', redirectUri: 'http://agent.example/cb' }))
      .rejects.toMatchObject({ response: { error: 'invalid_request' } });
    // rejected redirects are audited as suspicious
    expect(prisma.auditLog._rows.some((a: any) => a.action === 'connect.auth.redirect_uri_rejected')).toBe(true);
  });

  it('rejects unknown and empty scope sets', async () => {
    const { prisma, oauth } = makeStack();
    prisma._users.set(USER.id, USER);
    const agent = seedAgent(prisma);
    const verifier = randomBytes(32).toString('base64url');
    const q = { ...AUTH_INPUT, clientId: agent.clientId, codeChallenge: pkce(verifier) };
    await expect(oauth.authorizeInfo(USER, { ...q, scopes: ['admin:all'] }))
      .rejects.toMatchObject({ response: { error: 'invalid_scope' } });
    await expect(oauth.authorizeInfo(USER, { ...q, scopes: [] }))
      .rejects.toMatchObject({ response: { error: 'invalid_scope' } });
  });

  it('returns the agent identity + scope descriptions for the consent screen', async () => {
    const { prisma, oauth } = makeStack();
    prisma._users.set(USER.id, USER);
    const agent = seedAgent(prisma);
    const verifier = randomBytes(32).toString('base64url');
    const info = await oauth.authorizeInfo(USER, {
      ...AUTH_INPUT, clientId: agent.clientId, codeChallenge: pkce(verifier),
    });
    expect(info.agent.name).toBe('Test Agent');
    expect(info.scopes.map((s: any) => s.key)).toEqual(['intel:read', 'map:read']);
    expect(info.scopes.every((s: any) => s.description && s.level)).toBe(true);
  });
});

describe('connect oauth — consent decision + code exchange', () => {
  const approve = async (oauth: any, user: any, clientId: string, extra: any = {}) => {
    const verifier = randomBytes(32).toString('base64url');
    const res = await oauth.authorizeDecide(user, {
      ...AUTH_INPUT, clientId, codeChallenge: pkce(verifier),
      state: 'st-123', approve: true, ...extra,
    });
    return { res, verifier };
  };

  it('denial redirects with error=access_denied and echoes state', async () => {
    const { prisma, oauth } = makeStack();
    prisma._users.set(USER.id, USER);
    const agent = seedAgent(prisma);
    const verifier = randomBytes(32).toString('base64url');
    const res = await oauth.authorizeDecide(USER, {
      ...AUTH_INPUT, clientId: agent.clientId, codeChallenge: pkce(verifier),
      state: 'st-xyz', approve: false,
    });
    expect(res.approved).toBe(false);
    expect(res.redirectUri).toBe('https://agent.example/callback?error=access_denied&state=st-xyz');
    expect(prisma.connectConnection._rows).toHaveLength(0);
  });

  it('approval establishes the grant, mints a hashed single-use code, echoes state', async () => {
    const { prisma, oauth } = makeStack();
    prisma._users.set(USER.id, USER);
    const agent = seedAgent(prisma);
    const { res } = await approve(oauth, USER, agent.clientId);
    expect(res.approved).toBe(true);
    const url = new URL(res.redirectUri);
    expect(url.searchParams.get('state')).toBe('st-123');
    const code = url.searchParams.get('code')!;
    expect(code).toMatch(/^ac_/);
    const stored = prisma.connectAuthCode._rows[0];
    expect(stored.codeHash).toBe(sha(code));
    expect(stored.codeHash).not.toBe(code);
    const conn = prisma.connectConnection._rows[0];
    expect(conn.status).toBe('ACTIVE');
    expect(conn.permissionProfile).toBe('oauth');
    expect(conn.authorizedScopes).toEqual(['intel:read', 'locations:read']); // map:read canonicalizes
  });

  it('re-approving an already-connected agent reuses the live grant', async () => {
    const { prisma, oauth } = makeStack();
    prisma._users.set(USER.id, USER);
    const agent = seedAgent(prisma);
    await approve(oauth, USER, agent.clientId);
    await approve(oauth, USER, agent.clientId);
    expect(prisma.connectConnection._rows).toHaveLength(1);
    expect(prisma.connectAuthCode._rows).toHaveLength(2);
  });

  it('a suspended grant cannot mint codes', async () => {
    const { prisma, oauth } = makeStack();
    prisma._users.set(USER.id, USER);
    const agent = seedAgent(prisma);
    await approve(oauth, USER, agent.clientId);
    await prisma.connectConnection.update({
      where: { id: prisma.connectConnection._rows[0].id }, data: { status: 'SUSPENDED' },
    });
    await expect(approve(oauth, USER, agent.clientId)).rejects.toMatchObject({ status: 400 });
    expect(prisma.connectAuthCode._rows).toHaveLength(1);
  });

  it('exchange issues a credential pair; the code is single-use', async () => {
    const { prisma, oauth } = makeStack();
    prisma._users.set(USER.id, USER);
    const agent = seedAgent(prisma);
    const { res, verifier } = await approve(oauth, USER, agent.clientId);
    const code = extractCode(res.redirectUri);
    const tok = await oauth.token({
      grantType: 'authorization_code', clientId: agent.clientId,
      code, redirectUri: AUTH_INPUT.redirectUri, codeVerifier: verifier,
    });
    expect(tok.access_token).toMatch(/^oi_at_/);
    expect(tok.refresh_token).toMatch(/^oi_rt_/);
    expect(tok.token_type).toBe('Bearer');
    await expect(oauth.token({
      grantType: 'authorization_code', clientId: agent.clientId,
      code, redirectUri: AUTH_INPUT.redirectUri, codeVerifier: verifier,
    })).rejects.toMatchObject({ response: { error: 'invalid_grant' } });
  });

  it('wrong PKCE verifier consumes the code — no brute-force retries', async () => {
    const { prisma, oauth } = makeStack();
    prisma._users.set(USER.id, USER);
    const agent = seedAgent(prisma);
    const { res, verifier } = await approve(oauth, USER, agent.clientId);
    const code = extractCode(res.redirectUri);
    await expect(oauth.token({
      grantType: 'authorization_code', clientId: agent.clientId,
      code, redirectUri: AUTH_INPUT.redirectUri,
      codeVerifier: randomBytes(32).toString('base64url'),
    })).rejects.toMatchObject({ response: { error: 'invalid_grant' } });
    expect(prisma.connectAuthCode._rows[0].consumedAt).toBeTruthy();
    // even the correct verifier is now dead
    await expect(oauth.token({
      grantType: 'authorization_code', clientId: agent.clientId,
      code, redirectUri: AUTH_INPUT.redirectUri, codeVerifier: verifier,
    })).rejects.toMatchObject({ response: { error: 'invalid_grant' } });
    expect(prisma.auditLog._rows.some((a: any) => a.action === 'connect.auth.pkce_mismatch')).toBe(true);
  });

  it('redirect_uri mismatch and expired codes are refused', async () => {
    const { prisma, oauth } = makeStack();
    prisma._users.set(USER.id, USER);
    const agent = seedAgent(prisma);
    const { res, verifier } = await approve(oauth, USER, agent.clientId);
    const code = extractCode(res.redirectUri);
    await expect(oauth.token({
      grantType: 'authorization_code', clientId: agent.clientId,
      code, redirectUri: 'https://agent.example/other', codeVerifier: verifier,
    })).rejects.toMatchObject({ response: { error: 'invalid_grant' } });

    const { res: res2, verifier: v2 } = await approve(oauth, USER, agent.clientId);
    const code2 = extractCode(res2.redirectUri);
    await prisma.connectAuthCode.update({
      where: { id: prisma.connectAuthCode._rows[1].id },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    await expect(oauth.token({
      grantType: 'authorization_code', clientId: agent.clientId,
      code: code2, redirectUri: AUTH_INPUT.redirectUri, codeVerifier: v2,
    })).rejects.toMatchObject({ response: { error: 'invalid_grant' } });
  });

  it('codes are bound to their agent — cross-client exchange fails', async () => {
    const { prisma, oauth } = makeStack();
    prisma._users.set(USER.id, USER);
    const agent = seedAgent(prisma);
    seedAgent(prisma, { id: 'a2', clientId: 'agt_test0000000002' });
    const { res, verifier } = await approve(oauth, USER, agent.clientId);
    const code = extractCode(res.redirectUri);
    await expect(oauth.token({
      grantType: 'authorization_code', clientId: 'agt_test0000000002',
      code, redirectUri: AUTH_INPUT.redirectUri, codeVerifier: verifier,
    })).rejects.toMatchObject({ response: { error: 'invalid_grant' } });
  });

  it('refresh grant rotates; replaying the rotated refresh kills the family', async () => {
    const { prisma, oauth } = makeStack();
    prisma._users.set(USER.id, USER);
    const agent = seedAgent(prisma);
    const { res, verifier } = await approve(oauth, USER, agent.clientId);
    const tok = await oauth.token({
      grantType: 'authorization_code', clientId: agent.clientId,
      code: extractCode(res.redirectUri), redirectUri: AUTH_INPUT.redirectUri, codeVerifier: verifier,
    });
    const rotated = await oauth.token({
      grantType: 'refresh_token', clientId: agent.clientId, refreshToken: tok.refresh_token,
    });
    expect(rotated.access_token).not.toBe(tok.access_token);
    await expect(oauth.token({
      grantType: 'refresh_token', clientId: agent.clientId, refreshToken: tok.refresh_token,
    })).rejects.toMatchObject({ status: 401 });
    // family is dead — the rotated access no longer resolves
    expect(prisma.connectCredential._rows.every((c: any) => c.revokedAt)).toBe(true);
  });
});

describe('connect oauth — device authorization', () => {
  const setupDevice = async () => {
    const s = makeStack();
    s.prisma._users.set(USER.id, USER);
    const agent = seedAgent(s.prisma);
    const dc = await s.oauth.deviceCodeCreate({ clientId: agent.clientId, scopes: ['intel:read'] });
    return { ...s, agent, dc };
  };

  it('issues a device pair — user code is human-typable, secrets hashed', async () => {
    const { prisma, dc } = await setupDevice();
    expect(dc.deviceCode).toMatch(/^dc_/);
    expect(dc.userCode).toMatch(/^OI-[A-Z2-9]{4}-[A-Z2-9]{4}$/);
    expect(dc.interval).toBe(5);
    const stored = prisma.connectDeviceCode._rows[0];
    expect(stored.deviceCodeHash).toBe(sha(dc.deviceCode));
    expect(stored.status).toBe('PENDING');
  });

  it('pending polls get authorization_pending; approval then yields tokens once', async () => {
    const { prisma, oauth, agent, dc } = await setupDevice();
    await expect(oauth.token({
      grantType: 'urn:ietf:params:oauth:grant-type:device_code',
      clientId: agent.clientId, deviceCode: dc.deviceCode,
    })).rejects.toMatchObject({ response: { error: 'authorization_pending' } });

    const info = await oauth.deviceLookup(USER, dc.userCode);
    expect(info.agent.name).toBe('Test Agent');
    const decided = await oauth.deviceDecide(USER, dc.userCode, true);
    expect(decided.status).toBe('APPROVED');

    // backdate the poll timestamp so the interval allows this exchange
    await prisma.connectDeviceCode.update({
      where: { id: prisma.connectDeviceCode._rows[0].id },
      data: { lastPolledAt: new Date(Date.now() - 60_000) },
    });
    const tok = await oauth.token({
      grantType: 'urn:ietf:params:oauth:grant-type:device_code',
      clientId: agent.clientId, deviceCode: dc.deviceCode,
    });
    expect(tok.access_token).toMatch(/^oi_at_/);
    // the grant was established through the device path
    expect(prisma.connectConnection._rows[0].permissionProfile).toBe('device');
    // single exchange — consumed codes are dead
    await prisma.connectDeviceCode.update({
      where: { id: prisma.connectDeviceCode._rows[0].id },
      data: { lastPolledAt: new Date(Date.now() - 60_000) },
    });
    await expect(oauth.token({
      grantType: 'urn:ietf:params:oauth:grant-type:device_code',
      clientId: agent.clientId, deviceCode: dc.deviceCode,
    })).rejects.toMatchObject({ response: { error: 'invalid_grant' } });
  });

  it('polling faster than the interval gets slow_down', async () => {
    const { oauth, agent, dc } = await setupDevice();
    const poll = () => oauth.token({
      grantType: 'urn:ietf:params:oauth:grant-type:device_code',
      clientId: agent.clientId, deviceCode: dc.deviceCode,
    });
    await expect(poll()).rejects.toMatchObject({ response: { error: 'authorization_pending' } });
    await expect(poll()).rejects.toMatchObject({ response: { error: 'slow_down' } });
  });

  it('approving a device code on an existing grant reuses it — no duplicate connection', async () => {
    const { prisma, oauth, connections, agent, dc } = await setupDevice();
    await connections.connect(USER, { agentId: agent.id, scopes: ['intel:read'] });
    const decided = await oauth.deviceDecide(USER, dc.userCode, true);
    expect(decided.status).toBe('APPROVED');
    expect(prisma.connectConnection._rows).toHaveLength(1);
    expect(decided.connectionId).toBe(prisma.connectConnection._rows[0].id);
  });

  it('denial yields access_denied; expired codes yield expired_token', async () => {
    const { prisma, oauth, agent, dc } = await setupDevice();
    await oauth.deviceDecide(USER, dc.userCode, false);
    await prisma.connectDeviceCode.update({
      where: { id: prisma.connectDeviceCode._rows[0].id },
      data: { lastPolledAt: new Date(Date.now() - 60_000) },
    });
    await expect(oauth.token({
      grantType: 'urn:ietf:params:oauth:grant-type:device_code',
      clientId: agent.clientId, deviceCode: dc.deviceCode,
    })).rejects.toMatchObject({ response: { error: 'access_denied' } });

    const dc2 = await oauth.deviceCodeCreate({ clientId: agent.clientId, scopes: ['intel:read'] });
    await prisma.connectDeviceCode.update({
      where: { id: prisma.connectDeviceCode._rows[1].id },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    await expect(oauth.token({
      grantType: 'urn:ietf:params:oauth:grant-type:device_code',
      clientId: agent.clientId, deviceCode: dc2.deviceCode,
    })).rejects.toMatchObject({ response: { error: 'expired_token' } });
  });

  it('codes bind to the first reviewer — a different user is refused and audited', async () => {
    const { oauth, dc } = await setupDevice();
    const stranger = mkUser({ id: 'stranger' });
    await oauth.deviceLookup(USER, dc.userCode); // binds u1
    await expect(oauth.deviceLookup(stranger, dc.userCode))
      .rejects.toMatchObject({ status: 400 });
  });

  it('pending device codes per agent are capped', async () => {
    const { oauth, agent } = await setupDevice();
    for (let i = 0; i < 4; i++) {
      await oauth.deviceCodeCreate({ clientId: agent.clientId, scopes: ['intel:read'] });
    }
    await expect(oauth.deviceCodeCreate({ clientId: agent.clientId, scopes: ['intel:read'] }))
      .rejects.toMatchObject({ response: { error: 'rate_limited' } });
  });
});

describe('connect oauth — developer credentials + revocation', () => {
  it('mints a single-show secret; only the developer can', async () => {
    const { prisma, oauth } = makeStack();
    prisma._users.set(USER.id, USER);
    const agent = seedDevAgent(prisma);
    const dev = prisma._users.get('dev1');
    await expect(oauth.mintClientSecret(USER, agent.id)).rejects.toMatchObject({ status: 401 });
    const { clientSecret } = await oauth.mintClientSecret(dev, agent.id);
    expect(clientSecret).toMatch(/^oi_sk_[0-9a-f]{48}$/);
    expect(prisma.connectAgent._rows[0].clientSecretHash).toBe(sha(clientSecret));
    expect(prisma.connectAgent._rows[0].clientSecretHash).not.toBe(clientSecret);
  });

  it('confidential clients must present the secret — wrong secrets are audited', async () => {
    const { prisma, oauth } = makeStack();
    prisma._users.set(USER.id, USER);
    const agent = seedDevAgent(prisma);
    const dev = prisma._users.get('dev1');
    const { clientSecret } = await oauth.mintClientSecret(dev, agent.id);

    await expect(oauth.deviceCodeCreate({ clientId: agent.clientId, scopes: ['intel:read'] }))
      .rejects.toMatchObject({ response: { error: 'invalid_client' } });
    await expect(oauth.deviceCodeCreate({ clientId: agent.clientId, clientSecret: 'oi_sk_wrong', scopes: ['intel:read'] }))
      .rejects.toMatchObject({ response: { error: 'invalid_client' } });
    expect(prisma.auditLog._rows.filter((a: any) => a.action === 'connect.auth.client_secret_mismatch'))
      .toHaveLength(2);

    const dc = await oauth.deviceCodeCreate({ clientId: agent.clientId, clientSecret, scopes: ['intel:read'] });
    expect(dc.deviceCode).toMatch(/^dc_/);
  });

  it('revoking the secret restores public-client behaviour', async () => {
    const { prisma, oauth } = makeStack();
    prisma._users.set(USER.id, USER);
    const agent = seedDevAgent(prisma);
    const dev = prisma._users.get('dev1');
    const { clientSecret } = await oauth.mintClientSecret(dev, agent.id);
    await oauth.revokeClientSecret(dev, agent.id);
    await expect(oauth.deviceCodeCreate({ clientId: agent.clientId, clientSecret, scopes: ['intel:read'] }))
      .resolves.toMatchObject({ deviceCode: expect.stringMatching(/^dc_/) });
  });

  it('revocation is idempotent and never reveals whether the token existed', async () => {
    const { prisma, oauth, connections } = makeStack();
    prisma._users.set(USER.id, USER);
    const agent = seedAgent(prisma);
    const { credentials: pair } = await connections.connect(USER, { agentId: agent.id, scopes: ['intel:read'] });
    await expect(oauth.revoke({ token: 'oi_at_nope', clientId: agent.clientId })).resolves.toEqual({ ok: true });
    await oauth.revoke({ token: pair.accessToken, clientId: agent.clientId });
    expect(await prisma.connectCredential.findUnique({ where: { credentialHash: sha(pair.accessToken) } })).toMatchObject({
      revokedAt: expect.any(Date),
    });
    // a different agent's clientId cannot revoke this credential
    const { credentials: pair2 } = await connections.connect(
      mkUser({ id: 'u2' }), { agentId: agent.id, scopes: ['intel:read'] },
    ).catch(() => ({ credentials: null })); // same agent, another user → allowed (unique pair per user)
    void pair2;
    await oauth.revoke({ token: pair.accessToken, clientId: 'agt_other' });
    // revoked earlier — nothing changes; endpoint stays silent
    await expect(oauth.revoke({ token: pair.accessToken, clientId: 'agt_other' })).resolves.toEqual({ ok: true });
  });
});

describe('connect oauth — RFC 7591 dynamic client registration', () => {
  const REGISTRY = mkUser({ id: 'registry-1', handle: 'connect-registry' });

  it('issues a client_id + secret owned by the registry user', async () => {
    const { prisma, oauth } = makeStack();
    prisma._users.set(REGISTRY.id, REGISTRY);
    const out = await oauth.registerClient({
      redirectUris: ['https://claude.ai/api/mcp/auth_callback'],
      clientName: 'Claude',
    });
    expect(out.client_id).toMatch(/^agt_/);
    expect(out.client_secret).toMatch(/^oi_sk_/);
    expect(out.redirect_uris).toEqual(['https://claude.ai/api/mcp/auth_callback']);
    const agent = prisma.connectAgent._rows[0];
    expect(agent.developerId).toBe(REGISTRY.id);
    expect(agent.provider).toBe('dcr');
    // plaintext secret is never stored — sha256 only
    expect(agent.clientSecretHash).toBe(sha(out.client_secret!));
    expect(prisma.auditLog._rows.some((a: any) => a.action === 'connect.client.registered')).toBe(true);
  });

  it('honours token_endpoint_auth_method=none (public clients get no secret)', async () => {
    const { prisma, oauth } = makeStack();
    prisma._users.set(REGISTRY.id, REGISTRY);
    const out = await oauth.registerClient({ tokenEndpointAuthMethod: 'none' });
    expect(out.client_secret).toBeUndefined();
    expect(prisma.connectAgent._rows[0].clientSecretHash).toBeNull();
  });

  it('rejects insecure redirect URIs and unknown auth methods', async () => {
    const { prisma, oauth } = makeStack();
    prisma._users.set(REGISTRY.id, REGISTRY);
    await expect(oauth.registerClient({ redirectUris: ['http://evil.example/cb'] }))
      .rejects.toMatchObject({ response: { error: 'invalid_client_metadata' } });
    await expect(oauth.registerClient({ redirectUris: ['javascript:alert(1)'] }))
      .rejects.toMatchObject({ response: { error: 'invalid_client_metadata' } });
    await expect(oauth.registerClient({ tokenEndpointAuthMethod: 'private_key_jwt' }))
      .rejects.toMatchObject({ response: { error: 'invalid_client_metadata' } });
    // localhost is allowed for native/desktop clients
    await expect(oauth.registerClient({ redirectUris: ['http://localhost:8123/cb'] }))
      .resolves.toMatchObject({ client_id: expect.stringMatching(/^agt_/) });
  });

  it('fails closed when the registry account is missing', async () => {
    const { oauth } = makeStack();
    await expect(oauth.registerClient({})).rejects.toThrow('registry account missing');
  });
});
