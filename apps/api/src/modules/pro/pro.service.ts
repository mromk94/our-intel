import {
  BadRequestException, ConflictException, ForbiddenException, Injectable,
  NotFoundException,
} from '@nestjs/common';
import { createHash, randomBytes } from 'node:crypto';
import type { OrgRole, User } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { idOrPublicRef } from '../../common/identifiers';

/**
 * Institutional accounts (PROMPT 19.A) — organizations on top of the
 * public intel network. Membership gates every pro surface; verification
 * is staff-approved and never self-declared.
 */


export interface CreateOrgDto {
  name: string;
  kind: string;
  slug?: string;
  description?: string;
  website?: string;
  countryId?: string;
}

const ORG_SELECT = {
  id: true, publicRef: true, slug: true, name: true, kind: true,
  description: true, website: true, verificationStatus: true,
  verifiedAt: true, createdAt: true,
  country: { select: { name: true, iso2: true } },
  _count: { select: { members: true } },
} as const;

@Injectable()
export class ProService {
  constructor(private readonly prisma: PrismaService) {}

  /** Membership gate — throws unless `user` holds one of `roles`. */
  async assertMember(orgId: string, userId: string, roles: OrgRole[] = ['VIEWER', 'ANALYST', 'ADMIN', 'OWNER']) {
    const m = await this.prisma.orgMember.findUnique({
      where: { orgId_userId: { orgId, userId } }, select: { role: true },
    });
    if (!m) throw new ForbiddenException('Not a member of this organization');
    if (!roles.includes(m.role)) throw new ForbiddenException(`Requires ${roles.join(' or ')} role`);
    return m;
  }

  private async nextPublicRef(): Promise<string> {
    const year = new Date().getFullYear();
    const [row] = await this.prisma.$queryRaw<Array<{ n: bigint }>>`
      SELECT count(*)::bigint AS n FROM organizations WHERE public_ref LIKE ${`ORG-${year}-%`}`;
    return `ORG-${year}-${String(Number(row.n) + 1).padStart(4, '0')}`;
  }

  async createOrg(user: User, dto: CreateOrgDto) {
    const slug = (dto.slug ?? dto.name).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
    if (!slug) throw new BadRequestException('name must produce a valid slug');
    const clash = await this.prisma.organization.findUnique({ where: { slug }, select: { id: true } });
    if (clash) throw new ConflictException('Slug already taken');

    const org = await this.prisma.$transaction(async (tx) => {
      const created = await tx.organization.create({
        data: {
          publicRef: await this.nextPublicRef(), slug, name: dto.name,
          kind: dto.kind as never, description: dto.description ?? null,
          website: dto.website ?? null, countryId: dto.countryId ?? null,
          createdById: user.id,
          subscription: { create: { plan: 'FREE', monthlyQuota: 1000 } },
        },
        select: ORG_SELECT,
      });
      await tx.orgMember.create({
        data: { orgId: created.id, userId: user.id, role: 'OWNER' },
      });
      return created;
    });
    return this.prisma.organization.findUniqueOrThrow({ where: { id: org.id }, select: ORG_SELECT });
  }

  async myOrgs(user: User) {
    return this.prisma.orgMember.findMany({
      where: { userId: user.id },
      select: {
        role: true,
        org: { select: ORG_SELECT },
      },
      orderBy: { createdAt: 'asc' },
    });
  }

  async getOrg(user: User, orgIdOrRef: string) {
    const org = await this.prisma.organization.findFirst({
      where: { ...idOrPublicRef(orgIdOrRef) },
      select: {
        ...ORG_SELECT,
        members: {
          select: {
            role: true, createdAt: true,
            user: { select: { id: true, handle: true, profile: { select: { displayName: true, avatarUrl: true, isVerified: true } } } },
          },
          orderBy: { createdAt: 'asc' },
        },
        subscription: { select: { plan: true, status: true, monthlyQuota: true, periodStart: true, periodEnd: true, billingExternalId: true } },
      },
    });
    if (!org) throw new NotFoundException('Organization not found');
    await this.assertMember(org.id, user.id);
    return org;
  }

