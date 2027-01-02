import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { RoutinesService } from './routines.service';

const TICK_MS = 60_000;

/**
 * Routine runner — polls `connect_tasks` for due routine rows each
 * minute and executes them in-process. Tasks carry their own schedule
 * (scheduledAt = next fire), so offline users and cold agents are
 * irrelevant — the loop runs server-side. Claiming is atomic
 * (status QUEUED→RUNNING via updateMany) so multiple replicas can't
 * double-execute.
 */
@Injectable()
export class RoutineScheduler implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger(RoutineScheduler.name);
  private timer: NodeJS.Timeout | null = null;
  private running = false;

  constructor(
    private readonly routines: RoutinesService,
  ) {}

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
      const due = await this.routines.due(now);
      for (const task of due) {
        try {
          await this.routines.run(task.id, now);
        } catch (e) {
          this.log.warn(`routine ${task.id} run failed: ${(e as Error).message}`);
        }
      }
    } catch (e) {
      this.log.warn(`routine scheduler tick failed: ${(e as Error).message}`);
    } finally {
      this.running = false;
    }
  }
}
