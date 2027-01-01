import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import type { SheriffCommission } from '@prisma/client';
import { CommissionsService } from './commissions.service';
import { ElectionsService } from './elections.service';

const NOW = Date.now();

const commission = (over: Partial<SheriffCommission> = {}): SheriffCommission => ({
  id: 'comm-1', userId: 'u-sheriff', electionId: 'e1', level: 'LOCALITY',
  countryId: 'ng', adminAreaId: 'lagos-state', localityId: 'lagos',
  status: 'ACTIVE',
  termStartAt: new Date(NOW - 86400e3), termEndsAt: new Date(NOW + 30 * 86400e3),
  appointedById: 'admin-1', revokedById: null, revokedAt: null, revokeReason: null,
  suspendedById: null, suspendedAt: null, suspendReason: null,
  resignedAt: null, resignReason: null, isCaretaker: false,
  commissionRef: null, certificationRef: null,
  caretakerJustification: null, followUpElectionId: null,
  createdAt: new Date(NOW - 86400e3),
  ...over,
});

const makePrisma = () => ({
  sheriffCommission: {
    findUnique: jest.fn(), findFirst: jest.fn().mockResolvedValue(null),
    create: jest.fn(), update: jest.fn(), updateMany: jest.fn().mockResolvedValue({ count: 0 }),
  },
  user: { findUnique: jest.fn(), findMany: jest.fn().mockResolvedValue([{ id: 'ea-1' }, { id: 'pa-1' }]) },
  platformConfig: { findUnique: jest.fn().mockResolvedValue(null) },
  auditLog: { create: jest.fn() },
  outboxEvent: { create: jest.fn().mockResolvedValue({}) },
});

const electionsMock = () => ({
  validateNode: jest.fn().mockImplementation((n) => Promise.resolve({
    level: n.level, countryId: n.countryId,
    adminAreaId: n.adminAreaId ?? null, localityId: n.localityId ?? null,
  })),
  finishCommissionEnd: jest.fn().mockResolvedValue({ pendingCaseIds: ['case-9'] }),
});

const svc = () => {
  const prisma = makePrisma();
  const elections = electionsMock();
  const s = new CommissionsService(
    prisma as never, elections as unknown as ElectionsService,
    { assertPilotCountry: jest.fn() } as never,
  );
  return { s, prisma, elections };
};

const caretakerInput = (over = {}) => ({
  userId: 'u-new', level: 'LOCALITY' as const, countryId: 'ng', localityId: 'lagos',
  justification: 'Elected sheriff recalled mid-term; seat must stay covered.',
  ...over,
});

describe('CommissionsService — resign', () => {
  it('marks RESIGNED with timestamp + reason, audits, notifies electoral', async () => {
    const { s, prisma, elections: svc_elections } = svc();
    prisma.sheriffCommission.findUnique.mockResolvedValue(commission());
    prisma.sheriffCommission.update.mockResolvedValue(commission({ status: 'RESIGNED' }));

    const out = await s.resign('u-sheriff', 'comm-1', 'moving away');

    const data = prisma.sheriffCommission.update.mock.calls[0][0].data;
    expect(data.status).toBe('RESIGNED');
    expect(data.resignedAt).toBeInstanceOf(Date);
    expect(data.resignReason).toBe('moving away');
    expect(prisma.auditLog.create.mock.calls[0][0].data.action).toBe('governance.commission_resigned');
    // The end ritual runs — pending cases + succession are ElectionsService's job.
    const end = (svc_elections.finishCommissionEnd as jest.Mock).mock.calls[0];
    expect(end[0]).toBe('u-sheriff');
    expect(end[2]).toBe('RESIGNED');
    expect(end[3]).toEqual({ reason: 'moving away' });
    expect(out.pendingCaseIds).toEqual(['case-9']);
    expect(out.succession).toBe('electoral_notified');
  });

  it('only the holder may resign their commission', async () => {
    const { s, prisma } = svc();
    prisma.sheriffCommission.findUnique.mockResolvedValue(commission({ userId: 'other' }));
    await expect(s.resign('u-sheriff', 'comm-1')).rejects.toThrow(NotFoundException);
  });

  it('terminal commissions cannot be resigned', async () => {
    const { s, prisma } = svc();
    for (const status of ['REVOKED', 'EXPIRED', 'RESIGNED'] as const) {
      prisma.sheriffCommission.findUnique.mockResolvedValue(commission({ status }));
      await expect(s.resign('u-sheriff', 'comm-1')).rejects.toThrow(ConflictException);
    }
  });
});

