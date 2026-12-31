import { paginateById } from './cursor';

describe('paginateById', () => {
  const rows = Array.from({ length: 5 }, (_, i) => ({
    id: `id-${i}`,
    createdAt: new Date(Date.UTC(2026, 0, i + 1)),
  }));

  it('returns a page and a nextCursor when more rows exist', async () => {
    const delegate = { findMany: jest.fn(async () => rows) };
    const page = await paginateById(delegate, { limit: 3 });
    expect(page.items).toHaveLength(3);
    expect(page.nextCursor).toBe('id-2');
  });

  it('returns null nextCursor on the final page', async () => {
    const delegate = { findMany: jest.fn(async () => rows.slice(0, 2)) };
    const page = await paginateById(delegate, { limit: 3 });
    expect(page.items).toHaveLength(2);
    expect(page.nextCursor).toBeNull();
  });

  it('applies the cursor with skip: 1', async () => {
    const delegate = { findMany: jest.fn(async () => rows) };
    await paginateById(delegate, { cursor: 'id-4', limit: 2 });
    expect(delegate.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ cursor: { id: 'id-4' }, skip: 1 }),
    );
  });

  it('orders by createdAt desc with id tiebreak', async () => {
    const delegate = { findMany: jest.fn(async () => []) };
    await paginateById(delegate, {});
    expect(delegate.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      }),
    );
  });
});
