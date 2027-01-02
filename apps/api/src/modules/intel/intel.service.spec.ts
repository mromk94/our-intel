import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import type { User } from '@prisma/client';
import { IntelService } from './intel.service';

const user = { id: 'u-1', role: 'USER' } as User;
const other = { id: 'u-2', role: 'USER' } as User;

function prismaWith(report: Record<string, unknown> | null, opts: {
  hasLocation?: boolean;
  category?: { isActive: boolean } | null;
  subcategory?: { isActive: boolean; categoryId: string } | null;
  landmark?: { localityId: string | null; adminAreaId: string | null } | null;
  locality?: { adminAreaId: string | null; countryId: string } | null;
  area?: { countryId: string } | null;
} = {}) {
  const tx = {
    intelReport: { update: jest.fn() },
    outboxEvent: { create: jest.fn() },
        reputationEvent: { create: jest.fn() },
    civicContribution: {
      create: jest.fn(async ({ data }: any) => ({ ...data, id: 'cc-1', createdAt: new Date() })),
      findUnique: jest.fn(),
      findMany: jest.fn(async () => []),
      count: jest.fn(async () => 0),
      update: jest.fn(),
    },
    reputationRule: { findMany: jest.fn(async () => []) },
    reputationFlag: { upsert: jest.fn() },
    intelPointTransaction: {
      create: jest.fn(async ({ data }: any) => ({ ...data, id: 'pt-1' })),
      findFirst: jest.fn(async () => null),
    },
    reputationAccount: {
      upsert: jest.fn(async ({ where }: any) => ({
        userId: where.userId, availablePoints: 0, lifetimeEarned: 0,
        currentStreak: 0, lastContributionAt: null, version: 0,
      })),
      update: jest.fn(async ({ data }: any) => data),
      updateMany: jest.fn(),
      findUnique: jest.fn(async () => null),
    },
  };
  return {
    intelReport: {
      findFirst: jest.fn().mockResolvedValue(report),
      findMany: jest.fn(),
      update: jest.fn(),
    },
    // Geo delegates feed normalizeGeo — default resolves area 'aa-1' to
    // country 'c-1' so a draft with an area always carries its country.
    landmark: { findUnique: jest.fn().mockResolvedValue(opts.landmark ?? null) },
    locality: { findUnique: jest.fn().mockResolvedValue(opts.locality ?? null) },
    administrativeArea: { findUnique: jest.fn().mockResolvedValue(opts.area === null ? null : (opts.area ?? { countryId: 'c-1' })) },
    userRestriction: { findFirst: jest.fn().mockResolvedValue(null) },
    communityRestriction: { findMany: jest.fn().mockResolvedValue([]) },
    intelCategory: { findUnique: jest.fn().mockResolvedValue(opts.category ?? null) },
    intelSubcategory: { findUnique: jest.fn().mockResolvedValue(opts.subcategory ?? null) },
    intelRevision: { findMany: jest.fn().mockResolvedValue([]) },
    $queryRaw: jest.fn().mockResolvedValue([{ ok: opts.hasLocation ?? true }]),
    $executeRaw: jest.fn(),
    $transaction: jest.fn((fn: (t: typeof tx) => unknown) => fn(tx)),
  };
}

const diplomatic = { assertAccess: jest.fn() };

const interactions = { viewerState: jest.fn() };

const verification = { escalateIfSensitive: jest.fn().mockResolvedValue(null) };

function svc(prisma: unknown) {
  return new IntelService(prisma as never, diplomatic as never, interactions as never, verification as never);
}

const baseDraft = {
  id: 'r-1', publicRef: 'OI-2026-0009', authorId: 'u-1', lifecycle: 'DRAFT',
  description: 'A sufficiently long description of the observed event.',
  countryId: 'c-1', categoryId: 'cat-1', subcategoryId: null,
  adminAreaId: 'aa-1', localityId: null, deletedAt: null,
};

