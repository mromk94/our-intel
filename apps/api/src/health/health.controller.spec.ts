import { Test } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { ServiceUnavailableException } from '@nestjs/common';
import { HealthController } from './health.controller';
import { PrismaService } from '../prisma/prisma.service';
import { RedisService } from '../redis/redis.service';

describe('HealthController', () => {
  let controller: HealthController;
  let prisma: { $queryRaw: jest.Mock };
  let redis: { ping: jest.Mock };

  beforeEach(async () => {
    prisma = { $queryRaw: jest.fn().mockResolvedValue([{ '?column?': 1 }]) };
    redis = { ping: jest.fn().mockResolvedValue({ status: 'up', latencyMs: 1 }) };

    const module = await Test.createTestingModule({
      controllers: [HealthController],
      providers: [
        { provide: PrismaService, useValue: prisma },
        { provide: RedisService, useValue: redis },
        { provide: ConfigService, useValue: { get: () => 'test' } },
      ],
    }).compile();

    controller = module.get(HealthController);
  });

  it('reports ok when all dependencies are up', async () => {
    const result = await controller.health();
    expect(result.status).toBe('ok');
    expect(result.checks.database?.status).toBe('up');
    expect(result.checks.redis?.status).toBe('up');
  });

  it('reports degraded when one dependency is down', async () => {
    redis.ping.mockResolvedValue({ status: 'down', message: 'connection refused' });
    const result = await controller.health();
    expect(result.status).toBe('degraded');
  });

  it('reports down when all dependencies are down', async () => {
    prisma.$queryRaw.mockRejectedValue(new Error('connect failed'));
    redis.ping.mockResolvedValue({ status: 'down' });
    const result = await controller.health();
    expect(result.status).toBe('down');
  });

  it('readiness throws 503 when a dependency is down', async () => {
    redis.ping.mockResolvedValue({ status: 'down' });
    await expect(controller.ready()).rejects.toBeInstanceOf(ServiceUnavailableException);
  });
});
