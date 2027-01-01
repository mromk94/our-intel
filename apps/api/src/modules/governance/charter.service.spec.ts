import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { CharterService, type CharterArticle } from './charter.service';

const ARTICLES: CharterArticle[] = [
  { ref: 'I', title: 'Purpose', sections: [{ ref: 'I.1', text: 'Our Intel is governed by its community.' }] },
];

const version = (over: Record<string, unknown> = {}) => ({
  id: 'cv1', version: 1, title: 'Charter v1', body: '# Charter', articles: ARTICLES,
  status: 'DRAFT', effectiveAt: null, publishedAt: null, changeNote: null,
  authorizedById: 'admin-1', createdAt: new Date(),
  ...over,
});

const makePrisma = () => ({
  charterVersion: {
    findFirst: jest.fn(), findUnique: jest.fn(), findMany: jest.fn().mockResolvedValue([]),
    create: jest.fn(), update: jest.fn(), updateMany: jest.fn().mockResolvedValue({ count: 1 }),
    aggregate: jest.fn().mockResolvedValue({ _max: { version: 1 } }),
  },
  charterAmendment: {
    findUnique: jest.fn(), findMany: jest.fn().mockResolvedValue([]),
    create: jest.fn(), update: jest.fn(),
  },
  governancePolicy: {
    findUnique: jest.fn(), findMany: jest.fn().mockResolvedValue([]),
    create: jest.fn(), update: jest.fn(),
  },
  user: { findMany: jest.fn().mockResolvedValue([]) },
  auditLog: { create: jest.fn() },
  outboxEvent: { create: jest.fn().mockResolvedValue({}) },
  $transaction: jest.fn().mockImplementation((fn: (tx: unknown) => unknown) => fn(prismaTx)),
});
let prismaTx: Record<string, Record<string, jest.Mock>> = {};

const svc = () => {
  const prisma = makePrisma();
  const dispatch = { notify: jest.fn().mockResolvedValue(null) };
  return { s: new CharterService(prisma as never), prisma, dispatch };
};

