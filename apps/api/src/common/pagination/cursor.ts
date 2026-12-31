import { IsInt, IsOptional, IsString, Max, Min } from 'class-validator';
import { Type } from 'class-transformer';
import { ApiPropertyOptional } from '@nestjs/swagger';

/** Cursor-pagination query DTO — `?cursor=<id>&limit=<n>`. */
export class CursorQueryDto {
  @ApiPropertyOptional({ description: 'Opaque cursor — id of the last item from the previous page' })
  @IsOptional()
  @IsString()
  cursor?: string;

  @ApiPropertyOptional({ default: 20, maximum: 100 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number = 20;
}

export interface Paginated<T> {
  items: T[];
  /** Present when another page exists; pass as `?cursor=` for the next page. */
  nextCursor: string | null;
}

/**
 * Cursor pagination helper — stable ordering on `createdAt DESC, id DESC`
 * (id tiebreak makes the cursor deterministic). Fetches limit+1 to detect
 * the next page. Works with any Prisma model delegate exposing
 * findMany/count.
 */
export async function paginateById<T extends { id: string }>(
  delegate: {
    // Prisma delegates take SelectSubset-typed args that cannot be expressed
    // generically — `any` is the deliberate escape hatch at this boundary.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    findMany(args: any): Promise<T[]>;
  },
  query: { cursor?: string; limit?: number },
  baseArgs: Record<string, unknown> = {},
): Promise<Paginated<T>> {
  const limit = query.limit ?? 20;
  const rows = await delegate.findMany({
    ...baseArgs,
    take: limit + 1,
    ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
  });
  const hasMore = rows.length > limit;
  const items = hasMore ? rows.slice(0, limit) : rows;
  return { items, nextCursor: hasMore ? items[items.length - 1].id : null };
}
