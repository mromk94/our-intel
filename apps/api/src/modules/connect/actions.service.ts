import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { RateLimiter } from '../../common/rate-limit';
import { SearchService } from '../search/search.service';
import { IntelService } from '../intel/intel.service';
import { MapService } from '../map/map.service';
import { InteractionsService } from '../interactions/interactions.service';
import { SocialService } from '../social/social.service';
import { IncidentsService } from '../incidents/incidents.service';
import { CollectionsService } from '../collections/collections.service';
import { EvidenceService } from '../evidence/evidence.service';
import { VerificationService } from '../verification/verification.service';
import { NotificationsService } from '../notifications/notifications.service';
import { CategoriesService } from '../categories/categories.service';
import { RoutesService } from '../routes/routes.service';
import { MemoryService } from '../memory/memory.service';
import { CollaborationsService } from './collaborations.service';
import { ConfigService } from '@nestjs/config';
import type { AppConfig } from '../../config/configuration';
import { ConnectTasksService } from './tasks.service';
import { RoutinesService } from './routines.service';
import { WebhooksService } from './webhooks.service';
import { ConnectionsService } from './connections.service';
import { ConnectApprovalsService } from './approvals.service';
import { canonicalScope, scopeDef } from './scope-registry';
import type { AgentContext } from './credentials.service';
import {
  CONNECT_ACTIONS, listActions,
  type ActionDeps, type ConnectActionDef,
} from './actions.registry';

/** Per-connection action budget — actions/minute. */
const ACTION_RATE_LIMIT = 120;
const ACTION_RATE_WINDOW_SEC = 60;
/** Stored results are capped — oversized payloads hand back a re-fetch pointer. */
const RESULT_STORE_BYTES = 64 * 1024;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface ExecuteActionInput {
  action: string;
  input?: Record<string, unknown>;
  idempotencyKey?: string;
  approvalId?: string;
  reason?: string;
}

/**
 * The central action executor — the ONLY path by which an external agent
 * performs platform operations. Every category/provider shares this
 * pipeline:
 *
 *   resolve action → scope check → strict validation → idempotency →
 *   rate limit → approval gate → domain service → ledger write → response
 *
 * No handler bypasses the delegated-permission engine, and no handler
 * re-implements business rules — handlers call the same domain services
 * the first-party app uses, with the delegating user's context.
 */