describe('IntelService.publish — the draft → public gate', () => {
  it('publishes a complete draft', async () => {
    const prisma = prismaWith({ ...baseDraft }, {
      category: { isActive: true },
    });
    // publish → findOne at the end; stub the second lookup
    prisma.intelReport.findFirst
      .mockResolvedValueOnce({ ...baseDraft })
      .mockResolvedValueOnce({ ...baseDraft, lifecycle: 'PUBLISHED', visibility: 'PUBLIC' });
    const res = await svc(prisma).publish('r-1', user);
    expect(res).toBeTruthy();
    expect(prisma.$transaction).toHaveBeenCalled();
  });

  it('rejects when description is too short', async () => {
    const prisma = prismaWith({ ...baseDraft, description: 'short' });
    await expect(svc(prisma).publish('r-1', user)).rejects.toThrow(BadRequestException);
  });

  it('rejects without a country', async () => {
    // Truly geo-less — normalization can't backfill a country from nothing.
    const prisma = prismaWith(
      { ...baseDraft, countryId: null, adminAreaId: null, localityId: null },
      { hasLocation: false },
    );
    await expect(svc(prisma).publish('r-1', user)).rejects.toThrow(BadRequestException);
  });

  it('backfills ancestor ids from a landmark-only pick and publishes', async () => {
    const prisma = prismaWith(
      {
        ...baseDraft,
        countryId: null, adminAreaId: null, localityId: null, landmarkId: 'lm-1',
      },
      {
        category: { isActive: true },
        landmark: { localityId: 'loc-1', adminAreaId: 'aa-1' },
        locality: { adminAreaId: 'aa-1', countryId: 'c-1' },
      },
    );
    prisma.intelReport.findFirst
      .mockResolvedValueOnce({ ...baseDraft, countryId: null, adminAreaId: null, localityId: null, landmarkId: 'lm-1' })
      .mockResolvedValueOnce({ ...baseDraft, lifecycle: 'PUBLISHED', visibility: 'PUBLIC' });
    const res = await svc(prisma).publish('r-1', user);
    expect(res).toBeTruthy();
    expect(prisma.intelReport.update).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ countryId: 'c-1', adminAreaId: 'aa-1', localityId: 'loc-1' }),
    }));
    expect(prisma.$transaction).toHaveBeenCalled();
  });

  it('rejects without a category', async () => {
    const prisma = prismaWith({ ...baseDraft, categoryId: null });
    await expect(svc(prisma).publish('r-1', user)).rejects.toThrow(BadRequestException);
  });

  it('rejects when no meaningful area and no coordinates', async () => {
    const prisma = prismaWith(
      { ...baseDraft, adminAreaId: null, localityId: null },
      { hasLocation: false, category: { isActive: true } },
    );
    await expect(svc(prisma).publish('r-1', user)).rejects.toThrow(BadRequestException);
  });

  it('rejects an inactive category', async () => {
    const prisma = prismaWith(baseDraft, { category: { isActive: false } });
    await expect(svc(prisma).publish('r-1', user)).rejects.toThrow(BadRequestException);
  });

  it('rejects a subcategory that belongs to another category', async () => {
    const prisma = prismaWith(
      { ...baseDraft, subcategoryId: 'sub-9' },
      { category: { isActive: true }, subcategory: { isActive: true, categoryId: 'cat-OTHER' } },
    );
    await expect(svc(prisma).publish('r-1', user)).rejects.toThrow(BadRequestException);
  });

  it('rejects a non-author publish', async () => {
    const prisma = prismaWith(baseDraft);
    await expect(svc(prisma).publish('r-1', other)).rejects.toThrow(ForbiddenException);
  });

  it('rejects publishing an already-published report', async () => {
    const prisma = prismaWith({ ...baseDraft, lifecycle: 'PUBLISHED' });
    await expect(svc(prisma).publish('r-1', user)).rejects.toThrow(BadRequestException);
  });

  it('404s missing reports', async () => {
    const prisma = prismaWith(null);
    await expect(svc(prisma).publish('nope', user)).rejects.toThrow(NotFoundException);
  });
});

