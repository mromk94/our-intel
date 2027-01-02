import { Inject, Injectable, Logger, OnModuleDestroy, OnModuleInit, forwardRef } from '@nestjs/common';
import type { OutboxEvent, Prisma, TargetType } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { PrismaService } from '../../prisma/prisma.service';
import { DiplomaticService } from '../diplomatic/diplomatic.service';
import { AiService } from '../ai/ai.service';
import { RealtimeService } from '../realtime/realtime.service';
import { NotificationDispatchService } from './dispatch.service';
import { JurisdictionService } from '../governance/jurisdiction.service';

const BATCH = 50;
const MAX_ATTEMPTS = 10;
/**
 * 1s poll keeps publish→socket p95 under the 2s realtime target. Each
 * tick is one indexed query + a small batch — negligible DB load. The
 * scale-up path is Postgres LISTEN/NOTIFY waking the relay on insert.
 */
const TICK_MS = 1000;

type Payload = Record<string, unknown>;
type Handler = (evt: OutboxEvent) => Promise<void>;

/**
 * Transactional-outbox relay — polls outbox_events for unprocessed rows,
 * dispatches each to a typed handler (notification fan-out + realtime
 * emits), then marks processedAt atomically. Failures retry next tick with
 * attempts bookkeeping; >MAX_ATTEMPTS are marked processed with
 * lastError='dead_letter' and surface in queue stats.
 */
