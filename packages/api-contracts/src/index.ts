/**
 * API contracts shared between the Our Intel API and its clients.
 *
 * Conventions:
 *   - All successful responses use ApiEnvelope<T>.
 *   - All error responses use ApiErrorBody.
 *   - High-volume feeds use cursor pagination (never offset).
 */

export interface ApiEnvelope<T> {
  data: T;
  meta?: ResponseMeta;
}

export interface ResponseMeta {
  requestId?: string;
  pagination?: CursorPaginationMeta;
  [key: string]: unknown;
}

export interface ApiErrorBody {
  error: {
    code: string;
    message: string;
    details?: unknown;
    requestId?: string;
  };
}

/** Cursor pagination for high-volume feeds. */
export interface CursorPaginationMeta {
  nextCursor: string | null;
  hasMore: boolean;
}

export interface CursorPaginated<T> {
  data: T[];
  meta: {
    pagination: CursorPaginationMeta;
  };
}

/** Health check payload — GET /api/v1/health. */
export interface HealthResponse {
  status: 'ok' | 'degraded' | 'down';
  service: string;
  version: string;
  environment: string;
  timestamp: string;
  checks: {
    database?: ComponentHealth;
    redis?: ComponentHealth;
    [key: string]: ComponentHealth | undefined;
  };
}

export interface ComponentHealth {
  status: 'up' | 'down';
  latencyMs?: number;
  message?: string;
}
