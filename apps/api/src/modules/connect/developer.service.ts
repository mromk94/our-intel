import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { User } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { RedisService } from '../../redis/redis.service';
import { PLATFORM, TRUST_SAFETY } from '../../common/auth/staff-roles';
import { canonicalScopes, isKnownScope } from './scope-registry';
import { ConnectAgentsService } from './agents.service';

export const APPLICATION_CATEGORIES = [
  'assistant', 'automation', 'productivity', 'travel', 'safety',
  'research', 'integration', 'other',
] as const;

/** Same rule as OAuth redirect targets — https, or localhost for dev. */
export const isValidRedirectUri = (uri: string) =>
  uri.startsWith('https://') || /^http:\/\/(localhost|127\.0\.0\.1)(:|\/|$)/.test(uri);

const assertRedirectUris = (uris: string[]) => {
  for (const u of uris) {
    if (!isValidRedirectUri(u)) {
      throw new BadRequestException(`Redirect URI must be https (or localhost): ${u}`);
    }
  }
};

const isStaff = (user: User) => [...TRUST_SAFETY, ...PLATFORM].includes(user.role as never);

/**
 * CONNECT-13 — developer portal backend. A user opts in as a developer
 * (org identity + contact), registers applications (the product
 * container: metadata + declared scope/redirect ceilings + environment),
 * and attaches agents (the OAuth clients) to them. Usage counters give
 * the portal honest request analytics; the per-connection rate limit
 * lives in AgentTokenGuard and reads the app override from here.
 */
