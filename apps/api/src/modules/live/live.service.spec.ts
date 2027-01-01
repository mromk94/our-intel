import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { LiveService } from './live.service';

const viewer = { id: 'u-viewer', handle: 'dev', role: 'USER' } as never;
const host = { id: 'u-host', handle: 'larryt', role: 'USER' } as never;
const staff = { id: 'u-mod', handle: 'mod', role: 'MODERATOR' } as never;

function bcast(id: string, extra: Record<string, unknown> = {}) {
  return {
    id, publicRef: `LV-2026-${id}`, hostId: 'u-host', title: 'Live: flooding',
    description: null, status: 'LIVE',
    countryId: 'c-ng', adminAreaId: null, localityId: null,
    lat: 6.4541, lng: 3.3947, precision: 'LOCALITY',
    categoryId: null, linkedReportId: null,
    access: 'PUBLIC', anonymousDisplay: false,
    provider: 'livekit', roomName: `live_${id}`,
    egressId: null, recordingEnabled: false, allowReplay: true,
    replayMediaId: null, replayUrl: null,
    viewerCount: 3, peakViewers: 5,
    startedAt: new Date(), endedAt: null, createdAt: new Date(),
    country: { id: 'c-ng', iso2: 'NG', name: 'Nigeria' },
    adminArea: null, locality: { id: 'loc', name: 'Lagos' },
    category: { key: 'emergency', label: 'Emergency' },
    linkedReport: null,
    host: { id: 'u-host', handle: 'larryt', profile: { displayName: 'Larry', avatarUrl: null, isVerified: true } },
    ...extra,
  };
}

function makeSvc(rows: unknown[] = [bcast('0001')], overrides: Record<string, unknown> = {}) {
  const prisma = {
    liveBroadcast: {
      findMany: jest.fn().mockResolvedValue(rows),
      findFirst: jest.fn().mockResolvedValue(rows[0] ?? null),
      create: jest.fn().mockResolvedValue(bcast('new', { host: { id: 'u-host', handle: 'larryt' } })),
      update: jest.fn().mockResolvedValue(bcast('0001', { status: 'ENDED' })),
    },
    liveMessage: {
      create: jest.fn().mockResolvedValue({ id: 'm1', body: 'hi', kind: 'CHAT', createdAt: new Date(), author: { handle: 'dev' } }),
      findMany: jest.fn().mockResolvedValue([]),
      findUnique: jest.fn().mockResolvedValue({ id: 'm1', broadcastId: '0001' }),
      update: jest.fn().mockResolvedValue({}),
    },
    userRestriction: { findFirst: jest.fn().mockResolvedValue(null) },
    communityRestriction: { findMany: jest.fn().mockResolvedValue([]) },
    userProfile: { findUnique: jest.fn().mockResolvedValue({ isVerified: true }) },
    intelReport: { findFirst: jest.fn().mockResolvedValue({ id: 'r1' }) },
    auditLog: { create: jest.fn().mockResolvedValue({}) },
    $queryRaw: jest.fn().mockResolvedValue([{ n: 0n }]),
    ...overrides,
  };
  const diplomatic = { restrictedCountryIds: jest.fn().mockResolvedValue([]) };
  const realtime = { emitToRoom: jest.fn(), emitToUser: jest.fn(), emitToUsers: jest.fn() };
  const provider = {
    name: 'livekit',
    config: { webhookToken: 'wh' },
    isConfigured: jest.fn().mockReturnValue(true),
    createRoom: jest.fn(), endRoom: jest.fn(), removeParticipant: jest.fn(),
    startRecording: jest.fn().mockResolvedValue('eg_1'), stopRecording: jest.fn(),
    grantToken: jest.fn().mockReturnValue({ token: 'jwt', url: 'wss://lk' }),
  };
  const svc = new LiveService(prisma as never, diplomatic as never, realtime as never, provider as never);
  return { svc, prisma, diplomatic, realtime, provider };
}

