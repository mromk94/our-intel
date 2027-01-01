import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { GovernanceFlagGuard } from './governance-flag.guard';
import { GovernanceGateService } from './governance-gate.service';
import { GovernanceSweepService } from './sweep.service';

const config = (enabled: boolean) =>
  ({ get: (k: string) => (k === 'governance.enabled' ? enabled : undefined) }) as unknown as ConfigService;

const gate = (enabled: boolean, countries: string[] | null) =>
  new GovernanceGateService(
    {
      platformConfig: {
        findUnique: jest.fn().mockResolvedValue(countries ? { value: countries } : null),
      },
    } as never,
    config(enabled),
  );

describe('GovernanceFlagGuard — master switch', () => {
  it('enabled → every route passes', () => {
    const g = new GovernanceFlagGuard(config(true));
    expect(g.canActivate({} as never)).toBe(true);
  });

  it('disabled → the surface 404s, not 403s (the feature is absent)', () => {
    const g = new GovernanceFlagGuard(config(false));
    expect(() => g.canActivate({} as never)).toThrow(NotFoundException);
  });
});

describe('GovernanceGateService — pilot jurisdiction boundary', () => {
  it('no configured list → unrestricted', async () => {
    await expect(gate(true, null).assertPilotCountry('ng')).resolves.toBeUndefined();
    await expect(gate(true, null).assertPilotCountry('us')).resolves.toBeUndefined();
  });

  it('empty list behaves as unrestricted', async () => {
    await expect(gate(true, []).assertPilotCountry('fr')).resolves.toBeUndefined();
  });

  it('configured list confines creation paths to pilot countries', async () => {
    const g = gate(true, ['ng']);
    await expect(g.assertPilotCountry('ng')).resolves.toBeUndefined();
    await expect(g.assertPilotCountry('us')).rejects.toThrow(ForbiddenException);
    await expect(g.assertPilotCountry('us')).rejects.toThrow(/pilot/);
  });

  it('assertEnabled 404s when the switch is off', () => {
    expect(() => gate(false, null).assertEnabled()).toThrow(NotFoundException);
  });
});

describe('GovernanceSweepService — flag gating', () => {
  it('a disabled flag short-circuits the tick before any transition work', async () => {
    const prisma = { communityElection: { findMany: jest.fn() } };
    const s = new GovernanceSweepService(
      prisma as never, {} as never, {} as never,
      { enabled: () => false } as never,
    );
    await s.tick();
    expect(prisma.communityElection.findMany).not.toHaveBeenCalled();
  });
});
