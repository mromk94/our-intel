'use client';

/** Minimal API client — bearer session token kept in localStorage. */

import { net, withRetry } from './net';
import { metrics } from './metrics';

const BASE =
  (typeof process !== 'undefined' && process.env.NEXT_PUBLIC_API_URL) ||
  'http://localhost:3001/api';

const TOKEN_KEY = 'oi_token';

export function getToken(): string | null {
  if (typeof window === 'undefined') return null;
  return window.localStorage.getItem(TOKEN_KEY);
}

export function setToken(token: string | null) {
  if (typeof window === 'undefined') return;
  if (token) window.localStorage.setItem(TOKEN_KEY, token);
  else window.localStorage.removeItem(TOKEN_KEY);
}

export interface ApiResult<T> {
  ok: boolean;
  status: number;
  data?: T;
  error?: string;
}

export interface CallOptions {
  /** Extra headers (e.g. Idempotency-Key). */
  headers?: Record<string, string>;
  /** Override retry behaviour (default: retry idempotent methods only). */
  retry?: boolean;
  /** Attempt count when retrying (default 3). */
  attempts?: number;
}

/** Telemetry name for a request — ids normalized so cardinality stays bounded. */
function metricName(method: string, path: string): string {
  const p = path
    .split('?')[0]
    .replace(/[0-9a-f]{8}-[0-9a-f-]{8,}/gi, ':id')
    .replace(/[0-9a-f]{20,}/gi, ':id')
    .replace(/\/\d+/g, '/:n');
  return `${method} ${p}`.slice(0, 96);
}

/** Concurrent identical GETs share one in-flight request. */
const inflight = new Map<string, Promise<ApiResult<unknown>>>();

async function attempt<T>(
  method: string,
  path: string,
  body: unknown,
  auth: boolean,
  opts: CallOptions,
  signal: AbortSignal,
): Promise<ApiResult<T>> {
  net.install();
  const started = performance.now();
  try {
    const res = await fetch(`${BASE}${path}`, {
      method,
      signal,
      headers: {
        'Content-Type': 'application/json',
        ...(auth && getToken() ? { Authorization: `Bearer ${getToken()}` } : {}),
        ...opts.headers,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const ms = performance.now() - started;
    net.record(ms, res.ok);
    metrics.api(metricName(method, path), ms, res.ok);
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      return {
        ok: false,
        status: res.status,
        error: json?.error?.message ?? `Request failed (${res.status})`,
      };
    }
    return { ok: true, status: res.status, data: json?.data ?? json };
  } catch {
    const ms = performance.now() - started;
    net.record(ms, false);
    metrics.api(metricName(method, path), ms, false);
    return { ok: false, status: 0, error: 'Network error — API unreachable' };
  }
}

async function call<T>(
  method: string,
  path: string,
  body?: unknown,
  auth = true,
  opts: CallOptions = {},
): Promise<ApiResult<T>> {
  // Request dedup — concurrent identical GETs (e.g. feed refresh + discovery
  // strip both firing on mount) share a single in-flight promise. Skipped when
  // callers pass custom headers, which change the request's identity.
  const dedupe = method === 'GET' && !opts.headers;
  const key = `${method}|${path}`;
  if (dedupe) {
    const pending = inflight.get(key);
    if (pending) return pending as Promise<ApiResult<T>>;
  }

  const run = async (): Promise<ApiResult<T>> => {
  // Idempotent methods retry by default; POST only when the caller marks it
  // safe (e.g. publish by draftId). Permanent 4xx errors never retry.
  const shouldRetry = opts.retry ?? (method !== 'POST');
  if (!shouldRetry) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), net.timeoutMs);
    try {
      return await attempt<T>(method, path, body, auth, opts, ctrl.signal);
    } finally {
      clearTimeout(timer);
    }
  }
  return withRetry<ApiResult<T>>(
    (signal) => attempt<T>(method, path, body, auth, opts, signal),
    { attempts: opts.attempts ?? 3 },
  );
  };

  const promise = run().finally(() => { if (dedupe) inflight.delete(key); });
  if (dedupe) inflight.set(key, promise as Promise<ApiResult<unknown>>);
  return promise;
}

export const api = {
  get: <T>(path: string, opts?: CallOptions) => call<T>('GET', path, undefined, true, opts),
  post: <T>(path: string, body?: unknown, auth = true, opts?: CallOptions) =>
    call<T>('POST', path, body, auth, opts),
  put: <T>(path: string, body?: unknown, opts?: CallOptions) => call<T>('PUT', path, body, true, opts),
  patch: <T>(path: string, body?: unknown, opts?: CallOptions) => call<T>('PATCH', path, body, true, opts),
  del: <T>(path: string, opts?: CallOptions) => call<T>('DELETE', path, undefined, true, opts),
};
