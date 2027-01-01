/**
 * Demo seed — 10 realistic community users + 1 admin, each with 10
 * published reports spread across every category. Intended for local
 * feature inspection; credentials are written to credentials.md at the
 * repo root (gitignored). Never run against production.
 *
 *   npm run seed:demo --workspace @our-intel/database
 */
import { PrismaClient } from '@prisma/client';
import { randomBytes, scryptSync } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

const prisma = new PrismaClient();

// Same scheme as apps/api/src/common/auth/passwords.ts — logins must
// verify against it, so keep N/r/p/keylen identical.
function hashPassword(password: string): string {
  const salt = randomBytes(16);
  const key = scryptSync(password, salt, 64, { N: 16384, r: 8, p: 1 });
  return `scrypt$16384$8$1$${salt.toString('base64')}$${key.toString('base64')}`;
}

const PASSWORD = 'OurIntel-Demo!2026';

const DEMO_USERS = [
  { handle: 'amara.o', email: 'amara.o@ourintel.dev', name: 'Amara Okafor' },
  { handle: 'tunde.b', email: 'tunde.b@ourintel.dev', name: 'Tunde Balogun' },
  { handle: 'chioma.e', email: 'chioma.e@ourintel.dev', name: 'Chioma Eze' },
  { handle: 'femi.a', email: 'femi.a@ourintel.dev', name: 'Femi Adeyemi' },
  { handle: 'ngozi.m', email: 'ngozi.m@ourintel.dev', name: 'Ngozi Madu' },
  { handle: 'emeka.n', email: 'emeka.n@ourintel.dev', name: 'Emeka Nwosu' },
  { handle: 'bola.s', email: 'bola.s@ourintel.dev', name: 'Bola Sanusi' },
  { handle: 'kemi.a', email: 'kemi.a@ourintel.dev', name: 'Kemi Adeleke' },
  { handle: 'yusuf.i', email: 'yusuf.i@ourintel.dev', name: 'Yusuf Ibrahim' },
  { handle: 'ada.u', email: 'ada.u@ourintel.dev', name: 'Ada Umeh' },
];

const ADMIN = { handle: 'admin', email: 'admin@ourintel.dev', name: 'Platform Admin' };

// Lagos-area report locations — slight scatter around the seeded locality.
const POINTS: Array<[number, number]> = [
  [3.3792, 6.5244], [3.4219, 6.4474], [3.3792, 6.6018], [3.4731, 6.4698],
  [3.3167, 6.6022], [3.5, 6.45], [3.3958, 6.4281], [3.3641, 6.5569],
  [3.4085, 6.4595], [3.31, 6.55],
];

