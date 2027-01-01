import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { ClipsService } from './clips.service';

const viewer = { id: 'u-viewer', role: 'USER' } as never;

function clipRow(id: string, extra: Record<string, unknown> = {}) {
  return {
    id, publicRef: `OI-2026-${id}`, reportType: 'CLIP',
    title: 't', description: 'a field video',
    verificationStatus: 'UNVERIFIED', incidentStatus: null,
    lifecycle: 'PUBLISHED', visibility: 'PUBLIC',
    publishedAt: new Date(), createdAt: new Date(),
    anonymousDisplay: false, viewCount: 10,
    categoryId: 'cat-1',
    category: { key: 'general', label: 'General' },
    country: { id: 'c-ng', iso2: 'NG', name: 'Nigeria' },
    adminArea: null, locality: null, landmark: null,
    linkedReport: null,
    author: { id: 'a1', handle: 'ada', profile: { displayName: 'Ada', avatarUrl: null, isVerified: false } },
    authorId: 'a1',
    media: [{
      id: 'm1', url: 'https://cdn/x.mp4', thumbnailUrl: 'https://cdn/x.jpg',
      captionUrl: null, mimeType: 'video/mp4', width: 720, height: 1280,
      durationSec: 30, processingStatus: 'READY', renditions: [],
    }],
    _count: { comments: 1, confirmations: 2, reposts: 0, evidence: 1 },
    ...extra,
  };
}

