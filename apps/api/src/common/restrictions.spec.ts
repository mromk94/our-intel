import { ForbiddenException } from '@nestjs/common';
import { assertNotRestricted } from './restrictions';

/**
 * Graduated enforcement (PROMPT 14) — CommunityRestriction blocks a
 * write ONLY when the activity lands inside the restricted community's
 * node. Platform UserRestriction behavior is unchanged.
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const makePrisma = (restrictions: any[] = [], areaParents: Record<string, string | null> = {}) => ({
  userRestriction: { findFirst: jest.fn().mockResolvedValue(null) },
  communityRestriction: { findMany: jest.fn().mockResolvedValue(restrictions) },
  administrativeArea: {
    findUnique: jest.fn().mockImplementation(({ where: { id } }: { where: { id: string } }) =>
      Promise.resolve(id in areaParents ? { parentId: areaParents[id] } : null)),
  },
});

const comm = (over = {}) => ({
  level: 'LOCALITY', adminAreaId: null, localityId: 'lagos',
  kind: 'ALL_WRITE', reason: 'repeat spam', ...over,
});

describe('assertNotRestricted — community restriction coverage', () => {
  it('blocks when the write lands inside the restricted locality', async () => {
    const p = makePrisma([comm()]);
    await expect(
      assertNotRestricted(p as never, 'u1', 'COMMENT', { countryId: 'ng', adminAreaId: 'ls', localityId: 'lagos' }),
    ).rejects.toThrow(/Community restriction/);
  });

  it('a COUNTRY restriction covers every write in the country', async () => {
    const p = makePrisma([comm({ level: 'COUNTRY', localityId: null })]);
    await expect(
      assertNotRestricted(p as never, 'u1', 'POST_INTEL', { countryId: 'ng', adminAreaId: 'oyo', localityId: 'ibadan' }),
    ).rejects.toThrow(/Community restriction/);
  });

  it('an ADMIN_AREA restriction covers descendant areas via the ancestor walk', async () => {
    // write lands in 'ikeja' (a child of 'lagos-state'); restriction is on the parent
    const p = makePrisma(
      [comm({ level: 'ADMIN_AREA', adminAreaId: 'lagos-state', localityId: null })],
      { ikeja: 'lagos-state', 'lagos-state': null },
    );
    await expect(
      assertNotRestricted(p as never, 'u1', 'COMMENT', { countryId: 'ng', adminAreaId: 'ikeja' }),
    ).rejects.toThrow(/Community restriction/);
  });

  it('does NOT block activity outside the jurisdiction', async () => {
    const p = makePrisma([comm()]); // lagos locality restriction
    await expect(
      assertNotRestricted(p as never, 'u1', 'COMMENT', { countryId: 'ng', adminAreaId: 'oyo', localityId: 'ibadan' }),
    ).resolves.toBeUndefined();
  });

  it('kind mismatch is inert — a COMMENT block does not stop REACT', async () => {
    const p = makePrisma([comm({ kind: 'COMMENT' })]);
    // repo returns rows by kind filter — an ALL_WRITE/REACT mismatch means
    // the store returns nothing; simulate the filtered-out result:
    p.communityRestriction.findMany.mockResolvedValue([]);
    await expect(
      assertNotRestricted(p as never, 'u1', 'REACT', { countryId: 'ng', localityId: 'lagos' }),
    ).resolves.toBeUndefined();
  });

  it('no geo supplied → platform check only (messaging and global writes)', async () => {
    const p = makePrisma([comm()]);
    await expect(assertNotRestricted(p as never, 'u1', 'MESSAGE')).resolves.toBeUndefined();
    expect(p.communityRestriction.findMany).not.toHaveBeenCalled();
  });

  it('platform UserRestriction still blocks regardless of geo', async () => {
    const p = makePrisma();
    p.userRestriction.findFirst.mockResolvedValue({ kind: 'ALL_WRITE', reason: 'banned' });
    await expect(
      assertNotRestricted(p as never, 'u1', 'COMMENT', { countryId: 'ng', localityId: 'lagos' }),
    ).rejects.toThrow(/Account restricted/);
  });
});
