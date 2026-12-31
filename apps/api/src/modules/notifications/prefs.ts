import type { NotificationFrequency, NotificationKind } from '@prisma/client';

/** Shape of user_preferences.notifications — validated at PATCH time. */
export interface NotificationPrefs {
  /** Master mute — emergencyAlerts still get through unless disabled. */
  muted?: boolean;
  /** Per-kind off-switches — missing means ON. */
  kinds?: Partial<Record<NotificationKind, boolean>>;
  /** "22:00"–"07:00" style local-time window; wraps midnight. */
  quietHours?: { start: string; end: string };
  /** Emergency alerts (EMERGENCY kind) bypass quiet hours + mute unless false. */
  emergencyAlerts?: boolean;
}

const TIME_RE = /^([01]?\d|2[0-3]):[0-5]\d$/;

export function parsePrefs(json: unknown): NotificationPrefs {
  return (json && typeof json === 'object' ? json : {}) as NotificationPrefs;
}

export function validatePrefs(p: NotificationPrefs): string | null {
  if (p.quietHours) {
    const { start, end } = p.quietHours;
    if (!TIME_RE.test(start) || !TIME_RE.test(end)) {
      return 'quietHours must be "HH:MM" 24h values';
    }
    if (start === end) return 'quietHours start and end must differ';
  }
  if (p.kinds) {
    for (const [k, v] of Object.entries(p.kinds)) {
      if (typeof v !== 'boolean') return `kinds.${k} must be boolean`;
    }
  }
  return null;
}

/** Is `d` inside the quiet window? Handles midnight wrap (22:00→07:00). */
export function inQuietHours(quiet: NotificationPrefs['quietHours'], d = new Date()): boolean {
  if (!quiet) return false;
  const toMin = (t: string) => {
    const [h, m] = t.split(':').map(Number);
    return h * 60 + m;
  };
  const now = d.getHours() * 60 + d.getMinutes();
  const start = toMin(quiet.start);
  const end = toMin(quiet.end);
  return start < end ? (now >= start && now < end) : (now >= start || now < end);
}

/** Next instant the quiet window ends — the defer target. */
export function quietHoursEnd(quiet: NonNullable<NotificationPrefs['quietHours']>, d = new Date()): Date {
  const [h, m] = quiet.end.split(':').map(Number);
  const out = new Date(d);
  out.setHours(h, m, 0, 0);
  if (out <= d) out.setDate(out.getDate() + 1);
  return out;
}

/** Effective per-recipient frequency — MUTED suppresses entirely. */
export function allowsDelivery(
  prefs: NotificationPrefs,
  kind: NotificationKind,
  frequency: NotificationFrequency = 'INSTANT',
): { allowed: boolean; deferUntil?: Date } {
  if (frequency === 'MUTED') return { allowed: false };
  if (prefs.kinds?.[kind] === false) return { allowed: false };
  const emergency = kind === 'EMERGENCY';
  if (prefs.muted && !(emergency && prefs.emergencyAlerts !== false)) {
    return { allowed: false };
  }
  if (!emergency && inQuietHours(prefs.quietHours)) {
    return { allowed: true, deferUntil: quietHoursEnd(prefs.quietHours!) };
  }
  return { allowed: true };
}
