import { BadRequestException, ForbiddenException } from '@nestjs/common';
import type {
  ConfirmationType, GeoTargetType,
  MediaKind, NotificationFrequency, ReactionKind,
} from '@prisma/client';
import type { PrismaService } from '../../prisma/prisma.service';
import type { SearchService } from '../search/search.service';
import type { IntelService } from '../intel/intel.service';
import type { MapService } from '../map/map.service';
import type { InteractionsService } from '../interactions/interactions.service';
import type { SocialService } from '../social/social.service';
import type { IncidentsService } from '../incidents/incidents.service';
import type { CollectionsService } from '../collections/collections.service';
import type { EvidenceService } from '../evidence/evidence.service';
import type { VerificationService } from '../verification/verification.service';
import type { NotificationsService } from '../notifications/notifications.service';
import type { CategoriesService } from '../categories/categories.service';
import type { ConnectTasksService } from './tasks.service';
import type { ConnectionsService } from './connections.service';
import type { RoutinesService } from './routines.service';
import type { WebhooksService } from './webhooks.service';
import type { RoutesService } from '../routes/routes.service';
import type { MemoryService } from '../memory/memory.service';
import type { CollaborationsService } from './collaborations.service';
import type { AgentContext } from './credentials.service';
import type { ConfigService } from '@nestjs/config';
import type { AppConfig } from '../../config/configuration';

/* ------------------------------------------------------------------ */
/* Strict input validation                                             */
/* ------------------------------------------------------------------ */

type Rec = Record<string, unknown>;

const fail = (msg: string): never => {
  throw new BadRequestException(`input: ${msg}`);
};

const obj = (input: unknown): Rec => {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) {
    fail('must be an object');
  }
  return input as Rec;
};

const str = (o: Rec, k: string, opts: { max?: number } = {}): string => {
  const v = o[k];
  if (typeof v !== 'string' || v.trim().length === 0) fail(`${k} must be a non-empty string`);
  const s = (v as string).trim();
  if (s.length > (opts.max ?? 500)) fail(`${k} exceeds ${opts.max ?? 500} chars`);
  return s;
};

const optStr = (o: Rec, k: string, opts: { max?: number } = {}): string | undefined =>
  o[k] === undefined || o[k] === null ? undefined : str(o, k, opts);

const num = (o: Rec, k: string, opts: { min?: number; max?: number } = {}): number => {
  const v = o[k];
  if (typeof v !== 'number' || !Number.isFinite(v)) fail(`${k} must be a number`);
  const n = v as number;
  if (opts.min !== undefined && n < opts.min) fail(`${k} below ${opts.min}`);
  if (opts.max !== undefined && n > opts.max) fail(`${k} above ${opts.max}`);
  return n;
};

const optNum = (o: Rec, k: string, opts: { min?: number; max?: number } = {}): number | undefined =>
  o[k] === undefined || o[k] === null ? undefined : num(o, k, opts);

const optBool = (o: Rec, k: string): boolean | undefined =>
  o[k] === undefined || o[k] === null
    ? undefined
    : typeof o[k] === 'boolean'
      ? (o[k] as boolean)
      : fail(`${k} must be a boolean`);

const strArr = (o: Rec, k: string, opts: { maxItems?: number; maxLen?: number } = {}): string[] | undefined =>
  o[k] === undefined || o[k] === null
    ? undefined
    : Array.isArray(o[k])
      ? (o[k] as unknown[]).map((v, idx) => {
          if (typeof v !== 'string') fail(`${k}[${idx}] must be a non-empty string`);
          const s = (v as string).trim();
          if (s.length === 0) fail(`${k}[${idx}] must be a non-empty string`);
          if (s.length > (opts.maxLen ?? 500)) fail(`${k}[${idx}] exceeds ${opts.maxLen ?? 500} chars`);
          return s;
        }).slice(0, opts.maxItems ?? 20)
      : fail(`${k} must be an array of strings`);

const oneOf = <T extends string>(o: Rec, k: string, allowed: readonly T[]): T => {
  const v = str(o, k, { max: 60 });
  if (!(allowed as readonly string[]).includes(v)) {
    fail(`${k} must be one of ${allowed.join('|')}`);
  }
  return v as T;
};

const optOneOf = <T extends string>(o: Rec, k: string, allowed: readonly T[]): T | undefined =>
  o[k] === undefined || o[k] === null ? undefined : oneOf(o, k, allowed);

const optObj = (o: Rec, k: string): Rec | undefined =>
  o[k] === undefined || o[k] === null ? undefined : obj(o[k]);

const limit = (o: Rec): number | undefined => optNum(o, 'limit', { min: 1, max: 100 });
const cursor = (o: Rec): string | undefined => optStr(o, 'cursor', { max: 100 });

/** Integer-array input (≤7) — weekday lists and the like. */
const numArr = (o: Rec, k: string): number[] | undefined => {
  const v = o[k];
  if (v === undefined || v === null) return undefined;
  if (!Array.isArray(v) || v.length > 7
    || v.some((n) => typeof n !== 'number' || !Number.isInteger(n) || n < 0 || n > 6)) {
    throw new BadRequestException(`${k} must be an array of integers 0–6 (≤7)`);
  }
  return v;
};

/** Routine recurrence spec. */
const recurrenceInput = (o: Rec, required = true): Rec | undefined => {
  const v = o.recurrence;
  if (v === undefined || v === null) {
    if (required) throw new BadRequestException('recurrence is required');
    return undefined;
  }
  const e = obj(v);
  return {
    kind: oneOf(e, 'kind', ['once', 'interval', 'daily', 'weekly'] as const),
    everyMinutes: optNum(e, 'everyMinutes', { min: 15, max: 1440 }),
    hour: optNum(e, 'hour', { min: 0, max: 23 }),
    minute: optNum(e, 'minute', { min: 0, max: 59 }),
    weekdays: numArr(e, 'weekdays'),
    weekday: optNum(e, 'weekday', { min: 0, max: 6 }),
    tz: optStr(e, 'tz', { max: 60 }),
  };
};

/** Routine notification preference. */
const notifyInput = (o: Rec): Rec | undefined => {
  const v = o.notify;
  if (v === undefined || v === null) return undefined;
  const e = obj(v);
  return {
    frequency: optOneOf(e, 'frequency', ['INSTANT', 'DIGEST', 'MUTED'] as const),
    minDisruption: optOneOf(e, 'minDisruption', ['MINOR', 'SIGNIFICANT', 'SEVERE'] as const),
    cooldownMinutes: optNum(e, 'cooldownMinutes', { min: 0, max: 1440 }),
  };
};

/** Routine payload — freeform per kind; the service validates semantics. */
const payloadInput = (o: Rec): Rec => obj(o.payload ?? {});

/** Webhook geo/topic subscription filter — strict shape, service checks semantics. */
const webhookFiltersInput = (o: Rec): Rec | undefined => {
  const v = o.filters;
  if (v === undefined || v === null) return undefined;
  const e = obj(v);
  return {
    countryIds: strArr(e, 'countryIds', { maxItems: 50, maxLen: 40 }),
    adminAreaIds: strArr(e, 'adminAreaIds', { maxItems: 50, maxLen: 40 }),
    localityIds: strArr(e, 'localityIds', { maxItems: 50, maxLen: 40 }),
    landmarkIds: strArr(e, 'landmarkIds', { maxItems: 50, maxLen: 40 }),
    categoryKeys: strArr(e, 'categoryKeys', { maxItems: 50, maxLen: 60 }),
    q: optStr(e, 'q', { max: 100 }),
  };
};

/** Route-analysis endpoint — raw point, named place, or saved follow. */
const optEndpoint = (o: Rec, k: string): Rec | undefined => {
  const v = o[k];
  if (v === undefined || v === null) return undefined;
  const e = obj(v);
  const kind = oneOf(e, 'kind', ['point', 'locality', 'adminArea', 'landmark', 'geoFollow'] as const);
  switch (kind) {
    case 'point':
      return {
        kind, lat: num(e, 'lat', { min: -90, max: 90 }),
        lng: num(e, 'lng', { min: -180, max: 180 }),
        label: optStr(e, 'label', { max: 200 }),
      };
    case 'locality': return { kind, localityId: str(e, 'localityId') };
    case 'adminArea': return { kind, adminAreaId: str(e, 'adminAreaId') };
    case 'landmark': return { kind, landmarkId: str(e, 'landmarkId') };
    case 'geoFollow': return { kind, geoFollowId: str(e, 'geoFollowId') };
  }
};

/** Whitelist — drop every key not in `allowed` (strict shape). */
const pick = (o: Rec, allowed: readonly string[]): Rec => {
  const out: Rec = {};
  for (const k of allowed) if (o[k] !== undefined) out[k] = o[k];
  return out;
};

const GEO_TYPES = ['COUNTRY', 'ADMIN_AREA', 'LOCALITY', 'LANDMARK'] as const;
const REACTIONS = ['UPVOTE', 'SUPPORT', 'INSIGHTFUL', 'URGENT'] as const;
const CONFIRMATIONS = [
  'FIRSTHAND_EYEWITNESS', 'INDEPENDENT_OBSERVER', 'SUPPORTING_EVIDENCE',
  'SECONDHAND_INFORMATION', 'CONFLICTING_ACCOUNT',
] as const;
const MEDIA = ['IMAGE', 'VIDEO', 'AUDIO', 'DOCUMENT'] as const;
const VERIF = ['UNVERIFIED', 'CORROBORATED', 'VERIFIED', 'DISPUTED', 'FALSE_OR_RETRACTED'] as const;
const INCIDENT = ['DEVELOPING', 'ESCALATING', 'STABILIZING', 'RESOLVED', 'MONITORING'] as const;
const REPORT_TYPES = [
  'OBSERVATION', 'INCIDENT', 'ANNOUNCEMENT', 'INTELLIGENCE', 'REQUEST', 'CLIP',
] as const;
const FREQUENCIES = ['INSTANT', 'DIGEST', 'MUTED'] as const;
const AROUND_MODES = ['AROUND', 'NEIGHBOURHOOD', 'CITY', 'REGION', 'CUSTOM'] as const;
const TASK_TYPES = [
  'monitor.area', 'monitor.topic', 'draft.report', 'summarize.feed',
  'watch.incident', 'digest.daily', 'custom',
] as const;
const COLLECTION_KINDS = ['SAVED', 'CUSTOM', 'WATCH'] as const;
const ASSESSMENT_STANCES = ['SUPPORTS', 'CONTRADICTS', 'INCONCLUSIVE', 'NEEDS_INFO'] as const;
const SOURCE_RELS = ['SUPPORTS', 'CONTRADICTS', 'CONTEXT'] as const;

