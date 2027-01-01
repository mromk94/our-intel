import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { PrismaService } from '../../prisma/prisma.service';
import { BriefingService, type BriefingPrefs } from './briefing.service';

const TICK_MS = 60_000;

type SchedKind = 'MORNING' | 'EVENING' | 'WEEKLY';
type LastSent = string | { at?: string; bucket?: string } | undefined;

/**
 * Scheduled briefing delivery — polls personalization.briefing prefs each
 * minute, computes per-user local-time windows (morning/evening/weekly), and
 * emits `briefing.ready` outbox events the relay turns into BRIEFING
 * notifications. `lastSent` bookkeeping in the same prefs doc makes delivery
 * at-most-once per window and restart-safe.
 */
@Injectable()
export class BriefingScheduler implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger(BriefingScheduler.name);
  private timer: NodeJS.Timeout | null = null;
  private running = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly briefing: BriefingService,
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
      // Rows carrying a briefing prefs doc — scheduled users only.
      const rows = await this.prisma.$queryRaw<Array<{ user_id: string; doc: unknown }>>`
        SELECT user_id, personalization -> 'briefing' AS doc
        FROM user_preferences
        WHERE personalization ? 'briefing'`;
      for (const row of rows) {
        await this.processUser(row.user_id, (row.doc ?? {}) as Partial<BriefingPrefs>, now);
      }
    } catch (e) {
      this.log.warn(`briefing scheduler tick failed: ${(e as Error).message}`);
    } finally {
      this.running = false;
    }
  }

  private async processUser(userId: string, prefs: Partial<BriefingPrefs>, now: Date) {
    if (!prefs.enabled) return;
    const local = localParts(now, prefs.tz ?? 'UTC');
    if (!local) return; // unparseable tz — PUT validates, but stay safe

    for (const kind of ['MORNING', 'EVENING', 'WEEKLY'] as SchedKind[]) {
      if (!isEnabled(prefs, kind)) continue;
      const timeStr =
        kind === 'MORNING' ? prefs.times?.morning
        : kind === 'EVENING' ? prefs.times?.evening
        : prefs.times?.weeklyHour;
      const [h, m] = (timeStr ?? '07:00').split(':').map((v) => Number(v) || 0);
      if (kind === 'WEEKLY' && local.weekday !== (prefs.weeklyDay ?? 1)) continue;
      if (local.hour < h || (local.hour === h && local.minute < m)) continue;

      // Dedupe bucket = local calendar date + window — same window can never
      // deliver twice, and next week/month buckets differ.
      const bucket = `${local.date}@${h}:${m}`;
      const last = prefs.lastSent?.[kind] as LastSent;
      const lastBucket =
        typeof last === 'string' ? last.split('|')[1] : last?.bucket;
      if (lastBucket === bucket) continue;

      const eventId = randomUUID();
      await this.prisma.outboxEvent.create({
        data: {
          id: eventId,
          aggregateType: 'BRIEFING',
          aggregateId: eventId,
          eventType: 'briefing.ready',
          payload: { userId, kind, briefingId: eventId },
        },
      });
      await this.prisma.$executeRaw`
        UPDATE user_preferences
        SET personalization = jsonb_set(
          personalization,
          ARRAY['briefing','lastSent',${kind}],
          ${JSON.stringify({ at: now.toISOString(), bucket })}::jsonb
        )
        WHERE user_id = ${userId}::uuid`;
    }
  }
}

function isEnabled(prefs: Partial<BriefingPrefs>, kind: SchedKind): boolean {
  const e = prefs.enabled;
  if (!e) return false;
  return kind === 'MORNING' ? !!e.morning : kind === 'EVENING' ? !!e.evening : !!e.weekly;
}

/** Local time parts in the user's tz via Intl — no tz columns needed. */
function localParts(now: Date, tz: string) {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: tz,
      year: 'numeric', month: '2-digit', day: '2-digit',
      hour: 'numeric', minute: 'numeric', weekday: 'short', hour12: false,
    }).formatToParts(now);
    const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '';
    const dayMap: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
    return {
      date: `${get('year')}-${get('month')}-${get('day')}`,
      hour: Number(get('hour')) % 24,
      minute: Number(get('minute')),
      weekday: dayMap[get('weekday')] ?? 0,
    };
  } catch {
    return null;
  }
}