  async addMember(user: User, orgIdOrRef: string, handle: string, role: OrgRole) {
    const org = await this.resolveOrg(orgIdOrRef);
    await this.assertMember(org.id, user.id, ['OWNER', 'ADMIN']);
    if (role === 'OWNER') throw new BadRequestException('Transfer ownership is not supported — pick ADMIN/ANALYST/VIEWER');
    const target = await this.prisma.user.findFirst({
      where: { handle: { equals: handle.replace(/^@/, ''), mode: 'insensitive' }, deletedAt: null },
      select: { id: true },
    });
    if (!target) throw new NotFoundException('User not found');
    const existing = await this.prisma.orgMember.findUnique({
      where: { orgId_userId: { orgId: org.id, userId: target.id } },
    });
    if (existing) throw new ConflictException('Already a member');
    return this.prisma.orgMember.create({
      data: { orgId: org.id, userId: target.id, role, invitedById: user.id },
      select: { id: true, role: true, user: { select: { handle: true } } },
    });
  }

  async setMemberRole(user: User, orgIdOrRef: string, memberUserId: string, role: OrgRole) {
    const org = await this.resolveOrg(orgIdOrRef);
    await this.assertMember(org.id, user.id, ['OWNER', 'ADMIN']);
    const target = await this.prisma.orgMember.findUnique({
      where: { orgId_userId: { orgId: org.id, userId: memberUserId } },
    });
    if (!target) throw new NotFoundException('Member not found');
    if (target.role === 'OWNER' || role === 'OWNER') {
      // Only an owner can touch an owner — prevents admin lockout of ownership.
      await this.assertMember(org.id, user.id, ['OWNER']);
    }
    return this.prisma.orgMember.update({ where: { id: target.id }, data: { role } });
  }

  async removeMember(user: User, orgIdOrRef: string, memberUserId: string) {
    const org = await this.resolveOrg(orgIdOrRef);
    await this.assertMember(org.id, user.id, ['OWNER', 'ADMIN']);
    const target = await this.prisma.orgMember.findUnique({
      where: { orgId_userId: { orgId: org.id, userId: memberUserId } },
    });
    if (!target) throw new NotFoundException('Member not found');
    if (target.role === 'OWNER') throw new ForbiddenException('Cannot remove the owner');
    await this.prisma.orgMember.delete({ where: { id: target.id } });
    return { removed: true };
  }

  /** Staff verification — PLATFORM set only; writes to org + audit. */
  async verifyOrg(staff: User, orgIdOrRef: string, approve: boolean, note?: string) {
    const org = await this.resolveOrg(orgIdOrRef);
    const updated = await this.prisma.organization.update({
      where: { id: org.id },
      data: {
        verificationStatus: approve ? 'VERIFIED' : 'REJECTED',
        verifiedAt: new Date(), verifiedById: staff.id,
        verificationNote: note ?? null,
      },
      select: { id: true, publicRef: true, verificationStatus: true },
    });
    await this.prisma.auditLog.create({
      data: {
        actorId: staff.id, action: `org.${approve ? 'verified' : 'rejected'}`,
        targetType: 'ORGANIZATION', targetId: org.id,
        metadata: { publicRef: org.publicRef, note: note ?? null },
      },
    });
    return updated;
  }

  /** Pending-verification queue for staff. */
  async verificationQueue() {
    return this.prisma.organization.findMany({
      where: { verificationStatus: 'PENDING' },
      select: ORG_SELECT, orderBy: { createdAt: 'asc' },
    });
  }

  // --- Monitors (saved locations / category monitors / custom filters) ----

  async monitors(user: User, orgIdOrRef: string) {
    const org = await this.resolveOrg(orgIdOrRef);
    await this.assertMember(org.id, user.id);
    return this.prisma.orgMonitor.findMany({
      where: { orgId: org.id }, orderBy: { createdAt: 'asc' },
      select: { id: true, name: true, filter: true, createdAt: true },
    });
  }

  async createMonitor(user: User, orgIdOrRef: string, name: string, filter: object) {
    const org = await this.resolveOrg(orgIdOrRef);
    await this.assertMember(org.id, user.id, ['OWNER', 'ADMIN', 'ANALYST']);
    return this.prisma.orgMonitor.create({
      data: { orgId: org.id, name, filter: filter as never, createdById: user.id },
      select: { id: true, name: true, filter: true, createdAt: true },
    });
  }

  async deleteMonitor(user: User, orgIdOrRef: string, monitorId: string) {
    const org = await this.resolveOrg(orgIdOrRef);
    await this.assertMember(org.id, user.id, ['OWNER', 'ADMIN', 'ANALYST']);
    const m = await this.prisma.orgMonitor.findFirst({ where: { id: monitorId, orgId: org.id } });
    if (!m) throw new NotFoundException('Monitor not found');
    await this.prisma.orgMonitor.delete({ where: { id: m.id } });
    return { deleted: true };
  }

