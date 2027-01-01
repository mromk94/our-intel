import {
  BadRequestException, ConflictException, ForbiddenException,
  Injectable, NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';

export interface CharterArticle {
  ref: string;
  title: string;
  sections: { ref: string; text: string }[];
}

export interface DraftInput {
  title: string;
  body: string;
  articles: CharterArticle[];
  effectiveAt?: Date;
  changeNote?: string;
}

/**
 * Civic Charter — the versioned constitutional document. Invariants:
 *  - exactly one PUBLISHED version at a time; publishing supersedes it
 *  - PUBLISHED/SUPERSEDED rows are immutable (no silent overwrite)
 *  - amendments: any member proposes → platform admin decides →
 *    approval mints a new PUBLISHED version linked back to the amendment
 *  - the policy registry is machine-keyed separately from prose —
 *    charter text never compiles to permissions
 */
@Injectable()
export class CharterService {
  constructor(
    private readonly prisma: PrismaService,
  ) {}

  // ------------------------------------------------------------- reads

  /** The governing document — highest published version. */
  async current() {
    const v = await this.prisma.charterVersion.findFirst({
      where: { status: 'PUBLISHED' },
      orderBy: { version: 'desc' },
      include: { authorizedBy: { select: { handle: true } } },
    });
    if (!v) throw new NotFoundException('No published charter');
    return v;
  }

  /** Nullable current — for services that must not 404 before first publish. */
  async currentId(): Promise<string | null> {
    const v = await this.prisma.charterVersion.findFirst({
      where: { status: 'PUBLISHED' }, orderBy: { version: 'desc' }, select: { id: true },
    });
    return v?.id ?? null;
  }

  listVersions() {
    return this.prisma.charterVersion.findMany({
      orderBy: { version: 'desc' },
      select: {
        id: true, version: true, title: true, status: true,
        effectiveAt: true, publishedAt: true, changeNote: true, createdAt: true,
        authorizedBy: { select: { handle: true } },
      },
    });
  }

  async getVersion(version: number) {
    const v = await this.prisma.charterVersion.findFirst({
      where: { version, status: { in: ['PUBLISHED', 'SUPERSEDED'] } },
      include: { authorizedBy: { select: { handle: true } } },
    });
    if (!v) throw new NotFoundException(`Charter version ${version} not found`);
    return v;
  }

  /** Admin: full row incl. drafts (draft articles are not public). */
  async getVersionById(id: string) {
    const v = await this.prisma.charterVersion.findUnique({
      where: { id },
      include: { authorizedBy: { select: { handle: true } } },
    });
    if (!v) throw new NotFoundException('Charter version not found');
    return v;
  }

  listPolicies() {
    return this.prisma.governancePolicy.findMany({
      where: { status: 'ACTIVE' },
      orderBy: { articleRef: 'asc' },
    });
  }

  /** Member-facing: own amendment proposals. */
  myAmendments(userId: string) {
    return this.prisma.charterAmendment.findMany({
      where: { proposerId: userId },
      orderBy: { createdAt: 'desc' },
      include: {
        baseVersion: { select: { version: true, title: true } },
        createdVersion: { select: { version: true } },
      },
    });
  }

  // --------------------------------------------------------- drafts

  async createDraft(adminId: string, input: DraftInput) {
    this.assertArticles(input.articles);
    const max = await this.prisma.charterVersion.aggregate({ _max: { version: true } });
    const version = await this.prisma.charterVersion.create({
      data: {
        version: (max._max.version ?? 0) + 1,
        title: input.title, body: input.body,
        articles: input.articles as unknown as Prisma.InputJsonValue,
        effectiveAt: input.effectiveAt, changeNote: input.changeNote,
        authorizedById: adminId,
      },
    });
    await this.audit(adminId, 'governance.charter_drafted', version.id, { version: version.version });
    return { version };
  }

  /** Drafts are editable; anything published is frozen forever. */
  async updateDraft(adminId: string, versionId: string, input: Partial<DraftInput>) {
    const v = await this.mustVersion(versionId);
    if (v.status !== 'DRAFT') {
      throw new ConflictException('Published charter versions are immutable — amend instead');
    }
    if (input.articles) this.assertArticles(input.articles);
    const updated = await this.prisma.charterVersion.update({
      where: { id: versionId },
      data: {
        ...(input.title ? { title: input.title } : {}),
        ...(input.body ? { body: input.body } : {}),
        ...(input.articles ? { articles: input.articles as unknown as Prisma.InputJsonValue } : {}),
        ...(input.effectiveAt !== undefined ? { effectiveAt: input.effectiveAt } : {}),
        ...(input.changeNote !== undefined ? { changeNote: input.changeNote } : {}),
      },
    });
    await this.audit(adminId, 'governance.charter_draft_updated', versionId, { version: v.version });
    return { version: updated };
  }

  /** Publish — supersedes the current PUBLISHED version in one transaction. */
  async publish(adminId: string, versionId: string, effectiveAt?: Date) {
    const v = await this.mustVersion(versionId);
    if (v.status !== 'DRAFT') throw new ConflictException(`Version is ${v.status.toLowerCase()}, not draft`);
    const effective = effectiveAt ?? v.effectiveAt ?? new Date();
    const published = await this.prisma.$transaction(async (tx) => {
      await tx.charterVersion.updateMany({
        where: { status: 'PUBLISHED' }, data: { status: 'SUPERSEDED' },
      });
      return tx.charterVersion.update({
        where: { id: versionId },
        data: { status: 'PUBLISHED', publishedAt: new Date(), effectiveAt: effective },
      });
    });
    await this.audit(adminId, 'governance.charter_published', versionId, {
      version: v.version, effectiveAt: effective,
    });
    return { version: published };
  }

  // ------------------------------------------------------- amendments

  /** Any member may propose an amendment against a published version. */
  async proposeAmendment(userId: string, input: {
    versionId?: string; title: string; summary: string; proposedBody?: string;
  }) {
    const base = input.versionId
      ? await this.mustVersion(input.versionId)
      : await this.current();
    if (base.status !== 'PUBLISHED') {
      throw new BadRequestException('Amendments must target a published charter version');
    }
    const amendment = await this.prisma.charterAmendment.create({
      data: {
        versionId: base.id, proposerId: userId,
        title: input.title, summary: input.summary, proposedBody: input.proposedBody,
      },
    });
    await this.audit(userId, 'governance.amendment_proposed', amendment.id, {
      baseVersion: base.version, title: input.title,
    });
    // Surface proposals to the deciding tier.
    await this.emit('governance.charter_amendment_proposed', amendment.id, {
      audience: 'platform_admins',
      title: 'Charter amendment proposed',
      body: input.title,
      key: 'gov:amendment', targetType: 'ELECTION', targetId: amendment.id,
    });
    return { amendment };
  }

  async withdrawAmendment(userId: string, amendmentId: string) {
    const a = await this.mustAmendment(amendmentId);
    if (a.proposerId !== userId) throw new ForbiddenException('Only the proposer may withdraw');
    if (a.status !== 'PROPOSED') throw new ConflictException('Amendment is already decided');
    await this.prisma.charterAmendment.update({
      where: { id: amendmentId }, data: { status: 'WITHDRAWN' },
    });
    return { withdrawn: true };
  }

  /**
   * Decide an amendment. APPROVED mints a new PUBLISHED version from the
   * proposed body (or the base body when the proposal is prose-only) and
   * links it — the change history is the amendment record itself.
   */
  async decideAmendment(adminId: string, amendmentId: string, input: {
    approved: boolean; note?: string; effectiveAt?: Date;
  }) {
    const a = await this.mustAmendment(amendmentId);
    if (a.status !== 'PROPOSED') throw new ConflictException('Amendment is already decided');
    const now = new Date();

    if (!input.approved) {
      await this.prisma.charterAmendment.update({
        where: { id: amendmentId },
        data: { status: 'REJECTED', decisionById: adminId, decisionNote: input.note, decidedAt: now },
      });
      await this.audit(adminId, 'governance.amendment_rejected', amendmentId, { note: input.note });
      return { approved: false };
    }

    const created = await this.prisma.$transaction(async (tx) => {
      const max = await tx.charterVersion.aggregate({ _max: { version: true } });
      const next = (max._max.version ?? 0) + 1;
      await tx.charterVersion.updateMany({
        where: { status: 'PUBLISHED' }, data: { status: 'SUPERSEDED' },
      });
      const v = await tx.charterVersion.create({
        data: {
          version: next,
          title: `${a.title} — v${next}`,
          body: a.proposedBody ?? a.baseVersion.body,
          articles: a.baseVersion.articles as Prisma.InputJsonValue,
          effectiveAt: input.effectiveAt ?? now,
          publishedAt: now,
          status: 'PUBLISHED',
          changeNote: `Amendment: ${a.title} — ${a.summary}`,
          authorizedById: adminId,
        },
      });
      await tx.charterAmendment.update({
        where: { id: amendmentId },
        data: {
          status: 'APPROVED', decisionById: adminId, decisionNote: input.note,
          decidedAt: now, createdVersionId: v.id,
        },
      });
      return v;
    });
    await this.audit(adminId, 'governance.amendment_approved', amendmentId, {
      createdVersion: created.version, note: input.note,
    });
    await this.emit('governance.charter_amendment_decided', amendmentId, {
      audience: 'users', userIds: [a.proposerId],
      title: 'Amendment approved',
      body: `Your charter amendment was approved and published as version ${created.version}.`,
      key: 'gov:amendment-approved', targetType: 'ELECTION', targetId: amendmentId,
    });
    return { approved: true, version: created };
  }

  // ------------------------------------------------- policy registry

  async registerPolicy(adminId: string, input: {
    key: string; articleRef: string; title: string; description: string;
  }) {
    if (!/^[a-z0-9]+(\.[a-z0-9_-]+)+$/.test(input.key)) {
      throw new BadRequestException('Policy keys are dotted machine keys, e.g. sheriff.jurisdiction_bound');
    }
    const charterVersionId = await this.currentId();
    try {
      const policy = await this.prisma.governancePolicy.create({
        data: { ...input, charterVersionId, createdById: adminId },
      });
      await this.audit(adminId, 'governance.policy_registered', policy.id, { key: input.key });
      return { policy };
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        throw new ConflictException(`Policy key ${input.key} already registered`);
      }
      throw e;
    }
  }

  async retirePolicy(adminId: string, policyId: string) {
    const p = await this.prisma.governancePolicy.findUnique({ where: { id: policyId } });
    if (!p) throw new NotFoundException('Policy not found');
    if (p.status === 'RETIRED') throw new ConflictException('Policy already retired');
    const updated = await this.prisma.governancePolicy.update({
      where: { id: policyId }, data: { status: 'RETIRED' },
    });
    await this.audit(adminId, 'governance.policy_retired', policyId, { key: p.key });
    return { policy: updated };
  }

  async listAmendments(status?: 'PROPOSED' | 'APPROVED' | 'REJECTED' | 'WITHDRAWN') {
    return this.prisma.charterAmendment.findMany({
      where: status ? { status } : {},
      orderBy: { createdAt: 'desc' },
      take: 200,
      include: {
        proposer: { select: { handle: true } },
        baseVersion: { select: { version: true, title: true } },
        createdVersion: { select: { version: true } },
        decidedBy: { select: { handle: true } },
      },
    });
  }

  async listAllPolicies() {
    return this.prisma.governancePolicy.findMany({ orderBy: [{ status: 'asc' }, { articleRef: 'asc' }] });
  }

  // ------------------------------------------------------- internals

  private assertArticles(articles: CharterArticle[]) {
    if (!Array.isArray(articles) || !articles.length) {
      throw new BadRequestException('Charter must contain at least one article');
    }
    for (const a of articles) {
      if (!a.ref || !a.title || !Array.isArray(a.sections)) {
        throw new BadRequestException('Each article needs ref, title and sections[]');
      }
    }
  }

  private async mustVersion(id: string) {
    const v = await this.prisma.charterVersion.findUnique({ where: { id } });
    if (!v) throw new NotFoundException('Charter version not found');
    return v;
  }

  private async mustAmendment(id: string) {
    const a = await this.prisma.charterAmendment.findUnique({
      where: { id }, include: { baseVersion: true },
    });
    if (!a) throw new NotFoundException('Amendment not found');
    return a;
  }

  private async emit(eventType: string, aggregateId: string, payload: Record<string, unknown>) {
    await this.prisma.outboxEvent.create({
      data: {
        aggregateType: 'GOVERNANCE', aggregateId, eventType,
        payload: payload as Prisma.InputJsonValue,
      },
    }).catch(() => undefined);
  }

  private async audit(actorId: string, action: string, targetId: string, metadata: Prisma.InputJsonValue) {
    await this.prisma.auditLog.create({
      data: { actorId, action, targetType: 'CHARTER', targetId, metadata },
    });
  }
}
