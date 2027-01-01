import { Injectable, Logger } from '@nestjs/common';

export interface TelemetryEventInput {
  type?: string;
  name?: string;
  ms?: number;
  ok?: boolean;
  platform?: string;
  ts?: number;
}

interface Agg {
  count: number;
  errors: number;
  sumMs: number;
  maxMs: number;
  /** Bounded reservoir for percentile estimation — no unbounded growth. */
  reservoir: number[];
}

const RESERVOIR_CAP = 512;
/** Absolute ceiling on distinct metric keys — guards against unbounded cardinality. */
const MAX_KEYS = 2000;
const NAME_MAX = 96;

/**
 * In-process telemetry aggregator.
 *
 * Clients (web + mobile) POST small event batches (api latency, startup marks,
 * errors). We keep only aggregates — a count/error counter plus a bounded
 * reservoir of durations per metric key — so memory stays flat regardless of
 * traffic. Multi-instance deployments see per-instance slices; that's fine for
 * percentile monitoring.
 */
@Injectable()
export class TelemetryService {
  private readonly logger = new Logger(TelemetryService.name);
  private readonly aggs = new Map<string, Agg>();
  private droppedKeys = 0;

  ingest(platform: string | undefined, events: TelemetryEventInput[]): { accepted: number } {
    let accepted = 0;
    for (const e of events ?? []) {
      const type = this.clean(e.type);
      const name = this.clean(e.name);
      if (!type || !name) continue;
      const ms = typeof e.ms === 'number' && Number.isFinite(e.ms)
        ? Math.min(Math.max(e.ms, 0), 600_000)
        : undefined;
      const ok = e.ok !== false;
      const key = `${platform ?? 'unknown'}|${type}|${name}`;
      let agg = this.aggs.get(key);
      if (!agg) {
        if (this.aggs.size >= MAX_KEYS) {
          if (++this.droppedKeys % 100 === 1) {
            this.logger.warn(`telemetry key cardinality capped at ${MAX_KEYS} — dropped ${this.droppedKeys}`);
          }
          continue;
        }
        agg = { count: 0, errors: 0, sumMs: 0, maxMs: 0, reservoir: [] };
        this.aggs.set(key, agg);
      }
      agg.count += 1;
      if (!ok) agg.errors += 1;
      if (ms !== undefined) {
        agg.sumMs += ms;
        if (ms > agg.maxMs) agg.maxMs = ms;
        if (agg.reservoir.length < RESERVOIR_CAP) {
          agg.reservoir.push(ms);
        } else {
          // Random replacement keeps the reservoir representative over time.
          const i = Math.floor(Math.random() * agg.count);
          if (i < RESERVOIR_CAP) agg.reservoir[i] = ms;
        }
      }
      accepted += 1;
    }
    return { accepted };
  }

  /** Staff-facing snapshot: per-metric count, error rate, p50/p95/max. */
  snapshot() {
    const rows = [...this.aggs.entries()].map(([key, a]) => {
      const [platform, type, name] = key.split('|');
      const sorted = [...a.reservoir].sort((x, y) => x - y);
      const pct = (p: number) =>
        sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))] : null;
      return {
        platform,
        type,
        name,
        count: a.count,
        errorRate: a.count ? +(a.errors / a.count).toFixed(3) : 0,
        p50: pct(50),
        p95: pct(95),
        max: a.maxMs || null,
      };
    });
    rows.sort((x, y) => y.count - x.count);
    return { generatedAt: new Date().toISOString(), keys: this.aggs.size, droppedKeys: this.droppedKeys, metrics: rows };
  }

  private clean(v: string | undefined): string | null {
    if (!v || typeof v !== 'string') return null;
    const s = v.slice(0, NAME_MAX).trim();
    return s.length ? s : null;
  }
}
