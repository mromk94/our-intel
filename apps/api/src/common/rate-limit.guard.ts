import {
  CanActivate,
  ExecutionContext,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { RedisService } from '../redis/redis.service';

/**
 * Global per-IP request throttle — the outer abuse layer. Endpoint-level
 * limits (auth, confirms, evidence, appeals) are tighter and layered on
 * top; this guard caps total request rate so public read endpoints
 * (feed/search/map) can't be hammered unbounded.
 *
 * Budgets (per rolling minute):
 *   anonymous  — RATE_LIMIT_ANON_PER_MIN   (default 120)
 *   authed     — RATE_LIMIT_AUTH_PER_MIN   (default 600)
 * Health/readiness probes are exempt so monitors never get throttled.
 * Fails OPEN when Redis is unreachable — availability beats strictness;
 * the tighter per-endpoint limits keep guarding the sensitive paths.
 */
@Injectable()
export class GlobalRateLimitGuard implements CanActivate {
  private readonly logger = new Logger(GlobalRateLimitGuard.name);

  constructor(
    private readonly redis: RedisService,
    private readonly config: ConfigService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<{
      ip?: string;
      path?: string;
      user?: { id: string };
    }>();
    const path = req.path ?? '';
    if (path.endsWith('/health') || path.endsWith('/health/ready')) return true;

    const authed = Boolean(req.user?.id);
    const limit = authed
      ? this.config.get<number>('rateLimit.authPerMin') ?? 600
      : this.config.get<number>('rateLimit.anonPerMin') ?? 120;
    const bucket = authed ? `u:${req.user!.id}` : `ip:${req.ip ?? 'unknown'}`;

    try {
      const key = `rl:global:${bucket}:${Math.floor(Date.now() / 60_000)}`;
      const client = this.redis.getClient();
      const n = await client.incr(key);
      if (n === 1) await client.expire(key, 120);
      if (n > limit) {
        throw new HttpException(
          { code: 'RATE_LIMITED', message: 'Request rate exceeded — slow down.' },
          HttpStatus.TOO_MANY_REQUESTS,
        );
      }
    } catch (error) {
      if (error instanceof HttpException) throw error;
      this.logger.warn(`rate-limit backend unavailable: ${String(error)}`);
    }
    return true;
  }
}