@Injectable()
export class DeveloperService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    private readonly agents: ConnectAgentsService,
  ) {}

  // ------------------------------------------------------------------
  // Developer profile
  // ------------------------------------------------------------------

  async register(user: User, input: { orgName: string; website?: string; supportEmail?: string }) {
    const orgName = input.orgName.trim();
    if (!orgName) throw new BadRequestException('Organization name is required');
    const existing = await this.prisma.connectDeveloper.findUnique({ where: { userId: user.id } });
    if (existing) return this.updateProfile(user, input);
    const dev = await this.prisma.connectDeveloper.create({
      data: {
        userId: user.id, orgName,
        website: input.website?.trim() ?? null,
        supportEmail: input.supportEmail?.trim() ?? null,
      },
    });
    await this.audit(user.id, 'connect.developer.registered', dev.id, { orgName });
    return dev;
  }

  profile(userId: string) {
    return this.prisma.connectDeveloper.findUnique({
      where: { userId },
      include: { verifiedBy: { select: { id: true, handle: true } } },
    });
  }

  /** The developer record or 403 — app management requires registration. */
  async requireActiveDeveloper(user: User) {
    const dev = await this.prisma.connectDeveloper.findUnique({ where: { userId: user.id } });
    if (!dev) {
      throw new ForbiddenException('Register as a developer first (POST /v1/connect/developer/profile)');
    }
    if (dev.status !== 'ACTIVE') {
      throw new ForbiddenException('Developer account is suspended — contact trust & safety');
    }
    return dev;
  }

  async updateProfile(user: User, input: { orgName?: string; website?: string; supportEmail?: string }) {
    const dev = await this.requireActiveDeveloper(user);
    const updated = await this.prisma.connectDeveloper.update({
      where: { id: dev.id },
      data: {
        ...(input.orgName !== undefined ? { orgName: input.orgName.trim() } : {}),
        ...(input.website !== undefined ? { website: input.website.trim() || null } : {}),
        ...(input.supportEmail !== undefined ? { supportEmail: input.supportEmail.trim() || null } : {}),
      },
    });
    await this.audit(user.id, 'connect.developer.updated', dev.id, {
      next: { orgName: updated.orgName, website: updated.website, supportEmail: updated.supportEmail },
    });
    return updated;
  }

  // ------------------------------------------------------------------
  // Applications
  // ------------------------------------------------------------------

  async createApp(user: User, input: {
    name: string; description?: string; website?: string; logoUrl?: string;
    category?: string; requestedScopes?: string[]; redirectUris?: string[];
    rateLimitPerMin?: number;
  }) {
    await this.requireActiveDeveloper(user);
    const name = input.name.trim();
    if (!name) throw new BadRequestException('Application name is required');
    const category = input.category?.trim() ?? 'other';
    if (!(APPLICATION_CATEGORIES as readonly string[]).includes(category)) {
      throw new BadRequestException(`Unknown category — use one of: ${APPLICATION_CATEGORIES.join(', ')}`);
    }
    const requestedScopes = canonicalScopes(input.requestedScopes ?? []);
    for (const s of requestedScopes) {
      if (!isKnownScope(s)) throw new BadRequestException(`Unknown scope: ${s}`);
    }
    const redirectUris = input.redirectUris ?? [];
    assertRedirectUris(redirectUris);
    const app = await this.prisma.connectApplication.create({
      data: {
        developerId: user.id, name,
        description: input.description?.trim() ?? null,
        website: input.website?.trim() ?? null,
        logoUrl: input.logoUrl?.trim() ?? null,
        category, requestedScopes, redirectUris,
        rateLimitPerMin: input.rateLimitPerMin ?? null,
      },
    });
    await this.audit(user.id, 'connect.application.created', app.id, {
      name, category, requestedScopes,
    });
    return app;
  }

  myApps(userId: string) {
    return this.prisma.connectApplication.findMany({
      where: { developerId: userId },
      orderBy: { createdAt: 'desc' },
      include: { _count: { select: { agents: true } } },
    });
  }

  async getApp(user: User, id: string) {
    const app = await this.prisma.connectApplication.findUnique({
      where: { id },
      include: {
        agents: {
          select: { id: true, clientId: true, name: true, status: true, redirectUris: true, createdAt: true },
          orderBy: { createdAt: 'desc' },
        },
        _count: { select: { agents: true } },
      },
    });
    if (!app || (app.developerId !== user.id && !isStaff(user))) {
      throw new NotFoundException('Application not found');
    }
    return app;
  }

  async updateApp(user: User, id: string, input: {
    name?: string; description?: string; website?: string; logoUrl?: string;
    category?: string; requestedScopes?: string[]; redirectUris?: string[];
    rateLimitPerMin?: number | null;
  }) {
    await this.requireActiveDeveloper(user);
    const app = await this.getApp(user, id);
    if (app.developerId !== user.id) {
      throw new ForbiddenException('Only the owning developer can edit this application');
    }
    if (input.category !== undefined &&
        !(APPLICATION_CATEGORIES as readonly string[]).includes(input.category)) {
      throw new BadRequestException(`Unknown category — use one of: ${APPLICATION_CATEGORIES.join(', ')}`);
    }
    let requestedScopes: string[] | undefined;
    if (input.requestedScopes !== undefined) {
      requestedScopes = canonicalScopes(input.requestedScopes);
      for (const s of requestedScopes) {
        if (!isKnownScope(s)) throw new BadRequestException(`Unknown scope: ${s}`);
      }
    }
    if (input.redirectUris !== undefined) {
      assertRedirectUris(input.redirectUris);
      // Shrinking the ceiling must not strand attached agents — their
      // allowlists must already fit inside the new set.
      if (input.redirectUris.length > 0) {
        for (const agent of app.agents) {
          const outside = agent.redirectUris.filter((u) => !input.redirectUris!.includes(u));
          if (outside.length > 0) {
            throw new BadRequestException(
              `Agent ${agent.name} has redirect URIs outside the new allowlist — fix the agent first`,
            );
          }
        }
      }
    }
    const updated = await this.prisma.connectApplication.update({
      where: { id },
      data: {
        ...(input.name !== undefined ? { name: input.name.trim() } : {}),
        ...(input.description !== undefined ? { description: input.description.trim() || null } : {}),
        ...(input.website !== undefined ? { website: input.website.trim() || null } : {}),
        ...(input.logoUrl !== undefined ? { logoUrl: input.logoUrl.trim() || null } : {}),
        ...(input.category !== undefined ? { category: input.category } : {}),
        ...(requestedScopes !== undefined ? { requestedScopes } : {}),
        ...(input.redirectUris !== undefined ? { redirectUris: input.redirectUris } : {}),
        ...(input.rateLimitPerMin !== undefined ? { rateLimitPerMin: input.rateLimitPerMin } : {}),
      },
    });
    await this.audit(user.id, 'connect.application.updated', id, { fields: Object.keys(input) });
    return updated;
  }

  /**
   * Environment promotion — PRODUCTION requires a verified developer;
   * demotion is always allowed.
   */
  async setEnvironment(user: User, id: string, environment: 'DEVELOPMENT' | 'PRODUCTION') {
    const dev = await this.requireActiveDeveloper(user);
    const app = await this.getApp(user, id);
    if (app.developerId !== user.id) {
      throw new ForbiddenException('Only the owning developer can change the environment');
    }
    if (environment === 'PRODUCTION' && !dev.verifiedAt) {
      throw new ForbiddenException(
        'Production requires a verified developer — trust & safety must verify your profile first',
      );
    }
    if (app.environment === environment) {
      throw new BadRequestException(`Application is already in ${environment.toLowerCase()}`);
    }
    const updated = await this.prisma.connectApplication.update({
      where: { id }, data: { environment },
    });
    await this.audit(user.id, 'connect.application.environment', id, {
      previous: app.environment, next: environment,
    });
    return updated;
  }

  /**
   * Suspend/reactivate an application — suspension cascades to every
   * attached agent (which in turn suspends its connections + credentials).
   */
  async setAppStatus(actor: User, id: string, status: 'ACTIVE' | 'SUSPENDED', reason?: string) {
    const app = await this.getApp(actor, id);
    const staff = isStaff(actor);
    if (!staff && app.developerId !== actor.id) {
      throw new ForbiddenException('Only the developer or trust & safety can change app status');
    }
    if (app.status === status) {
      throw new BadRequestException(`Application is already ${status.toLowerCase()}`);
    }
    const updated = await this.prisma.connectApplication.update({
      where: { id },
      data: { status, statusReason: reason?.trim() ?? null, statusById: actor.id },
    });
    for (const agent of app.agents) {
      if (status === 'SUSPENDED' && agent.status === 'ACTIVE') {
        await this.agents.setStatus(actor, agent.id, 'SUSPENDED', reason ?? 'application suspended');
      }
      if (status === 'ACTIVE' && agent.status === 'SUSPENDED') {
        await this.agents.setStatus(actor, agent.id, 'ACTIVE', reason ?? 'application reactivated');
      }
    }
    await this.audit(actor.id, `connect.application.${status.toLowerCase()}`, id, {
      reason: reason?.trim() ?? null, agentsAffected: app.agents.length,
    });
    return updated;
  }

  // ------------------------------------------------------------------
  // Agent attachment
  // ------------------------------------------------------------------

  async attachAgent(user: User, appId: string, agentId: string) {
    await this.requireActiveDeveloper(user);
    const app = await this.getApp(user, appId);
    if (app.developerId !== user.id) {
      throw new ForbiddenException('Only the owning developer can attach agents');
    }
    const agent = await this.prisma.connectAgent.findUnique({ where: { id: agentId } });
    if (!agent) throw new NotFoundException('Agent not found');
    if (agent.developerId !== user.id) {
      throw new ForbiddenException('Only the registering developer can attach this agent');
    }
    // The app's redirect ceiling binds immediately — the agent's URIs
    // must already be a subset when the ceiling is non-empty.
    if (app.redirectUris.length > 0) {
      const outside = agent.redirectUris.filter((u) => !app.redirectUris.includes(u));
      if (outside.length > 0) {
        throw new BadRequestException(
          `Agent redirect URIs outside the application allowlist: ${outside.join(', ')}`,
        );
      }
    }
    const updated = await this.prisma.connectAgent.update({
      where: { id: agentId }, data: { applicationId: appId },
    });
    await this.audit(user.id, 'connect.application.agent_attached', appId, { agentId });
    return updated;
  }

  async detachAgent(user: User, appId: string, agentId: string) {
    const app = await this.getApp(user, appId);
    if (app.developerId !== user.id) {
      throw new ForbiddenException('Only the owning developer can detach agents');
    }
    const agent = await this.prisma.connectAgent.findUnique({ where: { id: agentId } });
    if (!agent || agent.applicationId !== appId) throw new NotFoundException('Agent not attached');
    const updated = await this.prisma.connectAgent.update({
      where: { id: agentId }, data: { applicationId: null },
    });
    await this.audit(user.id, 'connect.application.agent_detached', appId, { agentId });
    return updated;
  }

  // ------------------------------------------------------------------
  // Verification (staff)
  // ------------------------------------------------------------------

  async verifyDeveloper(actor: User, userId: string) {
    if (!isStaff(actor)) {
      throw new ForbiddenException('Only trust & safety can verify developers');
    }
    const dev = await this.prisma.connectDeveloper.findUnique({ where: { userId } });
    if (!dev) throw new NotFoundException('Developer profile not found');
    const updated = await this.prisma.connectDeveloper.update({
      where: { id: dev.id },
      data: { verifiedAt: new Date(), verifiedById: actor.id },
    });
    await this.audit(actor.id, 'connect.developer.verified', dev.id, { userId });
    return updated;
  }

  // ------------------------------------------------------------------
  // Usage tracking + analytics
  // ------------------------------------------------------------------

  /**
   * Record one agent-plane request — fire-and-forget hourly rollup
   * upsert; a failed counter write must never break the request.
   */
  recordUsage(agentId: string, endpoint: string, ok: boolean) {
    const bucket = new Date();
    bucket.setMinutes(0, 0, 0);
    void this.prisma.connectUsageCounter.upsert({
      where: { agentId_bucket_endpoint: { agentId, bucket, endpoint } },
      create: { agentId, bucket, endpoint, ok: ok ? 1 : 0, fail: ok ? 0 : 1 },
      update: ok ? { ok: { increment: 1 } } : { fail: { increment: 1 } },
    }).catch(() => undefined);
  }

  /** Same rollup keyed by OAuth clientId — token/device calls arrive pre-auth. */
  async recordUsageByClientId(clientId: string, endpoint: string, ok: boolean) {
    const agent = await this.prisma.connectAgent.findUnique({
      where: { clientId }, select: { id: true },
    });
    if (agent) this.recordUsage(agent.id, endpoint, ok);
  }

  /**
   * Portal analytics — aggregates the developer's agents. Never leaks
   * user identity: connections are counted, not listed.
   */
  async analytics(user: User, opts: { agentId?: string; days?: number }) {
    const days = Math.min(Math.max(opts.days ?? 30, 1), 90);
    const since = new Date(Date.now() - days * 86_400_000);
    const where = {
      agent: { developerId: user.id, ...(opts.agentId ? { id: opts.agentId } : {}) },
      bucket: { gte: since },
    };
    const [counters, agents, connections] = await Promise.all([
      this.prisma.connectUsageCounter.findMany({
        where, select: { agentId: true, bucket: true, endpoint: true, ok: true, fail: true },
      }),
      this.prisma.connectAgent.findMany({
        where: { developerId: user.id },
        select: { id: true, name: true, clientId: true, status: true, applicationId: true },
      }),
      this.prisma.connectConnection.groupBy({
        by: ['agentId', 'status'],
        where: { agent: { developerId: user.id } },
        _count: { _all: true },
      }),
    ]);

    const endpointTally = new Map<string, { ok: number; fail: number }>();
    const dayTally = new Map<string, { ok: number; fail: number }>();
    const perAgent = new Map<string, { ok: number; fail: number }>();
    let ok = 0, fail = 0;
    for (const c of counters) {
      ok += c.ok; fail += c.fail;
      const bump = (m: Map<string, { ok: number; fail: number }>, k: string) => {
        const t = m.get(k) ?? { ok: 0, fail: 0 };
        t.ok += c.ok; t.fail += c.fail; m.set(k, t);
      };
      bump(endpointTally, c.endpoint);
      bump(dayTally, c.bucket.toISOString().slice(0, 10));
      bump(perAgent, c.agentId);
    }

    const connByAgent = new Map<string, { active: number; total: number }>();
    for (const row of connections) {
      const t = connByAgent.get(row.agentId) ?? { active: 0, total: 0 };
      t.total += row._count._all;
      if (row.status === 'ACTIVE') t.active += row._count._all;
      connByAgent.set(row.agentId, t);
    }

    // Current-minute rate-limit consumption per agent (agent-plane cap).
    const minute = Math.floor(Date.now() / 60_000);
    const connIds = (await this.prisma.connectConnection.findMany({
      where: { agent: { developerId: user.id }, status: 'ACTIVE' },
      select: { id: true, agentId: true },
    }));
    let rlKeys: string[] = [];
    try {
      rlKeys = (await this.redis.getClient().mget(
        connIds.map((c) => `rl:agent:${c.id}:${minute}`),
      )).map((v: string | null) => v ?? '0');
    } catch { rlKeys = connIds.map(() => '0'); }
    const rlByAgent = new Map<string, number>();
    connIds.forEach((c, i) => {
      rlByAgent.set(c.agentId, (rlByAgent.get(c.agentId) ?? 0) + parseInt(rlKeys[i], 10));
    });

    return {
      windowDays: days,
      totals: { requests: ok + fail, successful: ok, failed: fail },
      perDay: [...dayTally.entries()]
        .map(([day, t]) => ({ day, ...t }))
        .sort((a, b) => a.day.localeCompare(b.day)),
      topEndpoints: [...endpointTally.entries()]
        .map(([endpoint, t]) => ({ endpoint, ...t }))
        .sort((a, b) => b.ok + b.fail - (a.ok + a.fail))
        .slice(0, 10),
      agents: agents.map((a) => ({
        ...a,
        requests: perAgent.get(a.id) ?? { ok: 0, fail: 0 },
        connections: connByAgent.get(a.id) ?? { active: 0, total: 0 },
        rateLimitUsedThisMinute: rlByAgent.get(a.id) ?? 0,
      })),
    };
  }

  private audit(actorId: string, action: string, targetId: string, metadata: Record<string, unknown>) {
    return this.prisma.auditLog.create({
      data: { actorId, action, targetType: 'connect_application', targetId, metadata: metadata as never },
    });
  }
}
