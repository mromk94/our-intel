/**
 * Fail-fast environment validation at boot.
 *
 * Development tolerates placeholder values so contributors can boot the API
 * without every secret configured; staging/production refuse to start with
 * missing or placeholder secrets.
 */
const PLACEHOLDER = /^(change_me|replace_with|your_|$)/i;

export function validateEnv(env: Record<string, unknown>): Record<string, unknown> {
  const appEnv = (env.APP_ENV ?? env.NODE_ENV ?? 'development') as string;

  if (!env.DATABASE_URL) {
    throw new Error('DATABASE_URL is required. Copy .env.example to .env and configure it.');
  }

  if (appEnv === 'production' || appEnv === 'staging') {
    const requiredSecrets = ['JWT_ACCESS_SECRET', 'JWT_REFRESH_SECRET', 'DATABASE_URL'];
    for (const key of requiredSecrets) {
      const value = String(env[key] ?? '');
      if (!value || PLACEHOLDER.test(value)) {
        throw new Error(`${key} must be set to a real secret in ${appEnv}.`);
      }
    }
  }

  return env;
}
