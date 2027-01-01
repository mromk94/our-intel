import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import type { User } from '@prisma/client';
import { DIPLOMATIC_COVERAGE } from '../../common/auth/staff-roles';
import { PrismaService } from '../../prisma/prisma.service';
import type { ResidencyLevel } from '@prisma/client';

/**
 * Residency tier ranking — UNDECLARED < TOURIST < RESIDENT < CITIZEN <
 * DIPLOMAT. DIPLOMAT is platform-granted: accredited correspondents clear
 * every country policy while remaining regular users elsewhere (no admin
 * surface is gated by residency).
 */
const RANK: Record<ResidencyLevel, number> = {
  UNDECLARED: 0,
  TOURIST: 1,
  RESIDENT: 2,
  CITIZEN: 3,
  DIPLOMAT: 4,
};

export interface AccessResult {
  allowed: boolean;
  reason: string;
  required: ResidencyLevel | null;
  effective: ResidencyLevel;
}

/**
 * Diplomatic access layer — per-country policies gate who may reach that
 * country's protected data layers. A missing policy row means the country is
 * open. Nationals can be exempt when their residency is verified.
 *
 * Rationale: prevents accidental diplomatic incidents — e.g. a government
 * demanding its citizens' data stay unreachable to users of a rival state.
 */
@Injectable()
export class DiplomaticService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Effective residency for a user relative to a target country:
   * verified nationals keep their declared tier and may be exempted entirely.
   */
  private effectiveResidency(
    profile: { countryId: string | null; residencyLevel: ResidencyLevel; residencyVerified: boolean } | null,
  ): ResidencyLevel {
    if (!profile) return 'UNDECLARED';
    // DIPLOMAT is a platform-granted classification, not a self-declared
    // residency claim — it never demotes on residencyVerified.
    if (profile.residencyLevel === 'DIPLOMAT') return 'DIPLOMAT';
    // Unverified residency claims can't claim RESIDENT/CITIZEN strength —
    // a declared-but-unverified user is treated as TOURIST at best.
    if (!profile.residencyVerified && RANK[profile.residencyLevel] > RANK.TOURIST) {
      return 'TOURIST';
    }
    return profile.residencyLevel;
  }

  async checkAccess(user: User | null | undefined, countryId: string | null): Promise<AccessResult> {
    if (!countryId) return { allowed: true, reason: 'no-country', required: null, effective: 'UNDECLARED' };
    const policy = await this.prisma.countryAccessPolicy.findUnique({
      where: { countryId },
    });
    if (!policy) return { allowed: true, reason: 'open-country', required: null, effective: 'UNDECLARED' };

    // Operational staff hold diplomatic coverage by default — moderation,
    // review and operations can't be blind to a restricted country's data.
    // This grants regional access only; it confers no extra admin surface.
    // ELECTORAL_ADMIN is deliberately outside the set — elections mandate.
    if (user && DIPLOMATIC_COVERAGE.includes(user.role)) {
      return { allowed: true, reason: 'staff-coverage', required: policy.requiredResidency, effective: 'DIPLOMAT' };
    }

    const profile = user
      ? await this.prisma.userProfile.findUnique({ where: { userId: user.id } })
      : null;

    // Verified nationals can bypass the foreign requirement when the policy allows.
    if (
      policy.nationalsExempt &&
      profile?.countryId === countryId &&
      profile.residencyVerified
    ) {
      return {
        allowed: true, reason: 'national-exempt',
        required: policy.requiredResidency, effective: profile.residencyLevel,
      };
    }

    const effective = this.effectiveResidency(profile);
    const allowed = RANK[effective] >= RANK[policy.requiredResidency];
    return {
      allowed,
      reason: allowed ? 'tier-ok' : 'insufficient-residency-tier',
      required: policy.requiredResidency,
      effective,
    };
  }

  async assertAccess(user: User | null | undefined, countryId: string | null) {
    const result = await this.checkAccess(user, countryId);
    if (!result.allowed) {
      throw new ForbiddenException(
        `Access restricted: this country's data requires ${result.required} residency (yours: ${result.effective})`,
      );
    }
  }

  /** Countries this viewer must NOT see — used to filter feeds/maps. */
  async restrictedCountryIds(user: User | null | undefined): Promise<string[]> {
    const policies = await this.prisma.countryAccessPolicy.findMany();
    const blocked: string[] = [];
    for (const p of policies) {
      const check = await this.checkAccess(user, p.countryId);
      if (!check.allowed) blocked.push(p.countryId);
    }
    return blocked;
  }

  async countryIdByIso(iso2: string): Promise<string | null> {
    const c = await this.prisma.country.findUnique({
      where: { iso2: iso2.toUpperCase() },
      select: { id: true },
    });
    return c?.id ?? null;
  }

  // ------------------------------------------------------------------
  // admin management
  // ------------------------------------------------------------------

  listPolicies() {
    return this.prisma.countryAccessPolicy.findMany({
      include: { country: { select: { iso2: true, name: true } }, setBy: { select: { handle: true } } },
      orderBy: { updatedAt: 'desc' },
    });
  }

  async setPolicy(
    iso2: string,
    dto: { requiredResidency: ResidencyLevel; nationalsExempt?: boolean; note?: string },
    admin: User,
  ) {
    const country = await this.prisma.country.findUnique({ where: { iso2: iso2.toUpperCase() } });
    if (!country) throw new NotFoundException(`Country '${iso2}' not found`);
    const policy = await this.prisma.countryAccessPolicy.upsert({
      where: { countryId: country.id },
      create: {
        countryId: country.id,
        requiredResidency: dto.requiredResidency,
        nationalsExempt: dto.nationalsExempt ?? true,
        note: dto.note ?? null,
        setById: admin.id,
      },
      update: {
        requiredResidency: dto.requiredResidency,
        ...(dto.nationalsExempt !== undefined ? { nationalsExempt: dto.nationalsExempt } : {}),
        note: dto.note ?? null,
        setById: admin.id,
      },
    });
    await this.prisma.auditLog.create({
      data: {
        actorId: admin.id,
        action: 'diplomatic.policy_set',
        targetType: 'country',
        targetId: country.id,
        metadata: {
          requiredResidency: dto.requiredResidency,
          nationalsExempt: policy.nationalsExempt,
          note: dto.note ?? null,
        },
      },
    });
    return policy;
  }

  async clearPolicy(iso2: string, admin: User) {
    const country = await this.prisma.country.findUnique({ where: { iso2: iso2.toUpperCase() } });
    if (!country) throw new NotFoundException(`Country '${iso2}' not found`);
    await this.prisma.countryAccessPolicy.deleteMany({ where: { countryId: country.id } });
    await this.prisma.auditLog.create({
      data: {
        actorId: admin.id,
        action: 'diplomatic.policy_cleared',
        targetType: 'country',
        targetId: country.id,
        metadata: {},
      },
    });
    return { cleared: true };
  }
}
