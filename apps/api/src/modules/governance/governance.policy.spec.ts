import type { UserRole } from '@prisma/client';
import {
  SHERIFF_OVERSIGHT,
  SHERIFF_REQUIRED_POLICIES,
  governancePermissionsFor,
  hasGovernancePermission,
  type GovernancePermission,
} from './governance.policy';

const MANAGE: GovernancePermission[] = [
  'election.create', 'election.candidate', 'election.monitor', 'election.tally',
  'election.dispute', 'election.certify', 'election.cancel', 'election.recall',
  'commission.issue', 'commission.suspend', 'commission.revoke',
];
const OVERSIGHT: GovernancePermission[] = ['oversight.view', 'appeal.review', 'admin.override'];

describe('governance.policy — permission catalog', () => {
  describe('everyone-tier permissions', () => {
    it.each([
      'USER', 'ANALYST', 'SUPPORT_AGENT', 'VERIFICATION_REVIEWER', 'GEO_ADMIN',
      'MODERATOR', 'TRUST_SAFETY_LEAD', 'ELECTORAL_ADMIN', 'PLATFORM_ADMIN', 'SUPER_ADMIN',
    ] as UserRole[])('%s reads governance state and participates in elections', (role) => {
      const perms = governancePermissionsFor(role);
      expect(perms.has('governance.read')).toBe(true);
      expect(perms.has('election.participate')).toBe(true);
    });
  });

  describe('ELECTORAL_ADMIN — elections, not administration', () => {
    const perms = governancePermissionsFor('ELECTORAL_ADMIN');

    it.each(MANAGE)('holds %s', (p) => expect(perms.has(p)).toBe(true));
    it.each(OVERSIGHT)('holds %s', (p) => expect(perms.has(p)).toBe(true));

    it('never gains sheriff.moderate by role — commissions only', () => {
      expect(perms.has('sheriff.moderate')).toBe(false);
    });

    it('cannot force-cancel a frozen tally — global tier only', () => {
      expect(perms.has('election.force_cancel')).toBe(false);
      expect(governancePermissionsFor('PLATFORM_ADMIN').has('election.force_cancel')).toBe(true);
      expect(governancePermissionsFor('SUPER_ADMIN').has('election.force_cancel')).toBe(true);
    });

    it('does not outrank its mandate vs moderation staff', () => {
      // ELECTORAL holds oversight but nothing content-staff — the catalog
      // carries no content permissions at all; role sets keep that boundary.
      expect(governancePermissionsFor('ELECTORAL_ADMIN').size)
        .toBeLessThanOrEqual(governancePermissionsFor('PLATFORM_ADMIN').size);
    });
  });

  describe('moderation staff — oversight without electoral power', () => {
    it.each(['MODERATOR', 'TRUST_SAFETY_LEAD'] as UserRole[])(
      '%s can review/reverse but not run elections',
      (role) => {
        const perms = governancePermissionsFor(role);
        expect(perms.has('appeal.review')).toBe(true);
        expect(perms.has('admin.override')).toBe(true);
        expect(perms.has('election.create')).toBe(false);
        expect(perms.has('election.certify')).toBe(false);
        expect(perms.has('commission.revoke')).toBe(false);
      },
    );
  });

  describe('platform tier', () => {
    it('PLATFORM_ADMIN holds every role-derived permission', () => {
      const perms = governancePermissionsFor('PLATFORM_ADMIN');
      [...MANAGE, ...OVERSIGHT].forEach((p) => expect(perms.has(p)).toBe(true));
      expect(perms.has('sheriff.moderate')).toBe(false); // commission-derived only
    });

    it('SUPER_ADMIN mirrors platform + bypass semantics at guard level', () => {
      const perms = governancePermissionsFor('SUPER_ADMIN');
      [...MANAGE, ...OVERSIGHT].forEach((p) => expect(perms.has(p)).toBe(true));
    });
  });

  describe('commission-derived authority', () => {
    it('sheriff.moderate requires an ACTIVE commission, never a role', () => {
      expect(hasGovernancePermission('USER', 0, 'sheriff.moderate')).toBe(false);
      expect(hasGovernancePermission('USER', 1, 'sheriff.moderate')).toBe(true);
      // A staff account can never lawfully hold a commission — but even if
      // one somehow existed, sheriff.moderate still only flows from it.
      expect(hasGovernancePermission('MODERATOR', 0, 'sheriff.moderate')).toBe(false);
    });

    it('a commissioned sheriff still holds no electoral power', () => {
      const perms = governancePermissionsFor('USER', 1);
      expect(perms.has('sheriff.moderate')).toBe(true);
      expect(perms.has('election.create')).toBe(false);
      expect(perms.has('commission.issue')).toBe(false);
      expect(perms.has('oversight.view')).toBe(false);
    });
  });

  describe('charter coupling', () => {
    it('sheriff authority names its constitutional provisions', () => {
      expect(SHERIFF_REQUIRED_POLICIES).toEqual([
        'sheriff.active_commission_only',
        'sheriff.jurisdiction_bound',
        'sheriff.no_staff_targets',
        'sheriff.no_diplomat_targets',
        'sheriff.no_self_actions',
      ]);
    });

    it('oversight of sheriff actions spans ELECTORAL ∪ MODERATION', () => {
      expect(SHERIFF_OVERSIGHT).toEqual(
        expect.arrayContaining(['ELECTORAL_ADMIN', 'PLATFORM_ADMIN', 'MODERATOR', 'TRUST_SAFETY_LEAD']),
      );
      expect(SHERIFF_OVERSIGHT).not.toContain('USER');
    });
  });
});
