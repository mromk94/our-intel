import { Controller, Get, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { ComponentHealth, HealthResponse } from '@our-intel/api-contracts';
import { Public } from '../common/auth/public.decorator';
import { SkipEnvelope } from '../common/interceptors/skip-envelope.decorator';
import { PrismaService } from '../prisma/prisma.service';
import { RedisService } from '../redis/redis.service';

const CHECK_TIMEOUT_MS = 2_000;

@ApiTags('health')
@Public()
@Controller({ path: 'health', version: '1' })
export class HealthController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    private readonly config: ConfigService,
  ) {}

  /** Liveness + dependency status. Always 200; `status` carries the verdict. */
  @Get()
  @SkipEnvelope()
  @ApiOperation({ summary: 'Service health with dependency checks' })
  async health(): Promise<HealthResponse> {
    const [database, redis] = await Promise.all([this.checkDatabase(), this.redis.ping()]);
    const allUp = database.status === 'up' && redis.status === 'up';
    const allDown = database.status === 'down' && redis.status === 'down';

    return {
      status: allUp ? 'ok' : allDown ? 'down' : 'degraded',
      service: 'our-intel-api',
      version: '0.1.0',
      environment: this.config.get<string>('env') ?? 'development',
      timestamp: new Date().toISOString(),
      checks: { database, redis },
    };
  }

  /** Readiness probe — 503 until dependencies are reachable. */
  @Get('ready')
  @SkipEnvelope()
  @ApiOperation({ summary: 'Readiness probe (503 until dependencies are up)' })
  async ready(): Promise<{ status: 'ready' }> {
    const [database, redis] = await Promise.all([this.checkDatabase(), this.redis.ping()]);
    if (database.status === 'down' || redis.status === 'down') {
      throw new ServiceUnavailableException({
        status: 'not_ready',
        checks: { database, redis },
      });
    }
    return { status: 'ready' };
  }

  private async checkDatabase(): Promise<ComponentHealth> {
    const start = Date.now();
    try {
      await Promise.race([
        this.prisma.$queryRaw`SELECT 1`,
        new Promise((_resolve, reject) =>
          setTimeout(() => reject(new Error('database check timeout')), CHECK_TIMEOUT_MS),
        ),
      ]);
      return { status: 'up', latencyMs: Date.now() - start };
    } catch (error) {
      return { status: 'down', message: error instanceof Error ? error.message : String(error) };
    }
  }
}
