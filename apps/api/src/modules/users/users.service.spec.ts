import { UsersService } from './users.service';

/** Privacy endpoints: data export + self-service deletion. */
describe('UsersService — privacy', () => {
  const makePrisma = () => ({
    user: { findUniqueOrThrow: jest.fn(), update: jest.fn() },
    userSession: { findMany: jest.fn().mockResolvedValue([]), updateMany: jest.fn() },
    userDevice: { findMany: jest.fn().mockResolvedValue([]), deleteMany: jest.fn() },
    intelReport: { findMany: jest.fn().mockResolvedValue([{ publicRef: 'OI-1' }]) },
    comment: { findMany: jest.fn().mockResolvedValue([]) },
    reaction: { findMany: jest.fn().mockResolvedValue([]) },
    userFollow: { findMany: jest.fn().mockResolvedValue([]) },
    geoFollow: { findMany: jest.fn().mockResolvedValue([]) },
    categoryFollow: { findMany: jest.fn().mockResolvedValue([]) },
    intelConfirmation: { findMany: jest.fn().mockResolvedValue([]) },
    intelEvidence: { findMany: jest.fn().mockResolvedValue([]) },
    notification: { findMany: jest.fn().mockResolvedValue([]) },
    appeal: { findMany: jest.fn().mockResolvedValue([]) },
    userProfile: { updateMany: jest.fn() },
    $transaction: jest.fn().mockImplementation((ops: unknown[]) => Promise.all(ops)),
  });

  it('export returns every personal-data section without hashes', async () => {
    const prisma = makePrisma();
    prisma.user.findUniqueOrThrow.mockResolvedValue({ id: 'u1', email: 'e@x.com', handle: 'h' });
    const svc = new UsersService(prisma as never, {} as never);
    const out = await svc.exportData('u1');
    expect(out.format).toBe('our-intel-export/v1');
    for (const key of ['user', 'sessions', 'devices', 'reports', 'comments',
      'reactions', 'following', 'followers', 'geoFollows', 'categoryFollows',
      'confirmations', 'evidence', 'notifications', 'appeals']) {
      expect(out).toHaveProperty(key);
    }
    expect(JSON.stringify(out.user)).not.toContain('passwordHash');
    // session export must never include token hashes
    const sessionCall = prisma.userSession.findMany.mock.calls[0][0];
    expect(sessionCall.select.tokenHash).toBeUndefined();
  });

  it('deletion tombstones identity, revokes sessions, removes devices', async () => {
    const prisma = makePrisma();
    const svc = new UsersService(prisma as never, {} as never);
    const out = await svc.deleteAccount('12345678-abcd');
    expect(out.deleted).toBe(true);
    const userUpdate = prisma.user.update.mock.calls[0][0].data;
    expect(userUpdate.status).toBe('DELETED');
    expect(userUpdate.email).toBe('deleted_12345678@deleted.local');
    expect(userUpdate.handle).toBe('deleted_12345678');
    expect(userUpdate.phone).toBeNull();
    expect(prisma.userSession.updateMany.mock.calls[0][0].data.revokedAt).toBeInstanceOf(Date);
    expect(prisma.userDevice.deleteMany).toHaveBeenCalledWith({ where: { userId: '12345678-abcd' } });
  });
});
