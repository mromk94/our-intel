import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';

/**
 * Map marker queries — reads ONLY public_location. The restricted_location
 * column is never selected here; it exists for privileged verification flows.
 */
@Injectable()
export class MapService {
  constructor(private readonly prisma: PrismaService) {}

  async markers(q: { minLng: string; minLat: string; maxLng: string; maxLat: string; categoryId?: string }) {
    const bbox = `POLYGON((${q.minLng} ${q.minLat}, ${q.maxLng} ${q.minLat}, ${q.maxLng} ${q.maxLat}, ${q.minLng} ${q.maxLat}, ${q.minLng} ${q.minLat}))`;
    return this.prisma.$queryRaw<
      Array<{
        id: string;
        public_ref: string;
        title: string | null;
        verification_status: string;
        incident_status: string;
        category_key: string | null;
        lng: number;
        lat: number;
        published_at: Date | null;
      }>
    >`
      SELECT r.id, r.public_ref, r.title, r.verification_status, r.incident_status,
             c.key AS category_key,
             ST_X(r.public_location::geometry) AS lng,
             ST_Y(r.public_location::geometry) AS lat,
             r.published_at
      FROM intel_reports r
      LEFT JOIN intel_categories c ON c.id = r.category_id
      WHERE r.deleted_at IS NULL
        AND r.visibility = 'PUBLIC'
        AND r.lifecycle IN ('PUBLISHED', 'UPDATED', 'CORRECTED')
        AND ST_Intersects(r.public_location, ST_GeogFromText(${bbox}))
        ${q.categoryId ? Prisma.sql`AND r.category_id = ${q.categoryId}::uuid` : Prisma.empty}
      ORDER BY r.published_at DESC
      LIMIT 500`;
  }
}