describe('LiveService', () => {
  it('start creates the broadcast, room and emits broadcast.live', async () => {
    const { svc, prisma, provider, realtime } = makeSvc();
    const out = await svc.start(host, { title: 'Lekki flood', countryId: 'c-ng', precision: 'LOCALITY' });
    expect(out.providerConfigured).toBe(true);
    expect(provider.createRoom).toHaveBeenCalled();
    expect(prisma.liveBroadcast.create).toHaveBeenCalled();
    expect(realtime.emitToRoom).toHaveBeenCalledWith('live', 'live:global',
      expect.objectContaining({ type: 'broadcast.live' }));
    // roomName/provider plumbing never leaves the service
    expect((out as Record<string, unknown>).roomName).toBeUndefined();
  });

  it('start works when the provider is not configured', async () => {
    const { svc, provider } = makeSvc();
    provider.isConfigured.mockReturnValue(false);
    const out = await svc.start(host, { title: 'test', countryId: 'c-ng' });
    expect(out.providerConfigured).toBe(false);
    expect(provider.createRoom).not.toHaveBeenCalled();
  });

  it('location precision degrades coordinates', async () => {
    const { svc } = makeSvc([bcast('a', { precision: 'AREA' })]);
    const res = await svc.feed({}, viewer);
    const item = res.items[0] as { lat: number | null; lng: number | null };
    expect(item.lat).toBeCloseTo(6.5, 1);   // snapped to 0.5° grid
    expect(item.lng).toBeCloseTo(3.5, 1);
  });

  it('HIDDEN precision exposes no coordinates at all', async () => {
    const { svc } = makeSvc([bcast('a', { precision: 'HIDDEN' })]);
    const res = await svc.feed({}, viewer);
    expect((res.items[0] as { lat: unknown }).lat).toBeNull();
  });

  it('EXACT precision passes raw coordinates', async () => {
    const { svc } = makeSvc([bcast('a', { precision: 'EXACT' })]);
    const res = await svc.feed({}, viewer);
    expect((res.items[0] as { lat: number }).lat).toBeCloseTo(6.4541);
  });

  it('anonymous hosts are hidden from other viewers', async () => {
    const { svc } = makeSvc([bcast('a', { anonymousDisplay: true })]);
    const res = await svc.feed({}, viewer);
    expect((res.items[0] as { host: unknown }).host).toBeNull();
  });

  it('feed filters restricted countries but keeps geo-less broadcasts', async () => {
    const { svc, prisma, diplomatic } = makeSvc();
    diplomatic.restrictedCountryIds.mockResolvedValue(['c-x']);
    await svc.feed({}, viewer);
    const where = prisma.liveBroadcast.findMany.mock.calls[0][0].where as {
      OR?: { countryId?: { notIn?: string[] } }[];
    };
    expect(where.OR?.[0]?.countryId?.notIn).toEqual(['c-x']);
  });

  it('join grants a subscribe-only viewer token', async () => {
    const { svc, provider } = makeSvc();
    const out = await svc.join('0001', viewer);
    expect(out.status).toBe('LIVE');
    expect(provider.grantToken).toHaveBeenCalledWith(
      expect.objectContaining({ role: 'viewer', room: 'live_0001' }));
  });

  it('join returns the replay URL for ended broadcasts', async () => {
    const { svc } = makeSvc([bcast('a', { status: 'ENDED', replayUrl: 'https://cdn/replay.mp4' })]);
    const out = await svc.join('a', viewer);
    expect(out).toMatchObject({ status: 'REPLAY', replayUrl: 'https://cdn/replay.mp4' });
  });

  it('VERIFIED_ONLY blocks unverified viewers', async () => {
    const { svc, prisma } = makeSvc([bcast('a', { access: 'VERIFIED_ONLY' })]);
    prisma.userProfile.findUnique.mockResolvedValue({ isVerified: false });
    await expect(svc.join('a', viewer)).rejects.toThrow(ForbiddenException);
  });

  it('host ends their broadcast → ENDED + room deleted + socket event', async () => {
    const { svc, provider, realtime, prisma } = makeSvc();
    await svc.end('0001', host);
    expect(provider.endRoom).toHaveBeenCalledWith('live_0001');
    expect(realtime.emitToRoom).toHaveBeenCalledWith('live', 'live:global',
      expect.objectContaining({ type: 'broadcast.ended' }));
    expect(prisma.liveBroadcast.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ status: 'ENDED' }) }));
  });

  it('non-host cannot end the broadcast', async () => {
    const { svc } = makeSvc();
    await expect(svc.end('0001', viewer)).rejects.toThrow(ForbiddenException);
  });

  it('moderator terminate → TERMINATED + audit log', async () => {
    const { svc, prisma, realtime } = makeSvc();
    await svc.terminate('0001', staff, 'Violates safety policy');
    expect(prisma.liveBroadcast.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ status: 'TERMINATED', terminatedById: 'u-mod' }),
      }));
    expect(prisma.auditLog.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ action: 'moderation.broadcast_terminated' }) }));
    expect(realtime.emitToRoom).toHaveBeenCalledWith('live', 'live:global',
      expect.objectContaining({ type: 'broadcast.terminated' }));
  });

  it('recording toggle starts and stops provider egress', async () => {
    const { svc, provider, prisma } = makeSvc();
    await svc.setRecording('0001', host, true);
    expect(provider.startRecording).toHaveBeenCalledWith('live_0001', 'live/0001/replay.mp4');
    prisma.liveBroadcast.findFirst.mockResolvedValue(bcast('0001', { recordingEnabled: true, egressId: 'eg_1' }));
    await svc.setRecording('0001', host, false);
    expect(provider.stopRecording).toHaveBeenCalledWith('eg_1');
  });

  it('chat persists + emits; questions route to a distinct event', async () => {
    const { svc, prisma, realtime } = makeSvc();
    await svc.postMessage('0001', viewer, 'is the bridge passable?', 'QUESTION');
    expect(prisma.liveMessage.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ kind: 'QUESTION' }) }));
    expect(realtime.emitToRoom).toHaveBeenCalledWith('live', 'live:0001',
      expect.objectContaining({ type: 'broadcast.question' }));
  });

  it('chat rejects after the broadcast ends', async () => {
    const { svc } = makeSvc([bcast('a', { status: 'ENDED' })]);
    await expect(svc.postMessage('a', viewer, 'hi')).rejects.toThrow(BadRequestException);
  });

  it('webhook participant events drive viewer counts + broadcast.viewers', async () => {
    const { svc, prisma, realtime } = makeSvc();
    await svc.handleWebhook({
      event: 'participant_joined',
      room: { name: 'live_0001', numParticipants: 12 },
    });
    expect(prisma.liveBroadcast.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: { viewerCount: 12, peakViewers: 12 } }));
    expect(realtime.emitToRoom).toHaveBeenCalledWith('live', 'live:0001',
      expect.objectContaining({ type: 'broadcast.viewers', payload: { count: 12, peak: 12 } }));
  });

  it('webhook egress_ended materializes the replay URL', async () => {
    const { svc, prisma } = makeSvc([bcast('0001', { recordingEnabled: true })]);
    await svc.handleWebhook({
      event: 'egress_ended', room: { name: 'live_0001' },
      egressInfo: { fileResults: [{ location: 'https://cdn/live/0001/replay.mp4' }] },
    });
    expect(prisma.liveBroadcast.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: { replayUrl: 'https://cdn/live/0001/replay.mp4' } }));
  });

  it('get 404s on missing broadcast', async () => {
    const { svc } = makeSvc([]);
    await expect(svc.get('nope', viewer)).rejects.toThrow(NotFoundException);
  });
});