function makeSvc(rows: unknown[] = [clipRow('0001')], overrides: Record<string, unknown> = {}) {
  const prisma = {
    intelReport: {
      findMany: jest.fn().mockResolvedValue(rows),
      findFirst: jest.fn().mockResolvedValue(rows[0] ?? null),
      update: jest.fn().mockResolvedValue({}),
    },
    userFollow: { findMany: jest.fn().mockResolvedValue([]) },
    geoFollow: { findMany: jest.fn().mockResolvedValue([]) },
    categoryFollow: { findMany: jest.fn().mockResolvedValue([]) },
    userProfile: { findUnique: jest.fn().mockResolvedValue(null) },
    userRestriction: { findFirst: jest.fn().mockResolvedValue(null) },
    communityRestriction: { findMany: jest.fn().mockResolvedValue([]) },
    intelView: {
      create: jest.fn().mockResolvedValue({}),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
    intelMedia: {
      findFirst: jest.fn().mockResolvedValue({ id: 'm1', kind: 'VIDEO' }),
      update: jest.fn().mockResolvedValue({}),
    },
    ...overrides,
  };
  const diplomatic = {
    restrictedCountryIds: jest.fn().mockResolvedValue([]),
    assertAccess: jest.fn().mockResolvedValue(undefined),
  };
  const intel = { create: jest.fn().mockResolvedValue({ id: 'new' }) };
  const svc = new ClipsService(prisma as never, diplomatic as never, intel as never);
  return { svc, prisma, diplomatic, intel };
}

describe('ClipsService', () => {
  it('feed returns scored items with stream metadata', async () => {
    const { svc } = makeSvc();
    const res = await svc.feed({} as never, viewer);
    expect(res.items).toHaveLength(1);
    const item = res.items[0] as Record<string, unknown>;
    expect(item.stream).toMatchObject({ url: 'https://cdn/x.mp4', status: 'READY' });
    expect(typeof item.score).toBe('number');
    expect(item.media).toBeUndefined();
  });

  it('feed excludes restricted countries', async () => {
    const { svc, prisma } = makeSvc();
    (svc as never as { diplomatic: { restrictedCountryIds: jest.Mock } })
      .diplomatic.restrictedCountryIds.mockResolvedValue(['c-x']);
    await svc.feed({} as never, viewer);
    const args = prisma.intelReport.findMany.mock.calls[0][0] as {
      where: { countryId?: { notIn?: string[] } };
    };
    expect(args.where.countryId?.notIn).toEqual(['c-x']);
  });

  it('verified clips outrank unverified engagement-heavy ones', async () => {
    const verified = clipRow('v', { verificationStatus: 'VERIFIED', viewCount: 5 });
    const viral = clipRow('w', {
      viewCount: 500000,
      _count: { comments: 900, confirmations: 0, reposts: 0, evidence: 0 },
    });
    const { svc } = makeSvc([viral, verified]);
    const res = await svc.feed({} as never, viewer);
    expect((res.items[0] as unknown as { id: string }).id).toBe('v');
  });

  it('followed creators rank higher', async () => {
    const followed = clipRow('f', { authorId: 'a-followed' });
    const other = clipRow('g', { authorId: 'a-stranger' });
    const { svc, prisma } = makeSvc([other, followed]);
    prisma.userFollow.findMany.mockResolvedValue([{ followedId: 'a-followed' }]);
    const res = await svc.feed({} as never, viewer);
    expect((res.items[0] as unknown as { id: string }).id).toBe('f');
  });

  it('hides author + authorId on anonymous clips for non-authors', async () => {
    const anon = clipRow('a', { anonymousDisplay: true });
    const { svc } = makeSvc([anon]);
    const res = await svc.feed({} as never, viewer);
    const item = res.items[0] as unknown as { author: unknown; authorId: unknown };
    expect(item.author).toBeNull();
    expect(item.authorId).toBeNull();
  });

  it('keeps author visible to the author themselves', async () => {
    const anon = clipRow('a', { anonymousDisplay: true });
    const { svc } = makeSvc([anon]);
    const res = await svc.feed({} as never, { id: 'a1', role: 'USER' } as never);
    expect((res.items[0] as unknown as { authorId: unknown }).authorId).toBe('a1');
  });

  it('get returns the clip with stream metadata', async () => {
    const { svc } = makeSvc();
    const res = await svc.get('OI-2026-0001', viewer) as Record<string, unknown>;
    expect(res.stream).toMatchObject({ url: 'https://cdn/x.mp4', durationSec: 30 });
  });

  it('get 404s on missing clip', async () => {
    const { svc } = makeSvc([]);
    await expect(svc.get('nope', viewer)).rejects.toThrow(NotFoundException);
  });

  it('view counts once per viewer per day, accumulates watchMs on repeat', async () => {
    const { svc, prisma } = makeSvc();
    const first = await svc.view('OI-2026-0001', viewer, 1200);
    expect(first.counted).toBe(true);
    expect(prisma.intelReport.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: { viewCount: { increment: 1 } } }),
    );
    // Second view same day → P2002 → updateMany accumulates watchMs.
    prisma.intelView.create.mockRejectedValue({ code: 'P2002' });
    const second = await svc.view('OI-2026-0001', viewer, 800);
    expect(second.counted).toBe(false);
    expect(prisma.intelView.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ data: { watchMs: { increment: 800 } } }),
    );
  });

  it('captions are author-only', async () => {
    const { svc, prisma } = makeSvc();
    await expect(svc.setCaptions('x', viewer, 'https://c/v.vtt'))
      .rejects.toThrow(ForbiddenException);
    prisma.intelReport.findFirst.mockResolvedValue({ id: 'x', authorId: 'a1' });
    const res = await svc.setCaptions('x', { id: 'a1', role: 'USER' } as never, 'https://c/v.vtt');
    expect(res).toMatchObject({ mediaId: 'm1', captionUrl: 'https://c/v.vtt' });
  });

  it('publish delegates to intel.create with reportType CLIP', async () => {
    const { svc, intel } = makeSvc();
    await svc.publish(viewer, {
      description: 'flooding on the expressway',
      countryId: 'c-ng', lng: 3.39, lat: 6.45,
    });
    expect(intel.create).toHaveBeenCalledWith(viewer, expect.objectContaining({
      reportType: 'CLIP',
      title: 'flooding on the expressway',
    }));
  });

  it('publish rejects a missing linked report', async () => {
    const { svc, prisma } = makeSvc();
    prisma.intelReport.findFirst.mockResolvedValue(null);
    await expect(svc.publish(viewer, {
      description: 'd', countryId: 'c-ng', lng: 0, lat: 0,
      linkedReportId: '00000000-0000-0000-0000-000000000000',
    })).rejects.toThrow('Linked Intel Report not found');
  });
});
