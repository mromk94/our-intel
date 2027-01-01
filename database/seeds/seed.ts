/**
 * Development seed — idempotent. Populates:
 *   - intel_categories + intel_subcategories (keys match design tokens)
 *   - a small reference geography slice (NG/US/GB, Lagos admin area + locality)
 *   - dev users for local session minting (POST /auth/dev-session)
 *
 * Real reference data at scale arrives via the geography import pipeline
 * (Prompt 05). Must never run against production.
 */
import { PrismaClient } from '@prisma/client';
import { randomBytes, scryptSync } from 'node:crypto';

const prisma = new PrismaClient();

const CATEGORIES: Array<{ key: string; label: string; position: number; subs: string[] }> = [
  { key: 'elections', label: 'Elections & Politics', position: 0, subs: ['voting', 'results', 'irregularities', 'campaign'] },
  { key: 'security', label: 'Security', position: 1, subs: ['crime', 'threats', 'military_movement', 'unrest'] },
  { key: 'emergency', label: 'Emergency', position: 2, subs: ['fire', 'medical', 'rescue', 'accident'] },
  { key: 'weather', label: 'Weather', position: 3, subs: ['storm', 'flood', 'heatwave', 'wildfire'] },
  { key: 'infrastructure', label: 'Infrastructure', position: 4, subs: ['power', 'water', 'telecom', 'buildings'] },
  { key: 'traffic', label: 'Traffic & Transit', position: 5, subs: ['road_closure', 'accident', 'transit_delay'] },
  { key: 'public_activity', label: 'Public Activity', position: 6, subs: ['protest', 'gathering', 'event', 'celebration'] },
  { key: 'government', label: 'Government', position: 7, subs: ['policy', 'announcement', 'officials'] },
  { key: 'business', label: 'Business & Economy', position: 8, subs: ['markets', 'fuel_prices', 'strikes'] },
  { key: 'community', label: 'Community', position: 9, subs: ['aid', 'local_news', 'services'] },
  { key: 'environment', label: 'Environment', position: 10, subs: ['pollution', 'wildlife', 'land_use'] },
  { key: 'general', label: 'General', position: 11, subs: ['other'] },
];

const COUNTRIES = [
  { iso2: 'NG', iso3: 'NGA', numericCode: '566', name: 'Nigeria' },
  { iso2: 'US', iso3: 'USA', numericCode: '840', name: 'United States' },
  { iso2: 'GB', iso3: 'GBR', numericCode: '826', name: 'United Kingdom' },
];

function devPassword(): string {
  // Dev-only credential — hash it so no plaintext sits in the DB.
  const secret = process.env.SEED_DEV_PASSWORD ?? `dev-${randomBytes(8).toString('hex')}`;
  const salt = randomBytes(16).toString('hex');
  return `${salt}:${scryptSync(secret, salt, 32).toString('hex')}`;
}

async function seedCategories() {
  for (const cat of CATEGORIES) {
    const category = await prisma.intelCategory.upsert({
      where: { key: cat.key },
      create: { key: cat.key, label: cat.label, position: cat.position },
      update: { label: cat.label, position: cat.position },
    });
    for (const [i, sub] of cat.subs.entries()) {
      await prisma.intelSubcategory.upsert({
        where: { categoryId_key: { categoryId: category.id, key: sub } },
        create: { categoryId: category.id, key: sub, label: sub.replace(/_/g, ' '), position: i },
        update: { position: i },
      });
    }
  }
  console.log(`[seed] categories: ${CATEGORIES.length} (+ subcategories)`);
}

async function seedGeography() {
  // If the GeoNames pipeline (npm run import:geo) already populated
  // reference data, hand-maintained rows would only duplicate it.
  const imported = await prisma.locality.count({ where: { geonameId: { not: null } } });
  if (imported > 0) {
    console.log('[seed] geography: GeoNames data present — skipping manual slice');
    return;
  }
  for (const c of COUNTRIES) {
    await prisma.country.upsert({
      where: { iso2: c.iso2 },
      create: c,
      update: { name: c.name, iso3: c.iso3, numericCode: c.numericCode },
    });
  }
  const nigeria = await prisma.country.findUniqueOrThrow({ where: { iso2: 'NG' } });

  // No natural unique key on these — find-or-create by name.
  const lagos =
    (await prisma.administrativeArea.findFirst({
      where: { countryId: nigeria.id, parentId: null, name: 'Lagos' },
    })) ??
    (await prisma.administrativeArea.create({
      data: { countryId: nigeria.id, name: 'Lagos', level: 1, code: 'LA' },
    }));
  // State centroid — real boundaries arrive via the Prompt 05 import pipeline.
  await prisma.$executeRaw`
    UPDATE administrative_areas
    SET center = ST_GeogFromText('POINT(3.3792 6.5244)')
    WHERE id = ${lagos.id}::uuid AND center IS NULL`;

  const lagosCity =
    (await prisma.locality.findFirst({
      where: { countryId: nigeria.id, adminAreaId: lagos.id, name: 'Lagos' },
    })) ??
    (await prisma.locality.create({
      data: { countryId: nigeria.id, adminAreaId: lagos.id, name: 'Lagos', kind: 'CITY' },
    }));
  await prisma.$executeRaw`
    UPDATE localities
    SET location = ST_GeogFromText('POINT(3.3792 6.5244)')
    WHERE id = ${lagosCity.id}::uuid AND location IS NULL`;

  console.log('[seed] geography: 3 countries, Lagos area + locality');
}