@Injectable()
export class OutboxRelayService implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger(OutboxRelayService.name);
  private timer: NodeJS.Timeout | null = null;
  private running = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly diplomatic: DiplomaticService,
    private readonly dispatch: NotificationDispatchService,
    private readonly realtime: RealtimeService,
    private readonly ai: AiService,
    @Inject(forwardRef(() => JurisdictionService))
    private readonly jurisdiction: JurisdictionService,
  ) {
    this.handlers = {
      'intel.report.published': (e) => this.onReportPublished(e),
      'intel.report.removed': (e) => this.onReportRemoved(e),
      'intel.report.verification_changed': (e) => this.onVerificationChanged(e),
      'intel.comment.added': (e) => this.onCommentAdded(e),
      'intel.reaction.added': (e) => this.onReaction(e),
      'intel.repost.added': (e) => this.onRepost(e),
      'social.follow.created': (e) => this.onFollow(e),
      'incident.resolved': (e) => this.onIncidentResolved(e),
      'incident.status_changed': (e) => this.onIncidentStatusChanged(e),
      'incident.report_linked': (e) => this.onIncidentReportLinked(e),
      'incident.update_posted': (e) => this.onIncidentUpdatePosted(e),
      'incident.comment.added': (e) => this.onIncidentComment(e),
      'moderation.content_reported': (e) => this.onContentReported(e),
      'ai.triage.requested': (e) => this.onAiTriageRequested(e),
      'briefing.ready': (e) => this.onBriefingReady(e),
      // ---- governance lifecycle (PROMPT 19) — services emit instead of
      // calling the dispatcher directly: delivery survives restarts and
      // retries ride the outbox, prefs/quiet hours gate downstream.
      'governance.election_published': (e) => this.onGovernance(e),
      'governance.election_amended': (e) => this.onGovernance(e),
      'governance.election_cancelled': (e) => this.onGovernance(e),
      'governance.election_auto_cancelled': (e) => this.onGovernance(e),
      'governance.election_overridden': (e) => this.onGovernance(e),
      'governance.nominations_opened': (e) => this.onGovernance(e),
      'governance.voting_opened': (e) => this.onGovernance(e),
      'governance.voting_closed': (e) => this.onGovernance(e),
      'governance.results_certified': (e) => this.onGovernance(e),
      'governance.commission_issued': (e) => this.onGovernance(e),
      'governance.commission_suspended': (e) => this.onGovernance(e),
      'governance.commission_revoked': (e) => this.onGovernance(e),
      'governance.commission_ended': (e) => this.onGovernance(e),
      'governance.case_opened': (e) => this.onGovernance(e),
      'governance.appeal_decided': (e) => this.onGovernance(e),
      'governance.recall_petition_qualified': (e) => this.onGovernance(e),
      'governance.recall_petition_lapsed': (e) => this.onGovernance(e),
      'governance.recall_certified': (e) => this.onGovernance(e),
      'governance.complaint_filed': (e) => this.onGovernance(e),
      'governance.complaint_responded': (e) => this.onGovernance(e),
      'governance.complaint_response_requested': (e) => this.onGovernance(e),
      'governance.complaint_decided': (e) => this.onGovernance(e),
      'governance.suspension_reviewed': (e) => this.onGovernance(e),
      'governance.action_reversed': (e) => this.onGovernance(e),
      'governance.charter_amendment_proposed': (e) => this.onGovernance(e),
      'governance.charter_amendment_decided': (e) => this.onGovernance(e),
      'governance.challenge_decided': (e) => this.onGovernance(e),
      'governance.candidacy_disqualified': (e) => this.onGovernance(e),
      'governance.admin_alarm': (e) => this.onGovernance(e),
      // ---- civic reputation (cycle 2) — rank/badge/recognition events.
      'reputation.rank_awarded': (e) => this.onReputation(e),
      'reputation.badge_awarded': (e) => this.onReputation(e),
      'reputation.champion_awarded': (e) => this.onReputation(e),
      'reputation.points_earned': (e) => this.onReputation(e),
      'reputation.leaderboard_placed': (e) => this.onReputation(e),
      'heritage.mission_completed': (e) => this.onReputation(e),
      'heritage.programme_completed': (e) => this.onReputation(e),
      'heritage.milestone_reached': (e) => this.onReputation(e),
      'heritage.spotlight': (e) => this.onReputation(e),
      'campaign.started': (e) => this.onReputation(e),
      'campaign.milestone': (e) => this.onReputation(e),
      'campaign.awarded': (e) => this.onReputation(e),
      'campaign.completed': (e) => this.onReputation(e),
      'integrity.violation': (e) => this.onReputation(e),
      'integrity.appeal_decision': (e) => this.onReputation(e),
    };
  }

  // Reputation events are direct-to-user notifications — the payload
  // declares its audience; kind REPUTATION keeps pref toggles per-domain.
  private async onReputation(evt: OutboxEvent) {
    const p = evt.payload as Payload;
    const key = `${p.key ?? evt.eventType}:${evt.aggregateId}`;
    const userIds = (p.userIds as string[] | undefined) ?? [];
    for (const userId of userIds) {
      await this.dispatch.notify({
        userId,
        kind: 'REPUTATION',
        title: p.title as string,
        body: (p.body as string) ?? undefined,
        targetType: (p.targetType as TargetType | undefined) ?? 'USER',
        targetId: (p.targetId as string) ?? evt.aggregateId,
        dedupeKey: `${key}:${userId}`,
      });
    }
  }

  private readonly handlers: Record<string, Handler>;
  /**
   * Cross-cutting subscribers (CONNECT webhooks) that need EVERY event —
   * listener failures retry the outbox row like handler failures.
   */
  private readonly listeners: Handler[] = [];

  /** Subscribe to every outbox event after its handler — idempotent
   *  listeners only (fan-outs must dedupe on event id). */
  addListener(fn: Handler) {
    this.listeners.push(fn);
  }

  onModuleInit() {
    // Deliver pending deliveries + process outbox on every tick.
    this.timer = setInterval(() => void this.tick(), TICK_MS);
    void this.tick();
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  async tick() {
    if (this.running) return; // prevent overlapping ticks
    this.running = true;
    try {
      await this.dispatch.deliverDue();
      const events = await this.prisma.outboxEvent.findMany({
        where: { processedAt: null, attempts: { lt: MAX_ATTEMPTS } },
        orderBy: { occurredAt: 'asc' },
        take: BATCH,
      });
      for (const evt of events) {
        await this.process(evt);
      }
      await this.dispatch.deliverDue(); // flush notifications created this tick
    } finally {
      this.running = false;
    }
  }

  private async process(evt: OutboxEvent) {
    try {
      await this.handlers[evt.eventType]?.(evt);
      for (const listener of this.listeners) {
        await listener(evt);
      }
      await this.prisma.outboxEvent.update({
        where: { id: evt.id },
        data: { processedAt: new Date(), lastError: null },
      });
    } catch (e) {
      const dead = evt.attempts + 1 >= MAX_ATTEMPTS;
      await this.prisma.outboxEvent.update({
        where: { id: evt.id },
        data: {
          attempts: { increment: 1 },
          lastError: (e as Error).message.slice(0, 500),
          ...(dead ? { processedAt: new Date() } : {}),
        },
      });
      this.log.warn(`outbox ${evt.eventType} ${evt.id} attempt ${evt.attempts + 1}${dead ? ' — dead-lettered' : ''}: ${(e as Error).message}`);
    }
  }

  // ------------------------------------------------------------------
  // Handlers
  // ------------------------------------------------------------------

  private async onReportPublished(evt: OutboxEvent) {
    const report = await this.prisma.intelReport.findUnique({
      where: { id: evt.aggregateId },
      select: {
        id: true, publicRef: true, title: true, description: true,
        authorId: true, categoryId: true, subcategoryId: true, countryId: true,
        adminAreaId: true, localityId: true, landmarkId: true,
        country: { select: { iso2: true, name: true } },
        adminArea: { select: { name: true } },
        locality: { select: { name: true } },
        category: { select: { key: true, label: true } },
        author: { select: { handle: true, profile: { select: { displayName: true } } } },
      },
    });
    if (!report) return;
    const place = [report.locality?.name ?? report.adminArea?.name, report.country?.name]
      .filter(Boolean).join(', ') || 'your area';
    const headline = report.title ?? report.description.slice(0, 120);

    // --- realtime emits ---------------------------------------------------
    // intel room is permission-gated on join; feed:global only carries
    // reports from policy-free countries (restricted-country reports reach
    // their audience via geo-follow notifications instead).
    const evtBase = { type: 'intel.report.published', at: new Date().toISOString() };
    const rtPayload = {
      reportId: report.id, publicRef: report.publicRef, title: report.title,
      categoryKey: report.category?.key ?? null,
      countryIso2: report.country?.iso2 ?? null,
      verificationStatus: 'UNVERIFIED',
    };
    this.realtime.emitToRoom('intel', `intel:${report.id}`, { id: randomUUID(), ...evtBase, payload: rtPayload });
    const policy = report.countryId
      ? await this.prisma.countryAccessPolicy.findUnique({ where: { countryId: report.countryId }, select: { countryId: true } })
      : null;
    if (!policy) {
      this.realtime.emitToRoom('feed', 'feed:global', { id: randomUUID(), ...evtBase, payload: rtPayload });
    }

    // --- notification fan-out ---------------------------------------------
    // 1) geo followers — any level matching this report's chain, filtered by
    //    their categoryKeys + diplomatic access (not every local report
    //    becomes a push: recipients opt in per category + frequency).
    const geoFollows = await this.prisma.geoFollow.findMany({
      where: {
        OR: [
          ...(report.countryId ? [{ targetType: 'COUNTRY' as const, countryId: report.countryId }] : []),
          ...(report.adminAreaId ? [{ targetType: 'ADMIN_AREA' as const, adminAreaId: report.adminAreaId }] : []),
          ...(report.localityId ? [{ targetType: 'LOCALITY' as const, localityId: report.localityId }] : []),
          ...(report.landmarkId ? [{ targetType: 'LANDMARK' as const, landmarkId: report.landmarkId }] : []),
        ],
      },
      select: { userId: true, categoryKeys: true, frequency: true },
    });
    const catKey = report.category?.key ?? null;
    const seen = new Set<string>();
    for (const f of geoFollows) {
      if (f.userId === report.authorId || seen.has(f.userId)) continue;
      seen.add(f.userId);
      if (f.categoryKeys.length && catKey && !f.categoryKeys.includes(catKey)) continue;
      if (!(await this.canAccess(f.userId, report.countryId))) continue;
      await this.dispatch.notify({
        userId: f.userId, kind: 'LOCATION_ALERT',
        title: `New report in ${place}`,
        body: headline,
        targetType: 'REPORT', targetId: report.id,
        dedupeKey: `loc:${report.id}:${f.userId}`,
        frequency: f.frequency,
      });
    }

    // 2) topic followers — category (+ optional subcategory) subscriptions.
    if (report.categoryId) {
      const topicFollows = await this.prisma.categoryFollow.findMany({
        where: {
          categoryId: report.categoryId,
          OR: [{ subcategoryId: null }, { subcategoryId: report.subcategoryId }],
        },
        select: { userId: true, frequency: true },
      });
      for (const f of topicFollows) {
        if (f.userId === report.authorId || seen.has(f.userId)) continue;
        seen.add(f.userId);
        if (!(await this.canAccess(f.userId, report.countryId))) continue;
        await this.dispatch.notify({
          userId: f.userId, kind: 'TOPIC_ALERT',
          title: `New ${report.category?.label ?? 'topic'} report`,
          body: headline,
          targetType: 'REPORT', targetId: report.id,
          dedupeKey: `topic:${report.id}:${f.userId}`,
          frequency: f.frequency,
        });
      }
    }

    // 3) author's followers — "intel update" from a correspondent they follow.
    if (report.authorId) {
      const followers = await this.prisma.userFollow.findMany({
        where: { followedId: report.authorId },
        select: { followerId: true },
      });
      const name = report.author?.profile?.displayName ?? `@${report.author?.handle ?? 'unknown'}`;
      for (const f of followers) {
        if (!(await this.canAccess(f.followerId, report.countryId))) continue;
        await this.dispatch.notify({
          userId: f.followerId, kind: 'REPORT_UPDATE',
          title: `${name} reported: ${headline.slice(0, 80)}`,
          targetType: 'REPORT', targetId: report.id,
          dedupeKey: `update:${report.id}:${f.followerId}`,
        });
      }
    }
  }

  private async onReportRemoved(evt: OutboxEvent) {
    this.realtime.emitToRoom('intel', `intel:${evt.aggregateId}`, {
      id: randomUUID(), type: 'intel.report.removed', at: new Date().toISOString(),
      payload: { reportId: evt.aggregateId },
    });
  }

  private async onVerificationChanged(evt: OutboxEvent) {
    const report = await this.prisma.intelReport.findUnique({
      where: { id: evt.aggregateId },
      select: { id: true, publicRef: true, title: true, description: true, authorId: true },
    });
    if (!report?.authorId) return;
    const p = evt.payload as Payload;
    // Humanize the enum for the notification surface ("False or retracted").
    const label = (s: unknown) => String(s).charAt(0) + String(s).slice(1).toLowerCase().replace(/_/g, ' ');
    await this.dispatch.notify({
      userId: report.authorId, kind: 'VERIFICATION',
      title: `Verification status: ${label(p.to)}`,
      body: `${report.publicRef} moved ${label(p.from)} → ${label(p.to)}${p.decidedBy ? '' : ''}`.trim(),
      targetType: 'REPORT', targetId: report.id,
      dedupeKey: `ver:${report.id}:${p.from}→${p.to}`,
    });
    this.realtime.emitToRoom('intel', `intel:${report.id}`, {
      id: randomUUID(), type: 'intel.report.verification_changed',
      at: new Date().toISOString(),
      payload: { reportId: report.id, from: p.from, to: p.to },
    });
  }

  private async onCommentAdded(evt: OutboxEvent) {
    const p = evt.payload as Payload;
    const report = await this.prisma.intelReport.findUnique({
      where: { id: evt.aggregateId },
      select: { id: true, publicRef: true, authorId: true },
    });
    if (!report) return;
    const actor = await this.userName(p.authorId as string);
    const comment = await this.prisma.comment.findUnique({
      where: { id: p.commentId as string },
      select: { body: true, parent: { select: { authorId: true } } },
    });
    if (!comment) return;

    // Reply → parent comment author; top-level → report author. Never self.
    const parentAuthor = comment.parent?.authorId;
    if (parentAuthor && parentAuthor !== p.authorId) {
      await this.dispatch.notify({
        userId: parentAuthor, kind: 'REPLY',
        title: `${actor} replied to your comment`,
        body: comment.body.slice(0, 140),
        targetType: 'REPORT', targetId: report.id,
        dedupeKey: `reply:${p.commentId}`,
      });
    }
    if (!p.parentId && report.authorId && report.authorId !== p.authorId) {
      await this.dispatch.notify({
        userId: report.authorId, kind: 'COMMENT',
        title: `${actor} commented on your report`,
        body: comment.body.slice(0, 140),
        targetType: 'REPORT', targetId: report.id,
        dedupeKey: `comment:${p.commentId}`,
      });
    }
    this.realtime.emitToRoom('intel', `intel:${report.id}`, {
      id: randomUUID(), type: 'intel.comment.added', at: new Date().toISOString(),
      payload: { reportId: report.id, commentId: p.commentId, parentId: p.parentId ?? null },
    });
  }

  private async onReaction(evt: OutboxEvent) {
    const p = evt.payload as Payload;
    if (p.targetType !== 'REPORT') return;
    const report = await this.prisma.intelReport.findUnique({
      where: { id: p.targetId as string },
      select: { id: true, publicRef: true, authorId: true },
    });
    if (!report?.authorId || report.authorId === p.actorId) return;
    const day = new Date(evt.occurredAt).toISOString().slice(0, 10);
    await this.dispatch.notify({
      userId: report.authorId, kind: 'REACTION',
      title: `${await this.userName(p.actorId as string)} reacted ${p.kind} to your report`,
      targetType: 'REPORT', targetId: report.id,
      // day-bucketed — unreact/react cycles can't spam the same day
      dedupeKey: `reaction:${report.id}:${p.actorId}:${p.kind}:${day}`,
    });
    this.realtime.emitToRoom('intel', `intel:${report.id}`, {
      id: randomUUID(), type: 'intel.reaction.added', at: new Date().toISOString(),
      payload: { reportId: report.id, kind: p.kind },
    });
  }

  private async onRepost(evt: OutboxEvent) {
    const p = evt.payload as Payload;
    const report = await this.prisma.intelReport.findUnique({
      where: { id: p.reportId as string },
      select: { id: true, publicRef: true, authorId: true, title: true },
    });
    if (!report?.authorId || report.authorId === p.actorId) return;
    await this.dispatch.notify({
      userId: report.authorId, kind: 'REPOST',
      title: `${await this.userName(p.actorId as string)} reposted your report`,
      body: report.title ?? undefined,
      targetType: 'REPORT', targetId: report.id,
      dedupeKey: `repost:${report.id}:${p.actorId}`,
    });
  }

  private async onFollow(evt: OutboxEvent) {
    const p = evt.payload as Payload;
    await this.dispatch.notify({
      userId: p.followedId as string, kind: 'FOLLOW',
      title: `${await this.userName(p.followerId as string)} started following you`,
      targetType: 'USER', targetId: p.followerId as string,
      dedupeKey: `follow:${p.followedId}:${p.followerId}`,
    });
  }

  private async onIncidentResolved(evt: OutboxEvent) {
    const incident = await this.prisma.incident.findUnique({
      where: { id: evt.aggregateId },
      select: {
        id: true, title: true, status: true, countryId: true, adminAreaId: true,
        category: { select: { key: true } },
        adminArea: { select: { countryId: true } },
      },
    });
    if (!incident) return;
    // Cascade: a country-wide incident reaches followers of any area inside
    // it; an admin-area incident reaches locality/landmark followers within
    // it — plus country-level followers of the containing country.
    const or: Prisma.GeoFollowWhereInput[] = [];
    if (incident.countryId) {
      or.push(
        { targetType: 'COUNTRY', countryId: incident.countryId },
        { targetType: 'ADMIN_AREA', adminArea: { countryId: incident.countryId } },
        { targetType: 'LOCALITY', locality: { countryId: incident.countryId } },
        { targetType: 'LANDMARK', landmark: { adminArea: { countryId: incident.countryId } } },
        { targetType: 'LANDMARK', landmark: { locality: { countryId: incident.countryId } } },
      );
    }
    if (incident.adminAreaId) {
      or.push(
        { targetType: 'ADMIN_AREA', adminAreaId: incident.adminAreaId },
        { targetType: 'LOCALITY', locality: { adminAreaId: incident.adminAreaId } },
        { targetType: 'LANDMARK', landmark: { adminAreaId: incident.adminAreaId } },
        { targetType: 'LANDMARK', landmark: { locality: { adminAreaId: incident.adminAreaId } } },
      );
      if (incident.adminArea?.countryId) {
        or.push({ targetType: 'COUNTRY', countryId: incident.adminArea.countryId });
      }
    }
    const geoFollows = await this.prisma.geoFollow.findMany({
      where: { OR: or },
      select: { userId: true, categoryKeys: true, frequency: true },
    });
    const catKey = incident.category?.key ?? null;
    for (const f of new Map(geoFollows.map((g) => [g.userId, g])).values()) {
      if (f.categoryKeys.length && catKey && !f.categoryKeys.includes(catKey)) continue;
      if (!(await this.canAccess(f.userId, incident.countryId ?? incident.adminArea?.countryId ?? null))) continue;
      await this.dispatch.notify({
        userId: f.userId, kind: 'INCIDENT_RESOLVED',
        title: `Incident ${incident.status.toLowerCase()}: ${incident.title}`,
        targetType: 'INCIDENT', targetId: incident.id,
        dedupeKey: `incident:${incident.id}:${incident.status}:${f.userId}`,
        frequency: f.frequency,
      });
    }
    // Incident-room followers are the most precise audience — they're opted
    // in to this specific incident, independent of geo follows.
    await this.notifyIncidentFollowers(incident.id, {
      kind: 'INCIDENT_RESOLVED',
      title: `Incident ${incident.status.toLowerCase()}: ${incident.title}`,
      dedupePrefix: `incident-follow:${incident.id}:${incident.status}`,
    });
    this.realtime.emitToRoom('live', 'live:global', {
      id: randomUUID(), type: 'incident.resolved', at: new Date().toISOString(),
      payload: { incidentId: incident.id, title: incident.title, status: incident.status },
    });
    this.realtime.emitToRoom('live', `incident:${incident.id}`, {
      id: randomUUID(), type: 'incident.resolved', at: new Date().toISOString(),
      payload: { incidentId: incident.id, status: incident.status },
    });
  }

  /** Non-terminal lifecycle moves (e.g. DEVELOPING → ACTIVE) — room followers. */
  private async onIncidentStatusChanged(evt: OutboxEvent) {
    const incident = await this.prisma.incident.findUnique({
      where: { id: evt.aggregateId },
      select: { id: true, title: true, status: true, countryId: true },
    });
    if (!incident) return;
    const p = evt.payload as Payload;
    await this.notifyIncidentFollowers(incident.id, {
      kind: 'INCIDENT',
      title: `${incident.title} — status ${String(p.from).toLowerCase()} → ${String(p.to).toLowerCase()}`,
      dedupePrefix: `incident-follow:${incident.id}:${p.from}→${p.to}`,
    });
    this.realtime.emitToRoom('live', `incident:${incident.id}`, {
      id: randomUUID(), type: 'incident.status_changed', at: new Date().toISOString(),
      payload: { incidentId: incident.id, from: p.from, to: p.to },
    });
  }

  /** A report was attached to the room — followers asked for exactly this. */
  private async onIncidentReportLinked(evt: OutboxEvent) {
    const p = evt.payload as Payload;
    await this.notifyIncidentFollowers(evt.aggregateId, {
      kind: 'INCIDENT',
      title: `New report linked: ${p.title ?? 'incident'}`,
      body: (p.reportTitle as string) ?? (p.reportRef as string) ?? undefined,
      dedupePrefix: `incident-follow:${evt.aggregateId}:link:${p.reportRef}`,
    });
    this.realtime.emitToRoom('live', `incident:${evt.aggregateId}`, {
      id: randomUUID(), type: 'incident.report_linked', at: new Date().toISOString(),
      payload: { incidentId: evt.aggregateId, reportRef: p.reportRef },
    });
  }

  /** Staff room update. */
  private async onIncidentUpdatePosted(evt: OutboxEvent) {
    const p = evt.payload as Payload;
    await this.notifyIncidentFollowers(evt.aggregateId, {
      kind: 'INCIDENT',
      title: `Update: ${p.title ?? 'incident'}`,
      body: (p.excerpt as string) ?? undefined,
      dedupePrefix: `incident-follow:${evt.aggregateId}:update:${evt.id}`,
      skipUserId: p.by as string | undefined,
    });
    this.realtime.emitToRoom('live', `incident:${evt.aggregateId}`, {
      id: randomUUID(), type: 'incident.update_posted', at: new Date().toISOString(),
      payload: { incidentId: evt.aggregateId },
    });
  }

  /** Discussion activity — keeps room followers in the loop (replies still
   *  reach the parent author through the same helper). */
  private async onIncidentComment(evt: OutboxEvent) {
    const p = evt.payload as Payload;
    const comment = await this.prisma.comment.findUnique({
      where: { id: p.commentId as string },
      select: { body: true, parent: { select: { authorId: true } } },
    });
    if (!comment) return;
    const actor = await this.userName(p.authorId as string);
    const parentAuthor = comment.parent?.authorId;
    if (parentAuthor && parentAuthor !== p.authorId) {
      await this.dispatch.notify({
        userId: parentAuthor, kind: 'REPLY',
        title: `${actor} replied in an incident room`,
        body: comment.body.slice(0, 140),
        targetType: 'INCIDENT', targetId: evt.aggregateId,
        dedupeKey: `ireply:${p.commentId}`,
      });
    }
    await this.notifyIncidentFollowers(evt.aggregateId, {
      kind: 'INCIDENT',
      title: `New discussion in an incident you follow`,
      body: comment.body.slice(0, 140),
      dedupePrefix: `incident-follow:${evt.aggregateId}:comment:${p.commentId}`,
      skipUserId: p.authorId as string | undefined,
    });
    this.realtime.emitToRoom('live', `incident:${evt.aggregateId}`, {
      id: randomUUID(), type: 'incident.comment.added', at: new Date().toISOString(),
      payload: { incidentId: evt.aggregateId, commentId: p.commentId },
    });
  }

  /** Fan-out to IncidentFollow rows — each follower's own frequency applies
   *  (dispatch defers DIGEST, drops MUTED); diplomatic access still gates. */
  private async notifyIncidentFollowers(
    incidentId: string,
    opts: {
      kind: 'INCIDENT' | 'INCIDENT_RESOLVED';
      title: string;
      body?: string;
      dedupePrefix: string;
      skipUserId?: string;
    },
  ) {
    const incident = await this.prisma.incident.findUnique({
      where: { id: incidentId }, select: { countryId: true },
    });
    const follows = await this.prisma.incidentFollow.findMany({
      where: { incidentId },
      select: { userId: true, frequency: true },
    });
    for (const f of follows) {
      if (opts.skipUserId && f.userId === opts.skipUserId) continue;
      if (!(await this.canAccess(f.userId, incident?.countryId ?? null))) continue;
      await this.dispatch.notify({
        userId: f.userId, kind: opts.kind,
        title: opts.title, body: opts.body,
        targetType: 'INCIDENT', targetId: incidentId,
        dedupeKey: `${opts.dedupePrefix}:${f.userId}`,
        frequency: f.frequency,
      });
    }
  }

  private async onContentReported(evt: OutboxEvent) {
    const staff = await this.prisma.user.findMany({
      where: { role: { in: ['MODERATOR', 'PLATFORM_ADMIN'] }, status: 'ACTIVE', deletedAt: null },
      select: { id: true },
    });
    const p = evt.payload as Payload;
    for (const s of staff) {
      await this.dispatch.notify({
        userId: s.id, kind: 'SYSTEM',
        title: `Content reported — ${p.reason}`,
        targetType: (p.targetType as 'REPORT') ?? 'REPORT',
        targetId: p.targetId as string,
        dedupeKey: `mod:${evt.id}:${s.id}`,
      });
    }
  }

  /** Async AI triage — runs the advisory analysis off the request path,
   *  stores the result, notifies the requester. Advisory only: nothing
   *  here changes report state. */
  private async onAiTriageRequested(evt: OutboxEvent) {
    const p = evt.payload as Payload;
    const requestedBy = (p.requestedBy as string) ?? null;
    const { resultId, publicRef } = await this.ai.runTriage(evt.aggregateId, requestedBy);
    if (requestedBy) {
      await this.dispatch.notify({
        userId: requestedBy, kind: 'AI_TRIAGE',
        title: `AI triage ready — ${publicRef}`,
        body: 'Advisory analysis complete. Suggestions only — human review decides.',
        targetType: 'REPORT', targetId: evt.aggregateId,
        dedupeKey: `aitriage:${resultId}:${requestedBy}`,
      });
    }
  }

  /** Briefing window fired — notify the owner their briefing is ready. */
  private async onBriefingReady(evt: OutboxEvent) {
    const p = evt.payload as Payload;
    const userId = p.userId as string;
    const kind = String(p.kind ?? 'MANUAL').toLowerCase();
    const label = kind === 'weekly' ? 'weekly digest' : `${kind} briefing`;
    await this.dispatch.notify({
      userId, kind: 'BRIEFING',
      title: `Your ${label} is ready`,
      body: 'Developments, followed incidents and trending subjects — all sourced.',
      targetType: 'BRIEFING', targetId: (p.briefingId as string) ?? evt.id,
      dedupeKey: `briefing:${evt.id}:${userId}`,
    });
    this.realtime.emitToRoom('live', `user:${userId}`, {
      id: randomUUID(), type: 'briefing.ready', at: new Date().toISOString(),
      payload: { kind: p.kind },
    });
  }

  // ------------------------------------------------------------------
  // Governance lifecycle — one handler, audience declared in the payload.
  // Every GOVERNANCE notification rides the outbox: the emit is part of
  // the state-change transaction, the relay retries failures, and
  // dispatch.notify still applies per-kind toggles, quiet hours and the
  // per-user dedupe key.

  private async onGovernance(evt: OutboxEvent) {
    const p = evt.payload as Payload;
    const key = `${p.key ?? evt.eventType}:${evt.aggregateId}`;
    const base = {
      kind: 'GOVERNANCE' as const,
      title: p.title as string, body: (p.body as string) ?? undefined,
      targetType: (p.targetType as TargetType | undefined) ?? ('ELECTION' as const),
      targetId: (p.targetId as string) ?? evt.aggregateId,
    };
    const skip = new Set((p.excludeUserIds as string[] | undefined) ?? []);

    // A payload may carry a domain target instead of a pre-resolved geo
    // node (e.g. a moderation case knows only its targetType/targetId).
    // Resolve it through the jurisdiction engine — the same path the
    // sheriff console uses — so audience routing stays consistent.
    let node = (p.node ?? null) as { countryId?: string; adminAreaId?: string | null; localityId?: string | null } | null;
    if (!node && p.target) {
      const t = p.target as { targetType: string; targetId: string };
      const snap = await this.jurisdiction.snapshot(t.targetType, t.targetId).catch(() => null);
      node = snap?.node ?? null;
    }

    let userIds: string[] = [];
    switch (p.audience) {
      case 'followers': {
        node = node ?? {};
        const followers = await this.prisma.geoFollow.findMany({
          where: {
            OR: [
              ...(node.countryId ? [{ countryId: node.countryId }] : []),
              ...(node.adminAreaId ? [{ adminAreaId: node.adminAreaId }] : []),
              ...(node.localityId ? [{ localityId: node.localityId }] : []),
            ],
          },
          select: { userId: true }, distinct: ['userId'], take: 500,
        });
        userIds = followers.map((f) => f.userId);
        break;
      }
      case 'users':
        userIds = (p.userIds as string[] | undefined) ?? [];
        break;
      case 'electoral_admins': {
        const admins = await this.prisma.user.findMany({
          where: { role: 'ELECTORAL_ADMIN', status: 'ACTIVE' },
          select: { id: true }, take: 50,
        });
        userIds = admins.map((a) => a.id);
        break;
      }
      case 'platform_admins': {
        const admins = await this.prisma.user.findMany({
          where: { role: { in: ['PLATFORM_ADMIN', 'SUPER_ADMIN'] }, status: 'ACTIVE' },
          select: { id: true }, take: 50,
        });
        userIds = admins.map((a) => a.id);
        break;
      }
      case 'commissioners': {
        // Covering ACTIVE commissions — the case's node plus its wider
        // ancestors (a locality case also reaches the area + country seat).
        // No resolved country → no fan-out at all: a bare countryId-less
        // query would match every ACTIVE commission on the platform.
        if (!node?.countryId) return;
        const ancestorAreas = node.adminAreaId ? await this.ancestorAreaIds(node.adminAreaId) : new Set<string>();
        const commissions = await this.prisma.sheriffCommission.findMany({
          where: {
            status: 'ACTIVE', countryId: node.countryId ?? undefined,
            OR: [
              { level: 'COUNTRY' },
              ...(node.adminAreaId ? [{ level: 'ADMIN_AREA' as const, adminAreaId: { in: [...ancestorAreas] } }] : []),
              ...(node.localityId ? [{ level: 'LOCALITY' as const, localityId: node.localityId }] : []),
            ],
          },
          select: { userId: true }, take: 100,
        });
        userIds = commissions.map((c) => c.userId);
        break;
      }
      default:
        return;
    }

    for (const userId of userIds) {
      if (skip.has(userId)) continue;
      await this.dispatch.notify({
        ...base, userId,
        dedupeKey: `${key}:${userId}`,
      }).catch(() => undefined);
    }
  }

  /** Inclusive ancestor walk for ADMIN_AREA commissions covering a child node. */
  private async ancestorAreaIds(areaId: string): Promise<Set<string>> {
    const seen = new Set<string>([areaId]);
    let cur = areaId;
    for (let depth = 0; depth < 20; depth++) {
      const a = await this.prisma.administrativeArea.findUnique({
        where: { id: cur }, select: { parentId: true },
      });
      if (!a?.parentId || seen.has(a.parentId)) break;
      seen.add(a.parentId);
      cur = a.parentId;
    }
    return seen;
  }

  // ------------------------------------------------------------------

  private async canAccess(userId: string, countryId: string | null) {
    const r = await this.diplomatic.checkAccess({ id: userId } as never, countryId);
    return r.allowed;
  }

  private async userName(userId: string): Promise<string> {
    const u = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { handle: true, profile: { select: { displayName: true } } },
    });
    return u?.profile?.displayName ?? `@${u?.handle ?? 'someone'}`;
  }
}
