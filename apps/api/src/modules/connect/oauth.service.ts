import {
  BadRequestException,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import type { User } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { ConnectionsService } from './connections.service';
import { CredentialsService } from './credentials.service';
import { isKnownScope, scopeDef } from './scope-registry';

const sha = (t: string) => createHash('sha256').update(t).digest('hex');
const AUTH_CODE_TTL_MS = 10 * 60 * 1000; // 10 min
const DEVICE_CODE_TTL_MS = 10 * 60 * 1000;
const DEVICE_POLL_INTERVAL = 5;
const MAX_PENDING_DEVICE_CODES_PER_AGENT = 5;
const MAX_DEVICE_POLLS = 120;

/** OAuth error helper — RFC 6749 codes carried in the error details. */
const oauthError = (error: string, description: string, status = 400): never => {
  throw new BadRequestException({ error, error_description: description, statusCode: status });
};

const b64url = (buf: Buffer) => buf.toString('base64url');

const verifyPkce = (verifier: string, challenge: string, method: string): boolean => {
  const digest = method === 'S256'
    ? b64url(createHash('sha256').update(verifier).digest())
    : verifier; // 'plain' allowed only if explicitly requested — registry enforces S256
  try {
    return timingSafeEqual(Buffer.from(digest), Buffer.from(challenge));
  } catch {
    return false;
  }
};

const humanCode = () => {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no 0/O, 1/I/L
  const pick = (n: number) =>
    Array.from({ length: n }, () => alphabet[randomBytes(1)[0] % alphabet.length]).join('');
  return `OI-${pick(4)}-${pick(4)}`;
};

/**
 * CONNECT authorization service — the three grant flows.
 *
 *   A. Browser OAuth: authorize-info → consent → authorize/decide
 *      mints a single-use, PKCE-bound auth code → the client exchanges
 *      at /oauth/token.
 *   B. Device (RFC 8628): device/code issues device_code + user_code;
 *      the user approves on /connect; the agent polls /oauth/token.
 *   C. Developer credentials: client secret (oi_sk_…) authenticates
 *      the agent on token/device calls — minted single-show by its
 *      developer.
 *
 * All codes/hashes are stored sha256-only; every suspicious attempt is
 * audited and denied attempts land in the activity ledger.
 */
@Injectable()
export class ConnectOAuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly connections: ConnectionsService,
    private readonly credentials: CredentialsService,
  ) {}

  // ------------------------------------------------------------------
  // shared client validation
  // ------------------------------------------------------------------

  private async agentByClientId(clientId: string) {
    const agent = await this.prisma.connectAgent.findUnique({ where: { clientId } });
    if (!agent || agent.status !== 'ACTIVE') {
      oauthError('invalid_client', 'Unknown or inactive agent');
    }
    return agent!;
  }

  /** Confidential clients must present their secret; public clients may not. */
  private async authenticateClient(clientId: string, clientSecret?: string) {
    const agent = await this.agentByClientId(clientId);
    if (agent.clientSecretHash) {
      if (!clientSecret || sha(clientSecret) !== agent.clientSecretHash) {
        await this.anomaly(agent.id, 'client_secret_mismatch', { clientId });
        oauthError('invalid_client', 'Client authentication failed', 401);
      }
    }
    return agent;
  }

  /** Redirect URI must be an exact allowlist match — no wildcards, no prefix games. */
  private assertRedirect(agent: { redirectUris: string[] }, redirectUri: string) {
    const ok = agent.redirectUris.includes(redirectUri) &&
      (redirectUri.startsWith('https://') || /^http:\/\/(localhost|127\.0\.0\.1)(:|\/|$)/.test(redirectUri));
    if (!ok) {
      oauthError('invalid_request', 'redirect_uri is not registered for this agent');
    }
  }

  private assertScopes(scopes: string[]) {
    if (!scopes.length) oauthError('invalid_scope', 'At least one scope is required');
    const unknown = scopes.filter((s) => !isKnownScope(s));
    if (unknown.length) oauthError('invalid_scope', `Unknown scopes: ${unknown.join(', ')}`);
  }

  private anomaly(agentId: string | null, kind: string, metadata: Record<string, unknown>, userId?: string) {
    void this.prisma.auditLog.create({
      data: {
        actorId: userId ?? null,
        action: `connect.auth.${kind}`,
        targetType: 'connect_agent',
        targetId: agentId,
        metadata: metadata as never,
      },
    }).catch(() => undefined);
  }

  // ------------------------------------------------------------------
  // METHOD A — browser authorization (OAuth 2.1 + PKCE)
  // ------------------------------------------------------------------

  /**
   * Consent preview — validates the authorize request and returns the
   * agent + requested scopes for the web consent screen. No state is
   * written; the decision endpoint does the work.
   */
  async authorizeInfo(user: User, q: {
    clientId: string; redirectUri: string; scopes: string[];
    codeChallenge?: string; codeChallengeMethod?: string;
  }) {
    const agent = await this.agentByClientId(q.clientId);
    if (!q.codeChallenge) oauthError('invalid_request', 'code_challenge is required (PKCE)');
    if (q.codeChallengeMethod && q.codeChallengeMethod !== 'S256') {
      oauthError('invalid_request', 'code_challenge_method must be S256');
    }
    try {
      this.assertRedirect(agent, q.redirectUri);
    } catch (e) {
      await this.anomaly(agent.id, 'redirect_uri_rejected', { redirectUri: q.redirectUri }, user.id);
      throw e;
    }
    this.assertScopes(q.scopes);
    return {
      agent: {
        id: agent.id, clientId: agent.clientId, name: agent.name,
        provider: agent.provider, agentType: agent.agentType,
      },
      scopes: q.scopes.map((key) => ({ key, ...scopeDef(key)! })),
      redirectUri: q.redirectUri,
    };
  }

  /**
   * Consent decision — approve mints the grant + a single-use auth
   * code (hash stored); deny echoes an OAuth error. Either way the
   * caller gets a redirect URI with `state` echoed verbatim — the
   * client-side CSRF anchor.
   */
  async authorizeDecide(user: User, input: {
    clientId: string; redirectUri: string; scopes: string[];
    codeChallenge: string; codeChallengeMethod?: string;
    state?: string; approve: boolean;
  }) {
    const info = await this.authorizeInfo(user, input);
    const stateParam = input.state ? `&state=${encodeURIComponent(input.state)}` : '';
    if (!input.approve) {
      await this.anomaly(info.agent.id, 'consent_denied', { scopes: input.scopes }, user.id);
      return {
        redirectUri: `${input.redirectUri}${input.redirectUri.includes('?') ? '&' : '?'}error=access_denied${stateParam}`,
        approved: false,
      };
    }

    // Already-connected: reuse the live grant. Any other state
    // (SUSPENDED, revoked, expired) goes through establish's own
    // guards — a suspended grant must not mint codes.
    const prior = await this.prisma.connectConnection.findUnique({
      where: { userId_agentId: { userId: user.id, agentId: info.agent.id } },
    });
    const connectionId = prior?.status === 'ACTIVE'
      ? prior.id
      : (await this.connections.establish(user, {
          agentId: info.agent.id,
          scopes: input.scopes,
          permissionProfile: 'oauth',
          auditAction: 'connect.connection.oauth_approved',
        })).id;

    const code = `ac_${randomBytes(24).toString('base64url')}`;
    await this.prisma.connectAuthCode.create({
      data: {
        agentId: info.agent.id,
        userId: user.id,
        connectionId,
        codeHash: sha(code),
        scopes: input.scopes,
        redirectUri: input.redirectUri,
        codeChallenge: input.codeChallenge,
        codeChallengeMethod: input.codeChallengeMethod ?? 'S256',
        expiresAt: new Date(Date.now() + AUTH_CODE_TTL_MS),
      },
    });
    return {
      redirectUri: `${input.redirectUri}${input.redirectUri.includes('?') ? '&' : '?'}code=${code}${stateParam}`,
      approved: true,
    };
  }

  // ------------------------------------------------------------------
  // METHOD B — device authorization (RFC 8628)
  // ------------------------------------------------------------------

  async deviceCodeCreate(input: { clientId: string; clientSecret?: string; scopes: string[] }) {
    const agent = await this.authenticateClient(input.clientId, input.clientSecret);
    this.assertScopes(input.scopes);
    const pending = await this.prisma.connectDeviceCode.count({
      where: { agentId: agent.id, status: 'PENDING' },
    });
    if (pending >= MAX_PENDING_DEVICE_CODES_PER_AGENT) {
      oauthError('rate_limited', 'Too many pending device authorizations for this agent', 429);
    }
    const deviceCode = `dc_${randomBytes(24).toString('base64url')}`;
    const row = await this.prisma.connectDeviceCode.create({
      data: {
        agentId: agent.id,
        deviceCodeHash: sha(deviceCode),
        userCode: humanCode(),
        scopes: input.scopes,
        expiresAt: new Date(Date.now() + DEVICE_CODE_TTL_MS),
        pollIntervalSec: DEVICE_POLL_INTERVAL,
      },
    });
    return {
      deviceCode,
      userCode: row.userCode,
      verificationUri: '/connect/device',
      expiresIn: Math.floor(DEVICE_CODE_TTL_MS / 1000),
      interval: row.pollIntervalSec,
    };
  }

  /** User-side: look up a user_code — binds the reviewer on first sight. */
  async deviceLookup(user: User, userCode: string) {
    const code = await this.prisma.connectDeviceCode.findUnique({
      where: { userCode: userCode.trim().toUpperCase() },
      include: { agent: true },
    });
    if (!code || code.status !== 'PENDING' || code.expiresAt <= new Date()) {
      if (code?.status === 'PENDING') {
        await this.prisma.connectDeviceCode.update({ where: { id: code.id }, data: { status: 'EXPIRED' } });
      }
      throw new NotFoundException('Invalid or expired device code');
    }
    if (code.userId && code.userId !== user.id) {
      await this.anomaly(code.agentId, 'device_code_wrong_user', { boundUser: code.userId, presentedBy: user.id }, user.id);
      throw new BadRequestException('This code is already bound to another account');
    }
    if (!code.userId) {
      await this.prisma.connectDeviceCode.update({ where: { id: code.id }, data: { userId: user.id } });
    }
    return {
      agent: { id: code.agent.id, clientId: code.agent.clientId, name: code.agent.name, provider: code.agent.provider },
      scopes: code.scopes.map((key) => ({ key, ...scopeDef(key)! })),
      expiresAt: code.expiresAt,
    };
  }

  /** User-side: approve → grant established; deny → code dead. */
  async deviceDecide(user: User, userCode: string, approve: boolean) {
    const code = await this.prisma.connectDeviceCode.findUnique({
      where: { userCode: userCode.trim().toUpperCase() },
      include: { agent: true },
    });
    if (!code || code.status !== 'PENDING' || code.expiresAt <= new Date()) {
      throw new NotFoundException('Invalid or expired device code');
    }
    if (code.userId && code.userId !== user.id) {
      await this.anomaly(code.agentId, 'device_code_wrong_user', { boundUser: code.userId, presentedBy: user.id }, user.id);
      throw new BadRequestException('This code is bound to another account');
    }
    const now = new Date();
    if (!approve) {
      await this.prisma.connectDeviceCode.update({
        where: { id: code.id },
        data: { status: 'DENIED', userId: user.id, consumedAt: now },
      });
      await this.anomaly(code.agentId, 'device_denied', {}, user.id);
      return { status: 'DENIED' };
    }
    // Reuse a live grant if one exists; any other state is guarded by
    // establish itself (suspended connections must not mint tokens).
    const prior = await this.prisma.connectConnection.findUnique({
      where: { userId_agentId: { userId: user.id, agentId: code.agentId } },
    });
    const connection = prior?.status === 'ACTIVE'
      ? prior
      : await this.connections.establish(user, {
          agentId: code.agentId,
          scopes: code.scopes,
          permissionProfile: 'device',
          auditAction: 'connect.connection.device_approved',
        });
    await this.prisma.connectDeviceCode.update({
      where: { id: code.id },
      data: { status: 'APPROVED', userId: user.id, connectionId: connection.id },
    });
    return { status: 'APPROVED', connectionId: connection.id };
  }

  // ------------------------------------------------------------------
  // token endpoint — three grant types
  // ------------------------------------------------------------------

  async token(body: {
    grantType: string; code?: string; redirectUri?: string;
    clientId?: string; clientSecret?: string;
    codeVerifier?: string; refreshToken?: string; deviceCode?: string;
  }) {
    if (!body.clientId) oauthError('invalid_request', 'client_id is required');
    switch (body.grantType) {
      case 'authorization_code':
        return this.exchangeAuthCode(body);
      case 'refresh_token': {
        await this.authenticateClient(body.clientId!, body.clientSecret);
        if (!body.refreshToken) oauthError('invalid_request', 'refresh_token is required');
        const pair = await this.credentials.rotate(body.refreshToken!);
        return this.tokenResponse(pair);
      }
      case 'urn:ietf:params:oauth:grant-type:device_code':
        return this.exchangeDeviceCode(body);
      default:
        return oauthError('unsupported_grant_type', `Unsupported grant_type: ${body.grantType}`);
    }
  }

  private async exchangeAuthCode(body: {
    code?: string; redirectUri?: string; clientId?: string;
    clientSecret?: string; codeVerifier?: string;
  }) {
    const agent = await this.authenticateClient(body.clientId!, body.clientSecret);
    if (!body.code || !body.codeVerifier) {
      oauthError('invalid_request', 'code and code_verifier are required');
    }
    const row = await this.prisma.connectAuthCode.findUnique({ where: { codeHash: sha(body.code!) } });
    const fail = (error: string, desc: string, kind: string): never => {
      void this.anomaly(agent.id, kind, { redirectUri: body.redirectUri });
      return oauthError(error, desc);
    };
    if (!row || row.agentId !== agent.id) fail('invalid_grant', 'Unknown authorization code', 'authcode_unknown');
    if (row!.consumedAt) fail('invalid_grant', 'Authorization code already used', 'authcode_replay');
    if (row!.expiresAt <= new Date()) fail('invalid_grant', 'Authorization code expired', 'authcode_expired');
    if (row!.redirectUri !== body.redirectUri) {
      fail('invalid_grant', 'redirect_uri mismatch', 'authcode_redirect_mismatch');
    }
    const code = row!;
    // PKCE — a wrong verifier consumes the code (no brute-force retries).
    if (!verifyPkce(body.codeVerifier!, code.codeChallenge, code.codeChallengeMethod)) {
      await this.prisma.connectAuthCode.update({
        where: { id: code.id }, data: { consumedAt: new Date() },
      });
      return fail('invalid_grant', 'code_verifier does not match', 'pkce_mismatch');
    }
    await this.prisma.connectAuthCode.update({ where: { id: code.id }, data: { consumedAt: new Date() } });
    const pair = await this.credentials.issuePair(code.connectionId!);
    return this.tokenResponse(pair);
  }

  private async exchangeDeviceCode(body: { deviceCode?: string; clientId?: string; clientSecret?: string }) {
    const agent = await this.authenticateClient(body.clientId!, body.clientSecret);
    if (!body.deviceCode) oauthError('invalid_request', 'device_code is required');
    const row = await this.prisma.connectDeviceCode.findUnique({
      where: { deviceCodeHash: sha(body.deviceCode!) },
    });
    if (!row || row.agentId !== agent.id) {
      return oauthError('invalid_grant', 'Unknown device code');
    }
    const device = row!;
    const now = new Date();

    // Poll-interval rate limit — enforce per RFC 8628.
    if (device.lastPolledAt && now.getTime() - device.lastPolledAt.getTime() < device.pollIntervalSec * 1000) {
      await this.anomaly(agent.id, 'device_poll_too_fast', { interval: device.pollIntervalSec });
      return oauthError('slow_down', `Poll no more than once per ${device.pollIntervalSec}s`, 400);
    }
    const pollCount = device.pollCount + 1;
    if (pollCount > MAX_DEVICE_POLLS) {
      await this.prisma.connectDeviceCode.update({ where: { id: device.id }, data: { status: 'EXPIRED' } });
      return oauthError('expired_token', 'Device code polling limit reached');
    }
    await this.prisma.connectDeviceCode.update({
      where: { id: device.id }, data: { lastPolledAt: now, pollCount },
    });

    if (device.expiresAt <= now) {
      await this.prisma.connectDeviceCode.update({ where: { id: device.id }, data: { status: 'EXPIRED' } });
      return oauthError('expired_token', 'Device code expired');
    }
    if (device.status === 'DENIED') return oauthError('access_denied', 'The user denied authorization');
    if (device.status === 'EXPIRED') return oauthError('expired_token', 'Device code expired');
    if (device.status === 'PENDING') return oauthError('authorization_pending', 'The user has not decided yet');
    if (device.consumedAt) return oauthError('invalid_grant', 'Device code already exchanged');

    // APPROVED — single exchange, then the code is dead.
    await this.prisma.connectDeviceCode.update({
      where: { id: device.id }, data: { consumedAt: now },
    });
    const pair = await this.credentials.issuePair(device.connectionId!);
    return this.tokenResponse(pair);
  }

  private tokenResponse(pair: { accessToken: string; refreshToken: string; accessExpiresAt: Date }) {
    return {
      access_token: pair.accessToken,
      token_type: 'Bearer',
      expires_in: Math.floor((pair.accessExpiresAt.getTime() - Date.now()) / 1000),
      refresh_token: pair.refreshToken,
    };
  }

  // ------------------------------------------------------------------
  // revocation + introspection
  // ------------------------------------------------------------------

  async revoke(body: { token?: string; clientId?: string }) {
    if (!body.token) oauthError('invalid_request', 'token is required');
    const cred = await this.prisma.connectCredential.findUnique({
      where: { credentialHash: sha(body.token!) },
      include: { connection: { include: { agent: true } } },
    });
    if (cred && (!body.clientId || cred.connection.agent.clientId === body.clientId)) {
      await this.prisma.connectCredential.update({
        where: { id: cred.id }, data: { revokedAt: new Date() },
      });
    }
    return { ok: true }; // idempotent — never leaks whether the token existed
  }

  async introspect(body: { token?: string }) {
    if (!body.token) return { active: false };
    const cred = await this.prisma.connectCredential.findUnique({
      where: { credentialHash: sha(body.token) },
      include: { connection: true },
    });
    if (!cred || cred.revokedAt || cred.expiresAt <= new Date() || cred.connection.status !== 'ACTIVE') {
      return { active: false };
    }
    return {
      active: true,
      credentialType: cred.credentialType,
      scopes: cred.connection.authorizedScopes,
      expiresAt: cred.expiresAt,
      connectionId: cred.connectionId,
    };
  }

  // ------------------------------------------------------------------
  // METHOD C — developer credentials (client secret)
  // ------------------------------------------------------------------

  /**
   * RFC 7591-lite — dynamic client registration. Remote-MCP providers
   * (ChatGPT connectors, claude.ai) register themselves: creates a
   * ConnectAgent owned by the seeded connect-registry user, returns
   * client_id (+ client_secret unless the client declares `none`).
   * Public endpoint — spam control is the global rate limit; registered
   * clients still can't act without a user consenting to a grant.
   */
  async registerClient(input: {
    redirectUris?: string[]; clientName?: string;
    tokenEndpointAuthMethod?: string;
  }) {
    const registry = await this.prisma.user.findUnique({ where: { handle: 'connect-registry' } });
    if (!registry) {
      throw new BadRequestException('Dynamic registration unavailable — registry account missing');
    }
    const redirectUris = input.redirectUris ?? [];
    for (const u of redirectUris) {
      if (!u.startsWith('https://') && !/^http:\/\/(localhost|127\.0\.0\.1)(:|\/|$)/.test(u)) {
        return oauthError('invalid_client_metadata', `redirect_uri must be https (or localhost): ${u}`);
      }
    }
    const authMethod = input.tokenEndpointAuthMethod ?? 'client_secret_post';
    if (!['client_secret_post', 'none'].includes(authMethod)) {
      return oauthError('invalid_client_metadata', `Unsupported token_endpoint_auth_method: ${authMethod}`);
    }
    const clientId = `agt_${randomBytes(8).toString('hex')}`;
    const clientSecret = authMethod === 'none' ? null : `oi_sk_${randomBytes(24).toString('hex')}`;
    const agent = await this.prisma.connectAgent.create({
      data: {
        name: (input.clientName ?? 'Registered client').slice(0, 120),
        provider: 'dcr',
        clientId,
        clientSecretHash: clientSecret ? sha(clientSecret) : null,
        redirectUris,
        developerId: registry.id,
      },
    });
    await this.prisma.auditLog.create({
      data: {
        actorId: registry.id, action: 'connect.client.registered',
        targetType: 'connect_agent', targetId: agent.id,
        metadata: { clientId, redirectUris, authMethod } as never,
      },
    });
    return {
      client_id: clientId,
      ...(clientSecret ? { client_secret: clientSecret } : {}),
      client_id_issued_at: Math.floor(Date.now() / 1000),
      client_secret_expires_at: 0,
      redirect_uris: redirectUris,
      client_name: agent.name,
      token_endpoint_auth_method: authMethod,
      grant_types: ['authorization_code', 'refresh_token', 'urn:ietf:params:oauth:grant-type:device_code'],
    };
  }

  /** Mint a client secret — plaintext shown exactly once. */
  async mintClientSecret(developer: User, agentId: string) {
    const agent = await this.prisma.connectAgent.findUnique({
      where: { id: agentId },
      include: { application: { select: { environment: true } } },
    });
    if (!agent) throw new NotFoundException('Agent not found');
    if (agent.developerId !== developer.id) {
      throw new UnauthorizedException('Only the registering developer can mint secrets');
    }
    // Dev-app secrets are visibly scoped — oi_sk_dev_ vs oi_sk_.
    const prefix = agent.application?.environment === 'DEVELOPMENT' ? 'oi_sk_dev_' : 'oi_sk_';
    const secret = `${prefix}${randomBytes(24).toString('hex')}`;
    await this.prisma.connectAgent.update({
      where: { id: agentId },
      data: { clientSecretHash: sha(secret) },
    });
    await this.prisma.auditLog.create({
      data: {
        actorId: developer.id, action: 'connect.agent.secret_minted',
        targetType: 'connect_agent', targetId: agentId, metadata: {} as never,
      },
    });
    return { clientId: agent.clientId, clientSecret: secret };
  }

  async revokeClientSecret(developer: User, agentId: string) {
    const agent = await this.prisma.connectAgent.findUnique({ where: { id: agentId } });
    if (!agent) throw new NotFoundException('Agent not found');
    if (agent.developerId !== developer.id) {
      throw new UnauthorizedException('Only the registering developer can revoke secrets');
    }
    await this.prisma.connectAgent.update({ where: { id: agentId }, data: { clientSecretHash: null } });
    return { ok: true };
  }

  /** Developer-managed redirect URI allowlist. */
  async setRedirectUris(developer: User, agentId: string, uris: string[]) {
    const agent = await this.prisma.connectAgent.findUnique({
      where: { id: agentId },
      include: { application: { select: { redirectUris: true } } },
    });
    if (!agent) throw new NotFoundException('Agent not found');
    if (agent.developerId !== developer.id) {
      throw new UnauthorizedException('Only the registering developer can set redirect URIs');
    }
    for (const u of uris) {
      if (!u.startsWith('https://') && !/^http:\/\/(localhost|127\.0\.0\.1)(:|\/|$)/.test(u)) {
        throw new BadRequestException(`Redirect URI must be https (or localhost): ${u}`);
      }
    }
    // Application ceiling — attached agents can only narrow the app's
    // declared allowlist, never widen it.
    const ceiling = agent.application?.redirectUris ?? [];
    if (ceiling.length > 0) {
      const outside = uris.filter((u) => !ceiling.includes(u));
      if (outside.length > 0) {
        throw new BadRequestException(
          `Redirect URIs outside the application allowlist: ${outside.join(', ')}`,
        );
      }
    }
    const updated = await this.prisma.connectAgent.update({
      where: { id: agentId }, data: { redirectUris: uris },
    });
    await this.prisma.auditLog.create({
      data: {
        actorId: developer.id, action: 'connect.agent.redirect_uris_set',
        targetType: 'connect_agent', targetId: agentId,
        metadata: { previous: agent.redirectUris, next: uris } as never,
      },
    });
    return { redirectUris: updated.redirectUris };
  }
}