// Category-spread report bodies — every description is ≥ 20 chars and
// written like a real observation, not lorem ipsum.
const REPORTS: Record<string, string[]> = {
  elections: [
    'Long queues at the polling unit on Admiralty Way — officials arrived an hour late and voting started around 9:40.',
    'Party agents arguing over result sheet signatures at the ward collation centre; crowd is calm but growing.',
    'INEC officials posted ward results on the notice board — turnout looks lower than the last cycle here.',
    'Campaign banners blocking the pedestrian walkway near the secretariat junction since early morning.',
    'Voters being turned back at a unit on Broad Street for card reader issues — officials say they are replacing the device.',
    'Peaceful rally at the square; roughly two hundred people with placards, no security incidents so far.',
    'Reports of vote buying near the motor park — men distributing cash to people entering the queue.',
    'Collation officers still waiting for two polling units at the local government office as of 7pm.',
    'Youth corps members running the polling unit professionally; queue moved steadily all afternoon.',
    'Result sheet for the ward has been taped to the community hall door for anyone to photograph.',
  ],
  security: [
    'Police checkpoint set up on the expressway service lane — expect slow traffic heading towards the island.',
    'Two shops on Market Road were broken into overnight; owners say the shutters were forced open.',
    'Hooded men seen loitering around the estate gate for the third night running — residents have alerted the estate security.',
    'Armed police patrol now stationed at the junction after the robbery reported here on Tuesday.',
    'Gunshots heard near the canal around 11pm last night — police arrived about forty minutes later.',
    'Neighbourhood watch has started night patrols on our street after the recent break-ins.',
    'A car was snatched at gunpoint near the bus stop around 6am — victim was unharmed but shaken.',
    'Security operatives conducting stop-and-search along the major road — delays are building up.',
    'Community leaders held a security meeting this evening about the rise in phone snatching.',
    'Suspicious parked vehicle left overnight beside the school fence — plate number reported to the police.',
  ],
  emergency: [
    'Fire at the plank market — smoke visible from the bridge, fire service just arrived with two trucks.',
    'Ambulance attending a collision at the roundabout; one lane blocked, responders on scene.',
    'Building partially collapsed behind the estate — rescue teams cordoning off the area.',
    'Emergency crews pumping water out of a flooded compound after last night’s downpour.',
    'Gas leak reported at a shop on the main road — area evacuated while the fire service vents it.',
    'A bus skidded off the road into the drainage; passengers helped out by passers-by, injuries minor.',
    'Clinic on the avenue is overwhelmed after a food poisoning incident at a party — over twenty people treated.',
    'Rescue workers still searching for a man who fell into the lagoon from a canoe this morning.',
    'Transformer caught fire on our street — power company crew on site, no injuries.',
    'School bus breakdown on the expressway shoulder — children moved to safety behind the barrier.',
  ],
  weather: [
    'Flood water knee-deep on our street after an hour of rain — drains completely blocked by refuse.',
    'Heavy harmattan haze this morning; visibility under two hundred metres on the expressway.',
    'The canal is about to overflow its banks — residents on the low-lying side are moving valuables upstairs.',
    'Rain pulled down the weak section of the fence by the school field overnight.',
    'Severe thunderstorm knocked out the feeder on our axis — whole neighbourhood in darkness since 8pm.',
    'Water is rising steadily in the car park; already covering the kerbs at the lower end.',
    'Strong winds tore the roofing sheets off two shops on the market road yesterday evening.',
    'Cloudburst flooded the underpass again — three cars stranded, drivers out safely.',
    'Heatwave conditions all week; borehole owners running generators to keep water flowing.',
    'Waterfront homes being sandbagged by residents ahead of the forecast high tide.',
  ],
  infrastructure: [
    'The transformer serving our street failed last night — power company says replacement may take two weeks.',
    'Streetlights on the whole stretch of road have been off for over a month — completely dark at night.',
    'Burst water main flooding the junction; municipal crew digging up the road to reach the pipe.',
    'Telecom mast serving the area has been down since Tuesday — no signal inside most buildings.',
    'Public tap installed last year has stopped running — residents queue at the single working borehole.',
    'Section of the pedestrian bridge railing is missing — gap is wide enough for a child to fall through.',
    'The community library roof leaks badly; books were moved to the dry corner by volunteers.',
    'Road crew finally patching the potholes on the avenue — single-lane traffic while work continues.',
    'New bus shelter installed at the stop — first one on this route, commuters are pleased.',
    'Manhole cover stolen on the service lane — a tyre hazard at night, residents dropped a branch in it.',
  ],
  traffic: [
    'Standstill on the bridge heading into the island — broken-down tanker blocking one lane.',
    'Okada riders using the walkway to beat the gridlock — pedestrians forced onto the road.',
    'Fuel queue stretching four hundred metres from the station entrance into the service lane.',
    'Road closed at the junction for a church programme — diversion through the side streets is chaotic.',
    'Accident involving three cars cleared but debris remains — slow moving past the scene.',
    'Bus drivers on strike on this route today — commuters trekking or paying triple for cabs.',
    'New traffic lights installed at the crossing finally working — first smooth morning in months.',
    'Flooded lane forcing all traffic into one carriageway near the roundabout.',
    'Trailers parked overnight along both shoulders have narrowed the road to a single usable lane.',
    'School-run gridlock easing since the estate opened the back gate for exit traffic.',
  ],
  public_activity: [
    'Street carnival setting up on the main road — sound checks started, road partially closed.',
    'Community clean-up this Saturday — volunteers gathering at the market square at 8am with tools provided.',
    'Wedding procession passed through the area — drummers and dancers, traffic briefly paused.',
    'Open-air crusade at the field running till late — loudspeakers audible three streets away.',
    'Protest march forming at the secretariat gate — peaceful so far, chanting about fuel prices.',
    'Night market extended till 2am for the festive period — good crowds, traders happy.',
    'Local football tournament finals at the pitch — supporters packed around the touchline.',
    'Religious procession scheduled to pass through the market road around noon — expect brief delays.',
    'Town hall meeting on the new market levy — hall is full, many standing outside.',
    'Cultural troupe performing at the community hall tonight — free entry, families welcome.',
  ],
  government: [
    'Local government officials inspecting the blocked drains ahead of the rainy season — first visit in months.',
    'New market levy notice posted at the gate — traders say the increase was never discussed with them.',
    'Council crew repainting kerbs along the avenue — part of the announced beautification programme.',
    'Tax officials sealing two shops on Market Road this morning over unpaid levies.',
    'State delegation toured the flood-prone streets promising drainage works before the rains.',
    'Public hearing on the proposed park project held at the council chamber — about fifty residents attended.',
    'Ward councillor distributing palliative materials at the community centre — orderly queue.',
    'Government signpost for the new primary healthcare centre erected at the site — works to begin next month.',
    'Officials demolishing structures built on the canal setback — owners given short notice.',
    'Enrolment drive for the updated ID scheme happening at the local government office this week.',
  ],
  business: [
    'Cooking gas price jumped again at the refill station — up another two hundred naira per kilogram.',
    'Fuel station on the avenue selling above the official price — long queue regardless.',
    'Market women protested the new stall fees by closing their shops for the morning.',
    'New supermarket opened at the plaza — introductory prices drawing crowds from neighbouring streets.',
    'POS agents on our street increased withdrawal charges to two hundred naira per thousand.',
    'Tomato prices doubled at the market this week after supply trucks were delayed by the roadworks.',
    'Popular bakery on the corner closed suddenly — staff say suppliers were owed for months.',
    'Bank branch on the main road still without cash at the ATMs — customers being turned away.',
    'Local rice now cheaper than imported at the grain stores — traders pushing the home-grown stock.',
    'Cyber café by the junction rebranded as a fintech agent — now handling transfers and bill payments.',
  ],
  community: [
    'Free medical outreach at the community centre this weekend — doctors testing blood pressure and sugar.',
    'Residents raised funds to fix the borehole pump — water flowing again after three dry weeks.',
    'Youth group repainting the zebra crossing near the school — motorists actually slowing down now.',
    'Food drive collecting donations at the church gate for displaced families from the floods.',
    'New evening tutorial classes starting for JAMB candidates at the town hall — volunteers welcome.',
    'Landlord association meeting resolved the waste collection dispute — truck resumes Friday pickups.',
    'Community vigilantes now manning the estate gates from 11pm — residents contributing monthly.',
    'Neighbours pooled money to buy the widow at No 14 a new grinding machine — handover was emotional.',
    'Weekly aerobics class at the field growing — over forty people this morning.',
    'Residents petitioning for the abandoned building to be secured — it has become a hideout.',
  ],
  environment: [
    'Refuse dumped on the empty plot again — burning it at night is choking the whole street.',
    'The canal behind the market is choked with plastic — nothing flowing after two months of neglect.',
    'Dead fish washed up along the lagoon edge — residents suspect a chemical discharge upstream.',
    'Sand-filling trucks destroying the mangrove edge beyond the estate — machinery running all night.',
    'Smoke from the sawmill covering the neighbourhood every afternoon — asthma patients struggling.',
    'Community planted thirty trees along the road median — volunteers watering them weekly.',
    'Oil slick visible on the creek water this morning — fishermen asked to pause for the day.',
    'Open sewage running into the gutter beside the school — health risk with children passing daily.',
    'Well water on two streets turned brown after the last flood — boiling advised for drinking.',
    'Truckloads of rubble being dumped in the wetland — colony of egrets has abandoned the trees.',
  ],
  general: [
    'Street naming ceremony held at the council office — our road officially renamed after a founding resident.',
    'New bus route announced connecting the estate to the expressway interchange — starts next month.',
    'Annual community day set for next month — traditional ruler and council reps expected to attend.',
    'Electricity company meter readers going house to house this week — residents asked to keep gates accessible.',
    'Town crier announced that the market day is moved to Saturdays permanently starting next week.',
    'Surveyors marking boundaries along the disputed land near the canal — both communities watching.',
    'Public notice board installed at the junction — council says announcements will now be posted there.',
    'Bridge inspection crew under the span today — a reminder of how old this crossing is.',
    'Water corporation registering households for the new mains extension — forms at the ward office.',
    'Community newsletter now available at the barbershop — first issue covers the flood response.',
  ],
};

