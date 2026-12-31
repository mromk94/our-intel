/**
 * GeoNames import pipeline — populates countries, administrative areas,
 * localities and aliases from official GeoNames dumps (CC-BY 4.0).
 *
 * Sources (see docs/geography/DATA-SOURCES.md for licensing):
 *   - countryInfo.txt         — all sovereign states + territories
 *   - admin1CodesASCII.txt    — ISO 3166-2 level-1 subdivisions
 *   - admin2Codes.txt         — level-2 subdivisions where published
 *   - cities15000.zip         — populated places ≥15k pop. (or capitals)
 *
 * Idempotent: rows are keyed by geoname_id (unique). Re-runs update in
 * place. Run: `npm run import:geo` from database/.
 */
import { createWriteStream, existsSync, mkdirSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { execSync } from 'node:child_process';
import path from 'node:path';
import { PrismaClient } from '@prisma/client';
import { createInterface } from 'node:readline';

const prisma = new PrismaClient();
const DATA_DIR = path.join(__dirname, 'data');
const BASE = 'https://download.geonames.org/export/dump';
const BATCH = 500;

const FILES = {
  countries: 'countryInfo.txt',
  admin1: 'admin1CodesASCII.txt',
  admin2: 'admin2Codes.txt',
  citiesZip: 'cities15000.zip',
  cities: 'cities15000.txt',
};

/** Feature classes routed to landmarks (GeoNames class prefixes). */
const LANDMARK_CLASSES = new Set(['S', 'L', 'T', 'H', 'V']);

async function download(file: string): Promise<string> {
  const dest = path.join(DATA_DIR, file);
  if (existsSync(dest) && !process.env.GEO_FORCE_DOWNLOAD) {
    console.log(`[geo] cached ${file}`);
    return dest;
  }
  mkdirSync(DATA_DIR, { recursive: true });
  console.log(`[geo] downloading ${BASE}/${file}`);
  const res = await fetch(`${BASE}/${file}`);
  if (!res.ok || !res.body) throw new Error(`download failed: ${file} (${res.status})`);
  const bytes = Buffer.from(await res.arrayBuffer());
  await writeFile(dest, bytes);
  console.log(`[geo] saved ${file} (${(bytes.length / 1e6).toFixed(1)} MB)`);
  return dest;
}

async function* tsvLines(file: string, skipComments = true) {
  const rl = createInterface({
    input: createReadStream(path.isAbsolute(file) ? file : path.join(DATA_DIR, file)),
  });
  for await (const line of rl) {
    if (!line || (skipComments && line.startsWith('#'))) continue;
    yield line.split('\t');
  }
}

function esc(s: string): string {
  return s.replace(/'/g, "''");
}

/** LocalityKind mapping from GeoNames feature codes. */
function localityKind(featureCode: string): string {
  if (featureCode === 'PPLX' || featureCode === 'PPLL') return 'NEIGHBOURHOOD';
  if (featureCode === 'PPLH') return 'DISTRICT';
  if (featureCode === 'PPLF') return 'VILLAGE';
  if (featureCode === 'PPLW') return 'DISTRICT';
  return 'CITY'; // PPL, PPLA, PPLA2-4, PPLC, PPLG, PPLR, PPLS, STLMT
}

async function importCountries() {
  const file = await download(FILES.countries);
  const rows: Array<Record<string, unknown>> = [];
  for await (const c of tsvLines(file)) {
    if (c.length < 17) continue;
    rows.push({
      iso2: c[0], iso3: c[1], numericCode: c[2] || null,
      name: c[4], capital: c[5] || null, population: Number(c[14]) || null,
      continent: c[8] || null, languages: (c[15] || '').split(',').filter(Boolean),
      geonameId: Number(c[16]),
    });
  }
  for (const r of rows) {
    await prisma.country.upsert({
      where: { iso2: r.iso2 as string },
      create: r as never,
      update: {
        iso3: r.iso3, numericCode: r.numericCode, name: r.name,
        capital: r.capital, population: r.population, continent: r.continent,
        languages: r.languages, geonameId: r.geonameId,
      } as never,
    });
  }
  console.log(`[geo] countries: ${rows.length} imported`);
  return rows.length;
}

interface AdminRow { code: string; name: string; asciiname: string; geonameId: number; level: number; }

async function loadAdminRows(file: string, level: number): Promise<AdminRow[]> {
  const out: AdminRow[] = [];
  for await (const c of tsvLines(file)) {
    if (c.length < 4) continue;
    out.push({ code: c[0], name: c[1], asciiname: c[2], geonameId: Number(c[3]), level });
  }
  return out;
}

/**
 * Imports one admin level. `code` on rows is the full GeoNames code
 * (CC.A1 / CC.A1.A2) — that's what the cities dump references.
 * Returns fullCode → row id for child-level and locality joins.
 */
async function importAdminLevel(rows: AdminRow[]): Promise<Map<string, string>> {
  const countries = await prisma.country.findMany({ select: { id: true, iso2: true } });
  const countryByIso = new Map(countries.map((c) => [c.iso2, c.id]));
  const idByCode = new Map<string, string>();

  // Level-2 rows need their level-1 parent — loaded by full code.
  const parentByCode = new Map<string, string>();
  if (rows[0]?.level === 2) {
    const level1 = await prisma.administrativeArea.findMany({
      where: { level: 1 },
      select: { id: true, code: true, country: { select: { iso2: true } } },
    });
    for (const a of level1) parentByCode.set(`${a.country.iso2}.${a.code}`, a.id);
  }

  let inserted = 0, updated = 0, skipped = 0;
  for (const r of rows) {
    const [iso2, a1, a2] = r.code.split('.');
    const countryId = countryByIso.get(iso2);
    if (!countryId) { skipped++; continue; }
    const parentId = r.level === 2 ? parentByCode.get(`${iso2}.${a1}`) ?? null : null;
    if (r.level === 2 && !parentId) { skipped++; continue; }
    // Published subdivision code (ISO 3166-2 where GeoNames tracks it,
    // FIPS-style otherwise) — e.g. "NG-LA" level 1, "US-CA" level 1.
    const isoCode = r.level === 2 ? `${iso2}-${a1}.${a2}` : `${iso2}-${a1}`;
    const areaCode = r.level === 2 ? a2 : a1;

    const existing =
      (await prisma.administrativeArea.findFirst({ where: { geonameId: r.geonameId } })) ??
      (await prisma.administrativeArea.findFirst({
        where: { countryId, parentId, name: r.name, level: r.level },
      }));

    const saved = existing
      ? await prisma.administrativeArea.update({
          where: { id: existing.id },
          data: { geonameId: r.geonameId, isoCode, code: areaCode, name: r.name, level: r.level, parentId },
        })
      : await prisma.administrativeArea.create({
          data: { countryId, parentId, geonameId: r.geonameId, isoCode, code: areaCode, name: r.name, level: r.level },
        });
    idByCode.set(r.code, saved.id);
    if (existing) updated++; else inserted++;
  }
  console.log(`[geo] admin level ${rows[0]?.level}: ${inserted} created, ${updated} updated, ${skipped} skipped`);
  return idByCode;
}

async function importLocalities(admin1: Map<string, string>, admin2: Map<string, string>) {
  const zip = await download(FILES.citiesZip);
  const txt = path.join(DATA_DIR, FILES.cities);
  if (!existsSync(txt) || process.env.GEO_FORCE_DOWNLOAD) {
    console.log('[geo] extracting cities15000.txt');
    execSync(`unzip -o "${zip}" -d "${DATA_DIR}"`, { stdio: 'inherit' });
  }

  const countries = await prisma.country.findMany({ select: { id: true, iso2: true } });
  const countryByIso = new Map(countries.map((c) => [c.iso2, c.id]));
  const aliasBatch: Array<{ localityGeonameId: number; alias: string }> = [];

  let values: string[] = [];
  let total = 0;

  async function flush() {
    if (!values.length) return;
    await prisma.$executeRawUnsafe(`
      INSERT INTO localities (
        id, geoname_id, country_id, admin_area_id, name, kind,
        feature_code, population, timezone, location, updated_at
      )
      SELECT t.id::uuid, t.geoname_id, t.country_id::uuid, t.admin_area_id::uuid,
             t.name, t.kind::"LocalityKind", t.feature_code, t.population,
             t.timezone, ST_GeogFromText(t.point), CURRENT_TIMESTAMP
      FROM (VALUES ${values.join(',\n')}) AS
        t(id, geoname_id, country_id, admin_area_id, name, kind, feature_code, population, timezone, point)
      ON CONFLICT (geoname_id) DO UPDATE SET
        name = EXCLUDED.name, admin_area_id = EXCLUDED.admin_area_id,
        feature_code = EXCLUDED.feature_code, population = EXCLUDED.population,
        timezone = EXCLUDED.timezone, location = EXCLUDED.location,
        updated_at = CURRENT_TIMESTAMP
    `);
    total += values.length;
    values = [];
  }

  for await (const c of tsvLines(FILES.cities, false)) {
    if (c.length < 19) continue;
    const [geonameId, name, , alternates, lat, lng, , featureCode, iso2, , adm1, adm2, , , population, , , timezone] = c;
    const countryId = countryByIso.get(iso2);
    if (!countryId) continue;
    const adminAreaId =
      admin2.get(`${iso2}.${adm1}.${adm2}`) ?? admin1.get(`${iso2}.${adm1}`) ?? null;
    const point = `POINT(${lng} ${lat})`;
    values.push(
      `('${randomUUID()}', ${Number(geonameId)}, '${countryId}', ${adminAreaId ? `'${adminAreaId}'` : 'NULL'}, ` +
      `'${esc(name)}', '${localityKind(featureCode)}', '${esc(featureCode)}', ` +
      `${Number(population) || 'NULL'}, '${esc(timezone)}', '${point}')`,
    );
    for (const a of (alternates || '').split(',')) {
      const alias = a.trim();
      if (alias && alias !== name) aliasBatch.push({ localityGeonameId: Number(geonameId), alias });
    }
    if (values.length >= BATCH) await flush();
  }
  await flush();
  console.log(`[geo] localities: ${total} upserted`);

  // Aliases — the cities-dump alternatenames column has no language or ID
  // metadata, so imported aliases carry language 'und' and no external_id.
  // Re-runs rebuild that class: delete imported locality aliases first.
  await prisma.geographicAlias.deleteMany({
    where: { targetType: 'LOCALITY', language: 'und', externalId: null },
  });
  const localityIds = new Map(
    (await prisma.locality.findMany({
      where: { geonameId: { not: null } },
      select: { id: true, geonameId: true },
    })).map((l) => [l.geonameId!, l.id]),
  );
  let aliasValues: string[] = [];
  let aliasCount = 0;
  const seen = new Set<string>();
  async function flushAliases() {
    if (!aliasValues.length) return;
    await prisma.$executeRawUnsafe(`
      INSERT INTO geographic_aliases (id, target_type, locality_id, alias, language)
      SELECT t.id::uuid, 'LOCALITY'::"GeoTargetType", t.locality_id::uuid, t.alias, 'und'::char(5)
      FROM (VALUES ${aliasValues.join(',\n')}) AS t(id, locality_id, alias)
      ON CONFLICT DO NOTHING
    `);
    aliasCount += aliasValues.length;
    aliasValues = [];
  }
  for (const { localityGeonameId, alias } of aliasBatch) {
    const localityId = localityIds.get(localityGeonameId);
    if (!localityId) continue;
    const dedupe = `${localityId}|${alias}`;
    if (seen.has(dedupe)) continue;
    seen.add(dedupe);
    aliasValues.push(`('${randomUUID()}', '${localityId}', '${esc(alias)}')`);
    if (aliasValues.length >= BATCH) await flushAliases();
  }
  await flushAliases();
  console.log(`[geo] locality aliases: ${aliasCount} inserted`);
}

/**
 * Deep per-country import — the full GeoNames country dump (every
 * populated place regardless of size + landmark-class features).
 * This is where sub-15k communities like "Lekki Phase 1" come from.
 */
async function importCountryDeep(
  iso2: string,
  admin1: Map<string, string>,
  admin2: Map<string, string>,
) {
  const zipName = `${iso2.toUpperCase()}.zip`;
  const zip = await download(zipName);
  const txt = path.join(DATA_DIR, `${iso2.toUpperCase()}.txt`);
  if (!existsSync(txt) || process.env.GEO_FORCE_DOWNLOAD) {
    execSync(`unzip -o "${zip}" -d "${DATA_DIR}"`, { stdio: 'inherit' });
  }
  const country = await prisma.country.findUniqueOrThrow({
    where: { iso2: iso2.toUpperCase() },
  });

  let localityValues: string[] = [];
  let landmarkValues: string[] = [];
  let locCount = 0, markCount = 0;
  const aliasBatch: Array<{ geonameId: number; alias: string; kind: 'LOCALITY' | 'LANDMARK' }> = [];
  const fileGeonameIds = new Set<number>();

  async function flush(table: string, values: string[], cols: string, selectExpr: string, extraSet: string) {
    if (!values.length) return;
    await prisma.$executeRawUnsafe(`
      INSERT INTO ${table} (${cols}${extraSet ? ', updated_at' : ''})
      SELECT ${selectExpr}${extraSet ? ', CURRENT_TIMESTAMP' : ''}
      FROM (VALUES ${values.join(',\n')}) AS t(${cols})
      ON CONFLICT (geoname_id) DO UPDATE SET
        name = EXCLUDED.name, admin_area_id = EXCLUDED.admin_area_id,
        feature_code = EXCLUDED.feature_code, location = EXCLUDED.location
        ${extraSet}
    `);
    values.length = 0;
  }

  const LOC_COLS = 'id, geoname_id, country_id, admin_area_id, name, kind, feature_code, population, timezone, location';
  const LOC_SELECT =
    `t.id::uuid, t.geoname_id::int, t.country_id::uuid, t.admin_area_id::uuid,
     t.name, t.kind::"LocalityKind", t.feature_code, t.population::int,
     t.timezone, ST_GeogFromText(t.location)`;
  const LOC_SET = ', updated_at = CURRENT_TIMESTAMP';
  const MARK_COLS = 'id, geoname_id, admin_area_id, name, kind, feature_code, location';
  const MARK_SELECT =
    `t.id::uuid, t.geoname_id::int, t.admin_area_id::uuid, t.name, t.kind,
     t.feature_code, ST_GeogFromText(t.location)`;

  for await (const c of tsvLines(`${iso2.toUpperCase()}.txt`, false)) {
    if (c.length < 19) continue;
    const [geonameId, name, , alternates, lat, lng, fclass, featureCode, , , adm1, adm2, , , population, , , timezone] = c;
    if (fclass === 'P') {
      const adminAreaId =
        admin2.get(`${iso2}.${adm1}.${adm2}`) ?? admin1.get(`${iso2}.${adm1}`) ?? null;
      localityValues.push(
        `('${randomUUID()}', ${Number(geonameId)}, '${country.id}', ${adminAreaId ? `'${adminAreaId}'` : 'NULL'}, ` +
        `'${esc(name)}', '${localityKind(featureCode)}', '${esc(featureCode)}', ` +
        `${Number(population) || 'NULL'}, '${esc(timezone)}', 'POINT(${lng} ${lat})')`,
      );
      locCount++;
      if (localityValues.length >= BATCH) {
        await flush('localities', localityValues, LOC_COLS, LOC_SELECT, LOC_SET);
      }
    } else if (LANDMARK_CLASSES.has(fclass)) {
      const adminAreaId =
        admin2.get(`${iso2}.${adm1}.${adm2}`) ?? admin1.get(`${iso2}.${adm1}`) ?? null;
      landmarkValues.push(
        `('${randomUUID()}', ${Number(geonameId)}, ${adminAreaId ? `'${adminAreaId}'` : 'NULL'}, ` +
        `'${esc(name)}', '${esc(featureCode)}', '${esc(featureCode)}', 'POINT(${lng} ${lat})')`,
      );
      markCount++;
      if (landmarkValues.length >= BATCH) {
        await flush('landmarks', landmarkValues, MARK_COLS, MARK_SELECT, '');
      }
    } else {
      continue;
    }
    fileGeonameIds.add(Number(geonameId));
    for (const a of (alternates || '').split(',')) {
      const alias = a.trim();
      if (alias && alias !== name) {
        aliasBatch.push({
          geonameId: Number(geonameId), alias,
          kind: fclass === 'P' ? 'LOCALITY' : 'LANDMARK',
        });
      }
    }
  }
  await flush('localities', localityValues, LOC_COLS, LOC_SELECT, LOC_SET);
  await flush('landmarks', landmarkValues, MARK_COLS, MARK_SELECT, '');
  console.log(`[geo] ${iso2} deep: ${locCount} localities, ${markCount} landmarks`);

  const localityIds = new Map(
    (await prisma.locality.findMany({ where: { geonameId: { not: null } }, select: { id: true, geonameId: true } }))
      .map((l) => [l.geonameId!, l.id]),
  );
  const landmarkIds = new Map(
    (await prisma.landmark.findMany({ where: { geonameId: { not: null } }, select: { id: true, geonameId: true } }))
      .map((m) => [m.geonameId!, m.id]),
  );
  // Aliases for deep-imported entities — rebuild the 'und' class as with
  // cities, but ONLY for targets present in this country's file. Deleting
  // the whole class here would wipe aliases imported by other runs.
  const fileTargetIds = [...fileGeonameIds]
    .flatMap((g) => [localityIds.get(g), landmarkIds.get(g)])
    .filter((id): id is string => Boolean(id));
  for (let i = 0; i < fileTargetIds.length; i += BATCH) {
    const chunk = fileTargetIds.slice(i, i + BATCH).map((id) => `'${id}'`).join(',');
    await prisma.$executeRawUnsafe(`
      DELETE FROM geographic_aliases
      WHERE language = 'und' AND external_id IS NULL
        AND (locality_id IN (${chunk}) OR landmark_id IN (${chunk}))
    `);
  }
  const seen = new Set<string>();
  let aliasCount = 0;
  let aliasValues: string[] = [];
  async function flushAliases() {
    if (!aliasValues.length) return;
    await prisma.$executeRawUnsafe(`
      INSERT INTO geographic_aliases (id, target_type, locality_id, landmark_id, alias, language)
      SELECT t.id::uuid, t.tt::"GeoTargetType", t.lid::uuid, t.mid::uuid, t.alias, 'und'::char(5)
      FROM (VALUES ${aliasValues.join(',\n')}) AS t(id, tt, lid, mid, alias)
      ON CONFLICT DO NOTHING
    `);
    aliasCount += aliasValues.length;
    aliasValues = [];
  }
  for (const { geonameId, alias, kind } of aliasBatch) {
    const targetId = kind === 'LOCALITY' ? localityIds.get(geonameId) : landmarkIds.get(geonameId);
    if (!targetId) continue;
    const dedupe = `${targetId}|${alias}`;
    if (seen.has(dedupe)) continue;
    seen.add(dedupe);
    const lid = kind === 'LOCALITY' ? `'${targetId}'` : 'NULL';
    const mid = kind === 'LANDMARK' ? `'${targetId}'` : 'NULL';
    aliasValues.push(`('${randomUUID()}', '${kind}', ${lid}, ${mid}, '${esc(alias)}')`);
    if (aliasValues.length >= BATCH) await flushAliases();
  }
  await flushAliases();
  console.log(`[geo] ${iso2} deep aliases: ${aliasCount}`);
}

async function main() {
  console.log('[geo] GeoNames import starting…');
  await importCountries();
  // Admin levels are expensive on repeat runs — skip when already populated
  // (GEO_SKIP_EXISTING=0 forces a refresh).
  const adminCount = await prisma.administrativeArea.count({
    where: { geonameId: { not: null } },
  });
  let admin1 = new Map<string, string>();
  let admin2 = new Map<string, string>();
  if (adminCount > 0 && process.env.GEO_SKIP_EXISTING !== '0') {
    console.log(`[geo] admin areas already populated (${adminCount}) — reloading code map`);
    const all = await prisma.administrativeArea.findMany({
      where: { geonameId: { not: null } },
      select: { id: true, code: true, level: true, parentId: true, country: { select: { iso2: true } } },
    });
    const byId = new Map(all.map((a) => [a.id, a]));
    for (const a of all) {
      const parentCode = a.parentId ? `${byId.get(a.parentId)?.code}.` : '';
      const full = `${a.country.iso2}.${parentCode}${a.code}`;
      (a.level === 1 ? admin1 : admin2).set(full, a.id);
    }
  } else {
    admin1 = await importAdminLevel(await loadAdminRows(await download(FILES.admin1), 1));
    admin2 = await importAdminLevel(await loadAdminRows(await download(FILES.admin2), 2));
  }
  if (process.env.GEO_CITIES !== '0') {
    await importLocalities(admin1, admin2);
  } else {
    console.log('[geo] cities15000 skipped (GEO_CITIES=0)');
  }
  // Deep per-country slices — initial launch market first; add more by
  // passing ISO2 codes (e.g. GEO_DEEP=NG,US,GH).
  const deepCountries = (process.env.GEO_DEEP ?? 'NG').split(',').map((s) => s.trim()).filter(Boolean);
  for (const iso2 of deepCountries) {
    await importCountryDeep(iso2, admin1, admin2);
  }
  const [c, a, l, al] = await Promise.all([
    prisma.country.count(), prisma.administrativeArea.count(),
    prisma.locality.count(), prisma.geographicAlias.count(),
  ]);
  console.log(`[geo] done — ${c} countries, ${a} admin areas, ${l} localities, ${al} aliases`);
}

main()
  .catch((e) => { console.error('[geo] failed:', e); process.exitCode = 1; })
  .finally(() => prisma.$disconnect());
