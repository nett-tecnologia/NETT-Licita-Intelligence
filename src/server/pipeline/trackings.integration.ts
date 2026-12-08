/** Pipeline persistido (T-406) com Postgres (DATABASE_URL_TEST). Executar: npm run test:analysis:integration */
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { eq, inArray } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import { trackingView } from '../../contracts/api';
import { authorizeCompany } from '../auth/guard';
import { withApi } from '../auth/next';
import type { Session } from '../auth/session';
import type { Db } from '../db';
import * as s from '../db/schema';
import { trackingsHandlers } from './trackings';

const url = process.env.DATABASE_URL_TEST;
if (!url) throw new Error('DATABASE_URL_TEST não configurada');
process.env.APP_URL ??= 'http://localhost:3000';
process.env.AUTH_SECRET ??= 'x'.repeat(40);
const pool = new Pool({ connectionString: url, max: 2 });
const db = drizzle(pool, { schema: s, casing: 'snake_case' }) as unknown as Db;
const run = Date.now().toString().slice(-9);
const ORIGIN = 'http://localhost:3000';

let A: string, B: string, src: string, opp: string, opp2: string;
let consultant: Session, viewer: Session, current: Session;
const sessao = (id: string): Session => ({ id: 'x', user: { id, email: 'e', name: 'n' }, realmRoles: ['nett_consultant' as const], permissions: [], expiresAt: new Date() });
const h = trackingsHandlers({ db: () => db, requireSession: async () => current, authorize: (sess, cid, role) => authorizeCompany(db, sess, cid, role) });
const api = { list: withApi(h.list), create: withApi(h.create), update: withApi(h.update), remove: withApi(h.remove) };
const ctx = (companyId: string, id?: string) => ({ params: Promise.resolve(id ? { companyId, id } : { companyId }) }) as never;
const req = (method: string, body?: unknown) => new Request(`${ORIGIN}/a`, { method, headers: { origin: ORIGIN, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });

before(async () => {
  [{ id: A }, { id: B }] = (await db.insert(s.companies).values([
    { legalName: 'Pipe A', cnpj: `61${run}000`.slice(0, 14), size: 'ME' },
    { legalName: 'Pipe B', cnpj: `62${run}000`.slice(0, 14), size: 'ME' },
  ]).returning({ id: s.companies.id })) as [{ id: string }, { id: string }];
  const [c, v] = await db.insert(s.userAccounts).values([{ email: `pc-${run}@x.test`, name: 'C' }, { email: `pv-${run}@x.test`, name: 'V' }]).returning({ id: s.userAccounts.id });
  consultant = sessao(c!.id);
  viewer = sessao(v!.id);
  await db.insert(s.memberships).values([{ userId: c!.id, companyId: A, role: 'consultant' }, { userId: v!.id, companyId: A, role: 'viewer' }]);
  [{ id: src }] = (await db.insert(s.sources).values({ key: `pp_${run}`, name: 'PNCP', kind: 'api', rateLimit: { requestsPerMinute: 30, maxConcurrency: 3 } }).returning({ id: s.sources.id })) as [{ id: string }];
  const mk = async (k: string) => (await db.insert(s.opportunities).values({
    canonicalKey: `pncp:${k}`, primarySourceId: src, title: 'Pregão', objectDescription: 'Software', agencyName: 'Órgão', sphere: 'municipal',
    status: 'receiving_proposals', url: 'https://pncp.gov.br/x', contentHash: 'f'.repeat(64),
  }).returning({ id: s.opportunities.id }))[0]!.id;
  opp = await mk(`pp${run}-2026-1`);
  opp2 = await mk(`pp${run}-2026-2`);
});
after(async () => {
  try {
    await db.delete(s.opportunityTrackings).where(inArray(s.opportunityTrackings.companyId, [A, B]));
    await db.delete(s.opportunities).where(inArray(s.opportunities.id, [opp, opp2]));
  } finally {
    await pool.end();
  }
});

test('acompanhar por chave canônica, idempotente; leitor lê mas não escreve; outra empresa 403', async () => {
  current = consultant;
  const r = await api.create(req('POST', { canonicalKey: `pncp:pp${run}-2026-1` }), ctx(A));
  assert.equal(r.status, 201);
  const t = trackingView.parse(await r.json());
  assert.equal(t.stage, 'triage');
  assert.equal(t.opportunity.id, opp);
  const again = trackingView.parse(await (await api.create(req('POST', { opportunityId: opp }), ctx(A))).json());
  assert.equal(again.id, t.id);
  assert.equal((await api.create(req('POST', { canonicalKey: 'pncp:nao-existe-1' }), ctx(A))).status, 404);
  assert.equal((await api.create(req('POST', { opportunityId: opp, canonicalKey: 'pncp:x-1' }), ctx(A))).status, 422);

  current = viewer;
  assert.equal((await (await api.list(req('GET'), ctx(A))).json()).items.length, 1);
  assert.equal((await api.update(req('PATCH', { notes: 'x' }), ctx(A, t.id))).status, 403);
  current = consultant;
  assert.equal((await api.list(req('GET'), ctx(B))).status, 403);
  assert.equal((await api.update(req('PATCH', { notes: 'x' }), ctx(B, t.id))).status, 403);
});

test('etapas: até documentação livre; proposta exige decisão de disputar, registrada como HumanReview', async () => {
  current = consultant;
  const [{ id }] = (await (await api.list(req('GET'), ctx(A))).json()).items;
  const patch = (b: unknown) => api.update(req('PATCH', b), ctx(A, id));
  assert.equal((await patch({ stage: 'documentation', notes: 'ok', proposalValue: '1000.50' })).status, 200);
  const blocked = await patch({ stage: 'proposal' });
  assert.equal(blocked.status, 422);
  assert.equal((await blocked.json()).error.code, 'BID_DECISION_REQUIRED');
  const ok = trackingView.parse(await (await patch({ stage: 'proposal', decideToBid: true })).json());
  assert.equal(ok.stage, 'proposal');
  assert.ok(ok.bidDecisionReviewId);
  const [rev] = await db.select().from(s.humanReviews).where(eq(s.humanReviews.id, ok.bidDecisionReviewId!));
  assert.equal(rev!.subjectType, 'bid_decision');
  assert.equal(rev!.decision, 'approved');
  assert.equal(rev!.reviewerUserId, consultant.user.id);
  const won = trackingView.parse(await (await patch({ stage: 'result', outcome: 'won' })).json());
  assert.equal(won.outcome, 'won');
});

test('descartar do radar sai do pipeline; restaurar volta; remover apaga', async () => {
  current = consultant;
  const d = trackingView.parse(await (await api.create(req('POST', { opportunityId: opp2, discarded: true }), ctx(A))).json());
  assert.ok(d.discardedAt);
  const ids = (await (await api.list(req('GET'), ctx(A))).json()).items.map((i: { id: string }) => i.id);
  assert.ok(!ids.includes(d.id));
  const back = trackingView.parse(await (await api.create(req('POST', { opportunityId: opp2 }), ctx(A))).json());
  assert.equal(back.discardedAt, null);
  assert.equal((await api.remove(req('DELETE'), ctx(A, d.id))).status, 204);
  assert.equal((await api.remove(req('DELETE'), ctx(A, d.id))).status, 404);
});