@Injectable()
export class ConnectActionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly limiter: RateLimiter,
    private readonly connections: ConnectionsService,
    private readonly approvals: ConnectApprovalsService,
    private readonly search: SearchService,
    private readonly intel: IntelService,
    private readonly map: MapService,
    private readonly interactions: InteractionsService,
    private readonly social: SocialService,
    private readonly incidents: IncidentsService,
    private readonly collections: CollectionsService,
    private readonly evidence: EvidenceService,
    private readonly verification: VerificationService,
    private readonly notifications: NotificationsService,
    private readonly categories: CategoriesService,
    private readonly tasks: ConnectTasksService,
    private readonly routes: RoutesService,
    private readonly routines: RoutinesService,
    private readonly memory: MemoryService,
    private readonly collaborations: CollaborationsService,
    private readonly webhooks: WebhooksService,
    private readonly config: ConfigService<AppConfig, true>,
  ) {}

  private deps(): ActionDeps {
    return {
      prisma: this.prisma, search: this.search, intel: this.intel,
      map: this.map, interactions: this.interactions, social: this.social,
      incidents: this.incidents, collections: this.collections,
      evidence: this.evidence, verification: this.verification,
      notifications: this.notifications, categories: this.categories,
      tasks: this.tasks, routes: this.routes, routines: this.routines,
      memory: this.memory,
      collaborations: this.collaborations,
      webhooks: this.webhooks,
      connections: this.connections,
      config: this.config,
    };
  }

  /** The catalog personalized to this connection's granted scopes. */
  async catalog(ctx: AgentContext) {
    const rows = await this.prisma.connectPermission.findMany({
      where: { connectionId: ctx.connection.id, enabled: true },
      select: { permissionKey: true, approvalRequired: true },
    });
    const granted = rows.map((r) => ({
      key: canonicalScope(r.permissionKey), approval: r.approvalRequired,
    }));
    return listActions().map((a) => {
      const p = granted.find((g) => g.key === a.scope);
      return {
        id: a.id,
        category: a.category,
        description: a.description,
        requiredScope: a.scope,
        riskLevel: scopeDef(a.scope)?.tier ?? 'AUTO',
        granted: Boolean(p),
        approvalRequired: p?.approval ?? (scopeDef(a.scope)?.approvalRequired ?? false),
      };
    });
  }

  async execute(ctx: AgentContext, body: ExecuteActionInput, opts?: { scheduled?: boolean }) {
    const action = CONNECT_ACTIONS[body.action];
    if (!action) {
      throw new BadRequestException({
        code: 'UNKNOWN_ACTION',
        message: `Unknown action '${body.action}' — list the catalog at GET /v1/agent/actions`,
      });
    }

    // ---- 1. Delegated permission — per action, every call. ----------
    const required = [action.scope, ...(action.altScopes ?? [])];
    let scoped = false;
    for (const s of required) {
      if (await this.connections.checkScope(ctx.connection.id, s)) { scoped = true; break; }
    }
    if (!scoped) {
      await this.connections.recordActivity({
        userId: ctx.user.id, agentId: ctx.agent.id, connectionId: ctx.connection.id,
        action: action.id, executionStatus: 'DENIED',
        metadata: { reason: 'SCOPE_DENIED', requiredScope: action.scope },
        idempotencyKey: body.idempotencyKey,
      });
      throw new ForbiddenException({
        code: 'SCOPE_DENIED',
        message: `Action '${action.id}' requires scope '${action.scope}' — not granted on this connection`,
        requiredScope: action.scope,
      });
    }

    // ---- 2. Strict input validation (normalized shape). -------------
    const input = action.validate(body.input ?? {});

    // ---- 3. Idempotent replay — return the stored execution. --------
    if (body.idempotencyKey) {
      const prior = await this.prisma.connectActivity.findFirst({
        where: { connectionId: ctx.connection.id, idempotencyKey: body.idempotencyKey },
      });
      if (prior) {
        if (prior.action !== action.id) {
          throw new BadRequestException({
            code: 'IDEMPOTENCY_CONFLICT',
            message: `Idempotency key already used for action '${prior.action}'`,
          });
        }
        return this.replayResponse(prior);
      }
    }

    // ---- 4. Per-connection rate budget. -----------------------------
    await this.limiter.assertWithin(
      `connect:actions:${ctx.connection.id}`, ACTION_RATE_LIMIT, ACTION_RATE_WINDOW_SEC,
    );

    // ---- 5. Approval gate — scope floor or raised user rule. --------
    const needsApproval = await this.connections.approvalRequired(
      ctx.connection.id, action.scope,
    );
    const approval = needsApproval
      ? await this.resolveApproval(ctx, action, input, body)
      : null;
    if (approval && approval.status !== 'APPROVED') {
      return this.pendingResponse(action, approval.id, approval.status, approval.expiresAt);
    }

    // ---- 6. Execute against the domain service — honestly. ----------
    let result;
    try {
      result = await action.run(this.deps(), ctx, input, {
        approved: approval?.status === 'APPROVED',
        approvalId: approval?.id,
        scheduled: opts?.scheduled,
      });
    } catch (err) {
      await this.connections.recordActivity({
        userId: ctx.user.id, agentId: ctx.agent.id, connectionId: ctx.connection.id,
        action: action.id, executionStatus: 'FAILED',
        metadata: {
          error: err instanceof Error ? err.name : 'Error',
          message: err instanceof Error ? err.message : String(err),
          approvalId: approval?.id,
        },
        idempotencyKey: body.idempotencyKey,
      });
      throw err;
    }

    // ---- 7. Ledger write + structured response. ---------------------
    const stored = this.storeResult(result.data);
    const row = await this.recordExecution(ctx, action, input, result.resourceId, stored, {
      idempotencyKey: body.idempotencyKey,
      approvalId: approval?.id,
    });
    if (approval) {
      await this.prisma.connectApproval.update({
        where: { id: approval.id },
        data: { actionPayload: { ...(approval.actionPayload as object), consumedAt: new Date().toISOString(), consumedBy: row.id } },
      }).catch(() => undefined);
    }
    return {
      executionStatus: 'SUCCEEDED' as const,
      executionId: row.id,
      action: action.id,
      category: action.category,
      resourceType: action.resourceType ?? null,
      resourceId: result.resourceId ?? null,
      approvalId: approval?.id ?? null,
      result: result.data ?? null,
    };
  }

  /** A stored execution — agent-visible for its own connection only. */
  async getExecution(ctx: AgentContext, executionId: string) {
    const row = await this.prisma.connectActivity.findUnique({ where: { id: executionId } });
    if (!row || row.connectionId !== ctx.connection.id) {
      throw new NotFoundException('Execution not found');
    }
    const meta = (row.metadata ?? {}) as Record<string, unknown>;
    return {
      executionStatus: row.executionStatus,
      executionId: row.id,
      action: row.action,
      resourceType: row.resourceType,
      resourceId: row.resourceId,
      result: meta.result ?? null,
      createdAt: row.createdAt,
    };
  }

  /* ------------------------------------------------------------------ */

  private async resolveApproval(
    ctx: AgentContext, action: ConnectActionDef,
    input: Record<string, unknown>, body: ExecuteActionInput,
  ) {
    // Fresh request — raise the approval and return pending.
    if (!body.approvalId) {
      const created = await this.approvals.request(ctx, {
        action: action.id,
        payload: { action: action.id, input } as Prisma.InputJsonValue,
        reason: body.reason,
      });
      return created;
    }

    const approval = await this.prisma.connectApproval.findUnique({
      where: { id: body.approvalId },
    });
    if (!approval || approval.agentId !== ctx.agent.id
      || approval.connectionId !== ctx.connection.id
      || approval.userId !== ctx.user.id) {
      throw new NotFoundException('Approval not found');
    }
    if (approval.expiresAt <= new Date() && approval.status === 'PENDING') {
      await this.prisma.connectApproval.update({
        where: { id: approval.id }, data: { status: 'EXPIRED' },
      });
      throw new BadRequestException({ code: 'APPROVAL_EXPIRED', message: 'Approval has expired' });
    }
    if (approval.status !== 'APPROVED') {
      if (approval.status === 'PENDING') return approval; // still waiting — honest pending
      throw new BadRequestException({
        code: 'APPROVAL_NOT_USABLE',
        message: `Approval is ${approval.status.toLowerCase()} — request a fresh one`,
      });
    }

    // Binding — the approved payload must match THIS action + input, and
    // an approval is single-use (consumedAt is stamped on success).
    const payload = (approval.actionPayload ?? {}) as {
      action?: string; input?: Record<string, unknown>; consumedAt?: string;
    };
    if (payload.consumedAt) {
      throw new BadRequestException({
        code: 'APPROVAL_CONSUMED',
        message: 'Approval already consumed by a prior execution — request a fresh one',
      });
    }
    if (payload.action !== action.id || !deepEqual(payload.input ?? {}, input)) {
      await this.connections.recordActivity({
        userId: ctx.user.id, agentId: ctx.agent.id, connectionId: ctx.connection.id,
        action: action.id, executionStatus: 'DENIED',
        metadata: { reason: 'APPROVAL_MISMATCH', approvalId: approval.id },
      });
      throw new ForbiddenException({
        code: 'APPROVAL_MISMATCH',
        message: 'Approved payload does not match this action + input — the user approved something different',
      });
    }
    return approval;
  }

  private async recordExecution(
    ctx: AgentContext, action: ConnectActionDef,
    input: Record<string, unknown>, resourceId: string | undefined,
    storedResult: unknown, opts: { idempotencyKey?: string; approvalId?: string },
  ) {
    const metadata: Record<string, unknown> = {
      input,
      result: storedResult,
      ...(opts.approvalId ? { approvalId: opts.approvalId } : {}),
    };
    try {
      return await this.connections.recordActivity({
        userId: ctx.user.id, agentId: ctx.agent.id, connectionId: ctx.connection.id,
        action: action.id,
        resourceType: action.resourceType,
        resourceId: resourceId && UUID_RE.test(resourceId) ? resourceId : undefined,
        executionStatus: 'SUCCEEDED',
        metadata,
        idempotencyKey: opts.idempotencyKey,
      });
    } catch (err) {
      // Concurrent same-key execution — the other writer won; replay its row.
      if (isUniqueViolation(err) && opts.idempotencyKey) {
        const prior = await this.prisma.connectActivity.findFirst({
          where: { connectionId: ctx.connection.id, idempotencyKey: opts.idempotencyKey },
        });
        if (prior) return prior;
      }
      throw err;
    }
  }

  private replayResponse(prior: { id: string; action: string; executionStatus: string; resourceType: string | null; resourceId: string | null; metadata: unknown }) {
    const meta = (prior.metadata ?? {}) as Record<string, unknown>;
    if (prior.executionStatus !== 'SUCCEEDED') {
      throw new BadRequestException({
        code: 'EXECUTION_FAILED',
        message: `Prior execution ${prior.id} did not succeed — it cannot be replayed`,
        executionId: prior.id,
      });
    }
    return {
      executionStatus: 'SUCCEEDED' as const,
      executionId: prior.id,
      action: prior.action,
      replay: true,
      resourceType: prior.resourceType,
      resourceId: prior.resourceId,
      result: meta.result ?? null,
    };
  }

  private pendingResponse(
    action: ConnectActionDef, approvalId: string,
    status: string, expiresAt: Date,
  ) {
    return {
      executionStatus: 'PENDING_APPROVAL' as const,
      action: action.id,
      category: action.category,
      requiredScope: action.scope,
      approval: { id: approvalId, status, expiresAt },
      result: null,
    };
  }

  private storeResult(data: unknown): unknown {
    if (data === undefined) return null;
    try {
      const json = JSON.stringify(data);
      if (json.length <= RESULT_STORE_BYTES) return data;
      return { truncated: true, note: 'Result exceeds ledger storage — re-fetch via the resource id' };
    } catch {
      return { unserializable: true };
    }
  }
}

const deepEqual = (a: unknown, b: unknown): boolean =>
  JSON.stringify(sortKeys(a)) === JSON.stringify(sortKeys(b));

const sortKeys = (v: unknown): unknown => {
  if (Array.isArray(v)) return v.map(sortKeys);
  if (typeof v === 'object' && v !== null) {
    return Object.fromEntries(
      Object.entries(v as Record<string, unknown>)
        .sort(([x], [y]) => x.localeCompare(y))
        .map(([k, val]) => [k, sortKeys(val)]),
    );
  }
  return v;
};

const isUniqueViolation = (err: unknown): boolean =>
  typeof err === 'object' && err !== null && (err as { code?: string }).code === 'P2002';
