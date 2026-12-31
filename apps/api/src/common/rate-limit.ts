import { HttpException, HttpStatus, Injectable, Logger } from '@nestjs/common';
import { RedisService } from '../redis/redis.service';

/**
 * Fixed-window rate limiter backed by Redis INCR+EXPIRE.
 * Fails OPEN when Redis is unreachable — the API stays usable and the
 * miss is logged; abuse prevention never takes the whole service down.
 */
@Injectable()
export class RateLimiter {
  private readonly logger = new Logger(RateLimiter.name);

  constructor(private readonly redis: RedisService) {}

  async assertWithin(key: string, limit: number, windowSec: number): Promise<void> {
    const ok = await this.consume(key, limit, windowSec);
    if (!ok) {
      throw new HttpException(
        { code: 'RATE_LIMITED', message: 'Too many requests — slow down and try again shortly.' },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
  }

  /** Returns true when the call fits inside the window budget. */
  async consume(key: string, limit: number, windowSec: number): Promise<boolean> {
    try {
      const client = this.redis.getClient();
      const count = await client.incr(key);
      if (count === 1) await client.expire(key, windowSec);
      return count <= limit;
    } catch (error) {
      this.logger.warn(`rate-limit backend unavailable, allowing ${key}: ${String(error)}`);
      return true;
    }
  }
}