const CATEGORY_KEYS = Object.keys(REPORTS);

async function main() {
  if (process.env.NODE_ENV === 'production' || process.env.APP_ENV === 'production') {
    throw new Error('Refusing to run demo seeds in production.');
  }

  // --- users ----------------------------------------------------------
  const creds: string[] = [
    '# Our Intel — local demo credentials',
    '',
    'All demo accounts share one password (dev only, never production):',
    '',
    `    ${PASSWORD}`,
    '',
    '| Role | Email | Handle |',
    '|---|---|---|',
    `| Admin (PLATFORM_ADMIN) | ${ADMIN.email} | ${ADMIN.handle} |`,
  ];

  const makeUser = async (u: { handle: string; email: string; name: string }, role: 'USER' | 'PLATFORM_ADMIN') => {
    const existing = await prisma.user.findUnique({ where: { handle: u.handle } });
    if (existing) {
      await prisma.user.update({ where: { id: existing.id }, data: { passwordHash: hashPassword(PASSWORD), role } });
      // Demo + staff accounts carry DIPLOMAT residency — accredited
      // correspondents with access to every country's data layers.
      await prisma.userProfile.update({
        where: { userId: existing.id },
        data: { residencyLevel: 'DIPLOMAT', residencyVerified: true },
      });
      return existing.id;
    }
    const user = await prisma.user.create({
      data: { email: u.email, handle: u.handle, role, passwordHash: hashPassword(PASSWORD), emailVerifiedAt: new Date() },
    });
    await prisma.userProfile.create({ data: { userId: user.id, displayName: u.name, residencyLevel: 'DIPLOMAT', residencyVerified: true } });
    await prisma.userPreferences.create({ data: { userId: user.id } });
    return user.id;
  };

  const adminId = await makeUser(ADMIN, 'PLATFORM_ADMIN');
  const userIds: string[] = [];
  for (const u of DEMO_USERS) {
    userIds.push(await makeUser(u, 'USER'));
    creds.push(`| Community user | ${u.email} | ${u.handle} |`);
  }
  console.log('[seed-demo] users: 10 community + admin (shared demo password, hashed)');

  // --- geography handles ----------------------------------------------
  const nigeria = await prisma.country.findUnique({ where: { iso2: 'NG' } });
  const lagosArea = await prisma.administrativeArea.findFirst({ where: { name: 'Lagos' } });
  const lagosCity = await prisma.locality.findFirst({ where: { name: 'Lagos' } });
  if (!nigeria || !lagosArea || !lagosCity) {
    throw new Error('Base geography missing — run `npm run db:seed` first.');
  }

  // --- reports ----------------------------------------------------------
  const cats = await prisma.intelCategory.findMany({ select: { id: true, key: true } });
  const catId = (k: string) => cats.find((c) => c.key === k)?.id ?? null;
  const subs = await prisma.intelSubcategory.findMany({ select: { id: true, categoryId: true } });

  // Clear prior demo reports so the seed is idempotent.
  const demoIds = [...userIds, adminId];
  const stale = await prisma.intelReport.findMany({
    where: { authorId: { in: demoIds }, publicRef: { startsWith: 'OI-DEMO-' } },
    select: { id: true },
  });
  if (stale.length) {
    await prisma.intelReport.deleteMany({ where: { id: { in: stale.map((r) => r.id) } } });
  }

  let seq = 1;
  const allAuthors = [...userIds, adminId];
  for (const [ai, authorId] of allAuthors.entries()) {
    for (let i = 0; i < 10; i++) {
      const catKey = CATEGORY_KEYS[(ai + i) % CATEGORY_KEYS.length];
      const bodies = REPORTS[catKey];
      const description = bodies[(ai * 3 + i) % bodies.length];
      const cid = catId(catKey);
      const sub = cid ? subs.filter((s) => s.categoryId === cid)[i % Math.max(1, subs.filter((s) => s.categoryId === cid).length)] : null;
      const [lng, lat] = POINTS[(ai + i) % POINTS.length];
      // Verification spread: ~20% corroborated, ~10% verified, rest unverified.
      const vs = i % 10 === 0 ? 'VERIFIED' : i % 5 === 0 ? 'CORROBORATED' : 'UNVERIFIED';
      const is = i % 9 === 0 ? 'ACTIVE' : i % 7 === 0 ? 'RESOLVED' : 'UNKNOWN';
      const publicRef = `OI-DEMO-${String(seq++).padStart(4, '0')}`;
      const publishedAt = new Date(Date.now() - ((ai * 10 + i) * 26 + 4) * 3_600_000);

      const report = await prisma.intelReport.create({
        data: {
          publicRef,
          authorId,
          reportType: 'OBSERVATION',
          categoryId: cid,
          subcategoryId: sub?.id ?? null,
          title: description.length > 64 ? `${description.slice(0, 61).trimEnd()}…` : null,
          description,
          countryId: nigeria.id,
          adminAreaId: lagosArea.id,
          localityId: lagosCity.id,
          eventAt: publishedAt,
          publishedAt,
          verificationStatus: vs,
          incidentStatus: is,
          lifecycle: 'PUBLISHED',
          visibility: 'PUBLIC',
        },
        select: { id: true },
      });
      await prisma.$executeRaw`
        UPDATE intel_reports
        SET public_location = ST_GeogFromText(${`POINT(${lng} ${lat})`}),
            restricted_location = ST_GeogFromText(${`POINT(${lng} ${lat})`})
        WHERE id = ${report.id}::uuid`;
    }
  }
  console.log(`[seed-demo] reports: ${seq - 1} across ${CATEGORY_KEYS.length} categories`);

  // --- credentials file -------------------------------------------------
  creds.push(
    '',
    'Admin surface: http://localhost:3100 (same login).',
    'Each demo user has 10 published reports spread across all 12 categories in the Lagos area.',
  );
  writeFileSync(join(__dirname, '..', '..', 'credentials.md'), `${creds.join('\n')}\n`);
  console.log('[seed-demo] credentials → credentials.md (gitignored)');
}

main()
  .catch((error) => {
    console.error('[seed-demo] failed:', error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
