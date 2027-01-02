import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { ConnectPermissionLevel, User } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { CredentialsService } from './credentials.service';
import { CONNECT_PRESETS, canonicalScope, canonicalScopes, isKnownScope, presetScopes, scopeDef } from './scope-registry';

export interface PermissionInput {
  key: string;
  level?: ConnectPermissionLevel;
  approvalRequired?: boolean;
  enabled?: boolean;
}

/**
 * The delegation engine — connections (grants), permissions, scope
 * checks and the activity ledger.
 *
 * Core invariants:
 *  - One live (user, agent) pair — reconnects revive the same row.
 *  - Permissions are written by the owning user ONLY. There is no
 *    code path by which an agent can touch connect_permissions — the
 *    agent plane has no write route to this service.
 *  - authorized_scopes is a derived cache of the enabled permission
 *    keys; permission rows are authoritative.
 */
@Injectable()
export class ConnectionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly credentials: CredentialsService,
  ) {}

  /**
   * Connect an agent to the authed user. Validates the scope set against
   * the registry, writes permission rows, activates the grant and issues
   * the first credential pair (plaintext returned once).
   */
  async connect(user: User, input: {
    agentId: string;
    scopes?: string[];
    preset?: string;
    permissionProfile?: string;
    expiresInDays?: number;
  }) {
    const connection = await this.establish(user, {
      agentId: input.agentId,
      scopes: input.scopes,
      preset: input.preset,
      permissionProfile: input.permissionProfile,
      expiresInDays: input.expiresInDays,
    });
    const pair = await this.credentials.issuePair(connection.id);
    return { connection, credentials: pair };
  }

  /**
   * Establish (or revive) a grant — the shared core used by direct
   * connect AND the OAuth/device approval paths, which issue their
   * credentials separately at token exchange.
   */
  async establish(user: User, input: {
    agentId: string;
    scopes?: string[];
    preset?: string;
    permissionProfile?: string;
    expiresInDays?: number;
    auditAction?: string;
  }) {
    const agent = await this.prisma.connectAgent.findUnique({ where: { id: input.agentId } });
    if (!agent) throw new NotFoundException('Agent not found');
    if (agent.status !== 'ACTIVE') throw new BadRequestException('Agent is not connectable');

    // A preset resolves to its inherited scope set; explicit scopes win.
    let scopes: string[];
    if (input.scopes?.length) {
      scopes = canonicalScopes(input.scopes);
    } else if (input.preset) {
      const preset = CONNECT_PRESETS.find((p) => p.key === input.preset);
      if (!preset) throw new BadRequestException(`Unknown permission preset: ${input.preset}`);
      if (preset.custom) {
        throw new BadRequestException('The personal agent preset requires an explicit scope list');
      }
      scopes = presetScopes(preset.key);
    } else {
      scopes = ['profile:read'];
    }
    const unknown = scopes.filter((s) => !isKnownScope(s));
    if (unknown.length) {
      throw new BadRequestException(`Unknown permission keys: ${unknown.join(', ')}`);
    }
    if (input.expiresInDays !== undefined && (input.expiresInDays <= 0 || input.expiresInDays > 365)) {
      throw new BadRequestException('expiresInDays must be between 1 and 365');
    }

    const now = new Date();
    const expiresAt = input.expiresInDays ? new Date(now.getTime() + input.expiresInDays * 86_400_000) : null;
    const existing = await this.prisma.connectConnection.findUnique({
      where: { userId_agentId: { userId: user.id, agentId: agent.id } },
    });
    if (existing && existing.status === 'SUSPENDED') {
      throw new BadRequestException('This connection is suspended — resume it first');
    }
    if (existing && existing.status === 'ACTIVE') {
      throw new BadRequestException('Already connected — update permissions instead');
    }

    const connection = await this.prisma.$transaction(async (tx) => {
      const conn = existing
        ? await tx.connectConnection.update({
            where: { id: existing.id },
            data: {
              status: 'ACTIVE',
              connectedAt: now,
              expiresAt,
              revokedAt: null,
              permissionProfile: input.preset ?? input.permissionProfile ?? 'custom',
              authorizedScopes: scopes,
            },
          })
        : await tx.connectConnection.create({
            data: {
              userId: user.id,
              agentId: agent.id,
              status: 'ACTIVE',
              connectedAt: now,
              expiresAt,
              permissionProfile: input.preset ?? input.permissionProfile ?? 'custom',
              authorizedScopes: scopes,
            },
          });
      await tx.connectPermission.deleteMany({ where: { connectionId: conn.id } });
      await tx.connectPermission.createMany({
        data: scopes.map((key) => ({
          connectionId: conn.id,
          permissionKey: key,
          permissionLevel: scopeDef(key)!.level,
          approvalRequired: scopeDef(key)!.approvalRequired,
          enabled: true,
        })),
      });
      // Fresh start — the old credential family is dead.
      await tx.connectCredential.updateMany({
        where: { connectionId: conn.id, revokedAt: null },
        data: { revokedAt: now },
      });
      await tx.outboxEvent.create({
        data: {
          aggregateType: 'CONNECT_CONNECTION', aggregateId: conn.id,
          eventType: 'connect.agent.connected',
          payload: {
            userId: user.id, agentId: agent.id, agentClientId: agent.clientId,
            agentName: agent.name, provider: agent.provider,
            scopes, permissionProfile: conn.permissionProfile,
            expiresAt: expiresAt?.toISOString() ?? null,
            via: existing ? 'reconnected' : 'connected',
          },
        },
      });
      return conn;
    });

    await this.audit(user.id, input.auditAction ?? 'connect.connection.established', connection.id, {
      agentId: agent.id, agentClientId: agent.clientId, scopes,
      permissionProfile: connection.permissionProfile, expiresAt,
    });
    return connection;
  }

  /** The user's own connections — the delegation surface. */
  listMine(userId: string) {
    return this.prisma.connectConnection.findMany({
      where: { userId },
      include: {
        agent: {
          select: { id: true, clientId: true, name: true, provider: true, agentType: true, status: true },
        },
        permissions: { orderBy: { permissionKey: 'asc' } },
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  async getOwned(user: User, connectionId: string) {
    const conn = await this.prisma.connectConnection.findUnique({
      where: { id: connectionId },
      include: { agent: true, permissions: { orderBy: { permissionKey: 'asc' } } },
    });
    if (!conn || conn.userId !== user.id) throw new NotFoundException('Connection not found');
    return conn;
  }

  /**
   * Replace the permission set — owner only, registry-validated,
   * audited with previous→next. This is the ONLY write path to
   * connect_permissions.
   */
  async updatePermissions(user: User, connectionId: string, permissions: PermissionInput[]) {
    const conn = await this.getOwned(user, connectionId);
    if (!permissions.length) throw new BadRequestException('At least one permission is required');
    for (const p of permissions) {
      if (!isKnownScope(p.key)) {
        throw new BadRequestException(`Unknown permission key: ${p.key}`);
      }
      // Approval floors are hard: APPROVAL/RESTRICTED scopes can never be
      // relaxed below their registry tier — the user may only raise them.
      if (p.approvalRequired === false && scopeDef(p.key)!.approvalRequired) {
        throw new BadRequestException(
          `${canonicalScope(p.key)} always requires approval — its floor cannot be lowered`,
        );
      }
    }
    const canonical = permissions.map((p) => ({ ...p, key: canonicalScope(p.key) }));
    const keys = new Set(canonical.map((p) => p.key));
    if (keys.size !== canonical.length) {
      throw new BadRequestException('Duplicate permission keys');
    }
    const previous = conn.permissions;
    const updated = await this.prisma.$transaction(async (tx) => {
      for (const p of canonical) {
        const def = scopeDef(p.key)!;
        const approval = def.approvalRequired || (p.approvalRequired ?? false);
        await tx.connectPermission.upsert({
          where: { connectionId_permissionKey: { connectionId, permissionKey: p.key } },
          create: {
            connectionId,
            permissionKey: p.key,
            permissionLevel: def.level,
            approvalRequired: approval,
            enabled: p.enabled ?? true,
          },
          update: {
            permissionLevel: def.level,
            approvalRequired: approval,
            enabled: p.enabled ?? true,
          },
        });
      }
      // Keys no longer listed are removed entirely — the row IS the grant.
      await tx.connectPermission.deleteMany({
        where: { connectionId, permissionKey: { notIn: [...keys] } },
      });
      return tx.connectConnection.update({
        where: { id: connectionId },
        data: {
          authorizedScopes: canonical.filter((p) => p.enabled !== false).map((p) => p.key),
          permissionProfile: 'custom',
        },
      });
    });
    await this.audit(user.id, 'connect.permissions.updated', connectionId, {
      previous: previous.map((p) => ({ key: p.permissionKey, enabled: p.enabled, approvalRequired: p.approvalRequired })),
      next: canonical,
    });
    await this.prisma.outboxEvent.create({
      data: {
        aggregateType: 'CONNECT_CONNECTION', aggregateId: connectionId,
        eventType: 'connect.agent.permission_changed',
        payload: {
          userId: user.id, agentId: conn.agentId,
          previous: previous.filter((p) => p.enabled).map((p) => p.permissionKey),
          next: updated.authorizedScopes,
          via: 'permissions',
        },
      },
    });
    return updated;
  }

  /**
   * Apply a named preset — grant-only semantics: the preset's scopes are
   * enabled at their registry floors; scopes outside the preset are left
   * exactly as the user configured them; a user-raised approval floor is
   * never lowered by a preset.
   */
  async applyPreset(user: User, connectionId: string, presetKey: string) {
    const preset = CONNECT_PRESETS.find((p) => p.key === presetKey);
    if (!preset) throw new BadRequestException(`Unknown permission preset: ${presetKey}`);
    if (preset.custom) {
      throw new BadRequestException('The personal agent preset requires an explicit scope list');
    }
    const conn = await this.getOwned(user, connectionId);
    if (conn.status !== 'ACTIVE') {
      throw new BadRequestException('Only a live connection accepts presets');
    }
    const wanted = presetScopes(presetKey);
    const updated = await this.prisma.$transaction(async (tx) => {
      for (const key of wanted) {
        const d = scopeDef(key)!;
        await tx.connectPermission.upsert({
          where: { connectionId_permissionKey: { connectionId, permissionKey: key } },
          create: {
            connectionId, permissionKey: key,
            permissionLevel: d.level, approvalRequired: d.approvalRequired, enabled: true,
          },
          // grant-only: enable + correct the level; approval floors stay
          // at whatever the user raised them to (never lowered here).
          update: { enabled: true, permissionLevel: d.level },
        });
      }
      const rows = await tx.connectPermission.findMany({
        where: { connectionId, enabled: true }, select: { permissionKey: true },
      });
      return tx.connectConnection.update({
        where: { id: connectionId },
        data: { authorizedScopes: canonicalScopes(rows.map((r) => r.permissionKey)), permissionProfile: presetKey },
      });
    });
    await this.audit(user.id, 'connect.permissions.preset_applied', connectionId, {
      preset: presetKey, grantedScopes: wanted,
    });
    await this.prisma.outboxEvent.create({
      data: {
        aggregateType: 'CONNECT_CONNECTION', aggregateId: connectionId,
        eventType: 'connect.agent.permission_changed',
        payload: {
          userId: user.id, agentId: conn.agentId,
          next: updated.authorizedScopes, preset: presetKey, via: 'preset',
        },
      },
    });
    return updated;
  }

  /**
   * Revalidate — recompute the authorized-scope cache from the permission
   * rows and repair drift. The rows are authoritative; the cache is a
   * projection. Returns whether repair was needed.
   */
  async revalidate(user: User, connectionId: string) {
    const conn = await this.getOwned(user, connectionId);
    const next = canonicalScopes(
      conn.permissions.filter((p) => p.enabled).map((p) => p.permissionKey),
    );
    const previous = canonicalScopes(conn.authorizedScopes);
    const drifted = JSON.stringify([...next].sort()) !== JSON.stringify([...previous].sort());
    if (drifted) {
      await this.prisma.connectConnection.update({
        where: { id: connectionId },
        data: { authorizedScopes: next },
      });
      await this.audit(user.id, 'connect.permissions.revalidated', connectionId, {
        previous, next,
      });
      await this.prisma.outboxEvent.create({
        data: {
          aggregateType: 'CONNECT_CONNECTION', aggregateId: connectionId,
          eventType: 'connect.agent.permission_changed',
          payload: { userId: user.id, agentId: conn.agentId, previous, next, via: 'revalidated' },
        },
      });
    }
    return { drifted, authorizedScopes: next };
  }

  /**
   * Scope check — the guard + executor's single authority question.
   * Requires: connection live + scope enabled + in the scope cache.
   */
  async checkScope(connectionId: string, scope: string): Promise<boolean> {
    const conn = await this.prisma.connectConnection.findUnique({
      where: { id: connectionId },
      include: { permissions: true },
    });
    if (!conn || conn.status !== 'ACTIVE' || conn.revokedAt) return false;
    if (conn.expiresAt && conn.expiresAt <= new Date()) return false;
    const want = canonicalScope(scope);
    const perm = conn.permissions.find((p) => canonicalScope(p.permissionKey) === want);
    const granted = conn.authorizedScopes.some((s) => canonicalScope(s) === want);
    return Boolean(perm?.enabled && granted);
  }

  /** Whether an action needs per-call human approval on this connection. */
  async approvalRequired(connectionId: string, scope: string): Promise<boolean> {
    const want = canonicalScope(scope);
    const perm = await this.prisma.connectPermission.findMany({
      where: { connectionId },
    });
    const row = perm.find((p) => canonicalScope(p.permissionKey) === want);
    return Boolean(row?.enabled && row.approvalRequired);
  }

  /** Owner revocation — kills the grant and its credential family. */
  async revoke(user: User, connectionId: string) {
    const conn = await this.getOwned(user, connectionId);
    if (conn.status === 'REVOKED') throw new BadRequestException('Connection already revoked');
    const now = new Date();
    const updated = await this.prisma.connectConnection.update({
      where: { id: connectionId },
      data: { status: 'REVOKED', revokedAt: now },
    });
    await this.credentials.revokeFamily(connectionId);
    await this.audit(user.id, 'connect.connection.revoked', connectionId, {
      agentId: conn.agentId, previousStatus: conn.status,
    });
    await this.prisma.outboxEvent.create({
      data: {
        aggregateType: 'CONNECT_CONNECTION', aggregateId: connectionId,
        eventType: 'connect.agent.disconnected',
        payload: {
          userId: user.id, agentId: conn.agentId, agentClientId: conn.agent.clientId,
          agentName: conn.agent.name, provider: conn.agent.provider, via: 'revoked',
        },
      },
    });
    return updated;
  }

  /** Owner suspension — the grant and its credentials survive, but every
   *  scope check fails while suspended. Resume flips it back. */
  async suspend(user: User, connectionId: string) {
    const conn = await this.getOwned(user, connectionId);
    if (conn.status !== 'ACTIVE') {
      throw new BadRequestException(`Only an active connection can be suspended (status: ${conn.status.toLowerCase()})`);
    }
    const updated = await this.prisma.connectConnection.update({
      where: { id: connectionId },
      data: { status: 'SUSPENDED' },
    });
    await this.audit(user.id, 'connect.connection.suspended', connectionId, {
      agentId: conn.agentId, agentClientId: conn.agent.clientId,
    });
    await this.prisma.outboxEvent.create({
      data: {
        aggregateType: 'CONNECT_CONNECTION', aggregateId: connectionId,
        eventType: 'connect.agent.disconnected',
        payload: {
          userId: user.id, agentId: conn.agentId, agentClientId: conn.agent.clientId,
          agentName: conn.agent.name, provider: conn.agent.provider, via: 'suspended',
        },
      },
    });
    return updated;
  }

  /** Disconnect every agent at once — revokes each live grant + family. */
  async revokeAll(user: User) {
    const conns = await this.prisma.connectConnection.findMany({
      where: { userId: user.id, status: { in: ['ACTIVE', 'SUSPENDED', 'PENDING'] } },
    });
    const now = new Date();
    for (const conn of conns) {
      await this.prisma.connectConnection.update({
        where: { id: conn.id },
        data: { status: 'REVOKED', revokedAt: now },
      });
      await this.credentials.revokeFamily(conn.id);
      await this.audit(user.id, 'connect.connection.revoked', conn.id, {
        agentId: conn.agentId, previousStatus: conn.status, bulk: true,
      });
      await this.prisma.outboxEvent.create({
        data: {
          aggregateType: 'CONNECT_CONNECTION', aggregateId: conn.id,
          eventType: 'connect.agent.disconnected',
          payload: { userId: user.id, agentId: conn.agentId, via: 'revoked', bulk: true },
        },
      });
    }
    if (conns.length > 1) {
      await this.audit(user.id, 'connect.connections.revoke_all', conns[0].id, {
        count: conns.length, connectionIds: conns.map((c) => c.id),
      });
    }
    return { revoked: conns.length };
  }

  /** Security + authorization events — everything the owner did or that
   *  was done to their delegation surface (audit trail, not the ledger). */
  securityEvents(userId: string, limit = 50) {
    return this.prisma.auditLog.findMany({
      where: { actorId: userId, action: { startsWith: 'connect.' } },
      orderBy: { createdAt: 'desc' },
      take: Math.min(limit, 200),
    });
  }

  /**
   * The unified delegation timeline — four provenance classes:
   *  - AI_DELEGATED               agent-executed under its grant
   *  - AI_PREPARED_HUMAN_APPROVED agent-executed after a human approval
   *  - SCHEDULED                  standing-routine runs (server-side)
   *  - HUMAN                      the owner's own decisions/grants
   * Three stores merged: connect_activities, connect_task_runs (joined
   * to their task for agent identity), audit_logs (connect.*).
   */
  async timeline(userId: string, limit = 60) {
    const take = Math.min(limit, 200);
    const [activities, runs, audits] = await Promise.all([
      this.prisma.connectActivity.findMany({
        where: { userId },
        include: { agent: { select: { clientId: true, name: true } } },
        orderBy: { createdAt: 'desc' }, take,
      }),
      this.prisma.connectTaskRun.findMany({
        where: { task: { userId } },
        include: {
          task: { select: {
            name: true, routineKind: true, taskType: true,
            agent: { select: { clientId: true, name: true } },
          } },
        },
        orderBy: { startedAt: 'desc' }, take,
      }),
      this.prisma.auditLog.findMany({
        where: { actorId: userId, action: { startsWith: 'connect.' } },
        orderBy: { createdAt: 'desc' }, take,
      }),
    ]);
    const items = [
      ...activities.map((a) => {
        const meta = (a.metadata ?? {}) as Record<string, unknown>;
        return {
          kind: 'EXECUTION' as const,
          provenance: meta.approvalId ? 'AI_PREPARED_HUMAN_APPROVED' as const : 'AI_DELEGATED' as const,
          agent: a.agent, action: a.action,
          resourceType: a.resourceType, resourceId: a.resourceId,
          status: a.executionStatus,
          detail: (meta.message as string) ?? null,
          approvalId: (meta.approvalId as string) ?? null,
          at: a.createdAt,
        };
      }),
      ...runs.map((r) => ({
        kind: 'ROUTINE_RUN' as const,
        provenance: 'SCHEDULED' as const,
        agent: r.task.agent,
        action: r.task.name ?? r.task.taskType,
        resourceType: 'connect_task' as const, resourceId: r.taskId,
        status: r.status,
        detail: r.error ?? r.summary,
        approvalId: null, at: r.startedAt,
      })),
      ...audits.map((e) => ({
        kind: e.action.startsWith('connect.approval.') ? 'DECISION' as const : 'SECURITY' as const,
        provenance: 'HUMAN' as const,
        agent: null,
        action: e.action,
        resourceType: e.targetType, resourceId: e.targetId,
        status: 'SUCCEEDED' as const,
        detail: null as string | null,
        approvalId: e.targetType === 'connect_approval' ? e.targetId : null,
        at: e.createdAt,
      })),
    ].sort((x, y) => new Date(y.at).getTime() - new Date(x.at).getTime());
    return items.slice(0, take);
  }

  /** Lazy expiry — used by the guard + sweep callers. */
  async ensureCurrent(connectionId: string): Promise<void> {
    const conn = await this.prisma.connectConnection.findUnique({ where: { id: connectionId } });
    if (conn?.status === 'ACTIVE' && conn.expiresAt && conn.expiresAt <= new Date()) {
      await this.credentials.expireConnection(connectionId);
    }
  }

  /** Append an activity row — denied attempts are recorded too. */
  async recordActivity(input: {
    userId: string; agentId: string; connectionId?: string;
    action: string; resourceType?: string; resourceId?: string;
    executionStatus: 'SUCCEEDED' | 'DENIED' | 'FAILED';
    metadata?: Record<string, unknown>; ip?: string;
    idempotencyKey?: string;
  }) {
    return this.prisma.connectActivity.create({
      data: {
        userId: input.userId,
        agentId: input.agentId,
        connectionId: input.connectionId ?? null,
        action: input.action,
        resourceType: input.resourceType ?? null,
        resourceId: input.resourceId ?? null,
        executionStatus: input.executionStatus,
        metadata: (input.metadata ?? null) as never,
        idempotencyKey: input.idempotencyKey ?? null,
        ip: input.ip ?? null,
      },
    });
  }

  /** Agent-side activity — this connection's rows only. */
  activityForConnection(connectionId: string, limit = 50) {
    return this.prisma.connectActivity.findMany({
      where: { connectionId },
      orderBy: { createdAt: 'desc' },
      take: Math.min(limit, 200),
    });
  }

  /** The user's agent-activity feed — "what did my agents do?" */
  activityFeed(userId: string, limit = 50) {
    return this.prisma.connectActivity.findMany({
      where: { userId },
      include: { agent: { select: { clientId: true, name: true } } },
      orderBy: { createdAt: 'desc' },
      take: Math.min(limit, 200),
    });
  }

  /** Record a security event on the user's audit trail. */
  auditEvent(actorId: string, action: string, targetId: string, metadata: Record<string, unknown>) {
    return this.audit(actorId, action, targetId, metadata);
  }

  private audit(actorId: string, action: string, targetId: string, metadata: Record<string, unknown>) {
    return this.prisma.auditLog.create({
      data: { actorId, action, targetType: 'connect_connection', targetId, metadata: metadata as never },
    });
  }
}
