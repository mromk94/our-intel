import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { MarketplaceCategory, MarketplaceListingStatus, User } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { CursorQueryDto, paginateById } from '../../common/pagination/cursor';
import { CONNECT_SCOPES } from '../connect/scope-registry';
import { ConnectionsService } from '../connect/connections.service';

/* ------------------------------------------------------------------ */
/* CONNECT-19 — Agent Marketplace.                                     */
/*                                                                     */
/* Developers publish listings for their agents; users discover,       */
/* inspect the pre-install disclosure (scopes, data access,            */
/* capabilities, background activity, external dependencies) and       */
/* install — which is just `connections.establish` under the hood, so  */
/* EVERY marketplace agent runs through the normal CONNECT             */
/* authorization + execution pipeline. No side channels.               */
/*                                                                     */
/* Lifecycle: DRAFT → IN_REVIEW → PUBLISHED (staff decision) with      */
/* REJECTED and SUSPENDED branches. Suspending a listing also          */
/* suspends the underlying ConnectAgent — tokens die, installs stop.   */
/*                                                                     */
/* priceModel/priceCents/revenueShareBps are schema-reserved for paid  */
/* agents + developer revenue share — FREE only until stable.          */
/* ------------------------------------------------------------------ */

export const MARKETPLACE_CATEGORIES: readonly { key: MarketplaceCategory; label: string; blurb: string }[] = [
  { key: 'ROUTE_SCOUT', label: 'Route Scout', blurb: 'Daily commute intelligence, road disruptions and route monitoring' },
  { key: 'NEIGHBOURHOOD_WATCH', label: 'Neighbourhood Watch', blurb: 'Local incident monitoring and community intelligence' },
  { key: 'RESEARCH_AGENT', label: 'Research Agent', blurb: 'Investigates reports, finds related incidents and independent sources' },
  { key: 'COMMUNITY_REPORTER', label: 'Community Reporter', blurb: 'Helps prepare and submit structured reports' },
  { key: 'INFRASTRUCTURE_WATCH', label: 'Infrastructure Watch', blurb: 'Monitors power, water, telecoms, roads and other infrastructure' },
  { key: 'TRAVEL_INTELLIGENCE', label: 'Travel Intelligence', blurb: 'Destinations, local incidents and travel-related intelligence' },
];

const LISTING_CARD = {
  id: true, agentId: true, category: true, tagline: true, icon: true,
  version: true, installCount: true, ratingAvg: true, ratingCount: true,
  publishedAt: true,
  agent: { select: { id: true, name: true, provider: true, agentType: true, status: true } },
  developer: { select: { id: true, displayName: true, verified: true } },
} as const;

const LISTING_DETAIL = {
  ...LISTING_CARD,
  description: true, capabilities: true, dataAccess: true,
  requestedScopes: true, preset: true, backgroundActivity: true,
  externalDeps: true, status: true, changelog: true, priceModel: true,
  createdAt: true, updatedAt: true,
  developer: { select: { id: true, userId: true, displayName: true, bio: true, website: true, verified: true } },
} as const;

export class MarketplaceError extends BadRequestException {
  constructor(code: string, message: string) {
    super({ code, message });
  }
}

