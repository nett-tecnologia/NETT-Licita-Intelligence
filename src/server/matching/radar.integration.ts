/** Radar da empresa (T-217) com Postgres (DATABASE_URL_TEST). Executar: npm run test:analysis:integration */
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { inArray } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import { radarPage, radarQuery } from '../../contracts/api';
import type { Db } from '../db';
import * as s from '../db/schema';
import { listRadar } from './radar';

const url = process.env.DATABASE_URL_TEST;
if (!url) throw new Error('DATABASE_URL_TEST não configurada');
const pool = new Pool({ connectionString: url, max: 2 });
const db = drizzle(pool, { schema: s, casing: 'snake_case' }) as unknown as Db;
const run = Date.now().toString().slice(-9);
const now = new Date('2026-12-01T12:00:00Z');
const q = (o: Record<string, string> = {}) => radarQuery.parse({ ...o });

let A: string, B: string, user: string, src: string, pAtivo: string, pInativo: string, pB: string;
const opps: string[] = [];

before(async () => {
  [{ id: A }, { id: B }] = (await db.insert(s.companies).values([
    { legalName: 'Radar A', cnpj: `71${run}000`.slice(0, 14), size: 'ME' },
    { legalName: 'Radar B', cnpj: `72${run}000`.slice(0, 14), size: 'ME' },
  ]).returning({ id: s.companies.id })) as [{ id: string }, { id: string }];
  [{ id: user }] = (await db.insert(s.userAccounts).values({ email: `radar-${run}@x.test`, name: 'R' }).returning({ id: s.userAccounts.id })) as [{ id: string }];
  [{ id: src }] = (await db.insert(s.sources).values({ key: `rd_${run}`, name: 'PNCP', kind: 'api', rateLimit: { requestsPerMinute: 30, maxConcurrency: 3 } }).returning({ id: s.sources.id })) as [{ id: string }];
  const mkOpp = async (i: number, uf: 'SP' | 'RJ', close: string) =>
    (await db.insert(s.opportunities).values({
      canonicalKey: `pncp:rd${run}-${i}`, primarySourceId: src, title: `Pregão ${i}`, objectDescription: `Serviço de software ${i}`,
      agencyName: 'Órgão', sphere: 'municipal', status: 'receiving_proposals', uf, modalityCode: 6, modalityName: 'Pregão',
      url: 'https://pncp.gov.br/x', publishedAt: new Date('2026-11-20T00:00:00Z'), proposalsCloseAt: new Date(close), contentHash: 'e'.repeat(64),
    }).returning({ id: s.opportunities.id }))[0]!.id;
  for (const [i, uf, close] of [[1, 'SP', '2026-12-20T15:00:00Z'], [2, 'RJ', '2026-12-10T15:00:00Z'], [3, 'SP', '2026-12-15T15:00:00Z'], [4, 'SP', '2026-12-18T15:00:00Z']] as const) opps.push(await mkOpp(i, uf, close));
  const mkProfile = async (companyId: string, active: boolean) =>
    (await db.insert(s.searchProfiles).values({ companyId, name: 'p', includeTerms: ['software'], ownerUserId: user, active }).returning({ id: s.searchProfiles.id }))[0]!.id;
  pAtivo = await mkProfile(A, true);
  const pAtivo2 = await mkProfile(A, true);
  pInativo = await mkProfile(A, false);
  pB = await mkProfile(B, true);
  const score = (searchProfileId: string, companyId: string, opportunityId: string, value: number, primaryCategory: 'software' | 'lgpd' | null = 'software') => ({
    searchProfileId, companyId, opportunityId, score: value, factors: [], algorithmVersion: 't', opportunityContentHash: 'e'.repeat(64), primaryCategory,
  });
  await db.insert(s.matchScores).values([
    score(pAtivo, A, opps[0]!, 80), score(pAtivo2, A, opps[0]!, 90), // melhor nota vence: 90
    score(pAtivo, A, opps[1]!, 60, 'lgpd'),
    score(pAtivo, A, opps[2]!, 40),
    score(pInativo, A, opps[3]!, 99), // perfil inativo: fora
    score(pB, B, opps[3]!, 70), // outra empresa: fora do radar de A
  ]);
  await db.insert(s.opportunityTrackings).values({ companyId: A, opportunityId: opps[2]!, stage: 'triage', discardedAt: now });
  await db.insert(s.opportunityTrackings).values({ companyId: A, opportunityId: opps[1]!, stage: 'analysis' });
});
after(async () => {
  try {
    await db.delete(s.opportunityTrackings).where(inArray(s.opportunityTrackings.opportunityId, opps));
    await db.delete(s.searchProfiles).where(inArray(s.searchProfiles.id, [pAtivo, pInativo, pB]));
    await pool.query('delete from search_profiles where company_id = any($1)', [[A, B]]);
    await db.delete(s.opportunities).where(inArray(s.opportunities.id, opps));
  } finally {
    await pool.end();
  }
});

test('uma linha por oportunidade com a melhor nota dos perfis ativos, só da empresa, sem descartadas', async () => {
  const r = radarPage.parse(await listRadar(db, A, q(), now));
  assert.deepEqual(r.items.map((i) => [i.opportunity.id, i.match.score]), [[opps[0], 90], [opps[1], 60]]);
  assert.equal(r.items[1]!.trackingStage, 'analysis');
  assert.equal(r.items[0]!.trackingStage, null);
  const all = await listRadar(db, A, q({ includeDiscarded: 'true' }), now);
  assert.deepEqual(all.items.map((i) => i.match.score), [90, 60, 40]);
});

test('filtros: nota mínima, categoria, UF, perfil; ordenação por encerramento', async () => {
  assert.deepEqual((await listRadar(db, A, q({ minScore: '70' }), now)).items.map((i) => i.match.score), [90]);
  assert.deepEqual((await listRadar(db, A, q({ categories: 'lgpd' }), now)).items.map((i) => i.match.score), [60]);
  assert.deepEqual((await listRadar(db, A, q({ ufs: 'RJ' }), now)).items.map((i) => i.opportunity.uf), ['RJ']);
  assert.deepEqual((await listRadar(db, A, q({ profileId: pAtivo }), now)).items.map((i) => i.match.score), [80, 60]);
  assert.deepEqual((await listRadar(db, A, q({ sort: 'close_asc' }), now)).items.map((i) => i.opportunity.id), [opps[1], opps[0]]);
});

test('cursor percorre sem repetir nem pular', async () => {
  for (const sort of ['score_desc', 'close_asc']) {
    const p1 = await listRadar(db, A, q({ limit: '1', sort, includeDiscarded: 'true' }), now);
    const p2 = await listRadar(db, A, q({ limit: '1', sort, includeDiscarded: 'true', cursor: p1.nextCursor! }), now);
    const p3 = await listRadar(db, A, q({ limit: '1', sort, includeDiscarded: 'true', cursor: p2.nextCursor! }), now);
    const ids = [...p1.items, ...p2.items, ...p3.items].map((i) => i.opportunity.id);
    assert.equal(new Set(ids).size, 3);
    assert.equal(p3.nextCursor, null);
  }
});
