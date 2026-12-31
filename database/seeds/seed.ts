/**
 * Development seed entrypoint.
 *
 * Real reference data (countries, categories, etc.) lands via the geography
 * import pipeline (Prompt 05) and taxonomy work (Prompt 07). This seed
 * currently validates that the database is reachable and migrated — it must
 * stay idempotent and must never run against production.
 */
import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();

async function main() {
  if (process.env.NODE_ENV === 'production' || process.env.APP_ENV === 'production') {
    throw new Error('Refusing to run development seeds in production.');
  }

  const count = await prisma.country.count();
  console.log(`[seed] database reachable — countries table contains ${count} row(s).`);
  console.log('[seed] no seed data defined yet (arrives with the geography import pipeline).');
}

main()
  .catch((error) => {
    console.error('[seed] failed:', error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