async function seedUsers() {
  const users = [
    { email: 'dev@ourintel.local', handle: 'devuser', role: 'USER' as const, name: 'Dev User' },
    { email: 'mod@ourintel.local', handle: 'moderator', role: 'MODERATOR' as const, name: 'Dev Moderator' },
    { email: 'admin@ourintel.local', handle: 'admin', role: 'PLATFORM_ADMIN' as const, name: 'Dev Admin' },
    { email: 'analyst@ourintel.local', handle: 'analyst', role: 'ANALYST' as const, name: 'Dev Analyst' },
    { email: 'support@ourintel.local', handle: 'support', role: 'SUPPORT_AGENT' as const, name: 'Dev Support' },
    { email: 'reviewer@ourintel.local', handle: 'reviewer', role: 'VERIFICATION_REVIEWER' as const, name: 'Dev Reviewer' },
    { email: 'geo@ourintel.local', handle: 'geoadmin', role: 'GEO_ADMIN' as const, name: 'Dev Geo Admin' },
    { email: 'tslead@ourintel.local', handle: 'tslead', role: 'TRUST_SAFETY_LEAD' as const, name: 'Dev T&S Lead' },
    { email: 'electoral@ourintel.local', handle: 'electoral', role: 'ELECTORAL_ADMIN' as const, name: 'Dev Electoral Admin' },
    { email: 'root@ourintel.local', handle: 'super', role: 'SUPER_ADMIN' as const, name: 'Dev Super Admin' },
  ];
  for (const u of users) {
    const existing = await prisma.user.findUnique({ where: { handle: u.handle } });
    if (existing) continue;
    const user = await prisma.user.create({
      data: { email: u.email, handle: u.handle, role: u.role, passwordHash: devPassword() },
    });
    await prisma.userProfile.create({
      data: {
        userId: user.id,
        displayName: u.name,
        // Staff carry DIPLOMAT residency — regional coverage for ops/review.
        ...(u.role !== 'USER' ? { residencyLevel: 'DIPLOMAT' as const, residencyVerified: true } : {}),
      },
    });
    await prisma.userPreferences.create({ data: { userId: user.id } });
  }
  console.log(`[seed] users: devuser / moderator / admin (dev-session via handle)`);
}

/**
 * Community missions (Prompt 08) — curated calls for reports on a theme.
 * Scoped by category (and optionally geography); participation is
 * computed live from matching published reports.
 */
async function seedMissions() {
  const cat = async (key: string) =>
    (await prisma.intelCategory.findUnique({ where: { key }, select: { id: true } }))?.id ?? null;
  const now = Date.now();
  const missions = [
    {
      title: 'Document road conditions',
      summary: 'Potholes, closures and dodgy surfaces — photograph what the roads are really like where you are.',
      categoryKey: 'traffic', goal: 15,
    },
    {
      title: 'Map recurring flooding spots',
      summary: 'Help the community build a picture of where water gathers every time it rains.',
      categoryKey: 'weather', goal: 10,
    },
    {
      title: 'Find broken public infrastructure',
      summary: 'Streetlights out, damaged signage, broken benches — small faults worth recording.',
      categoryKey: 'infrastructure', goal: 12,
    },
    {
      title: 'What\u2019s on in your community?',
      summary: 'Markets, clean-ups, gatherings and local events people nearby should know about.',
      categoryKey: 'community', goal: 8,
    },
  ];
  for (const m of missions) {
    const categoryId = await cat(m.categoryKey);
    const existing = await prisma.communityMission.findFirst({ where: { title: m.title } });
    if (existing) {
      await prisma.communityMission.update({
        where: { id: existing.id },
        data: { summary: m.summary, categoryId, goal: m.goal },
      });
    } else {
      await prisma.communityMission.create({
        data: {
          title: m.title, summary: m.summary, categoryId, goal: m.goal,
          startsAt: new Date(now - 3 * 864e5),
          endsAt: new Date(now + 25 * 864e5),
        },
      });
    }
  }
  console.log(`[seed] missions: ${missions.length}`);
}

async function main() {
  if (process.env.NODE_ENV === 'production' || process.env.APP_ENV === 'production') {
    throw new Error('Refusing to run development seeds in production.');
  }
  await seedCategories();
  await seedGeography();
  await seedUsers();
  await seedMissions();
  console.log('[seed] done.');
}

main()
  .catch((error) => {
    console.error('[seed] failed:', error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
