import {
  CanActivate, ExecutionContext, Injectable, Logger, SetMetadata,
  UnauthorizedException, ForbiddenException, HttpException, HttpStatus,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { createHash } from 'node:crypto';
import type { OrgApiKey } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { RedisService } from '../../redis/redis.service';

/**
 * Intelligence API authentication (PROMPT 19.C).
 *
 * `X-Api-Key: oi_live_…` (or `Authorization: Bearer oi_…`) → prefix lookup
 * → sha256 compare. Enforcement stack per request:
 *   1. key exists + not revoked + not expired
 *   2. org subscription ACTIVE + monthly quota headroom
 *   3. endpoint scope granted (SCOPE_META per route)
 *   4. per-minute rate limit + daily quota (Redis counters)
 *   5. access log written (api_usage_logs) — billing + audit basis
 *
 * The plaintext key is never stored; only the sha256 hash and a
 * non-secret prefix for lookup.
 */

export const API_SCOPE = 'api:scope';
export const RequireScope = (scope: string) => SetMetadata(API_SCOPE, scope);

interface ApiRequest {
  headers: Record<string, string | string[] | undefined>;
  path?: string;
  ip?: string;
  apiKey?: OrgApiKey;
  apiKeyUsageMs?: number;
}

@Injectable()
export class ApiKeyGuard implements CanActivate {
  private readonly log = new Logger(ApiKeyGuard.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    private readonly reflector: Reflector,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<ApiRequest>();
    const started = Date.now();

    const presented = this.extractKey(req);
    if (!presented) throw new UnauthorizedException('Missing API key — send X-Api-Key');

    const prefix = presented.slice(0, 15);
    const key = await this.prisma.orgApiKey.findUnique({
      where: { prefix },
      include: { org: { select: { id: true, publicRef: true, name: true, verificationStatus: true, subscription: true } } },
    });
    const hash = createHash('sha256').update(presented).digest('hex');

    const fail = (status: number, code: string, message: string) => {
      this.logUsage(key?.id, key?.orgId, req, status, Date.now() - started);
      if (status === 401) throw new UnauthorizedException({ code, message });
      if (status === 403) throw new ForbiddenException({ code, message });
      throw new HttpException({ code, message }, HttpStatus.TOO_MANY_REQUESTS);
    };

    if (!key || key.keyHash !== hash) fail(401, 'INVALID_API_KEY', 'API key is invalid');
    if (key!.revokedAt) fail(403, 'KEY_REVOKED', 'This API key has been revoked');
    if (key!.expiresAt && key!.expiresAt.getTime() < Date.now()) {
      fail(403, 'KEY_EXPIRED', 'This API key has expired');
    }

    const scope = this.reflector.get<string>(API_SCOPE, context.getHandler());
    if (scope && !key!.scopes.includes(scope)) {
      fail(403, 'SCOPE_DENIED', `Key lacks the required scope: ${scope}`);
    }

    const sub = key!.org.subscription;
    if (!sub || sub.status !== 'ACTIVE') {
      fail(403, 'SUBSCRIPTION_INACTIVE', 'Organization subscription is not active');
    }

    // Rate + quota counters (Redis, rolling windows).
    try {
      const client = this.redis.getClient();
      const minKey = `rl:apikey:${key!.id}:${Math.floor(Date.now() / 60_000)}`;
      const n = await client.incr(minKey);
      if (n === 1) await client.expire(minKey, 120);
      if (n > key!.ratePerMin) {
        fail(429, 'RATE_LIMITED', `Per-minute rate exceeded (${key!.ratePerMin}/min)`);
      }

      const today = new Date().toISOString().slice(0, 10);
      const dayKey = `quota:apikey:${key!.id}:${today}`;
      const d = await client.incr(dayKey);
      if (d === 1) await client.expire(dayKey, 172800);
      if (d > key!.dailyQuota) {
        fail(429, 'DAILY_QUOTA_EXCEEDED', `Daily quota exceeded (${key!.dailyQuota}/day)`);
      }

      const month = today.slice(0, 7);
      const monthKey = `quota:org:${key!.orgId}:${month}`;
      const m = await client.incr(monthKey);
      if (m === 1) await client.expire(monthKey, 32 * 86400);
      if (m > sub!.monthlyQuota) {
        fail(429, 'MONTHLY_QUOTA_EXCEEDED', `Organization monthly quota exceeded (${sub!.monthlyQuota}/mo)`);
      }
    } catch (e) {
      if (e instanceof HttpException) throw e;
      this.log.warn(`api-key counter degraded: ${(e as Error).message}`); // fail-open
    }

    req.apiKey = key!;
    this.logUsage(key!.id, key!.orgId, req, 200, Date.now() - started);
    void this.prisma.orgApiKey.update({
      where: { id: key!.id }, data: { lastUsedAt: new Date() },
    }).catch(() => undefined);
    return true;
  }

  private extractKey(req: ApiRequest): string | null {
    const h = req.headers['x-api-key'];
    if (typeof h === 'string' && h.startsWith('oi_')) return h.trim();
    const auth = req.headers.authorization;
    if (typeof auth === 'string' && /^Bearer oi_/.test(auth)) return auth.slice(7).trim();
    return null;
  }

  /** Access log — best-effort, never blocks the response. */
  private logUsage(keyId: string | undefined, orgId: string | undefined, req: ApiRequest, statusCode: number, ms: number) {
    if (!keyId || !orgId) return;
    void this.prisma.apiUsageLog.create({
      data: { keyId, orgId, endpoint: req.path ?? 'unknown', statusCode, ms, ip: req.ip ?? null },
    }).catch((e: unknown) => this.log.warn(`usage log write failed: ${(e as Error).message}`));
  }
}