describe('CharterService — versioned constitution', () => {
  describe('drafting', () => {
    it('mints the next sequential version as DRAFT', async () => {
      const { s, prisma } = svc();
      prisma.charterVersion.create.mockResolvedValue(version({ version: 2 }));
      await s.createDraft('admin-1', { title: 'v2', body: '# x', articles: ARTICLES });
      expect(prisma.charterVersion.create.mock.calls[0][0].data.version).toBe(2);
    });

    it('rejects a draft with no articles', async () => {
      const { s } = svc();
      await expect(s.createDraft('a', { title: 'x', body: 'y', articles: [] }))
        .rejects.toThrow(BadRequestException);
    });
  });

  describe('publish', () => {
    it('supersedes the current PUBLISHED version atomically', async () => {
      const { s, prisma } = svc();
      prisma.charterVersion.findUnique.mockResolvedValue(version({ status: 'DRAFT' }));
      prismaTx = {
        charterVersion: {
          updateMany: jest.fn().mockResolvedValue({ count: 1 }),
          update: jest.fn().mockResolvedValue(version({ status: 'PUBLISHED' })),
        },
      };
      const out = await s.publish('admin-1', 'cv1');
      expect(prismaTx.charterVersion.updateMany).toHaveBeenCalledWith({
        where: { status: 'PUBLISHED' }, data: { status: 'SUPERSEDED' },
      });
      expect(out.version.status).toBe('PUBLISHED');
    });

    it('refuses to publish a non-draft', async () => {
      const { s, prisma } = svc();
      prisma.charterVersion.findUnique.mockResolvedValue(version({ status: 'PUBLISHED' }));
      await expect(s.publish('a', 'cv1')).rejects.toThrow(ConflictException);
    });
  });

  describe('immutability', () => {
    it('published versions cannot be edited', async () => {
      const { s, prisma } = svc();
      prisma.charterVersion.findUnique.mockResolvedValue(version({ status: 'PUBLISHED' }));
      await expect(s.updateDraft('a', 'cv1', { title: 'new' })).rejects.toThrow(ConflictException);
    });

    it('drafts remain editable', async () => {
      const { s, prisma } = svc();
      prisma.charterVersion.findUnique.mockResolvedValue(version({ status: 'DRAFT' }));
      prisma.charterVersion.update.mockResolvedValue(version({ title: 'renamed' }));
      const out = await s.updateDraft('a', 'cv1', { title: 'renamed' });
      expect(out.version.title).toBe('renamed');
    });
  });

  describe('amendments', () => {
    it('members propose against the published charter', async () => {
      const { s, prisma } = svc();
      prisma.charterVersion.findFirst.mockResolvedValue(version({ status: 'PUBLISHED' }));
      prisma.charterAmendment.create.mockResolvedValue({ id: 'am1' });
      const out = await s.proposeAmendment('u1', { title: 'Clarify VII', summary: 'fix' });
      expect(out.amendment.id).toBe('am1');
    });

    it('cannot amend a draft — only the published charter', async () => {
      const { s, prisma } = svc();
      prisma.charterVersion.findUnique.mockResolvedValue(version({ status: 'DRAFT' }));
      await expect(s.proposeAmendment('u1', { versionId: 'cv1', title: 'x', summary: 'y' }))
        .rejects.toThrow(BadRequestException);
    });

    it('only the proposer may withdraw', async () => {
      const { s, prisma } = svc();
      prisma.charterAmendment.findUnique.mockResolvedValue({ id: 'am1', proposerId: 'u1', status: 'PROPOSED' });
      await expect(s.withdrawAmendment('u2', 'am1')).rejects.toThrow(ForbiddenException);
    });

    it('approval mints a new PUBLISHED version linked to the amendment', async () => {
      const { s, prisma } = svc();
      prisma.charterAmendment.findUnique.mockResolvedValue({
        id: 'am1', proposerId: 'u1', status: 'PROPOSED',
        title: 'Recall clarity', summary: 'tighten recall wording',
        proposedBody: '# New charter body',
        baseVersion: version({ status: 'PUBLISHED' }),
      });
      prismaTx = {
        charterVersion: {
          aggregate: jest.fn().mockResolvedValue({ _max: { version: 1 } }),
          updateMany: jest.fn().mockResolvedValue({ count: 1 }),
          create: jest.fn().mockResolvedValue(version({ id: 'cv2', version: 2, status: 'PUBLISHED' })),
        },
        charterAmendment: { update: jest.fn() },
      };
      const out = await s.decideAmendment('admin-1', 'am1', { approved: true });
      expect(out.approved).toBe(true);
      const created = prismaTx.charterVersion.create.mock.calls[0][0].data;
      expect(created.version).toBe(2);
      expect(created.body).toBe('# New charter body');
      const upd = prismaTx.charterAmendment.update.mock.calls[0][0].data;
      expect(upd.createdVersionId).toBeDefined();
    });

    it('double-decision is rejected', async () => {
      const { s, prisma } = svc();
      prisma.charterAmendment.findUnique.mockResolvedValue({ id: 'am1', status: 'APPROVED' });
      await expect(s.decideAmendment('a', 'am1', { approved: false })).rejects.toThrow(ConflictException);
    });
  });

  describe('policy registry', () => {
    it('registers a machine key against the published version', async () => {
      const { s, prisma } = svc();
      prisma.charterVersion.findFirst.mockResolvedValue({ id: 'cv1' });
      prisma.governancePolicy.create.mockResolvedValue({ id: 'p1', key: 'sheriff.jurisdiction_bound' });
      const out = await s.registerPolicy('a', {
        key: 'sheriff.jurisdiction_bound', articleRef: 'V', title: 'x', description: 'y',
      });
      expect(out.policy.key).toBe('sheriff.jurisdiction_bound');
      expect(prisma.governancePolicy.create.mock.calls[0][0].data.charterVersionId).toBe('cv1');
    });

    it('rejects non-machine keys', async () => {
      const { s } = svc();
      await expect(s.registerPolicy('a', {
        key: 'Sheriff Powers!', articleRef: 'V', title: 'x', description: 'y',
      })).rejects.toThrow(BadRequestException);
    });

    it('duplicate keys conflict', async () => {
      const { s, prisma } = svc();
      prisma.charterVersion.findFirst.mockResolvedValue({ id: 'cv1' });
      prisma.governancePolicy.create.mockRejectedValue(
        new Prisma.PrismaClientKnownRequestError('unique', { code: 'P2002', clientVersion: '6' }));
      await expect(s.registerPolicy('a', {
        key: 'sheriff.jurisdiction_bound', articleRef: 'V', title: 'x', description: 'y',
      })).rejects.toThrow(ConflictException);
    });
  });
});
