import { ForbiddenException } from '@nestjs/common';
import type { ExecutionContext } from '@nestjs/common';
import type { Reflector } from '@nestjs/core';
import type { UserRole } from '@prisma/client';
import { RolesGuard } from './roles.guard';
import {
  ELECTORAL, GEOGRAPHY, MODERATION, PLATFORM, STAFF_READ, TRUST_SAFETY, VERIFICATION,
} from './staff-roles';

const guard = (required: UserRole[] | undefined) => {
  const reflector = { getAllAndOverride: jest.fn().mockReturnValue(required) } as unknown as Reflector;
  const ctxFor = (role: UserRole | undefined): ExecutionContext => ({
    switchToHttp: () => ({ getRequest: () => ({ user: role ? { role } : undefined }) }),
    getHandler: () => ({}),
    getClass: () => ({}),
  }) as unknown as ExecutionContext;
  return { g: new RolesGuard(reflector), ctxFor };
};

describe('RolesGuard — endpoint authorization matrix', () => {
  it('no @Roles metadata → open to any authenticated caller', () => {
    const { g, ctxFor } = guard(undefined);
    expect(g.canActivate(ctxFor('USER'))).toBe(true);
    expect(g.canActivate(ctxFor(undefined))).toBe(true); // auth layer decides
  });

  it.each([
    ['ELECTORAL', ELECTORAL], ['MODERATION', MODERATION],
    ['PLATFORM', PLATFORM], ['STAFF_READ', STAFF_READ],
  ] as [string, UserRole[]][])(
    'plain USER (incl. sheriffs — they hold USER) is denied %s surfaces',
    (_name, set) => {
      const { g, ctxFor } = guard(set);
      expect(() => g.canActivate(ctxFor('USER'))).toThrow(ForbiddenException);
    },
  );

  it.each([
    ['MODERATION', MODERATION], ['TRUST_SAFETY', TRUST_SAFETY], ['GEOGRAPHY', GEOGRAPHY],
    ['VERIFICATION', VERIFICATION], ['STAFF_READ', STAFF_READ], ['PLATFORM', PLATFORM],
  ] as [string, UserRole[]][])(
    'ELECTORAL_ADMIN is denied %s — elections only, nothing ambient',
    (_name, set) => {
      const { g, ctxFor } = guard(set);
      expect(() => g.canActivate(ctxFor('ELECTORAL_ADMIN'))).toThrow(ForbiddenException);
    },
  );

  it('ELECTORAL_ADMIN reaches the ELECTORAL surface', () => {
    const { g, ctxFor } = guard(ELECTORAL);
    expect(g.canActivate(ctxFor('ELECTORAL_ADMIN'))).toBe(true);
    expect(g.canActivate(ctxFor('PLATFORM_ADMIN'))).toBe(true);
  });

  it('SUPER_ADMIN bypasses every set', () => {
    for (const set of [ELECTORAL, MODERATION, PLATFORM, TRUST_SAFETY, GEOGRAPHY, VERIFICATION]) {
      const { g, ctxFor } = guard(set);
      expect(g.canActivate(ctxFor('SUPER_ADMIN'))).toBe(true);
    }
  });

  it('MODERATOR is denied ELECTORAL + PLATFORM — no governance powers', () => {
    for (const set of [ELECTORAL, PLATFORM]) {
      const { g, ctxFor } = guard(set);
      expect(() => g.canActivate(ctxFor('MODERATOR'))).toThrow(ForbiddenException);
    }
  });
});