describe('IntelService — draft & lifecycle guards', () => {
  it('hides drafts from non-authors in findOne', async () => {
    const prisma = prismaWith({ ...baseDraft, lifecycle: 'DRAFT', visibility: 'PUBLIC' });
    await expect(svc(prisma).findOne('r-1', other)).rejects.toThrow(NotFoundException);
    await expect(svc(prisma).findOne('r-1')).rejects.toThrow(NotFoundException);
  });

  it('lets the author read their own draft', async () => {
    const prisma = prismaWith({ ...baseDraft, visibility: 'PUBLIC', country: { id: 'c-1' } });
    prisma.intelReport.findFirst.mockResolvedValue({
      ...baseDraft, visibility: 'PUBLIC', country: { id: 'c-1' },
      anonymousDisplay: false,
    });
    const res = await svc(prisma).findOne('r-1', user);
    expect(res).toBeTruthy();
  });

  it('updateDraft refuses non-draft reports', async () => {
    const prisma = prismaWith({ ...baseDraft, lifecycle: 'PUBLISHED' });
    await expect(
      svc(prisma).updateDraft('r-1', user, { title: 'x' }),
    ).rejects.toThrow(BadRequestException);
  });

  it('author retract → RETRACTED, staff remove → REMOVED', async () => {
    const updateMock = jest.fn();
    const prisma = prismaWith({ ...baseDraft, lifecycle: 'PUBLISHED' });
    (prisma as { $transaction: unknown }).$transaction = jest.fn(
      (fn: (t: unknown) => unknown) =>
        fn({ intelReport: { update: updateMock }, outboxEvent: { create: jest.fn() } }),
    );

    const admin = { id: 'admin-1', role: 'PLATFORM_ADMIN' } as User;
    await svc(prisma).remove('r-1', user, 'changed my mind');
    expect(updateMock).toHaveBeenLastCalledWith(expect.objectContaining({
      data: expect.objectContaining({ lifecycle: 'RETRACTED' }),
    }));
    await svc(prisma).remove('r-1', admin, 'policy violation');
    expect(updateMock).toHaveBeenLastCalledWith(expect.objectContaining({
      data: expect.objectContaining({ lifecycle: 'REMOVED', deletionReason: 'policy violation' }),
    }));
  });
});

describe('IntelService — anonymous author protection', () => {
  const anonReport = {
    ...baseDraft,
    lifecycle: 'PUBLISHED', visibility: 'PUBLIC',
    anonymousDisplay: true, authorId: 'u-1',
    author: { id: 'u-1', handle: 'ghost', profile: { displayName: 'Ghost' } },
    country: { id: 'c-1' },
  };

  it('hides BOTH author and authorId from other viewers', async () => {
    const prisma = prismaWith({ ...anonReport });
    const res = (await svc(prisma).findOne('r-1', other)) as Record<string, unknown>;
    expect(res.author).toBeNull();
    expect(res.authorId).toBeNull();
    expect(res.anonymousDisplay).toBeUndefined();
  });

  it('hides author identity from anonymous viewers too', async () => {
    const prisma = prismaWith({ ...anonReport });
    const res = (await svc(prisma).findOne('r-1')) as Record<string, unknown>;
    expect(res.author).toBeNull();
    expect(res.authorId).toBeNull();
  });

  it('keeps the linkage for the author themselves', async () => {
    const prisma = prismaWith({ ...anonReport });
    const res = (await svc(prisma).findOne('r-1', user)) as Record<string, unknown>;
    expect(res.authorId).toBe('u-1');
    expect((res.author as { handle: string }).handle).toBe('ghost');
  });
});
