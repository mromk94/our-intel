import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../../prisma/prisma.service';

/**
 * Governance rollout gate — the production-pilot lever.
 *
 * `enabled` — env master switch (GOVERNANCE_ENABLED). Off means the
 * governance surface does not exist: controllers 404 via
 * GovernanceFlagGuard and the sweep refuses to tick. Default is OFF in
 * production, ON in development.
 *
 * `pilotCountries` — runtime PlatformConfig list
 * (`governance.pilot.countries`, JSON array of country ids). While a
 * non-empty list is configured, governance *creation* paths (scheduling
 * elections, appointing caretakers) refuse jurisdictions outside it —
 * the controlled pilot boundary. Absent or empty means unrestricted.
 */
@Injectable()
export class GovernanceGateService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
  ) {}

  enabled(): boolean {
    return this.config.get<boolean>('governance.enabled') !== false;
  }

  /** Route-guard surface — disabled governance answers 404, not 403. */
  assertEnabled() {
    if (!this.enabled()) throw new NotFoundException('Not found');
  }

  /** Configured pilot list, or null when unrestricted. */
  async pilotCountries(): Promise<string[] | null> {
    const row = await this.prisma.platformConfig.findUnique({
      where: { key: 'governance.pilot.countries' },
    });
    const v = row?.value;
    if (!Array.isArray(v)) return null;
    const ids = v.filter((x): x is string => typeof x === 'string' && x.length > 0);
    return ids.length ? ids : null;
  }

  /**
   * Creation-path pilot boundary — electoral administration may stand up
   * governance only inside the configured pilot countries. Everything
   * downstream (commissions, cases, petitions, ballots) is confined
   * transitively because those objects cannot exist outside it.
   */
  async assertPilotCountry(countryId: string) {
    const pilot = await this.pilotCountries();
    if (pilot && !pilot.includes(countryId)) {
      throw new ForbiddenException(
        'Governance pilot — this jurisdiction is not in the enabled set',
      );
    }
  }
}