const geoInput = (o: Rec) => pick({
  countryId: optStr(o, 'countryId'),
  adminAreaId: optStr(o, 'adminAreaId'),
  localityId: optStr(o, 'localityId'),
  categoryId: optStr(o, 'categoryId'),
  subcategoryId: optStr(o, 'subcategoryId'),
}, ['countryId', 'adminAreaId', 'localityId', 'categoryId', 'subcategoryId']);

const searchInput = (o: Rec) => ({
  q: optStr(o, 'q'),
  ...geoInput(o),
  from: optStr(o, 'from', { max: 40 }),
  to: optStr(o, 'to', { max: 40 }),
  verification: optOneOf(o, 'verification', VERIF),
  incidentStatus: optOneOf(o, 'incidentStatus', INCIDENT),
  cursor: cursor(o),
  limit: limit(o),
});

const draftInput = (o: Rec) => {
  const dto = pick({
    reportType: optOneOf(o, 'reportType', REPORT_TYPES),
    categoryId: optStr(o, 'categoryId'),
    subcategoryId: optStr(o, 'subcategoryId'),
    title: optStr(o, 'title', { max: 200 }),
    description: optStr(o, 'description', { max: 2000 }),
    countryId: optStr(o, 'countryId'),
    adminAreaId: optStr(o, 'adminAreaId'),
    localityId: optStr(o, 'localityId'),
    landmarkId: optStr(o, 'landmarkId'),
    lng: optNum(o, 'lng', { min: -180, max: 180 }),
    lat: optNum(o, 'lat', { min: -90, max: 90 }),
    restrictedLng: optNum(o, 'restrictedLng', { min: -180, max: 180 }),
    restrictedLat: optNum(o, 'restrictedLat', { min: -90, max: 90 }),
    eventAt: optStr(o, 'eventAt', { max: 40 }),
    anonymousDisplay: optBool(o, 'anonymousDisplay'),
    language: optStr(o, 'language', { max: 5 }),
    addressText: optStr(o, 'addressText', { max: 300 }),
  }, [
    'reportType', 'categoryId', 'subcategoryId', 'title', 'description',
    'countryId', 'adminAreaId', 'localityId', 'landmarkId',
    'lng', 'lat', 'restrictedLng', 'restrictedLat',
    'eventAt', 'anonymousDisplay', 'language', 'addressText',
  ]);
  return dto;
};

const evidenceInput = (o: Rec) => ({
  kind: oneOf(o, 'kind', MEDIA) as MediaKind,
  url: str(o, 'url', { max: 2000 }),
  note: optStr(o, 'note', { max: 1000 }),
  storageKey: optStr(o, 'storageKey', { max: 500 }),
  mimeType: optStr(o, 'mimeType', { max: 120 }),
  byteSize: optNum(o, 'byteSize', { min: 1 }),
  sha256: optStr(o, 'sha256', { max: 128 }),
  allowPublicView: optBool(o, 'allowPublicView'),
});

/* ------------------------------------------------------------------ */
/* The registry                                                        */
/* ------------------------------------------------------------------ */

export type ActionCategory =
  'INTELLIGENCE' | 'COMMUNITY' | 'REPORTING' | 'VERIFICATION' | 'PERSONAL' | 'DEVELOPER';

/** Services the executor injects into every handler — domain modules only. */
export interface ActionDeps {
  prisma: PrismaService;
  search: SearchService;
  intel: IntelService;
  map: MapService;
  interactions: InteractionsService;
  social: SocialService;
  incidents: IncidentsService;
  collections: CollectionsService;
  evidence: EvidenceService;
  verification: VerificationService;
  notifications: NotificationsService;
  categories: CategoriesService;
  tasks: ConnectTasksService;
  routes: RoutesService;
  routines: RoutinesService;
  memory: MemoryService;
  collaborations: CollaborationsService;
  webhooks: WebhooksService;
  /** Secondary-scope checks — e.g. locations:precise inside routes.analyze. */
  connections: ConnectionsService;
  config: ConfigService<AppConfig, true>;
}

/** Execution context handed to handlers — provenance facts, not input. */
export interface ActionMeta {
  approved: boolean;
  approvalId?: string;
  /** Set when a scheduler (routine/task worker) triggered the action —
   *  stamps AGENT_SCHEDULED provenance rather than AGENT_SUBMITTED. */
  scheduled?: boolean;
}

export interface ActionResult {
  /** Affected resource id (must be a UUID to land in the ledger column). */
  resourceId?: string;
  /** Structured result payload returned to the agent. */
  data?: unknown;
}

export interface ConnectActionDef {
  id: string;
  category: ActionCategory;
  description: string;
  /** Canonical CONNECT-04 scope this action requires — enforced per call. */
  scope: string;
  /**
   * Alternate scopes that also satisfy the requirement (any-of). Used
   * where two delegation roles legitimately need the same action — e.g.
   * a collaboration coordinator reading/messaging its own swarm.
   */
  altScopes?: string[];
  /** Ledger resourceType label for executions of this action. */
  resourceType?: string;
  /** Strict shape → normalized input (unknown keys are dropped). */
  validate(input: unknown): Rec;
  /**
   * Runs against existing domain services — never bespoke business logic.
   * `meta` carries execution context the handler may need (e.g. whether a
   * human-approved approval authorized this run — used to stamp report
   * provenance server-side).
   */
  run(deps: ActionDeps, ctx: AgentContext, input: Rec, meta?: ActionMeta): Promise<ActionResult>;
}

const act = (d: ConnectActionDef) => d;