@Injectable()
export class MarketplaceService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly connections: ConnectionsService,
  ) {}

  /* ------------------------------------------------------------- reads */

  categories() {
    return MARKETPLACE_CATEGORIES;
  }

  /** Public directory — PUBLISHED listings only, filter + sort. */
  async directory(q: {
    category?: MarketplaceCategory; search?: string;
    sort?: 'rating' | 'installs' | 'newest'; limit?: number;
  }) {
    const where = {
      status: 'PUBLISHED' as const,
      ...(q.category ? { category: q.category } : {}),
      ...(q.search
        ? {
            OR: [
              { tagline: { contains: q.search, mode: 'insensitive' as const } },
              { description: { contains: q.search, mode: 'insensitive' as const } },
              { agent: { name: { contains: q.search, mode: 'insensitive' as const } } },
              { developer: { displayName: { contains: q.search, mode: 'insensitive' as const } } },
            ],
          }
        : {}),
    };
    const orderBy =
      q.sort === 'rating' ? [{ ratingAvg: 'desc' as const }, { ratingCount: 'desc' as const }, { id: 'desc' as const }]
      : q.sort === 'installs' ? [{ installCount: 'desc' as const }, { id: 'desc' as const }]
      : [{ publishedAt: 'desc' as const }, { id: 'desc' as const }];
    const [items, total] = await Promise.all([
      this.prisma.agentListing.findMany({ where, orderBy, take: q.limit ?? 50, select: LISTING_CARD }),
      this.prisma.agentListing.count({ where }),
    ]);
    return { items, total };
  }

  /**
   * Public detail — the full pre-install disclosure. Scope keys are
   * resolved against the registry so the UI can show what each grant
   * actually does, not opaque strings.
   */
  async detail(id: string, viewer?: { id: string; staff: boolean }) {
    const listing = await this.prisma.agentListing.findUnique({
      where: { id },
      select: {
        ...LISTING_DETAIL,
        versions: { orderBy: { createdAt: 'desc' as const }, take: 10 },
      },
    });
    if (!listing) throw new NotFoundException('Listing not found');
    const mine = viewer && (listing.developer as { userId?: string } | null)?.userId === viewer.id;
    if (listing.status !== 'PUBLISHED' && !mine && !viewer?.staff) {
      throw new NotFoundException('Listing not found');
    }
    const permissions = (listing.requestedScopes as string[]).map((key) => ({
      key,
      description: CONNECT_SCOPES[key]?.description ?? key,
      tier: CONNECT_SCOPES[key]?.tier ?? 'AUTO',
    }));
    return { ...listing, permissions };
  }

  /** Developer profile + their published listings. */
  async developerProfile(profileId: string) {
    const profile = await this.prisma.agentDeveloperProfile.findUnique({
      where: { id: profileId },
      include: {
        listings: {
          where: { status: 'PUBLISHED' },
          orderBy: { installCount: 'desc' },
          select: LISTING_CARD,
        },
      },
    });
    if (!profile) throw new NotFoundException('Developer not found');
    return profile;
  }

  /* ---------------------------------------------------------- install */

  /**
   * Install = connect. The listing's declared scopes/preset become the
   * grant — the agent enters through the same OAuth-grade connection
   * pipeline as a manually-connected agent, and the connection is
   * stamped with the listing for analytics + removal.
   */
  async install(user: User, listingId: string) {
    const listing = await this.prisma.agentListing.findUnique({ where: { id: listingId } });
    if (!listing || listing.status !== 'PUBLISHED') {
      throw new NotFoundException('Listing not found');
    }
    const connection = await this.connections.establish(user, {
      agentId: listing.agentId,
      scopes: listing.requestedScopes.length ? listing.requestedScopes : undefined,
      preset: listing.preset ?? undefined,
      auditAction: 'marketplace.install',
    });
    await this.prisma.$transaction([
      this.prisma.connectConnection.update({
        where: { id: connection.id },
        data: { installedListingId: listing.id },
      }),
      this.prisma.agentListing.update({
        where: { id: listing.id },
        data: { installCount: { increment: 1 } },
      }),
    ]);
    return { connection };
  }

  /** The user's installs — connections attributed to listings. */
  async installed(userId: string) {
    return this.prisma.connectConnection.findMany({
      where: { userId, installedListingId: { not: null } },
      orderBy: { connectedAt: 'desc' },
      select: {
        id: true, status: true, connectedAt: true, authorizedScopes: true,
        agent: { select: { id: true, name: true, provider: true, status: true } },
        installedListing: {
          select: {
            id: true, category: true, tagline: true, icon: true,
            version: true, status: true,
          },
        },
      },
    });
  }

  /* ---------------------------------------------------------- reviews */

  /** One review per installer — must have connected to the agent. */
  async review(user: User, listingId: string, rating: number, body?: string) {
    if (rating < 1 || rating > 5) throw new BadRequestException('rating must be 1–5');
    const listing = await this.prisma.agentListing.findUnique({ where: { id: listingId } });
    if (!listing || listing.status !== 'PUBLISHED') throw new NotFoundException('Listing not found');
    const installed = await this.prisma.connectConnection.findFirst({
      where: { userId: user.id, agentId: listing.agentId, installedListingId: listing.id },
    });
    if (!installed) {
      throw new MarketplaceError('NOT_INSTALLED', 'Install the agent before reviewing it');
    }
    await this.prisma.agentListingReview.upsert({
      where: { listingId_userId: { listingId, userId: user.id } },
      create: { listingId, userId: user.id, rating, body },
      update: { rating, body },
    });
    await this.recomputeRating(listingId);
    return this.reviews(listingId, {});
  }

  async reviews(listingId: string, q: CursorQueryDto) {
    const page = await paginateById(this.prisma.agentListingReview, q, {
      where: { listingId },
      include: { user: { select: { handle: true, profile: { select: { displayName: true, avatarUrl: true } } } } },
    });
    return { items: page.items, meta: { nextCursor: page.nextCursor } };
  }

  async deleteReview(user: User, reviewId: string) {
    const r = await this.prisma.agentListingReview.findUnique({ where: { id: reviewId } });
    if (!r || r.userId !== user.id) throw new NotFoundException('Review not found');
    await this.prisma.agentListingReview.delete({ where: { id: reviewId } });
    await this.recomputeRating(r.listingId);
    return { deleted: true };
  }

  /** Developer reply to a review on their own listing. */
  async reply(user: User, reviewId: string, reply: string) {
    const r = await this.prisma.agentListingReview.findUnique({
      where: { id: reviewId },
      include: { listing: { include: { developer: true } } },
    });
    if (!r) throw new NotFoundException('Review not found');
    if (r.listing.developer.userId !== user.id) throw new ForbiddenException('Not your listing');
    return this.prisma.agentListingReview.update({
      where: { id: reviewId },
      data: { developerReply: reply, repliedAt: new Date() },
    });
  }

  private async recomputeRating(listingId: string) {
    const agg = await this.prisma.agentListingReview.aggregate({
      where: { listingId }, _avg: { rating: true }, _count: true,
    });
    await this.prisma.agentListing.update({
      where: { id: listingId },
      data: { ratingAvg: agg._avg.rating ?? 0, ratingCount: agg._count },
    });
  }

  /* ----------------------------------------------------- developer ops */

  async upsertDeveloperProfile(user: User, dto: { displayName: string; bio?: string; website?: string }) {
    return this.prisma.agentDeveloperProfile.upsert({
      where: { userId: user.id },
      create: { userId: user.id, ...dto },
      update: dto,
    });
  }

  async myDeveloperProfile(user: User) {
    const profile = await this.prisma.agentDeveloperProfile.findUnique({
      where: { userId: user.id },
      include: { listings: { orderBy: { createdAt: 'desc' }, select: { ...LISTING_CARD, status: true } } },
    });
    return profile;
  }

  /** Publish a listing for an agent the user developed. */
  async createListing(user: User, dto: {
    agentId: string; category: MarketplaceCategory; tagline: string; description: string;
    icon?: string; capabilities?: string[]; dataAccess?: string[];
    requestedScopes: string[]; preset?: string; backgroundActivity?: string;
    externalDeps?: string[]; version: string; changelog?: string;
  }) {
    const agent = await this.prisma.connectAgent.findUnique({ where: { id: dto.agentId } });
    if (!agent || agent.developerId !== user.id) {
      throw new ForbiddenException('You can only list agents you registered');
    }
    this.assertScopesValid(dto.requestedScopes);
    const profile = await this.requireProfile(user.id);
    const existing = await this.prisma.agentListing.findUnique({ where: { agentId: agent.id } });
    if (existing) throw new MarketplaceError('ALREADY_LISTED', 'This agent already has a listing — update it instead');
    return this.prisma.agentListing.create({
      data: {
        agentId: agent.id, developerId: profile.id,
        category: dto.category, tagline: dto.tagline, description: dto.description,
        icon: dto.icon, capabilities: dto.capabilities ?? [], dataAccess: dto.dataAccess ?? [],
        requestedScopes: dto.requestedScopes, preset: dto.preset,
        backgroundActivity: dto.backgroundActivity, externalDeps: dto.externalDeps ?? [],
        version: dto.version, changelog: dto.changelog,
        versions: { create: { version: dto.version, changelog: dto.changelog, requestedScopes: dto.requestedScopes } },
      },
      include: { agent: { select: { id: true, name: true } } },
    });
  }

  async updateListing(user: User, listingId: string, dto: Partial<{
    category: MarketplaceCategory; tagline: string; description: string; icon: string;
    capabilities: string[]; dataAccess: string[]; requestedScopes: string[];
    preset: string; backgroundActivity: string; externalDeps: string[];
  }>) {
    const listing = await this.ownListing(user, listingId);
    if (listing.status === 'SUSPENDED') {
      throw new MarketplaceError('LISTING_SUSPENDED', 'Suspended listings are staff-managed — appeal via support');
    }
    if (dto.requestedScopes) this.assertScopesValid(dto.requestedScopes);
    return this.prisma.agentListing.update({ where: { id: listingId }, data: dto });
  }

  /** DRAFT/REJECTED → IN_REVIEW — the staff gate before PUBLISHED. */
  async submit(user: User, listingId: string) {
    const listing = await this.ownListing(user, listingId);
    if (!['DRAFT', 'REJECTED', 'PUBLISHED'].includes(listing.status)) {
      throw new MarketplaceError('BAD_STATE', `Cannot submit from ${listing.status}`);
    }
    if (!listing.requestedScopes.length && !listing.preset) {
      throw new MarketplaceError('NO_PERMISSIONS', 'Declare requestedScopes or a preset before submitting');
    }
    return this.prisma.agentListing.update({
      where: { id: listingId },
      data: { status: 'IN_REVIEW', reviewNote: null },
    });
  }

  /** New version — snapshots the release; a PUBLISHED listing re-enters review. */
  async release(user: User, listingId: string, dto: { version: string; changelog?: string; requestedScopes?: string[] }) {
    const listing = await this.ownListing(user, listingId);
    if (dto.requestedScopes) this.assertScopesValid(dto.requestedScopes);
    await this.prisma.agentListingVersion.create({
      data: {
        listingId, version: dto.version, changelog: dto.changelog,
        requestedScopes: dto.requestedScopes ?? listing.requestedScopes,
      },
    });
    return this.prisma.agentListing.update({
      where: { id: listingId },
      data: {
        version: dto.version, changelog: dto.changelog,
        ...(dto.requestedScopes ? { requestedScopes: dto.requestedScopes } : {}),
        ...(listing.status === 'PUBLISHED' ? { status: 'IN_REVIEW' as MarketplaceListingStatus } : {}),
      },
    });
  }

  /** Pull a listing back to DRAFT — removes it from the directory. */
  async unpublish(user: User, listingId: string) {
    const listing = await this.ownListing(user, listingId);
    if (listing.status === 'SUSPENDED') {
      throw new MarketplaceError('LISTING_SUSPENDED', 'Suspended listings are staff-managed');
    }
    return this.prisma.agentListing.update({
      where: { id: listingId },
      data: { status: 'DRAFT', publishedAt: null },
    });
  }

  /** Developer-side usage analytics for one listing. */
  async analytics(user: User, listingId: string) {
    const listing = await this.ownListing(user, listingId);
    const since = new Date(Date.now() - 30 * 86_400_000);
    const [activeInstalls, executions, failedExecutions, reviews] = await Promise.all([
      this.prisma.connectConnection.count({
        where: { installedListingId: listingId, status: 'ACTIVE' },
      }),
      this.prisma.connectActivity.count({
        where: { agentId: listing.agentId, createdAt: { gte: since } },
      }),
      this.prisma.connectActivity.count({
        where: { agentId: listing.agentId, createdAt: { gte: since }, executionStatus: { in: ['FAILED', 'DENIED'] } },
      }),
      this.prisma.agentListingReview.count({ where: { listingId } }),
    ]);
    return {
      installCount: listing.installCount,
      activeInstalls,
      ratingAvg: listing.ratingAvg,
      ratingCount: listing.ratingCount,
      reviews,
      executions30d: executions,
      failureRate30d: executions ? failedExecutions / executions : 0,
    };
  }

  /* --------------------------------------------------------- staff ops */

  /** The review queue — listings waiting on a trust decision. */
  async reviewQueue(q: CursorQueryDto) {
    const page = await paginateById(this.prisma.agentListing, q, {
      where: { status: 'IN_REVIEW' },
      include: {
        agent: { select: { id: true, name: true, provider: true, status: true, createdAt: true } },
        developer: { select: { id: true, displayName: true, verified: true, user: { select: { handle: true, createdAt: true } } } },
      },
    });
    return { items: page.items, meta: { nextCursor: page.nextCursor } };
  }

  /** APPROVE → PUBLISHED · REJECT → REJECTED with a note back to the dev. */
  async reviewListing(staff: User, listingId: string, approve: boolean, note?: string) {
    const listing = await this.prisma.agentListing.findUnique({ where: { id: listingId } });
    if (!listing) throw new NotFoundException('Listing not found');
    if (listing.status !== 'IN_REVIEW') {
      throw new MarketplaceError('BAD_STATE', `Listing is ${listing.status}, not awaiting review`);
    }
    return this.prisma.agentListing.update({
      where: { id: listingId },
      data: {
        status: approve ? 'PUBLISHED' : 'REJECTED',
        reviewNote: note ?? null,
        reviewedAt: new Date(),
        reviewedById: staff.id,
        ...(approve ? { publishedAt: new Date() } : {}),
      },
    });
  }

  /**
   * Suspend — pulls the listing AND suspends the underlying agent:
   * existing connections lose their tokens at the credential layer,
   * new installs are impossible.
   */
  async suspend(staff: User, listingId: string, reason: string) {
    const listing = await this.prisma.agentListing.findUnique({ where: { id: listingId } });
    if (!listing) throw new NotFoundException('Listing not found');
    if (!['PUBLISHED', 'IN_REVIEW'].includes(listing.status)) {
      throw new MarketplaceError('BAD_STATE', `Only live listings can be suspended (status ${listing.status})`);
    }
    const [updated] = await this.prisma.$transaction([
      this.prisma.agentListing.update({
        where: { id: listingId },
        data: { status: 'SUSPENDED', suspendedAt: new Date(), suspendReason: reason },
      }),
      this.prisma.connectAgent.update({
        where: { id: listing.agentId },
        data: { status: 'SUSPENDED', statusReason: `Marketplace suspension: ${reason}`, statusById: staff.id, suspendedAt: new Date() },
      }),
    ]);
    return updated;
  }

  /** Reinstate — listing returns PUBLISHED and the agent reactivates. */
  async reinstate(staff: User, listingId: string) {
    const listing = await this.prisma.agentListing.findUnique({ where: { id: listingId } });
    if (!listing) throw new NotFoundException('Listing not found');
    if (listing.status !== 'SUSPENDED') {
      throw new MarketplaceError('BAD_STATE', `Listing is ${listing.status}, not suspended`);
    }
    const [updated] = await this.prisma.$transaction([
      this.prisma.agentListing.update({
        where: { id: listingId },
        data: { status: 'PUBLISHED', suspendedAt: null, suspendReason: null },
      }),
      this.prisma.connectAgent.update({
        where: { id: listing.agentId },
        data: { status: 'ACTIVE', statusReason: null, statusById: staff.id, suspendedAt: null },
      }),
    ]);
    return updated;
  }

  async verifyDeveloper(staff: User, profileId: string, verified: boolean) {
    const profile = await this.prisma.agentDeveloperProfile.findUnique({ where: { id: profileId } });
    if (!profile) throw new NotFoundException('Developer profile not found');
    return this.prisma.agentDeveloperProfile.update({
      where: { id: profileId },
      data: { verified },
    });
  }

  /* ------------------------------------------------------------ utils */

  private async requireProfile(userId: string) {
    const profile = await this.prisma.agentDeveloperProfile.findUnique({ where: { userId } });
    if (!profile) {
      throw new MarketplaceError('NO_PROFILE', 'Create your developer profile first (PUT /marketplace/developer/profile)');
    }
    return profile;
  }

  private async ownListing(user: User, listingId: string) {
    const listing = await this.prisma.agentListing.findUnique({
      where: { id: listingId },
      include: { developer: true },
    });
    if (!listing) throw new NotFoundException('Listing not found');
    if (listing.developer.userId !== user.id) throw new ForbiddenException('Not your listing');
    return listing;
  }

  private assertScopesValid(scopes: string[]) {
    const unknown = scopes.filter((s) => !CONNECT_SCOPES[s]);
    if (unknown.length) {
      throw new BadRequestException(`Unknown permission keys: ${unknown.join(', ')}`);
    }
  }
}
