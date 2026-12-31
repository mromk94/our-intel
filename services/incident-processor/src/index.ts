/**
 * OUR INTEL — incident processor.
 *
 * Foundation scope: a live BullMQ worker bound to the `incident-processing`
 * queue plus an HTTP health endpoint. Clustering, incident status
 * transitions and Intel Pulse aggregation land in Prompts 09–11.
 *
 * Hard rule: report volume must never be auto-labelled as verified incident
 * severity — clustering correlates reports, it does not confirm them.
 */
import { createServer } from 'node:http';
import { Worker, Job } from 'bullmq';
import Redis from 'ioredis';
import { pino } from 'pino';

const SERVICE_NAME = 'incident-processor';
const QUEUE_NAME = 'incident-processing';
const PORT = parseInt(process.env.INCIDENT_PROCESSOR_PORT ?? '3021', 10);

const logger = pino({
  name: SERVICE_NAME,
  level: process.env.LOG_LEVEL ?? 'info',
});

const connection = new Redis(process.env.REDIS_URL ?? 'redis://localhost:6380', {
  maxRetriesPerRequest: null,
  retryStrategy: (times) => Math.min(times * 500, 5_000),
});

const worker = new Worker(
  QUEUE_NAME,
  async (job: Job) => {
    // Placeholder processor — handlers arrive with incident correlation work.
    logger.warn({ jobId: job.id, name: job.name }, 'no handler registered for job');
    return { processed: false, reason: 'handler_not_registered' };
  },
  { connection, concurrency: 4 },
);

worker.on('completed', (job) => logger.info({ jobId: job.id }, 'job completed'));
worker.on('failed', (job, err) =>
  logger.error({ jobId: job?.id, err: err.message }, 'job failed'),
);
worker.on('error', (err) => logger.error({ err: err.message }, 'worker error'));

const server = createServer((req, res) => {
  if (req.url === '/health') {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(
      JSON.stringify({
        status: 'ok',
        service: SERVICE_NAME,
        queue: QUEUE_NAME,
        redis: connection.status === 'ready' ? 'up' : connection.status,
        timestamp: new Date().toISOString(),
      }),
    );
    return;
  }
  res.writeHead(404, { 'content-type': 'application/json' });
  res.end(JSON.stringify({ error: { code: 'NOT_FOUND', message: 'Not found' } }));
});

server.listen(PORT, () => {
  logger.info({ port: PORT, queue: QUEUE_NAME }, `${SERVICE_NAME} listening for jobs`);
});

async function shutdown(signal: string) {
  logger.info({ signal }, 'shutting down');
  server.close();
  await worker.close();
  connection.disconnect();
  process.exit(0);
}

process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));
