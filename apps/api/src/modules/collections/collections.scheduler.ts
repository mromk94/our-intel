import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { CollectionsService } from './collections.service';

const TICK_MS = 60_000;

/**
 * Collection auto-refresh runner — polls for collections whose
 * `next_refresh_at` fell due and re-runs their saved spec. Claiming is
 * atomic (next_refresh_at bumped inside runRefresh) so replicas can't
 * double-run; the search executes as the collection owner so their
 * diplomatic scope applies.
 */
@Injectable()
export class CollectionsScheduler implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger(CollectionsScheduler.name);
  private timer: NodeJS.Timeout | null = null;
  private running = false;

  constructor(private readonly collections: CollectionsService) {}

  onModuleInit() {
    this.timer = setInterval(() => void this.tick(), TICK_MS);
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  async tick(now = new Date()) {
    if (this.running) return;
    this.running = true;
    try {
      const due = await this.collections.due(now);
      for (const c of due) {
        try {
          await this.collections.runRefresh(c.id, now);
        } catch (e) {
          this.log.warn(`collection ${c.id} refresh failed: ${(e as Error).message}`);
        }
      }
    } catch (e) {
      this.log.warn(`collections scheduler tick failed: ${(e as Error).message}`);
    } finally {
      this.running = false;
    }
  }
}
