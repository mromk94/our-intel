export const configuration = () => ({
  env: process.env.APP_ENV ?? process.env.NODE_ENV ?? 'development',
  api: {
    port: parseInt(process.env.API_PORT ?? '3001', 10),
    host: process.env.API_HOST ?? '0.0.0.0',
    globalPrefix: process.env.API_GLOBAL_PREFIX ?? 'api',
    docsEnabled: (process.env.API_DOCS_ENABLED ?? 'true') === 'true',
  },
  cors: {
    origins: (process.env.CORS_ORIGINS ?? 'http://localhost:3000')
      .split(',')
      .map((origin) => origin.trim())
      .filter(Boolean),
  },
  database: {
    url: process.env.DATABASE_URL ?? '',
  },
  redis: {
    url: process.env.REDIS_URL ?? 'redis://localhost:6379',
  },
  auth: {
    jwtAccessSecret: process.env.JWT_ACCESS_SECRET ?? '',
    jwtRefreshSecret: process.env.JWT_REFRESH_SECRET ?? '',
    jwtAccessTtl: parseInt(process.env.JWT_ACCESS_TTL ?? '900', 10),
    jwtRefreshTtl: parseInt(process.env.JWT_REFRESH_TTL ?? '2592000', 10),
  },
  aiEngine: {
    apiKey: process.env.AI_ENGINE_API_KEY ?? '',
  },
  smtp: {
    host: process.env.SMTP_HOST ?? 'localhost',
    port: parseInt(process.env.SMTP_PORT ?? '1025', 10),
    user: process.env.SMTP_USER ?? '',
    password: process.env.SMTP_PASSWORD ?? '',
    from: process.env.SMTP_FROM ?? 'no-reply@ourintel.local',
  },
  web: {
    baseUrl: process.env.WEB_BASE_URL ?? 'http://localhost:3000',
  },
  logging: {
    level: process.env.LOG_LEVEL ?? 'info',
  },
});

export type AppConfig = ReturnType<typeof configuration>;