  // --- API keys -------------------------------------------------------------

  async listKeys(user: User, orgIdOrRef: string) {
    const org = await this.resolveOrg(orgIdOrRef);
    await this.assertMember(org.id, user.id, ['OWNER', 'ADMIN']);
    return this.prisma.orgApiKey.findMany({
      where: { orgId: org.id }, orderBy: { createdAt: 'desc' },
      select: {
        id: true, name: true, prefix: true, scopes: true, ratePerMin: true,
        dailyQuota: true, expiresAt: true, revokedAt: true, lastUsedAt: true, createdAt: true,
      },
    });
  }

  /** Creates a key — the plaintext is returned exactly once. */
  async createKey(user: User, orgIdOrRef: string, dto: { name: string; scopes: string[]; ratePerMin?: number; dailyQuota?: number; expiresAt?: Date }) {
    const org = await this.resolveOrg(orgIdOrRef);
    await this.assertMember(org.id, user.id, ['OWNER', 'ADMIN']);
    const validScopes = ['intel:read', 'geo:read', 'incidents:read', 'stats:read', 'history:read'];
    const bad = dto.scopes.filter((s) => !validScopes.includes(s));
    if (bad.length) throw new BadRequestException(`Unknown scopes: ${bad.join(', ')}`);

    const secret = `oi_live_${randomBytes(24).toString('base64url')}`;
    const prefix = secret.slice(0, 15); // oi_live_ + 8 chars — lookup index
    const key = await this.prisma.orgApiKey.create({
      data: {
        orgId: org.id, name: dto.name, prefix,
        keyHash: createHash('sha256').update(secret).digest('hex'),
        scopes: dto.scopes,
        ratePerMin: dto.ratePerMin ?? 60,
        dailyQuota: dto.dailyQuota ?? 10000,
        expiresAt: dto.expiresAt ?? null,
        createdById: user.id,
      },
      select: { id: true, name: true, prefix: true, scopes: true, ratePerMin: true, dailyQuota: true, expiresAt: true, createdAt: true },
    });
    return { ...key, secret };
  }

  async revokeKey(user: User, orgIdOrRef: string, keyId: string) {
    const org = await this.resolveOrg(orgIdOrRef);
    await this.assertMember(org.id, user.id, ['OWNER', 'ADMIN']);
    const key = await this.prisma.orgApiKey.findFirst({ where: { id: keyId, orgId: org.id } });
    if (!key) throw new NotFoundException('Key not found');
    if (key.revokedAt) return { revoked: true, already: true };
    await this.prisma.orgApiKey.update({
      where: { id: key.id },
      data: { revokedAt: new Date(), revokedById: user.id },
    });
    return { revoked: true };
  }

  async usage(user: User, orgIdOrRef: string) {
    const org = await this.resolveOrg(orgIdOrRef);
    await this.assertMember(org.id, user.id, ['OWNER', 'ADMIN', 'ANALYST']);
    const [recent, byEndpoint, keys] = await Promise.all([
      this.prisma.apiUsageLog.findMany({
        where: { orgId: org.id }, orderBy: { createdAt: 'desc' }, take: 50,
        select: { endpoint: true, statusCode: true, ms: true, createdAt: true, key: { select: { prefix: true, name: true } } },
      }),
      this.prisma.apiUsageLog.groupBy({
        by: ['endpoint'], where: { orgId: org.id }, _count: { _all: true },
      }),
      this.prisma.orgApiKey.findMany({
        where: { orgId: org.id },
        select: { id: true, name: true, prefix: true, lastUsedAt: true, revokedAt: true },
      }),
    ]);
    return { recent, byEndpoint: byEndpoint.map((e) => ({ endpoint: e.endpoint, count: e._count._all })), keys };
  }

  /** Lightweight membership gate — resolve + assert, no heavy selects. */
  async gate(user: User, orgIdOrRef: string) {
    const org = await this.resolveOrg(orgIdOrRef);
    await this.assertMember(org.id, user.id);
    return org;
  }

  private async resolveOrg(orgIdOrRef: string) {
    const org = await this.prisma.organization.findFirst({
      where: { ...idOrPublicRef(orgIdOrRef) }, select: { id: true, publicRef: true },
    });
    if (!org) throw new NotFoundException('Organization not found');
    return org;
  }
}