describe('CommissionsService — appointCaretaker', () => {
  it('is Global-Admin only — electoral and staff are refused', async () => {
    const { s } = svc();
    for (const role of ['ELECTORAL_ADMIN', 'MODERATOR', 'USER'] as const) {
      await expect(s.appointCaretaker({ id: 'a', role }, caretakerInput()))
        .rejects.toThrow(ForbiddenException);
    }
  });

  it('requires a documented justification', async () => {
    const { s } = svc();
    await expect(
      s.appointCaretaker({ id: 'a', role: 'PLATFORM_ADMIN' }, caretakerInput({ justification: 'short' })),
    ).rejects.toThrow(BadRequestException);
    await expect(
      s.appointCaretaker({ id: 'a', role: 'PLATFORM_ADMIN' }, caretakerInput({ justification: '' })),
    ).rejects.toThrow(BadRequestException);
  });

  it('mints a flagged, capped-term caretaker with audit + notice', async () => {
    const { s, prisma } = svc();
    prisma.user.findUnique.mockResolvedValue({ id: 'u-new', status: 'ACTIVE', role: 'USER' });
    prisma.sheriffCommission.create.mockResolvedValue(commission({ isCaretaker: true }));
    prisma.platformConfig.findUnique.mockResolvedValue({ value: 30 });

    const out = await s.appointCaretaker(
      { id: 'super-1', role: 'SUPER_ADMIN' },
      caretakerInput({ termDays: 90 }), // asks for 90 — capped at 30
    );

    const data = prisma.sheriffCommission.create.mock.calls[0][0].data;
    expect(data.isCaretaker).toBe(true);
    expect(data.caretakerJustification).toMatch(/recalled mid-term/);
    expect(data.appointedById).toBe('super-1');
    expect(out.termDays).toBe(30);
    expect(out.requiresFollowUpElection).toBe(true);
    const span = data.termEndsAt.getTime() - data.termStartAt.getTime();
    expect(span).toBe(30 * 86400e3);
    expect(prisma.auditLog.create.mock.calls[0][0].data.action).toBe('governance.caretaker_appointed');
    const outbox = prisma.outboxEvent.create.mock.calls[0][0].data;
    expect(outbox.eventType).toBe('governance.commission_issued');
    expect(outbox.payload.title).toMatch(/caretaker/i);
  });

  it('refuses a second active commission for the same user', async () => {
    const { s, prisma } = svc();
    prisma.user.findUnique.mockResolvedValue({ id: 'u-new', status: 'ACTIVE', role: 'USER' });
    prisma.sheriffCommission.findFirst.mockResolvedValue({ id: 'existing' });
    await expect(
      s.appointCaretaker({ id: 'a', role: 'PLATFORM_ADMIN' }, caretakerInput()),
    ).rejects.toThrow(ConflictException);
  });

  it('staff accounts can never hold commissions', async () => {
    const { s, prisma } = svc();
    prisma.user.findUnique.mockResolvedValue({ id: 'u-new', status: 'ACTIVE', role: 'MODERATOR' });
    await expect(
      s.appointCaretaker({ id: 'a', role: 'PLATFORM_ADMIN' }, caretakerInput()),
    ).rejects.toThrow(BadRequestException);
  });
});
