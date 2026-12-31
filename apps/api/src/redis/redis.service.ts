import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { ComponentHealth } from '@our-intel/api-contracts';
import Redis from 'ioredis';

const CONNECT_TIMEOUT_MS = 2_000;

/**
 * Lazily-connected Redis client shared by caching, rate limiting and queue
 * producers. Lazy connection keeps the API bootable while Redis is down —
 * health checks report the dependency state instead of crashing the process.
 */
@Injectable()
export class RedisService implements OnModuleDestroy {
  private client?: Redis;

  constructor(private readonly config: ConfigService) {}

  getClient(): Redis {
    if (!this.client) {
      this.client = new Redis(this.config.get<string>('redis.url') ?? 'redis://localhost:6379', {
        lazyConnect: true,
        maxRetriesPerRequest: 2,
        retryStrategy: (times) => Math.min(times * 200, 2_000),
      });
    }
    return this.client;
  }

  async ping(): Promise<ComponentHealth> {
    const client = this.getClient();
    try {
      if (client.status === 'wait' || client.status === 'end') {
        await this.withTimeout(client.connect(), CONNECT_TIMEOUT_MS, 'connect timeout');
      }
      const start = Date.now();
      await this.withTimeout(client.ping(), CONNECT_TIMEOUT_MS, 'ping timeout');
      return { status: 'up', latencyMs: Date.now() - start };
    } catch (error) {
      return { status: 'down', message: error instanceof Error ? error.message : String(error) };
    }
  }

  async onModuleDestroy() {
    if (this.client) {
      this.client.disconnect();
      this.client = undefined;
    }
  }

  private withTimeout<T>(promise: Promise<T>, ms: number, message: string): Promise<T> {
    return Promise.race([
      promise,
      new Promise<T>((_resolve, reject) => setTimeout(() => reject(new Error(message)), ms)),
    ]);
  }
}
