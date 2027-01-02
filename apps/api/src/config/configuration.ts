export const configuration = () => {
  const env = process.env.APP_ENV ?? process.env.NODE_ENV ?? 'development';
  return {
  env,
  api: {
    port: parseInt(process.env.API_PORT ?? '3001', 10),
    host: process.env.API_HOST ?? '0.0.0.0',
    globalPrefix: process.env.API_GLOBAL_PREFIX ?? 'api',
    // Swagger defaults OFF in production — API surface is not public docs.
    docsEnabled: (process.env.API_DOCS_ENABLED ?? (env === 'production' ? 'false' : 'true')) === 'true',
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
  rateLimit: {
    /** Global per-IP/per-user request caps per minute (outer abuse layer). */
    anonPerMin: parseInt(process.env.RATE_LIMIT_ANON_PER_MIN ?? '120', 10),
    authPerMin: parseInt(process.env.RATE_LIMIT_AUTH_PER_MIN ?? '600', 10),
    /** Per-connection agent-plane cap — apps can override lower. */
    agentPerMin: parseInt(process.env.RATE_LIMIT_AGENT_PER_MIN ?? '240', 10),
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
  llm: {
    // Master privacy gate — when false the platform NEVER calls an
    // external model; the extractive provider composes answers locally.
    externalEnabled: process.env.AI_EXTERNAL_ENABLED === 'true',
    // OpenAI-compatible chat-completions endpoint — any provider
    // (OpenAI, Azure, Anthropic proxy, self-hosted vLLM/Ollama).
    baseUrl: process.env.AI_LLM_BASE_URL ?? '',
    apiKey: process.env.AI_LLM_API_KEY ?? '',
    model: process.env.AI_LLM_MODEL ?? '',
    timeoutMs: parseInt(process.env.AI_LLM_TIMEOUT_MS ?? '20000', 10),
  },
  smtp: {
    host: process.env.SMTP_HOST ?? 'localhost',
    port: parseInt(process.env.SMTP_PORT ?? '1025', 10),
    user: process.env.SMTP_USER ?? '',
    password: process.env.SMTP_PASSWORD ?? '',
    from: process.env.SMTP_FROM ?? 'no-reply@ourintel.local',
  },
  storage: {
    endpoint: process.env.S3_ENDPOINT ?? 'http://localhost:9000',
    region: process.env.S3_REGION ?? 'us-east-1',
    accessKey: process.env.S3_ACCESS_KEY ?? 'our_intel_dev',
    secretKey: process.env.S3_SECRET_KEY ?? 'change_me_dev_only',
    bucket: process.env.S3_BUCKET ?? 'our-intel-media-dev',
    /** Public URL base for stored objects (CDN in prod). */
    publicUrl: process.env.S3_PUBLIC_URL ?? '',
    /** Presigned PUT lifetime, seconds. */
    uploadUrlTtl: parseInt(process.env.S3_UPLOAD_URL_TTL ?? '900', 10),
  },
  media: {
    /** Per-kind byte-size caps for uploads. */
    maxBytes: {
      image: parseInt(process.env.MEDIA_MAX_IMAGE_BYTES ?? '20971520', 10), // 20MB
      video: parseInt(process.env.MEDIA_MAX_VIDEO_BYTES ?? '104857600', 10), // 100MB
      audio: parseInt(process.env.MEDIA_MAX_AUDIO_BYTES ?? '26214400', 10), // 25MB
    },
  },
  web: {
    baseUrl: process.env.WEB_BASE_URL ?? 'http://localhost:3000',
  },
  routing: {
    /**
     * OSRM-compatible directions endpoint — self-host or the public demo
     * server ('https://router.project-osrm.org'). Empty = geometry falls
     * back to a straight-line estimate and responses say so — the system
     * never claims road routing (or traffic) it doesn't have.
     */
    osrmUrl: process.env.ROUTING_OSRM_URL ?? '',
    timeoutMs: parseInt(process.env.ROUTING_TIMEOUT_MS ?? '8000', 10),
    /** Corridor half-width (km) swept around the route geometry. */
    defaultCorridorKm: parseFloat(process.env.ROUTING_CORRIDOR_KM ?? '2'),
    maxCorridorKm: parseFloat(process.env.ROUTING_MAX_CORRIDOR_KM ?? '15'),
    /** Findings older than this are labelled OUTDATED, not threats. */
    staleHours: parseInt(process.env.ROUTING_STALE_HOURS ?? '96', 10),
  },
  webhooks: {
    /** Master key deriving per-webhook signing secrets — receivers verify
     *  HMAC with the secret shown once at registration; plaintext is
     *  recomputed, never stored. Falls back to the refresh secret in dev. */
    signingSecret: process.env.CONNECT_WEBHOOK_SECRET ?? process.env.JWT_REFRESH_SECRET ?? 'dev_webhook_secret',
    timeoutMs: parseInt(process.env.WEBHOOK_TIMEOUT_MS ?? '10000', 10),
    /** Connections with expiring auth warn this many days ahead. */
    expiryWarnDays: parseInt(process.env.WEBHOOK_EXPIRY_WARN_DAYS ?? '7', 10),
  },
  governance: {
    /**
     * Community-governance master switch — the entire /governance surface
     * (member, sheriff, electoral, charter) 404s when off and the sweep
     * does not tick. Defaults OFF in production for controlled pilot
     * rollout; explicitly set GOVERNANCE_ENABLED=true to activate.
     */
    enabled: (process.env.GOVERNANCE_ENABLED ?? (env === 'production' ? 'false' : 'true')) === 'true',
  },
  live: {
    /** LiveKit — managed realtime video (docs/LIVE-PROVIDER-EVALUATION.md). */
    url: process.env.LIVEKIT_URL ?? '',
    apiKey: process.env.LIVEKIT_API_KEY ?? '',
    apiSecret: process.env.LIVEKIT_API_SECRET ?? '',
    webhookToken: process.env.LIVEKIT_WEBHOOK_TOKEN ?? '',
  },
  logging: {
    level: process.env.LOG_LEVEL ?? 'info',
  },
  };
};

export type AppConfig = ReturnType<typeof configuration>;
