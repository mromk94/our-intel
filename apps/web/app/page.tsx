import type { HealthResponse } from '@our-intel/api-contracts';

export const dynamic = 'force-dynamic';

const API_URL = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:3001/api';

async function getApiHealth(): Promise<HealthResponse | null> {
  try {
    const res = await fetch(`${API_URL}/v1/health`, { cache: 'no-store' });
    if (!res.ok) return null;
    return (await res.json()) as HealthResponse;
  } catch {
    return null;
  }
}

export default async function HomePage() {
  const health = await getApiHealth();

  return (
    <main style={{ maxWidth: 720, margin: '0 auto', padding: '64px 24px' }}>
      <p
        style={{
          color: 'var(--accent-primary)',
          fontSize: 13,
          letterSpacing: '0.14em',
          textTransform: 'uppercase',
        }}
      >
        Our Intel
      </p>
      <h1 style={{ fontSize: 32, margin: '8px 0 24px' }}>
        The world, reported by the people living in it.
      </h1>

      <section
        style={{
          background: 'var(--bg-secondary)',
          border: '1px solid var(--border)',
          borderRadius: 10,
          padding: 20,
        }}
      >
        <h2 style={{ fontSize: 14, color: 'var(--text-secondary)', marginTop: 0 }}>
          Backend connectivity
        </h2>
        {health ? (
          <ul style={{ listStyle: 'none', margin: 0, padding: 0, fontSize: 14 }}>
            <li>
              API status:{' '}
              <strong
                style={{
                  color: health.status === 'ok' ? 'var(--success)' : 'var(--warning)',
                }}
              >
                {health.status}
              </strong>
            </li>
            <li>Database: {health.checks.database?.status ?? 'unknown'}</li>
            <li>Redis: {health.checks.redis?.status ?? 'unknown'}</li>
            <li style={{ color: 'var(--text-secondary)', marginTop: 8 }}>
              {health.service} · {health.environment}
            </li>
          </ul>
        ) : (
          <p style={{ color: 'var(--danger)', fontSize: 14 }}>
            API unreachable at {API_URL}. Start it with{' '}
            <code>npm run dev:api</code> and refresh.
          </p>
        )}
      </section>
    </main>
  );
}