/** The bounded action catalog — the ONLY surface agents can execute. */
export const CONNECT_ACTIONS: Readonly<Record<string, ConnectActionDef>> = {
  /* ------------------------------ A. INTELLIGENCE ------------------------------ */
  'intel.search_reports': act({
    id: 'intel.search_reports', category: 'INTELLIGENCE',
    description: 'Full-text + filtered search over published intelligence reports.',
    scope: 'intel:search', resourceType: 'intel_report',
    validate: (i) => searchInput(obj(i)),
    run: async (d, ctx, i) => ({ data: await d.search.run(i as never, ctx.user) }),
  }),
  'intel.get_report': act({
    id: 'intel.get_report', category: 'INTELLIGENCE',
    description: 'Retrieve a single report by id or public reference.',
    scope: 'reports:read', resourceType: 'intel_report',
    validate: (i) => ({ reportId: str(obj(i), 'reportId') }),
    run: async (d, ctx, i) => {
      const r = await d.intel.findOne(i.reportId as string, ctx.user);
      return { resourceId: (r as { id?: string }).id, data: r };
    },
  }),
  'intel.list_categories': act({
    id: 'intel.list_categories', category: 'INTELLIGENCE',
    description: 'The active report taxonomy — categories with their subcategories. Use to classify an incident before preparing a draft.',
    scope: 'intel:read', resourceType: 'intel_category',
    validate: () => ({}),
    run: async (d) => ({ data: await d.categories.listActive() }),
  }),
  'intel.list_reports': act({
    id: 'intel.list_reports', category: 'INTELLIGENCE',
    description: 'Page the published intelligence feed (cursor pagination).',
    scope: 'intel:read', resourceType: 'intel_report',
    validate: (i) => ({ cursor: cursor(obj(i)), limit: limit(obj(i)) }),
    run: async (d, ctx, i) => ({ data: await d.intel.list(i as never, ctx.user) }),
  }),
  'intel.search_incidents': act({
    id: 'intel.search_incidents', category: 'INTELLIGENCE',
    description: 'List incidents (cursor pagination).',
    scope: 'intel:search', resourceType: 'incident',
    validate: (i) => ({ cursor: cursor(obj(i)), limit: limit(obj(i)) }),
    run: async (d, _ctx, i) => ({ data: await d.incidents.list(i as never) }),
  }),
  'intel.get_incident': act({
    id: 'intel.get_incident', category: 'INTELLIGENCE',
    description: 'Retrieve a single incident.',
    scope: 'reports:read', resourceType: 'incident',
    validate: (i) => ({ incidentId: str(obj(i), 'incidentId') }),
    run: async (d, _ctx, i) => {
      const r = await d.incidents.findOne(i.incidentId as string);
      return { resourceId: (r as { id?: string }).id, data: r };
    },
  }),
  'intel.incident_room': act({
    id: 'intel.incident_room', category: 'INTELLIGENCE',
    description: 'Retrieve the incident room — live updates and corroboration state.',
    scope: 'reports:read', resourceType: 'incident',
    validate: (i) => ({ incidentId: str(obj(i), 'incidentId') }),
    run: async (d, ctx, i) => {
      const r = await d.incidents.room(i.incidentId as string, ctx.user);
      return { resourceId: (r as { incident?: { id?: string } }).incident?.id, data: r };
    },
  }),
  'intel.geo_search': act({
    id: 'intel.geo_search', category: 'INTELLIGENCE',
    description: 'Search reports within a geographic bounding box.',
    scope: 'locations:read', resourceType: 'intel_report',
    validate: (i) => {
      const o = obj(i);
      return {
        minLng: String(num(o, 'minLng', { min: -180, max: 180 })),
        minLat: String(num(o, 'minLat', { min: -90, max: 90 })),
        maxLng: String(num(o, 'maxLng', { min: -180, max: 180 })),
        maxLat: String(num(o, 'maxLat', { min: -90, max: 90 })),
        zoom: optNum(o, 'zoom', { min: 1, max: 20 }),
        categoryId: optStr(o, 'categoryId'),
        since: optStr(o, 'since', { max: 40 }),
        verification: optStr(o, 'verification', { max: 30 }),
        incidentStatus: optStr(o, 'incidentStatus', { max: 30 }),
        limit: optNum(o, 'limit', { min: 1, max: 50 }),
      };
    },
    run: async (d, ctx, i) => ({ data: await d.map.markers(i as never, ctx.user) }),
  }),
  'intel.nearby': act({
    id: 'intel.nearby', category: 'INTELLIGENCE',
    description: 'Reports around a point or named place (discovery ring).',
    scope: 'locations:read', resourceType: 'intel_report',
    validate: (i) => {
      const o = obj(i);
      const mode = optOneOf(o, 'mode', AROUND_MODES);
      if (!o.lat && !o.lng && !o.localityId && !o.adminAreaId) {
        fail('one of lat/lng, localityId or adminAreaId is required');
      }
      return {
        lat: optNum(o, 'lat', { min: -90, max: 90 }),
        lng: optNum(o, 'lng', { min: -180, max: 180 }),
        localityId: optStr(o, 'localityId'),
        adminAreaId: optStr(o, 'adminAreaId'),
        mode,
        radius: optNum(o, 'radius', { min: 2, max: 500 }),
        categoryId: optStr(o, 'categoryId'),
      };
    },
    run: async (d, ctx, i) => ({ data: await d.map.around(i as never, ctx.user) }),
  }),
  'intel.research_topic': act({
    id: 'intel.research_topic', category: 'INTELLIGENCE',
    description: 'Deep-dive a topic — keyword search with temporal and verification filters.',
    scope: 'intel:research', resourceType: 'intel_report',
    validate: (i) => ({ ...searchInput(obj(i)), q: str(obj(i), 'q', { max: 300 }) }),
    run: async (d, ctx, i) => ({ data: await d.search.run(i as never, ctx.user) }),
  }),
  'intel.verification_info': act({
    id: 'intel.verification_info', category: 'INTELLIGENCE',
    description: 'Verification state of a report — tally, status and explanation.',
    scope: 'reports:read', resourceType: 'intel_report',
    validate: (i) => ({ reportId: str(obj(i), 'reportId') }),
    run: async (d, _ctx, i) => ({ data: await d.verification.explain(i.reportId as string) }),
  }),
  'intel.related_reports': act({
    id: 'intel.related_reports', category: 'INTELLIGENCE',
    description: 'Reports related to a given report — same category and geography.',
    scope: 'intel:research', resourceType: 'intel_report',
    validate: (i) => ({ reportId: str(obj(i), 'reportId'), limit: limit(obj(i)) }),
    run: async (d, ctx, i) => {
      const src = await d.intel.findOne(i.reportId as string, ctx.user) as {
        id: string; categoryId?: string | null; countryId?: string | null;
      };
      const page = await d.search.run({
        categoryId: src.categoryId ?? undefined,
        countryId: src.countryId ?? undefined,
        limit: ((i.limit as number) ?? 20) + 1,
      } as never, ctx.user);
      const items = ((page as { items?: Array<{ id: string }> }).items ?? [])
        .filter((r) => r.id !== src.id).slice(0, (i.limit as number) ?? 20);
      return { resourceId: src.id, data: { sourceReportId: src.id, items } };
    },
  }),

  /* ------------------------------ B. COMMUNITY ------------------------------ */
  'community.like': act({
    id: 'community.like', category: 'COMMUNITY',
    description: 'React to a report (default UPVOTE — also SUPPORT/INSIGHTFUL/URGENT).',
    scope: 'reactions:create', resourceType: 'intel_report',
    validate: (i) => ({
      reportId: str(obj(i), 'reportId'),
      kind: optOneOf(obj(i), 'kind', REACTIONS) ?? 'UPVOTE',
    }),
    run: async (d, ctx, i, meta) => ({
      data: await d.interactions.react(
        'REPORT', i.reportId as string, i.kind as ReactionKind, ctx.user,
        { agentId: ctx.agent.id, approved: meta?.approved, scheduled: meta?.scheduled }),
    }),
  }),
  'community.unlike': act({
    id: 'community.unlike', category: 'COMMUNITY',
    description: 'Remove a reaction from a report.',
    scope: 'reactions:create', resourceType: 'intel_report',
    validate: (i) => ({
      reportId: str(obj(i), 'reportId'),
      kind: optOneOf(obj(i), 'kind', REACTIONS) ?? 'UPVOTE',
    }),
    run: async (d, ctx, i) => ({
      data: await d.interactions.unreact(
        'REPORT', i.reportId as string, i.kind as ReactionKind, ctx.user),
    }),
  }),
  'community.bookmark': act({
    id: 'community.bookmark', category: 'COMMUNITY',
    description: 'Bookmark a report for the user.',
    scope: 'bookmarks:create', resourceType: 'intel_report',
    validate: (i) => ({ reportId: str(obj(i), 'reportId') }),
    run: async (d, ctx, i, meta) => ({
      data: await d.interactions.bookmark(i.reportId as string, ctx.user,
        { agentId: ctx.agent.id, approved: meta?.approved, scheduled: meta?.scheduled }),
    }),
  }),
  'community.unbookmark': act({
    id: 'community.unbookmark', category: 'COMMUNITY',
    description: 'Remove a report bookmark.',
    scope: 'bookmarks:create', resourceType: 'intel_report',
    validate: (i) => ({ reportId: str(obj(i), 'reportId') }),
    run: async (d, ctx, i) => ({ data: await d.interactions.unbookmark(i.reportId as string, ctx.user) }),
  }),
  'community.follow_location': act({
    id: 'community.follow_location', category: 'COMMUNITY',
    description: 'Follow a geography (country, admin area, locality or landmark) for the user.',
    scope: 'locations:follow', resourceType: 'geo_follow',
    validate: (i) => ({
      targetType: oneOf(obj(i), 'targetType', GEO_TYPES) as GeoTargetType,
      targetId: str(obj(i), 'targetId'),
    }),
    run: async (d, ctx, i) => ({
      data: await d.social.followGeo(ctx.user.id, i.targetType as GeoTargetType, i.targetId as string),
    }),
  }),
  'community.unfollow_location': act({
    id: 'community.unfollow_location', category: 'COMMUNITY',
    description: 'Unfollow a geography.',
    scope: 'locations:follow', resourceType: 'geo_follow',
    validate: (i) => ({
      targetType: oneOf(obj(i), 'targetType', GEO_TYPES) as GeoTargetType,
      targetId: str(obj(i), 'targetId'),
    }),
    run: async (d, ctx, i) => ({
      data: await d.social.unfollowGeo(ctx.user.id, i.targetType as GeoTargetType, i.targetId as string),
    }),
  }),
  'community.follow_topic': act({
    id: 'community.follow_topic', category: 'COMMUNITY',
    description: 'Follow a report category/subcategory for the user.',
    scope: 'topics:follow', resourceType: 'category_follow',
    validate: (i) => ({
      categoryId: str(obj(i), 'categoryId'),
      subcategoryId: optStr(obj(i), 'subcategoryId'),
      frequency: optOneOf(obj(i), 'frequency', FREQUENCIES) as NotificationFrequency | undefined,
    }),
    run: async (d, ctx, i) => ({
      data: await d.social.followTopic(ctx.user.id, i.categoryId as string, {
        subcategoryId: i.subcategoryId as string | undefined,
        frequency: i.frequency as NotificationFrequency | undefined,
      }),
    }),
  }),
  'community.unfollow_topic': act({
    id: 'community.unfollow_topic', category: 'COMMUNITY',
    description: 'Unfollow a report category.',
    scope: 'topics:follow', resourceType: 'category_follow',
    validate: (i) => ({
      categoryId: str(obj(i), 'categoryId'),
      subcategoryId: optStr(obj(i), 'subcategoryId'),
    }),
    run: async (d, ctx, i) => ({
      data: await d.social.unfollowTopic(
        ctx.user.id, i.categoryId as string, i.subcategoryId as string | undefined),
    }),
  }),
  'community.follow_account': act({
    id: 'community.follow_account', category: 'COMMUNITY',
    description: 'Follow another account for the user.',
    scope: 'accounts:follow', resourceType: 'user_follow',
    validate: (i) => ({ userId: str(obj(i), 'userId') }),
    run: async (d, ctx, i) => ({ data: await d.social.follow(ctx.user.id, i.userId as string) }),
  }),
  'community.unfollow_account': act({
    id: 'community.unfollow_account', category: 'COMMUNITY',
    description: 'Unfollow an account.',
    scope: 'accounts:follow', resourceType: 'user_follow',
    validate: (i) => ({ userId: str(obj(i), 'userId') }),
    run: async (d, ctx, i) => ({ data: await d.social.unfollow(ctx.user.id, i.userId as string) }),
  }),
  'community.comment': act({
    id: 'community.comment', category: 'COMMUNITY',
    description: 'Post a comment on a report. Approval-gated by scope floor.',
    scope: 'comments:create', resourceType: 'comment',
    validate: (i) => ({
      reportId: str(obj(i), 'reportId'),
      body: str(obj(i), 'body', { max: 4000 }),
    }),
    run: async (d, ctx, i, meta) => {
      const r = await d.interactions.addComment(
        i.reportId as string, ctx.user, { body: i.body as string },
        { agentId: ctx.agent.id, approved: meta?.approved, scheduled: meta?.scheduled });
      return { resourceId: (r as { comment?: { id?: string } }).comment?.id ?? (r as { id?: string }).id, data: r };
    },
  }),
  'community.reply': act({
    id: 'community.reply', category: 'COMMUNITY',
    description: 'Reply to an existing comment on a report. Approval-gated.',
    scope: 'comments:create', resourceType: 'comment',
    validate: (i) => ({
      reportId: str(obj(i), 'reportId'),
      parentId: str(obj(i), 'parentId'),
      body: str(obj(i), 'body', { max: 4000 }),
    }),
    run: async (d, ctx, i, meta) => {
      const r = await d.interactions.addComment(i.reportId as string, ctx.user, {
        body: i.body as string, parentId: i.parentId as string,
      }, { agentId: ctx.agent.id, approved: meta?.approved, scheduled: meta?.scheduled });
      return { resourceId: (r as { comment?: { id?: string } }).comment?.id ?? (r as { id?: string }).id, data: r };
    },
  }),

  /* ------------------------------ C. REPORTING ------------------------------ */
  'reporting.create_draft': act({
    id: 'reporting.create_draft', category: 'REPORTING',
    description: 'Create a report draft (not published).',
    scope: 'reports:create', resourceType: 'intel_report',
    validate: (i) => draftInput(obj(i)),
    run: async (d, ctx, i) => {
      // Provenance stamped server-side — agents can never assert HUMAN.
      const r = await d.intel.createDraft(ctx.user, i as never, {
        via: 'AI_ASSISTED', agentId: ctx.agent.id,
      });
      return { resourceId: (r as { id?: string }).id, data: r };
    },
  }),
  'reporting.update_draft': act({
    id: 'reporting.update_draft', category: 'REPORTING',
    description: 'Update an existing report draft.',
    scope: 'reports:update', resourceType: 'intel_report',
    validate: (i) => ({ draftId: str(obj(i), 'draftId'), ...draftInput(obj(i)) }),
    run: async (d, ctx, i) => {
      const { draftId, ...dto } = i;
      const r = await d.intel.updateDraft(draftId as string, ctx.user, dto as never);
      return { resourceId: (r as { id?: string }).id, data: r };
    },
  }),
  'reporting.list_drafts': act({
    id: 'reporting.list_drafts', category: 'REPORTING',
    description: 'List the user\'s unpublished drafts.',
    scope: 'reports:read', resourceType: 'intel_report',
    validate: () => ({}),
    run: async (d, ctx) => ({ data: await d.intel.listDrafts(ctx.user) }),
  }),
  'reporting.check_duplicates': act({
    id: 'reporting.check_duplicates', category: 'REPORTING',
    description: 'Pre-flight duplicate check — search before submitting a report.',
    scope: 'intel:search', resourceType: 'intel_report',
    validate: (i) => ({ ...searchInput(obj(i)), q: str(obj(i), 'q', { max: 300 }) }),
    run: async (d, ctx, i) => ({ data: await d.search.run(i as never, ctx.user) }),
  }),
  'reporting.sign_evidence_upload': act({
    id: 'reporting.sign_evidence_upload', category: 'REPORTING',
    description: 'Get a presigned upload URL for an evidence file on a report.',
    scope: 'reports:evidence', resourceType: 'intel_evidence',
    validate: (i) => ({
      reportId: str(obj(i), 'reportId'),
      kind: oneOf(obj(i), 'kind', MEDIA) as MediaKind,
      contentType: str(obj(i), 'contentType', { max: 120 }),
      byteSize: num(obj(i), 'byteSize', { min: 1 }),
      sha256: optStr(obj(i), 'sha256', { max: 128 }),
    }),
    run: async (d, ctx, i) => ({
      data: await d.evidence.signUpload(ctx.user.id, i.reportId as string, {
        kind: i.kind as MediaKind, contentType: i.contentType as string,
        byteSize: i.byteSize as number, sha256: i.sha256 as string | undefined,
      }),
    }),
  }),
  'reporting.attach_evidence': act({
    id: 'reporting.attach_evidence', category: 'REPORTING',
    description: 'Attach evidence (uploaded file or external link) to a report. Approval-gated.',
    scope: 'reports:evidence', resourceType: 'intel_evidence',
    validate: (i) => ({ reportId: str(obj(i), 'reportId'), ...evidenceInput(obj(i)) }),
    run: async (d, ctx, i) => {
      const { reportId, ...dto } = i;
      const r = await d.evidence.submit(ctx.user.id, reportId as string, dto as never);
      return { resourceId: (r as { evidence?: { id?: string } }).evidence?.id, data: r };
    },
  }),
  'reporting.submit': act({
    id: 'reporting.submit', category: 'REPORTING',
    description: 'Publish a draft as a live report. Always approval-gated.',
    scope: 'reports:create', resourceType: 'intel_report',
    validate: (i) => ({ draftId: str(obj(i), 'draftId') }),
    run: async (d, ctx, i, meta) => {
      const r = await d.intel.publish(i.draftId as string, ctx.user, {
        agentId: ctx.agent.id, approved: meta?.approved ?? false, scheduled: meta?.scheduled,
      }) as {
        id: string; publicRef: string; lifecycle: string;
        verificationStatus: string; visibility?: string;
      };
      const base = d.config.get('web', { infer: true }).baseUrl;
      return {
        resourceId: r.id,
        data: {
          reportId: r.id,
          publicRef: r.publicRef,
          status: r.lifecycle,
          publicationStatus: 'PUBLISHED',
          verificationStatus: r.verificationStatus,
          url: `${base}/reports/${r.publicRef}`,
          provenance: meta?.scheduled
            ? 'AGENT_SCHEDULED'
            : meta?.approved ? 'AI_PREPARED_HUMAN_APPROVED' : 'AGENT_SUBMITTED',
          report: r,
        },
      };
    },
  }),
  'reporting.update_report': act({
    id: 'reporting.update_report', category: 'REPORTING',
    description: 'Post a correction/update to an existing report. Always approval-gated.',
    scope: 'reports:update', resourceType: 'intel_report',
    validate: (i) => ({
      reportId: str(obj(i), 'reportId'),
      reason: optStr(obj(i), 'reason', { max: 500 }),
    }),
    run: async (d, ctx, i, meta) => {
      const r = await d.intel.correct(i.reportId as string, ctx.user, i.reason as string | undefined,
        { agentId: ctx.agent.id, approved: meta?.approved, scheduled: meta?.scheduled });
      return { resourceId: (r as { id?: string }).id, data: r };
    },
  }),
  'reporting.submission_status': act({
    id: 'reporting.submission_status', category: 'REPORTING',
    description: 'Retrieve the current state of a report or draft submission.',
    scope: 'reports:read', resourceType: 'intel_report',
    validate: (i) => ({ reportId: str(obj(i), 'reportId') }),
    run: async (d, ctx, i) => {
      const r = await d.intel.findOne(i.reportId as string, ctx.user);
      return { resourceId: (r as { id?: string }).id, data: r };
    },
  }),
  'reporting.add_observation': act({
    id: 'reporting.add_observation', category: 'REPORTING',
    description: 'File an observation on a report (confirmation taxonomy). Approval-gated.',
    scope: 'reports:corroborate', resourceType: 'intel_confirmation',
    validate: (i) => ({
      reportId: str(obj(i), 'reportId'),
      type: optOneOf(obj(i), 'type', CONFIRMATIONS) ?? 'SECONDHAND_INFORMATION',
      note: optStr(obj(i), 'note', { max: 1000 }),
    }),
    run: async (d, ctx, i) => ({
      data: await d.verification.confirm(ctx.user.id, i.reportId as string, {
        type: i.type as ConfirmationType, note: i.note as string | undefined,
      }, { agentId: ctx.agent.id, connectionId: ctx.connection.id }),
    }),
  }),

  /* ------------------------------ D. VERIFICATION ------------------------------ */
  'verification.corroboration_queue': act({
    id: 'verification.corroboration_queue', category: 'VERIFICATION',
    description: 'Published reports still unverified — the corroboration queue.',
    scope: 'reports:corroborate', resourceType: 'intel_report',
    validate: (i) => ({
      ...geoInput(obj(i)),
      verification: 'UNVERIFIED' as const,
      cursor: cursor(obj(i)),
      limit: limit(obj(i)),
    }),
    run: async (d, ctx, i) => ({ data: await d.search.run(i as never, ctx.user) }),
  }),
  'verification.list_evidence': act({
    id: 'verification.list_evidence', category: 'VERIFICATION',
    description: 'List evidence attached to a report — analysis input.',
    scope: 'intel:research', resourceType: 'intel_evidence',
    validate: (i) => ({ reportId: str(obj(i), 'reportId') }),
    run: async (d, _ctx, i) => ({ data: await d.evidence.listForReport(i.reportId as string) }),
  }),
  'verification.attach_source': act({
    id: 'verification.attach_source', category: 'VERIFICATION',
    description: 'Attach an independent source to a report. Approval-gated.',
    scope: 'reports:evidence', resourceType: 'intel_evidence',
    validate: (i) => ({ reportId: str(obj(i), 'reportId'), ...evidenceInput(obj(i)) }),
    run: async (d, ctx, i) => {
      const { reportId, ...dto } = i;
      const r = await d.evidence.submit(ctx.user.id, reportId as string, dto as never);
      return { resourceId: (r as { evidence?: { id?: string } }).evidence?.id, data: r };
    },
  }),
  'verification.submit_observation': act({
    id: 'verification.submit_observation', category: 'VERIFICATION',
    description: 'Submit a user-authorized observation (eyewitness/corroboration). Approval-gated.',
    scope: 'reports:corroborate', resourceType: 'intel_confirmation',
    validate: (i) => ({
      reportId: str(obj(i), 'reportId'),
      type: optOneOf(obj(i), 'type', CONFIRMATIONS) ?? 'INDEPENDENT_OBSERVER',
      note: optStr(obj(i), 'note', { max: 1000 }),
    }),
    run: async (d, ctx, i) => ({
      data: await d.verification.confirm(ctx.user.id, i.reportId as string, {
        type: i.type as ConfirmationType, note: i.note as string | undefined,
      }, { agentId: ctx.agent.id, connectionId: ctx.connection.id }),
    }),
  }),
  'verification.confirm_eyewitness': act({
    id: 'verification.confirm_eyewitness', category: 'VERIFICATION',
    description:
      'Confirm a report as firsthand eyewitness — the USER\'s own statement is ' +
      'required (the agent must quote their testimony, never compose it). Approval-gated.',
    scope: 'reports:confirm-eyewitness', resourceType: 'intel_confirmation',
    validate: (i) => {
      const statement = str(obj(i), 'statement', { max: 1000 });
      if (statement.length < 40) {
        fail('statement must be ≥40 chars — the user\'s own eyewitness testimony');
      }
      return {
        reportId: str(obj(i), 'reportId'),
        statement,
      };
    },
    run: async (d, ctx, i) => ({
      data: await d.verification.confirm(ctx.user.id, i.reportId as string, {
        type: 'FIRSTHAND_EYEWITNESS', note: i.statement as string,
      }, { agentId: ctx.agent.id, connectionId: ctx.connection.id }),
    }),
  }),
  /* ---- CONNECT-08 — the corroboration stack. None of these can move
          official verification status; they write labelled records and
          route contradictions to human review. ---- */
  'verification.assess': act({
    id: 'verification.assess', category: 'VERIFICATION',
    description:
      'File a labelled AI-assisted assessment of a report — analysis, ' +
      'contradictions, missing info, related reports. Never changes ' +
      'verification status; CONTRADICTS queues a human AI_FLAG review.',
    scope: 'verification:assess', resourceType: 'agent_assessment',
    validate: (i) => ({
      reportId: str(obj(i), 'reportId'),
      summary: str(obj(i), 'summary', { max: 4000 }),
      stance: optOneOf(obj(i), 'stance', ASSESSMENT_STANCES),
      findings: {
        contradictions: strArr(obj(i), 'contradictions', { maxItems: 10 }),
        missingInfo: strArr(obj(i), 'missingInfo', { maxItems: 10 }),
        relatedReportIds: strArr(obj(i), 'relatedReportIds', { maxItems: 10, maxLen: 40 }),
        sourceHints: strArr(obj(i), 'sourceHints', { maxItems: 10 }),
      },
    }),
    run: async (d, ctx, i) => {
      const r = await d.verification.assess(ctx.user.id, i.reportId as string, {
        summary: i.summary as string,
        stance: i.stance as 'SUPPORTS' | 'CONTRADICTS' | 'INCONCLUSIVE' | 'NEEDS_INFO' | undefined,
        findings: i.findings as never,
      }, { agentId: ctx.agent.id, connectionId: ctx.connection.id });
      return { resourceId: r.assessment.id, data: r };
    },
  }),
  'verification.assessments': act({
    id: 'verification.assessments', category: 'VERIFICATION',
    description: 'List the labelled AI-assisted assessments filed on a report.',
    scope: 'intel:read', resourceType: 'agent_assessment',
    validate: (i) => ({ reportId: str(obj(i), 'reportId') }),
    run: async (d, _ctx, i) => ({ data: await d.verification.listAssessments(i.reportId as string) }),
  }),
  'verification.register_source': act({
    id: 'verification.register_source', category: 'VERIFICATION',
    description:
      'File an independent source under a report — url, publisher, ' +
      'publication + retrieved dates, relevant excerpt, relationship. ' +
      'Deduped per report; a supporting source NEVER verifies a report. ' +
      'CONTRADICTS queues a human dispute review. Approval-gated.',
    scope: 'verification:sources', resourceType: 'independent_source',
    validate: (i) => ({
      reportId: str(obj(i), 'reportId'),
      url: str(obj(i), 'url', { max: 2000 }),
      publisher: str(obj(i), 'publisher', { max: 200 }),
      excerpt: str(obj(i), 'excerpt', { max: 2000 }),
      publishedAt: optStr(obj(i), 'publishedAt', { max: 40 }),
      relationship: optOneOf(obj(i), 'relationship', SOURCE_RELS),
    }),
    run: async (d, ctx, i) => {
      const r = await d.verification.addSource(ctx.user.id, i.reportId as string, {
        url: i.url as string, publisher: i.publisher as string,
        excerpt: i.excerpt as string,
        publishedAt: i.publishedAt as string | undefined,
        relationship: i.relationship as 'SUPPORTS' | 'CONTRADICTS' | 'CONTEXT' | undefined,
      }, { agentId: ctx.agent.id, connectionId: ctx.connection.id });
      return { resourceId: r.source.id, data: r };
    },
  }),
  'verification.sources': act({
    id: 'verification.sources', category: 'VERIFICATION',
    description: 'List independent sources filed under a report.',
    scope: 'intel:read', resourceType: 'independent_source',
    validate: (i) => ({ reportId: str(obj(i), 'reportId') }),
    run: async (d, _ctx, i) => ({ data: await d.verification.listSources(i.reportId as string) }),
  }),
  'verification.request_corroboration': act({
    id: 'verification.request_corroboration', category: 'VERIFICATION',
    description: 'Flag a published unverified report as actively seeking community corroboration. Approval-gated.',
    scope: 'reports:corroborate', resourceType: 'intel_report',
    validate: (i) => ({ reportId: str(obj(i), 'reportId') }),
    run: async (d, ctx, i) => {
      const r = await d.verification.requestCorroboration(ctx.user.id, i.reportId as string);
      return { resourceId: i.reportId as string, data: r };
    },
  }),
  'verification.history': act({
    id: 'verification.history', category: 'VERIFICATION',
    description:
      'The full verification audit trail — official decisions, human ' +
      'reviews, confirmations (with agent provenance), independent ' +
      'sources and labelled assessments, one chronological view.',
    scope: 'reports:read', resourceType: 'intel_report',
    validate: (i) => ({ reportId: str(obj(i), 'reportId') }),
    run: async (d, _ctx, i) => ({ data: await d.verification.history(i.reportId as string) }),
  }),
  'verification.progress': act({
    id: 'verification.progress', category: 'VERIFICATION',
    description: 'Verification progress of a report — status, tally, escalation state.',
    scope: 'reports:read', resourceType: 'intel_report',
    validate: (i) => ({ reportId: str(obj(i), 'reportId') }),
    run: async (d, _ctx, i) => ({ data: await d.verification.explain(i.reportId as string) }),
  }),

  /* ------------------------------ E. PERSONAL ------------------------------ */
  'personal.save_location': act({
    id: 'personal.save_location', category: 'PERSONAL',
    description: 'Save a location for the user (geo follow).',
    scope: 'locations:follow', resourceType: 'geo_follow',
    validate: (i) => ({
      targetType: oneOf(obj(i), 'targetType', GEO_TYPES) as GeoTargetType,
      targetId: str(obj(i), 'targetId'),
    }),
    run: async (d, ctx, i) => ({
      data: await d.social.followGeo(ctx.user.id, i.targetType as GeoTargetType, i.targetId as string),
    }),
  }),
  'personal.saved_locations': act({
    id: 'personal.saved_locations', category: 'PERSONAL',
    description: 'List the user\'s saved locations and area follows.',
    scope: 'locations:read', resourceType: 'geo_follow',
    validate: () => ({}),
    run: async (d, ctx) => {
      const [geo, areas] = await Promise.all([
        d.prisma.geoFollow.findMany({
          where: { userId: ctx.user.id },
          orderBy: { createdAt: 'desc' }, take: 200,
        }),
        d.prisma.areaFollow.findMany({
          where: { userId: ctx.user.id },
          orderBy: { createdAt: 'desc' }, take: 200,
        }),
      ]);
      return { data: { geoFollows: geo, areaFollows: areas } };
    },
  }),
  'personal.route_monitor': act({
    id: 'personal.route_monitor', category: 'PERSONAL',
    description:
      'Create a standing monitoring routine — route corridor, watched ' +
      'area, topic, or report follow-up. Runs server-side on the ' +
      'recurrence schedule; approval-gated.',
    scope: 'routes:monitor', resourceType: 'connect_task',
    validate: (i) => {
      const o = obj(i);
      // legacy taskType names map onto routine kinds
      const legacy: Record<string, string> = {
        'monitor.area': 'neighbourhood_watch',
        'monitor.topic': 'topic_monitor',
        'watch.incident': 'report_watch',
      };
      const taskType = optOneOf(o, 'taskType',
        [...Object.keys(legacy), 'monitor.route', 'routine.digest'] as const);
      const routineKind = optOneOf(o, 'routineKind',
        ['route_monitor', 'neighbourhood_watch', 'topic_monitor', 'report_watch', 'corroboration_scout', 'digest'] as const)
        ?? (taskType ? legacy[taskType as string] ?? (taskType === 'monitor.route' ? 'route_monitor' : 'digest') : 'route_monitor');
      const payload = payloadInput(o);
      // Legacy monitor.area payloads carry {targetType, targetId} — map
      // onto the routine area fields (country watches are too coarse).
      if (routineKind === 'neighbourhood_watch' && payload.targetType && payload.targetId) {
        const map: Record<string, string> = {
          LOCALITY: 'localityId', ADMIN_AREA: 'adminAreaId', LANDMARK: 'landmarkId',
        };
        const key = map[String(payload.targetType)];
        if (!key) fail('targetType must be LOCALITY, ADMIN_AREA or LANDMARK for area watches');
        payload[key] = payload.targetId;
        delete payload.targetType; delete payload.targetId;
      }
      return {
        routineKind,
        name: optStr(o, 'name', { max: 120 }),
        payload,
        recurrence: recurrenceInput(o, false) ?? { kind: 'interval', everyMinutes: 60 },
        notify: notifyInput(o),
      };
    },
    run: async (d, ctx, i) => {
      const t = await d.routines.create(ctx, {
        routineKind: i.routineKind as string,
        name: i.name as string | undefined,
        payload: i.payload as Record<string, unknown>,
        recurrence: i.recurrence as never,
        notify: i.notify as never,
      }, 'routes:monitor');
      return { resourceId: t.id, data: t };
    },
  }),
  'personal.create_routine': act({
    id: 'personal.create_routine', category: 'PERSONAL',
    description:
      'Create a standing intelligence routine — route_monitor, ' +
      'neighbourhood_watch, topic_monitor, report_watch, ' +
      'corroboration_scout or digest — running server-side on its ' +
      'recurrence schedule. Approval-gated: the user confirms the watch.',
    scope: 'routines:manage', resourceType: 'connect_task',
    validate: (i) => {
      const o = obj(i);
      return {
        routineKind: oneOf(o, 'routineKind',
          ['route_monitor', 'neighbourhood_watch', 'topic_monitor', 'report_watch', 'corroboration_scout', 'digest'] as const),
        name: optStr(o, 'name', { max: 120 }),
        payload: payloadInput(o),
        recurrence: recurrenceInput(o),
        notify: notifyInput(o),
      };
    },
    run: async (d, ctx, i) => {
      const t = await d.routines.create(ctx, {
        routineKind: i.routineKind as string,
        name: i.name as string | undefined,
        payload: i.payload as Record<string, unknown>,
        recurrence: i.recurrence as never,
        notify: i.notify as never,
      });
      return { resourceId: t.id, data: t };
    },
  }),
  'personal.list_routines': act({
    id: 'personal.list_routines', category: 'PERSONAL',
    description: 'List this agent\'s standing routines on the connection.',
    scope: 'tasks:manage', resourceType: 'connect_task',
    validate: () => ({}),
    run: async (d, ctx) => ({ data: await d.routines.listForAgent(ctx) }),
  }),
  'personal.update_routine': act({
    id: 'personal.update_routine', category: 'PERSONAL',
    description:
      'Pause, resume or edit a routine — name, payload, schedule or ' +
      'notification preference. Approval-gated; resuming a failed routine ' +
      'resets its retry counter.',
    scope: 'routines:manage', resourceType: 'connect_task',
    validate: (i) => {
      const o = obj(i);
      return {
        routineId: str(o, 'routineId'),
        op: oneOf(o, 'op', ['pause', 'resume', 'edit'] as const),
        name: optStr(o, 'name', { max: 120 }),
        payload: o.payload === undefined ? undefined : obj(o.payload),
        recurrence: recurrenceInput(o, false),
        notify: notifyInput(o),
      };
    },
    run: async (d, ctx, i) => {
      const t = i.op === 'pause'
        ? await d.routines.pause(ctx.user, i.routineId as string)
        : i.op === 'resume'
          ? await d.routines.resume(ctx.user, i.routineId as string)
          : await d.routines.update(ctx.user, i.routineId as string, {
              name: i.name as string | undefined,
              payload: i.payload as Record<string, unknown> | undefined,
              recurrence: i.recurrence as never,
              notify: i.notify as never,
            });
      return { resourceId: t.id, data: t };
    },
  }),
  'personal.delete_routine': act({
    id: 'personal.delete_routine', category: 'PERSONAL',
    description: 'Delete a standing routine. Approval-gated.',
    scope: 'routines:manage', resourceType: 'connect_task',
    validate: (i) => ({ routineId: str(obj(i), 'routineId') }),
    run: async (d, ctx, i) => ({
      data: await d.routines.remove(ctx.user, i.routineId as string),
    }),
  }),
  'personal.routine_history': act({
    id: 'personal.routine_history', category: 'PERSONAL',
    description: 'Execution history for a routine — the last 50 runs.',
    scope: 'tasks:manage', resourceType: 'connect_task',
    validate: (i) => ({ routineId: str(obj(i), 'routineId') }),
    run: async (d, ctx, i) => ({
      data: await d.routines.history(ctx.user.id, i.routineId as string),
    }),
  }),
  'personal.create_collection': act({
    id: 'personal.create_collection', category: 'PERSONAL',
    description: 'Create a private intelligence collection for the user.',
    scope: 'collections:create', resourceType: 'collection',
    validate: (i) => ({
      name: str(obj(i), 'name', { max: 120 }),
      description: optStr(obj(i), 'description', { max: 2000 }),
      isPrivate: optBool(obj(i), 'isPrivate'),
      kind: optOneOf(obj(i), 'kind', COLLECTION_KINDS),
    }),
    run: async (d, ctx, i, meta) => {
      const r = await d.collections.create(ctx.user.id, {
        name: i.name as string,
        description: i.description as string | undefined,
        isPrivate: i.isPrivate as boolean | undefined,
        kind: i.kind as never,
      }, { agentId: ctx.agent.id, approved: meta?.approved, scheduled: meta?.scheduled });
      const base = d.config.get('web', { infer: true }).baseUrl;
      return { resourceId: (r as { id?: string }).id, data: { ...r, url: `${base}/collections` } };
    },
  }),
  'personal.collection_add_item': act({
    id: 'personal.collection_add_item', category: 'PERSONAL',
    description: 'Add a report to one of the user\'s collections.',
    scope: 'collections:update', resourceType: 'collection',
    validate: (i) => ({
      collectionId: str(obj(i), 'collectionId'),
      reportId: str(obj(i), 'reportId'),
    }),
    run: async (d, ctx, i, meta) => ({
      data: await d.collections.addItem(ctx.user.id, i.collectionId as string, i.reportId as string,
        { agentId: ctx.agent.id, approved: meta?.approved, scheduled: meta?.scheduled }),
    }),
  }),
  'personal.collection_watch_area': act({
    id: 'personal.collection_watch_area', category: 'PERSONAL',
    description: 'Attach a watched geography to a collection.',
    scope: 'collections:update', resourceType: 'collection',
    validate: (i) => ({
      collectionId: str(obj(i), 'collectionId'),
      targetType: oneOf(obj(i), 'targetType', GEO_TYPES) as GeoTargetType,
      targetId: str(obj(i), 'targetId'),
    }),
    run: async (d, ctx, i) => ({
      data: await d.collections.addArea(
        ctx.user.id, i.collectionId as string,
        i.targetType as GeoTargetType, i.targetId as string),
    }),
  }),
  'personal.list_collections': act({
    id: 'personal.list_collections', category: 'PERSONAL',
    description: 'List the user\'s intelligence collections.',
    scope: 'collections:read', resourceType: 'collection',
    validate: (i) => ({ cursor: cursor(obj(i)), limit: limit(obj(i)) }),
    run: async (d, ctx, i) => ({ data: await d.collections.list(ctx.user.id, i as never) }),
  }),
  'personal.get_collection': act({
    id: 'personal.get_collection', category: 'PERSONAL',
    description: 'Collection detail — items with report cards, members, auto-refresh config, provenance.',
    scope: 'collections:read', resourceType: 'collection',
    validate: (i) => ({ collectionId: str(obj(i), 'collectionId') }),
    run: async (d, ctx, i) => ({
      data: await d.collections.get(ctx.user.id, i.collectionId as string),
    }),
  }),
  'personal.collection_add_items': act({
    id: 'personal.collection_add_items', category: 'PERSONAL',
    description: 'Bulk-add reports to a collection (max 50). Dedupes; non-public reports are skipped, never included.',
    scope: 'collections:update', resourceType: 'collection',
    validate: (i) => {
      const ids = obj(i).reportIds;
      if (!Array.isArray(ids) || ids.length === 0 || ids.length > 50) {
        throw new BadRequestException('reportIds must be an array of 1–50 ids or public refs');
      }
      return {
        collectionId: str(obj(i), 'collectionId'),
        reportIds: ids.map((r) => str({ r }, 'r')),
      };
    },
    run: async (d, ctx, i, meta) => ({
      data: await d.collections.addItems(ctx.user.id, i.collectionId as string,
        i.reportIds as string[],
        { agentId: ctx.agent.id, approved: meta?.approved, scheduled: meta?.scheduled }),
    }),
  }),
  'personal.collection_remove_item': act({
    id: 'personal.collection_remove_item', category: 'PERSONAL',
    description: 'Remove a report from a collection.',
    scope: 'collections:update', resourceType: 'collection',
    validate: (i) => ({
      collectionId: str(obj(i), 'collectionId'),
      reportId: str(obj(i), 'reportId'),
    }),
    run: async (d, ctx, i, meta) => ({
      data: await d.collections.removeItem(ctx.user.id, i.collectionId as string,
        i.reportId as string,
        { agentId: ctx.agent.id, approved: meta?.approved, scheduled: meta?.scheduled }),
    }),
  }),
  'personal.update_collection': act({
    id: 'personal.update_collection', category: 'PERSONAL',
    description: 'Rename, re-describe, or change the visibility of a collection.',
    scope: 'collections:update', resourceType: 'collection',
    validate: (i) => ({
      collectionId: str(obj(i), 'collectionId'),
      name: optStr(obj(i), 'name', { max: 120 }),
      description: optStr(obj(i), 'description', { max: 500 }),
      visibility: optOneOf(obj(i), 'visibility', ['RESTRICTED', 'PUBLIC'] as const),
    }),
    run: async (d, ctx, i, meta) => {
      const { collectionId, ...patch } = i;
      return {
        data: await d.collections.update(ctx.user.id, collectionId as string, patch as never,
          { agentId: ctx.agent.id, approved: meta?.approved, scheduled: meta?.scheduled }),
      };
    },
  }),
  'personal.collection_configure': act({
    id: 'personal.collection_configure', category: 'PERSONAL',
    description: 'Configure ongoing auto-refresh — a saved search re-run on an interval that keeps the collection current. Pass null spec to disable.',
    scope: 'collections:update', resourceType: 'collection',
    validate: (i) => {
      const o = obj(i);
      const spec = o.refresh === null ? null : o.refresh === undefined ? undefined : (() => {
        const r = obj(o.refresh);
        return {
          q: optStr(r, 'q', { max: 200 }),
          categoryId: optStr(r, 'categoryId'),
          subcategoryId: optStr(r, 'subcategoryId'),
          countryId: optStr(r, 'countryId'),
          adminAreaId: optStr(r, 'adminAreaId'),
          localityId: optStr(r, 'localityId'),
          verification: optStr(r, 'verification', { max: 32 }),
          incidentStatus: optStr(r, 'incidentStatus', { max: 32 }),
          intervalMin: num(r, 'intervalMin', { min: 15, max: 10080 }),
          maxItems: optNum(r, 'maxItems', { min: 1, max: 50 }),
        };
      })();
      if (spec === undefined) throw new BadRequestException('refresh spec required (object) or null to disable');
      return { collectionId: str(o, 'collectionId'), refresh: spec };
    },
    run: async (d, ctx, i, meta) => ({
      data: await d.collections.configureRefresh(ctx.user.id, i.collectionId as string,
        i.refresh as never,
        { agentId: ctx.agent.id, approved: meta?.approved, scheduled: meta?.scheduled }),
    }),
  }),
  'personal.collection_share': act({
    id: 'personal.collection_share', category: 'PERSONAL',
    description: 'Grant a member access to a collection — VIEWER reads, EDITOR collaborates. Approval-gated.',
    scope: 'collections:share', resourceType: 'collection',
    validate: (i) => ({
      collectionId: str(obj(i), 'collectionId'),
      handle: str(obj(i), 'handle', { max: 64 }),
      role: optOneOf(obj(i), 'role', ['VIEWER', 'EDITOR'] as const) ?? 'VIEWER',
    }),
    run: async (d, ctx, i, meta) => ({
      data: await d.collections.share(ctx.user, i.collectionId as string,
        i.handle as string, i.role as 'VIEWER' | 'EDITOR',
        { agentId: ctx.agent.id, approved: meta?.approved, scheduled: meta?.scheduled }),
    }),
  }),
  'personal.collection_unshare': act({
    id: 'personal.collection_unshare', category: 'PERSONAL',
    description: 'Remove a member from a collection.',
    scope: 'collections:update', resourceType: 'collection',
    validate: (i) => ({
      collectionId: str(obj(i), 'collectionId'),
      userId: str(obj(i), 'userId'),
    }),
    run: async (d, ctx, i, meta) => ({
      data: await d.collections.unshare(ctx.user, i.collectionId as string,
        i.userId as string,
        { agentId: ctx.agent.id, approved: meta?.approved, scheduled: meta?.scheduled }),
    }),
  }),
  'personal.collection_events': act({
    id: 'personal.collection_events', category: 'PERSONAL',
    description: 'Activity history for a collection — creates, item adds/removes, member changes, refreshes.',
    scope: 'collections:read', resourceType: 'collection',
    validate: (i) => ({ collectionId: str(obj(i), 'collectionId'), cursor: cursor(obj(i)), limit: limit(obj(i)) }),
    run: async (d, ctx, i) => ({
      data: await d.collections.events(ctx.user.id, i.collectionId as string, i as never),
    }),
  }),
  'personal.create_task': act({
    id: 'personal.create_task', category: 'PERSONAL',
    description: 'Queue a background task for this agent on the user\'s behalf.',
    scope: 'tasks:manage', resourceType: 'connect_task',
    validate: (i) => {
      const o = obj(i);
      return {
        taskType: oneOf(o, 'taskType', TASK_TYPES),
        payload: o.payload === undefined ? {} : obj(o.payload),
        scheduledAt: optStr(o, 'scheduledAt', { max: 40 }),
      };
    },
    run: async (d, ctx, i) => {
      const t = await d.tasks.create(ctx, {
        taskType: i.taskType as string,
        payload: i.payload as never,
        scheduledAt: i.scheduledAt ? new Date(i.scheduledAt as string) : undefined,
      });
      return { resourceId: t.id, data: t };
    },
  }),
  'personal.list_tasks': act({
    id: 'personal.list_tasks', category: 'PERSONAL',
    description: 'List this agent\'s queued/running/completed tasks on the connection.',
    scope: 'tasks:manage', resourceType: 'connect_task',
    validate: (i) => ({ status: optStr(obj(i), 'status', { max: 20 }) }),
    run: async (d, ctx, i) => ({
      data: await d.tasks.listForAgent(ctx, i.status as string | undefined),
    }),
  }),
  'personal.cancel_task': act({
    id: 'personal.cancel_task', category: 'PERSONAL',
    description: 'Cancel a queued task owned by the user.',
    scope: 'tasks:manage', resourceType: 'connect_task',
    validate: (i) => ({ taskId: str(obj(i), 'taskId') }),
    run: async (d, ctx, i) => {
      const t = await d.tasks.cancel(ctx.user, i.taskId as string);
      return { resourceId: t.id, data: t };
    },
  }),
  'personal.notifications': act({
    id: 'personal.notifications', category: 'PERSONAL',
    description: 'Read the user\'s notification inbox.',
    scope: 'notifications:receive', resourceType: 'notification',
    validate: (i) => ({ cursor: cursor(obj(i)), limit: limit(obj(i)) }),
    run: async (d, ctx, i) => ({ data: await d.notifications.list(ctx.user.id, i as never) }),
  }),

  /* ---- CONNECT-09 — route intelligence. Corridor findings are report
          reads; raw-coordinate endpoints + precise geometry egress are
          gated on the independently-configurable locations:precise. ---- */
  'routes.analyze': act({
    id: 'routes.analyze', category: 'PERSONAL',
    description:
      'Corridor intelligence — compute the route (road geometry when a ' +
      'routing engine is configured, honest straight-line estimate ' +
      'otherwise), sweep the corridor for reports, classify findings ' +
      '(kind, distance, severity, verification labels, conflicting ' +
      'signals) and roll up a disruption summary. Named places and saved ' +
      'locations/follows work without extra scope; raw lat/lng endpoints ' +
      'require locations:precise. Never claims live traffic.',
    scope: 'routes:analyze', resourceType: 'saved_route',
    validate: (i) => ({
      routeId: optStr(obj(i), 'routeId'),
      origin: optEndpoint(obj(i), 'origin'),
      destination: optEndpoint(obj(i), 'destination'),
      corridorKm: optNum(obj(i), 'corridorKm', { min: 0.5, max: 15 }),
      categoryKeys: strArr(obj(i), 'categoryKeys', { maxItems: 12, maxLen: 40 }),
      includeStale: optBool(obj(i), 'includeStale'),
    }),
    run: async (d, ctx, i) => {
      const endpoints = [i.origin, i.destination].filter(Boolean) as { kind: string }[];
      const usesCoords = endpoints.some((e) => e.kind === 'point');
      const usesPlaces = endpoints.some((e) => e.kind !== 'point');
      if (usesCoords && !(await d.connections.checkScope(ctx.connection.id, 'locations:precise'))) {
        throw new ForbiddenException({
          code: 'SCOPE_DENIED',
          message: 'Raw-coordinate endpoints require the independently-granted locations:precise scope — use named places or saved locations instead, or grant it in /connect',
          requiredScope: 'locations:precise',
        });
      }
      if (usesPlaces && !(await d.connections.checkScope(ctx.connection.id, 'locations:read'))) {
        throw new ForbiddenException({
          code: 'SCOPE_DENIED',
          message: 'Saved-location / place endpoints require locations:read',
          requiredScope: 'locations:read',
        });
      }
      const precise = await d.connections.checkScope(ctx.connection.id, 'locations:precise');
      const r = await d.routes.analyze(ctx.user, {
        routeId: i.routeId as string | undefined,
        origin: i.origin as never,
        destination: i.destination as never,
        corridorKm: i.corridorKm as number | undefined,
        categoryKeys: i.categoryKeys as string[] | undefined,
        includeStale: i.includeStale as boolean | undefined,
      }, { precise });
      return { resourceId: r.endpoints.savedRouteId ?? undefined, data: r };
    },
  }),
  'routes.saved': act({
    id: 'routes.saved', category: 'PERSONAL',
    description: 'List the user\'s saved route corridors.',
    scope: 'routes:read', resourceType: 'saved_route',
    validate: () => ({}),
    run: async (d, ctx) => ({ data: await d.routes.listSaved(ctx.user.id) }),
  }),
  'routes.save': act({
    id: 'routes.save', category: 'PERSONAL',
    description: 'Save a route corridor for re-checks and monitoring. Approval-gated.',
    scope: 'routes:monitor', resourceType: 'saved_route',
    validate: (i) => ({
      name: str(obj(i), 'name', { max: 120 }),
      originLabel: optStr(obj(i), 'originLabel', { max: 200 }),
      destLabel: optStr(obj(i), 'destLabel', { max: 200 }),
      originLat: num(obj(i), 'originLat', { min: -90, max: 90 }),
      originLng: num(obj(i), 'originLng', { min: -180, max: 180 }),
      destLat: num(obj(i), 'destLat', { min: -90, max: 90 }),
      destLng: num(obj(i), 'destLng', { min: -180, max: 180 }),
      corridorKm: optNum(obj(i), 'corridorKm', { min: 0.5, max: 15 }),
    }),
    run: async (d, ctx, i) => {
      const r = await d.routes.save(ctx.user.id, i as never);
      return { resourceId: r.id, data: r };
    },
  }),
  'routes.delete': act({
    id: 'routes.delete', category: 'PERSONAL',
    description: 'Delete a saved route corridor. Approval-gated.',
    scope: 'routes:monitor', resourceType: 'saved_route',
    validate: (i) => ({ routeId: str(obj(i), 'routeId') }),
    run: async (d, ctx, i) => ({
      data: await d.routes.remove(ctx.user.id, i.routeId as string),
    }),
  }),

  /* -------------------- PERSONAL INTEL MEMORY (CONNECT-17) -------------------- */
  /* The user-owned personal context store — "Remember that I commute  */
  /* between Lekki and VI". Kinds are a closed enum (routes, places,   */
  /* topics, channel + monitoring prefs, freeform notes); sensitive    */
  /* attribute assertions are refused server-side. Entries carrying    */
  /* coordinates are `precise` — reading or writing them needs the     */
  /* separately-authorized memory:precise scope. Every access is       */
  /* logged for the user. ROUTE entries with coordinates materialize   */
  /* a real SavedRoute so route intelligence can use them.             */
  'personal.memory_list': act({
    id: 'personal.memory_list', category: 'PERSONAL',
    description:
      'Read the user\'s personal intel memory — preferred routes, saved ' +
      'places, favourite topics, channel + monitoring preferences. Only ' +
      'what the task needs: entries carrying precise coordinates are ' +
      'withheld unless the separately-authorized memory:precise scope is ' +
      'granted. Every read is access-logged for the user.',
    scope: 'memory:read', resourceType: 'personal_memory',
    validate: (i) => ({
      kind: optOneOf(obj(i), 'kind', ['ROUTE','LOCATION','AREA','TOPIC','CHANNEL','MONITORING','NOTE'] as const),
    }),
    run: async (d, ctx, i) => {
      const canPrecise = await d.connections.checkScope(ctx.connection.id, 'memory:precise');
      return {
        data: await d.memory.listForAgent(ctx.user.id, canPrecise,
          { agentId: ctx.agent.id, connectionId: ctx.connection.id },
          i.kind as never),
      };
    },
  }),
  'personal.memory_remember': act({
    id: 'personal.memory_remember', category: 'PERSONAL',
    description:
      'Store an authorized personal-intel fact — "I usually commute ' +
      'between Lekki and Victoria Island" → kind ROUTE with ' +
      '{origin:{label},destination:{label}}. With coordinates the entry ' +
      'also becomes a saved route corridor (needs memory:precise). ' +
      'Sensitive personal characteristics (health, religion, ethnicity, ' +
      'politics, orientation) are refused — memory stores places, routes, ' +
      'topics and preferences only.',
    scope: 'memory:write', resourceType: 'personal_memory',
    validate: (i) => ({
      kind: oneOf(obj(i), 'kind', ['ROUTE','LOCATION','AREA','TOPIC','CHANNEL','MONITORING','NOTE'] as const),
      text: str(obj(i), 'text', { max: 500 }),
      data: optObj(obj(i), 'data'),
      sourceInstruction: optStr(obj(i), 'sourceInstruction', { max: 500 }),
    }),
    run: async (d, ctx, i, meta) => {
      if (d.memory.payloadIsPrecise(i.data)
          && !(await d.connections.checkScope(ctx.connection.id, 'memory:precise'))) {
        return { data: d.memory.forbiddenPrecise() };
      }
      const r = await d.memory.remember(ctx.user.id, {
        kind: i.kind as never,
        text: i.text as string,
        data: i.data as Record<string, unknown> | undefined,
        sourceInstruction: i.sourceInstruction as string | undefined,
      }, { agentId: ctx.agent.id, approved: meta?.approved, scheduled: meta?.scheduled },
        { agentId: ctx.agent.id, connectionId: ctx.connection.id });
      return { resourceId: r.id, data: r };
    },
  }),
  'personal.memory_update': act({
    id: 'personal.memory_update', category: 'PERSONAL',
    description: 'Edit a memory entry — corrected text, updated structured data, or a kind change.',
    scope: 'memory:write', resourceType: 'personal_memory',
    validate: (i) => ({
      memoryId: str(obj(i), 'memoryId'),
      kind: optOneOf(obj(i), 'kind', ['ROUTE','LOCATION','AREA','TOPIC','CHANNEL','MONITORING','NOTE'] as const),
      text: optStr(obj(i), 'text', { max: 500 }),
      data: optObj(obj(i), 'data'),
    }),
    run: async (d, ctx, i, meta) => {
      if (i.data !== undefined && d.memory.payloadIsPrecise(i.data)
          && !(await d.connections.checkScope(ctx.connection.id, 'memory:precise'))) {
        return { data: d.memory.forbiddenPrecise() };
      }
      const { memoryId, ...patch } = i;
      return {
        data: await d.memory.update(ctx.user.id, memoryId as string, patch as never,
          { agentId: ctx.agent.id, approved: meta?.approved, scheduled: meta?.scheduled },
          { agentId: ctx.agent.id, connectionId: ctx.connection.id }),
      };
    },
  }),
  'personal.memory_forget': act({
    id: 'personal.memory_forget', category: 'PERSONAL',
    description: 'Delete a memory entry. Destructive — approval-gated.',
    scope: 'memory:forget', resourceType: 'personal_memory',
    validate: (i) => ({ memoryId: str(obj(i), 'memoryId') }),
    run: async (d, ctx, i, meta) => ({
      data: await d.memory.remove(ctx.user.id, i.memoryId as string,
        { agentId: ctx.agent.id, approved: meta?.approved, scheduled: meta?.scheduled },
        { agentId: ctx.agent.id, connectionId: ctx.connection.id }),
    }),
  }),

  /* ----------------- MULTI-AGENT COLLABORATION (CONNECT-18) ----------------- */
  /* A coordinator agent opens a collaboration and delegates bounded      */
  /* sub-tasks to OTHER agents the same user connected. Delegation        */
  /* transfers work, never permission — each participant executes under   */
  /* its own connection's scopes and approval floors. Cycle + depth +     */
  /* task-count guards run in the service.                                */
  'collab.create': act({
    id: 'collab.create', category: 'PERSONAL',
    description:
      'Open a collaboration on a shared objective — the calling agent ' +
      'becomes coordinator. participants = agent ids of OTHER agents the ' +
      'user connected with collab:participate granted.',
    scope: 'collab:coordinate', resourceType: 'connect_collaboration',
    validate: (i) => ({
      objective: str(obj(i), 'objective', { max: 500 }),
      context: optObj(obj(i), 'context'),
      participants: strArr(obj(i), 'participants', { maxItems: 20, maxLen: 40 }),
    }),
    run: async (d, ctx, i) => {
      const r = await d.collaborations.create(ctx, {
        objective: i.objective as string,
        context: i.context as Record<string, unknown> | undefined,
        participants: i.participants as string[] | undefined,
      });
      return { resourceId: r.id, data: r };
    },
  }),
  'collab.list': act({
    id: 'collab.list', category: 'PERSONAL',
    description: 'List collaborations this connection participates in.',
    scope: 'collab:participate', altScopes: ['collab:coordinate'], resourceType: 'connect_collaboration',
    validate: (i) => ({ cursor: cursor(obj(i)), limit: limit(obj(i)) }),
    run: async (d, ctx, i) => ({
      data: await d.collaborations.listForAgent(ctx, i as never),
    }),
  }),
  'collab.get': act({
    id: 'collab.get', category: 'PERSONAL',
    description: 'Collaboration detail — participants, tasks with results and statuses.',
    scope: 'collab:participate', altScopes: ['collab:coordinate'], resourceType: 'connect_collaboration',
    validate: (i) => ({ collabId: str(obj(i), 'collabId') }),
    run: async (d, ctx, i) => ({
      data: await d.collaborations.detail(ctx, i.collabId as string),
    }),
  }),
  'collab.delegate': act({
    id: 'collab.delegate', category: 'PERSONAL',
    description:
      'Hand a bounded sub-task to another participating agent. Cycle, ' +
      'depth and task-count guards enforced — the target works under its ' +
      'own scopes.',
    scope: 'collab:coordinate', resourceType: 'connect_collab_task',
    validate: (i) => ({
      collabId: str(obj(i), 'collabId'),
      toAgentId: str(obj(i), 'toAgentId'),
      title: str(obj(i), 'title', { max: 200 }),
      input: optObj(obj(i), 'input'),
      parentTaskId: optStr(obj(i), 'parentTaskId'),
    }),
    run: async (d, ctx, i) => {
      const r = await d.collaborations.delegate(ctx, i.collabId as string, {
        toAgentId: i.toAgentId as string,
        title: i.title as string,
        input: i.input as Record<string, unknown> | undefined,
        parentTaskId: i.parentTaskId as string | undefined,
      });
      return { resourceId: r.id, data: r };
    },
  }),
  'collab.tasks': act({
    id: 'collab.tasks', category: 'PERSONAL',
    description: 'My assigned sub-tasks across collaborations — the work queue.',
    scope: 'collab:participate', resourceType: 'connect_collab_task',
    validate: (i) => ({
      status: optOneOf(obj(i), 'status', ['PENDING','ACCEPTED','DECLINED','RUNNING','DONE','FAILED','CANCELLED'] as const),
    }),
    run: async (d, ctx, i) => ({
      data: await d.collaborations.myTasks(ctx, i.status as never),
    }),
  }),
  'collab.respond': act({
    id: 'collab.respond', category: 'PERSONAL',
    description: 'Accept or decline an assigned sub-task.',
    scope: 'collab:participate', resourceType: 'connect_collab_task',
    validate: (i) => ({
      taskId: str(obj(i), 'taskId'),
      accept: (() => { const v = obj(i).accept; if (typeof v !== 'boolean') fail('accept must be a boolean'); return v; })(),
      note: optStr(obj(i), 'note', { max: 500 }),
    }),
    run: async (d, ctx, i) => ({
      data: await d.collaborations.respond(ctx, i.taskId as string, i.accept as boolean, i.note as string | undefined),
    }),
  }),
  'collab.start': act({
    id: 'collab.start', category: 'PERSONAL',
    description: 'Mark an assigned sub-task in progress.',
    scope: 'collab:participate', resourceType: 'connect_collab_task',
    validate: (i) => ({ taskId: str(obj(i), 'taskId') }),
    run: async (d, ctx, i) => ({
      data: await d.collaborations.start(ctx, i.taskId as string),
    }),
  }),
  'collab.report': act({
    id: 'collab.report', category: 'PERSONAL',
    description:
      'Report a sub-task result back to the delegator — structured ' +
      'result payload plus a short note. failed:true reports a failure.',
    scope: 'collab:participate', resourceType: 'connect_collab_task',
    validate: (i) => ({
      taskId: str(obj(i), 'taskId'),
      result: optObj(obj(i), 'result'),
      note: optStr(obj(i), 'note', { max: 2000 }),
      failed: optBool(obj(i), 'failed'),
      error: optStr(obj(i), 'error', { max: 500 }),
    }),
    run: async (d, ctx, i) => ({
      data: await d.collaborations.report(ctx, i.taskId as string, i as never),
    }),
  }),
  'collab.message': act({
    id: 'collab.message', category: 'PERSONAL',
    description: 'Agent-to-agent message — broadcast, or directed to one participant connection.',
    scope: 'collab:participate', altScopes: ['collab:coordinate'], resourceType: 'connect_collab_message',
    validate: (i) => ({
      collabId: str(obj(i), 'collabId'),
      kind: optOneOf(obj(i), 'kind', ['BROADCAST','TASK_UPDATE','RESULT','QUERY','SUMMARY'] as const),
      body: str(obj(i), 'body', { max: 2000 }),
      taskId: optStr(obj(i), 'taskId'),
      toConnectionId: optStr(obj(i), 'toConnectionId'),
    }),
    run: async (d, ctx, i) => ({
      data: await d.collaborations.message(ctx, i.collabId as string, i as never),
    }),
  }),
  'collab.messages': act({
    id: 'collab.messages', category: 'PERSONAL',
    description: 'Read the collaboration channel — broadcasts, and messages directed to or sent by me.',
    scope: 'collab:participate', altScopes: ['collab:coordinate'], resourceType: 'connect_collab_message',
    validate: (i) => ({
      collabId: str(obj(i), 'collabId'),
      cursor: cursor(obj(i)), limit: limit(obj(i)),
    }),
    run: async (d, ctx, i) => ({
      data: await d.collaborations.messages(ctx, i.collabId as string, i as never),
    }),
  }),
  'collab.consolidate': act({
    id: 'collab.consolidate', category: 'PERSONAL',
    description:
      'Coordinator only — aggregate sub-task results into the collab ' +
      'summary and close it COMPLETED (or FAILED). Open tasks must be ' +
      'resolved first.',
    scope: 'collab:coordinate', resourceType: 'connect_collaboration',
    validate: (i) => ({
      collabId: str(obj(i), 'collabId'),
      summary: optObj(obj(i), 'summary'),
      note: optStr(obj(i), 'note', { max: 2000 }),
      failed: optBool(obj(i), 'failed'),
    }),
    run: async (d, ctx, i) => ({
      data: await d.collaborations.consolidate(ctx, i.collabId as string, i as never),
    }),
  }),

  /* -------------------------------------------------------------- */
  /* DEVELOPER — webhook subscriptions (CONNECT-12).                 */
  /* Push endpoints for platform events — RESTRICTED-scope writes;   */
  /* every register/update/delete rides an approval.                 */
  /* -------------------------------------------------------------- */
  'webhooks.register': act({
    id: 'webhooks.register', category: 'DEVELOPER',
    description: 'Register a push endpoint for platform events — HMAC-signed deliveries with retry. Approval-gated.',
    scope: 'webhooks:manage', resourceType: 'connect_webhook',
    validate: (i) => ({
      endpointUrl: str(obj(i), 'endpointUrl', { max: 2048 }),
      events: strArr(obj(i), 'events', { maxItems: 20, maxLen: 60 }),
      filters: webhookFiltersInput(obj(i)),
      precise: optBool(obj(i), 'precise'),
    }),
    run: async (d, ctx, i) => {
      const wh = await d.webhooks.registerForAgent(ctx, i as never);
      return { resourceId: wh.id, data: wh };
    },
  }),
  'webhooks.list': act({
    id: 'webhooks.list', category: 'DEVELOPER',
    description: 'List this connection\'s webhook subscriptions.',
    scope: 'webhooks:read', resourceType: 'connect_webhook',
    validate: () => ({}),
    run: async (d, ctx) => ({ data: await d.webhooks.listForAgent(ctx) }),
  }),
  'webhooks.update': act({
    id: 'webhooks.update', category: 'DEVELOPER',
    description: 'Update a webhook\'s events, filters, endpoint, precise flag, or pause/resume it. Approval-gated.',
    scope: 'webhooks:manage', resourceType: 'connect_webhook',
    validate: (i) => ({
      webhookId: str(obj(i), 'webhookId'),
      endpointUrl: optStr(obj(i), 'endpointUrl', { max: 2048 }),
      events: strArr(obj(i), 'events', { maxItems: 20, maxLen: 60 }),
      filters: webhookFiltersInput(obj(i)),
      precise: optBool(obj(i), 'precise'),
      status: optOneOf(obj(i), 'status', ['ACTIVE', 'DISABLED'] as const),
    }),
    run: async (d, ctx, i) => ({
      resourceId: i.webhookId as string,
      data: await d.webhooks.updateForAgent(ctx, i.webhookId as string, i as never),
    }),
  }),
  'webhooks.delete': act({
    id: 'webhooks.delete', category: 'DEVELOPER',
    description: 'Remove a webhook subscription and its delivery history. Approval-gated.',
    scope: 'webhooks:manage', resourceType: 'connect_webhook',
    validate: (i) => ({ webhookId: str(obj(i), 'webhookId') }),
    run: async (d, ctx, i) => ({
      resourceId: i.webhookId as string,
      data: await d.webhooks.removeForAgent(ctx, i.webhookId as string),
    }),
  }),
  'webhooks.deliveries': act({
    id: 'webhooks.deliveries', category: 'DEVELOPER',
    description: 'Delivery history for a webhook — status, attempts, response codes, errors, retry schedule.',
    scope: 'webhooks:read', resourceType: 'connect_webhook',
    validate: (i) => ({
      webhookId: str(obj(i), 'webhookId'),
      limit: optNum(obj(i), 'limit', { min: 1, max: 200 }),
    }),
    run: async (d, ctx, i) => ({
      data: await d.webhooks.historyForAgent(ctx, i.webhookId as string, i.limit as number | undefined),
    }),
  }),
  'webhooks.test': act({
    id: 'webhooks.test', category: 'DEVELOPER',
    description: 'Queue a signed test delivery — proves endpoint, signature and pipeline end-to-end. Approval-gated.',
    scope: 'webhooks:manage', resourceType: 'connect_webhook',
    validate: (i) => ({ webhookId: str(obj(i), 'webhookId') }),
    run: async (d, ctx, i) => ({
      resourceId: i.webhookId as string,
      data: await d.webhooks.testForAgent(ctx, i.webhookId as string),
    }),
  }),
} as const;

export const listActions = (): ConnectActionDef[] => Object.values(CONNECT_ACTIONS);
