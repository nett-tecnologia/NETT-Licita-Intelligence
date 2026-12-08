/**
 * Consultoria multi-tenant (1.8.0) contra Postgres (DATABASE_URL_TEST): cenários de aceite 1–10.
 * Executar: npm run test:consultancy:integration
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { after, before, test } from 'node:test';
import { and, eq, inArray } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import type { Db } from '../db';
import * as s from '../db/schema';
import { authorizeCompany, opportunityScopeFor } from '../auth/guard';
import type { Session } from '../auth/session';
import { trackingsHandlers } from '../pipeline/trackings';
import { getOpportunity, listOpportunities } from '../sources/read/opportunities';
import { opportunityListQuery } from '../../contracts/api';
import { addTerms, createClient, getClient, listClients, listTerms, updateClient } from './clients';
import { clientCreate, termsInput, userCreate } from './dto';
import { feeStatus, generateFees, listFees, payFee } from './fees';
import { commissionsDashboard, companyIndicators, performanceDashboard, portfolioDashboard } from './dashboards';
import { companyActivity } from './activity';
import { createCompanyUser, createUser, updateUser } from './users';
import { percentOf } from './money';

const url = process.env.DATABASE_URL_TEST;
if (!url) throw new Error('DATABASE_URL_TEST não configurada');
const pool = new Pool({ connectionString: url, max: 3 });
const db = drizzle(pool, { schema: s, casing: 'snake_case' }) as unknown as Db;
const run = Date.now().toString().slice(-8);
const ctx = { ipHash: null, requestId: null };
const NOW = new Date('2026-03-15T15:00:00Z');

type Role = Session['realmRoles'][number];
const sess = (id: string, role: Role, permissions: Session['permissions'] = []): Session => ({
  id: `s-${id}`, user: { id, email: `${id}@x.test`, name: id }, realmRoles: [role], permissions, expiresAt: new Date(Date.now() + 3600_000),
});
const cnpj = (n: number) => `${n}${run}`.padEnd(14, '0').slice(0, 14);

let admin: Session, manager: Session, managerFin: Session, analyst: Session, clientA: Session, clientAdminA: Session, clientS: Session;
let A: string, B: string, S: string, src: string;
const opp: string[] = [];
const tr: Record<string, string> = {};

async function user(name: string, role: Role, permissions: Session['permissions'] = []) {
  const [u] = await db.insert(s.userAccounts).values({ email: `${name}-${run}@x.test`, name, globalRole: role, permissions }).returning({ id: s.userAccounts.id });
  return sess(u!.id, role, permissions);
}

const handlers = (session: Session) =>
  trackingsHandlers({ db: () => db, requireSession: async () => session, authorize: (se, c, r) => authorizeCompany(db, se, c, r), now: () => NOW });
const req = (method: string, body?: unknown) => new Request('http://x.test/api', { method, headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
async function track(session: Session, companyId: string, opportunityId: string) {
  const r = await handlers(session).create(req('POST', { opportunityId, origin: 'manual' }), { params: Promise.resolve({ companyId }) });
  assert.equal(r.status, 201);
  return ((await r.json()) as { id: string }).id;
}
async function patch(session: Session, companyId: string, id: string, body: unknown) {
  return handlers(session).update(req('PATCH', body), { params: Promise.resolve({ companyId, id }) });
}
const denied = async (p: Promise<unknown>) => assert.rejects(p, (e: { status?: number }) => e.status === 403 || e.status === 404);

before(async () => {
  admin = await user('admin', 'nett_admin');
  manager = await user('gestor', 'nett_manager', ['users']);
  managerFin = await user('gestorfin', 'nett_manager', ['finance']);
  analyst = await user('analista', 'nett_consultant');
  const terms = (pct: string) => termsInput.parse({ validFrom: '2026-01-01', billingModel: 'monthly', monthlyFee: '1000.00', dueDay: 10, commissionModel: 'percent', commissionPercent: pct, commissionBase: 'won_value', commissionDueDays: 30 });
  // Cenário 1: o administrador cadastra clientes; cada um vira um tenant.
  A = (await createClient(db, admin, clientCreate.parse({ legalName: `Cliente A ${run}`, cnpj: cnpj(11), accountManagerId: analyst.user.id, terms: terms('5') }), ctx)).id;
  B = (await createClient(db, admin, clientCreate.parse({ legalName: `Cliente B ${run}`, cnpj: cnpj(22), terms: terms('8') }), ctx)).id;
  S = (await createClient(db, admin, clientCreate.parse({ legalName: `Direta S ${run}`, cnpj: cnpj(33), serviceModel: 'self_service' }), ctx)).id;
  clientA = await user('clienteA', 'client');
  clientAdminA = await user('admclienteA', 'client');
  clientS = await user('clienteS', 'client');
  await db.insert(s.memberships).values([
    { userId: clientA.user.id, companyId: A, role: 'viewer' },
    { userId: clientAdminA.user.id, companyId: A, role: 'company_admin' },
    { userId: clientS.user.id, companyId: S, role: 'company_admin' },
  ]);
  [{ id: src }] = (await db.insert(s.sources).values({ key: `ct_${run}`, name: 'PNCP', kind: 'api', rateLimit: { requestsPerMinute: 30, maxConcurrency: 3 } }).returning({ id: s.sources.id })) as [{ id: string }];
  for (let i = 0; i < 4; i += 1) {
    const [o] = await db.insert(s.opportunities).values({
      canonicalKey: `pncp:ct${run}-${i}`, primarySourceId: src, title: `Pregão ${i}`, objectDescription: `Objeto ${i}`, agencyName: 'Órgão', sphere: 'municipal',
      status: 'receiving_proposals', uf: 'SP', url: 'https://pncp.gov.br/x', estimatedValue: '200000.0000', contentHash: 'c'.repeat(64),
    }).returning({ id: s.opportunities.id });
    opp.push(o!.id);
  }
});
after(async () => pool.end());

test('cenário 1: cadastro cria o tenant, com condição comercial e responsável interno atribuído', async () => {
  const c = await getClient(db, admin, A);
  assert.equal(c.serviceModel, 'consulting');
  assert.equal(c.terms?.length, 1);
  assert.ok(c.users.some((u) => u.id === analyst.user.id), 'responsável interno passa a enxergar o cliente');
  await assert.rejects(createClient(db, admin, clientCreate.parse({ legalName: 'Dup', cnpj: cnpj(11) }), ctx), (e: { status: number }) => e.status === 409);
  await denied(createClient(db, analyst, clientCreate.parse({ legalName: 'X', cnpj: cnpj(44) }), ctx));
  await denied(createClient(db, clientAdminA, clientCreate.parse({ legalName: 'X', cnpj: cnpj(45) }), ctx));
});

test('cenários 2 e 10: isolamento — cliente só acessa a própria empresa, só lê, e nunca o Radar', async () => {
  assert.equal(await authorizeCompany(db, clientA, A, 'viewer'), 'viewer');
  await denied(authorizeCompany(db, clientA, B, 'viewer'));
  await denied(authorizeCompany(db, clientA, S, 'viewer'));
  await denied(authorizeCompany(db, clientA, A, 'viewer', { internalOnly: true }));
  await denied(authorizeCompany(db, clientA, A, 'consultant'));
  await denied(authorizeCompany(db, clientAdminA, A, 'consultant'));
  await denied(authorizeCompany(db, clientA, 'not-a-uuid', 'viewer'));
  // Analista: só o cliente atribuído.
  await authorizeCompany(db, analyst, A, 'consultant', { internalOnly: true });
  await denied(authorizeCompany(db, analyst, B, 'viewer'));
  // Gestão de clientes, finanças e painéis consolidados fecham para o cliente.
  await denied(listClients(db, clientA));
  await denied(portfolioDashboard(db, clientA, {}));
  await denied(performanceDashboard(db, clientA, {}));
  await denied(commissionsDashboard(db, clientAdminA, {}));
  await denied(listFees(db, clientA, {}));
  await denied(companyIndicators(db, clientA, B, {}));
  // Pipeline: cliente não escreve nem lê o de outra empresa.
  await denied(handlers(clientA).create(req('POST', { opportunityId: opp[0] }), { params: Promise.resolve({ companyId: A }) }));
  await denied(handlers(clientA).list(req('GET'), { params: Promise.resolve({ companyId: B }) }));
  // Usuários: administrador do cliente só gerencia a própria empresa.
  await denied(createCompanyUser(db, clientAdminA, B, { email: `x-${run}@x.test`, name: 'x', password: 'senha-forte-123', role: 'viewer' }, ctx));
  await denied(createCompanyUser(db, clientA, A, { email: `y-${run}@x.test`, name: 'y', password: 'senha-forte-123', role: 'viewer' }, ctx));
  const u = await createCompanyUser(db, clientAdminA, A, { email: `z-${run}@x.test`, name: 'z', password: 'senha-forte-123', role: 'viewer' }, ctx);
  assert.equal(u.globalRole, 'client');
});

test('empresa self_service (contratou só a plataforma): uso completo restrito à própria empresa', async () => {
  assert.equal(await authorizeCompany(db, clientS, S, 'consultant', { internalOnly: true }), 'company_admin');
  await denied(authorizeCompany(db, clientS, A, 'viewer'));
  assert.equal(await opportunityScopeFor(db, clientS), null, 'vê o catálogo inteiro (usa o Radar)');
  const id = await track(clientS, S, opp[3]!);
  assert.ok(id);
});

test('cenários 3–5: analista inclui no pipeline do cliente certo com rastreabilidade; cliente vê só o que está no pipeline', async () => {
  tr.a0 = await track(analyst, A, opp[0]!);
  tr.b1 = await track(admin, B, opp[1]!);
  tr.a2 = await track(analyst, A, opp[2]!);
  const [row] = await db.select().from(s.opportunityTrackings).where(eq(s.opportunityTrackings.id, tr.a0));
  assert.equal(row!.addedByUserId, analyst.user.id);
  assert.equal(row!.origin, 'manual');
  // Duplicidade: incluir de novo devolve o mesmo acompanhamento.
  assert.equal(await track(analyst, A, opp[0]!), tr.a0);
  const scope = await opportunityScopeFor(db, clientA);
  assert.deepEqual(scope, [A]);
  const visible = await listOpportunities(db, opportunityListQuery.parse({ limit: '100' }), NOW, scope);
  assert.deepEqual(visible.items.map((i) => i.id).sort(), [opp[0], opp[2]].sort());
  assert.equal(await getOpportunity(db, opp[1]!, NOW, scope), null, 'oportunidade de outro cliente: invisível');
  assert.equal(await getOpportunity(db, opp[3]!, NOW, scope), null, 'catálogo (Radar): invisível ao cliente da consultoria');
  // Consultoria alterna entre clientes.
  assert.deepEqual((await listClients(db, analyst)).items.map((c) => c.id), [A]);
  assert.ok((await listClients(db, admin)).items.some((c) => c.id === B));
  await denied(getClient(db, analyst, B));
});

test('cenário 8: comissão pelas condições individuais (5% e 8%), recálculo, reversão e histórico', async () => {
  assert.equal(percentOf('100000.00', '5'), '5000.0000');
  assert.equal(percentOf('333.33', '7.5'), '25.0000');
  let r = await patch(analyst, A, tr.a0, { outcome: 'won', proposalValue: '100000.00' });
  assert.equal(r.status, 200);
  r = await patch(admin, B, tr.b1, { outcome: 'won', proposalValue: '100000.00' });
  assert.equal(r.status, 200);
  const [ca] = await db.select().from(s.commissions).where(eq(s.commissions.trackingId, tr.a0));
  const [cb] = await db.select().from(s.commissions).where(eq(s.commissions.trackingId, tr.b1));
  assert.equal(ca!.amount, '5000.0000');
  assert.equal(cb!.amount, '8000.0000');
  assert.equal(ca!.status, 'receivable');
  assert.equal(ca!.dueDate, '2026-04-14', 'vencimento = vitória + prazo contratual');
  // Valor da licitação muda → recalcula com a mesma condição.
  await patch(analyst, A, tr.a0, { proposalValue: '120000.00' });
  const [ca2] = await db.select().from(s.commissions).where(eq(s.commissions.id, ca!.id));
  assert.equal(ca2!.amount, '6000.0000');
  // Nova condição comercial não altera comissão já calculada (vigência preservada).
  await addTerms(db, admin, A, termsInput.parse({ validFrom: '2026-03-01', billingModel: 'monthly', monthlyFee: '1200.00', dueDay: 10, commissionModel: 'percent', commissionPercent: '10', commissionBase: 'won_value' }), ctx);
  await patch(analyst, A, tr.a0, { notes: 'sem mudança de valor' });
  assert.equal((await db.select().from(s.commissions).where(eq(s.commissions.id, ca!.id)))[0]!.amount, '6000.0000');
  // Reversão e restauração não apagam nada.
  await patch(analyst, A, tr.a0, { outcome: 'lost' });
  assert.equal((await db.select().from(s.commissions).where(eq(s.commissions.id, ca!.id)))[0]!.status, 'reversed');
  await patch(analyst, A, tr.a0, { outcome: 'won' });
  const hist = await db.select().from(s.commissionAdjustments).where(eq(s.commissionAdjustments.commissionId, ca!.id));
  assert.deepEqual(hist.map((h) => h.reason).sort(), ['created', 'recalculated', 'restored', 'reversed']);
  await assert.rejects(pool.query('delete from commission_adjustments where commission_id = $1', [ca!.id]), 'histórico é append-only');
  // Com comissão registrada, o acompanhamento não pode ser apagado.
  await assert.rejects(handlers(admin).remove(req('DELETE'), { params: Promise.resolve({ companyId: A, id: tr.a0 }) }), (e: { status: number }) => e.status === 409);
});

test('cenário 9: taxa de sucesso só com ganhas e perdidas no denominador', async () => {
  await patch(analyst, A, tr.a2, { outcome: 'lost' });
  const p = await performanceDashboard(db, admin, { from: '2026-01-01', to: '2026-12-31' });
  const mine = p.byClient.filter((c) => c.companyId === A || c.companyId === B);
  const a = mine.find((c) => c.companyId === A)!;
  assert.deepEqual([a.won, a.lost, a.successRate], [1, 1, 50]);
  assert.equal(mine.find((c) => c.companyId === B)!.successRate, 100);
  const ind = await companyIndicators(db, clientA, A, { from: '2026-01-01', to: '2026-12-31' });
  assert.deepEqual([ind.won, ind.lost, ind.successRate], [1, 1, 50]);
  // Analista vê só o consolidado dos clientes atribuídos.
  const pa = await performanceDashboard(db, analyst, { from: '2026-01-01', to: '2026-12-31' });
  assert.deepEqual(pa.byClient.map((c) => c.companyId), [A]);
});

test('cenários 6 e 7: mensalidades por competência, vigência, pagamento, atraso e painel consolidado', async () => {
  await denied(generateFees(db, manager, { from: '2026-01', to: '2026-03', companyId: A }, ctx));
  const g = await generateFees(db, managerFin, { from: '2026-01', to: '2026-04', companyId: A }, ctx);
  assert.equal(g.created, 4);
  assert.equal((await generateFees(db, managerFin, { from: '2026-01', to: '2026-04', companyId: A }, ctx)).created, 0, 'não duplica');
  const fees = (await listFees(db, managerFin, { companyId: A }, NOW)).items;
  assert.deepEqual(fees.map((f) => [f.competence, f.amount]), [['2026-01-01', '1000.0000'], ['2026-02-01', '1000.0000'], ['2026-03-01', '1200.0000'], ['2026-04-01', '1200.0000']]);
  assert.deepEqual(fees.map((f) => f.effectiveStatus), ['overdue', 'overdue', 'overdue', 'upcoming']);
  await payFee(db, managerFin, fees[0]!.id, { paidAt: '2026-01-12', paidAmount: '1000.00' }, ctx, NOW);
  await assert.rejects(payFee(db, managerFin, fees[0]!.id, { paidAt: '2026-01-12', paidAmount: '1000.00' }, ctx, NOW), (e: { status: number }) => e.status === 409);
  assert.equal(feeStatus({ status: 'open', dueDate: '2026-03-20' }, '2026-03-15'), 'pending');
  const d = await portfolioDashboard(db, managerFin, { from: '2026-01-01', to: '2026-04-30', companyId: A }, NOW);
  assert.equal(d.finance!.paidCount, 1);
  assert.equal(d.finance!.overdueCount, 2);
  assert.equal(d.finance!.received, '1000.0000');
  assert.equal(d.finance!.overdue, '2200.0000');
  assert.equal(d.finance!.expected, '4400.0000');
  assert.equal(d.finance!.delinquencyPercent, 68.75, '2200 em atraso de 3200 já vencidos');
  assert.equal(d.finance!.monthlyRecurringRevenue, '1200.0000');
  assert.equal(d.clients.total, 1);
  // Gestor sem permissão financeira vê a carteira, mas não os valores.
  assert.equal((await portfolioDashboard(db, manager, {}, NOW)).finance, null);
  await denied(listTerms(db, manager, A));
  const c = await commissionsDashboard(db, managerFin, { from: '2026-01-01', to: '2026-12-31', companyId: A }, NOW);
  assert.equal(c.commissionEstimated, '6000.0000');
  assert.equal(c.wonCount, 1);
});

test('usuários: sem escalada de privilégio; rebaixar revoga sessões', async () => {
  await denied(createUser(db, manager, userCreate.parse({ email: `adm2-${run}@x.test`, name: 'a', globalRole: 'nett_admin', password: 'senha-forte-123' }), ctx));
  await denied(createUser(db, manager, userCreate.parse({ email: `g2-${run}@x.test`, name: 'g', globalRole: 'nett_manager', permissions: ['finance'], password: 'senha-forte-123' }), ctx));
  await denied(createUser(db, analyst, userCreate.parse({ email: `n-${run}@x.test`, name: 'n', globalRole: 'nett_consultant', password: 'senha-forte-123' }), ctx));
  const u = await createUser(db, manager, userCreate.parse({ email: `an2-${run}@x.test`, name: 'an', globalRole: 'nett_consultant', password: 'senha-forte-123', memberships: [{ companyId: B, role: 'consultant' }] }), ctx);
  await db.insert(s.sessions).values({ tokenHash: createHash('sha256').update(`h${run}`).digest('hex'), userId: u.id, realmRoles: ['nett_consultant'], expiresAt: new Date(Date.now() + 3600_000) });
  await updateUser(db, manager, u.id, { globalRole: 'client' }, ctx);
  const [sx] = await db.select().from(s.sessions).where(eq(s.sessions.userId, u.id));
  assert.ok(sx!.revokedAt, 'sessão revogada ao mudar o papel');
  await denied(updateUser(db, manager, manager.user.id, { active: false }, ctx));
  await denied(updateUser(db, manager, admin.user.id, { name: 'x' }, ctx));
});

test('auditoria: ações financeiras registradas; cliente não vê registros internos no histórico', async () => {
  const actions = (await db.select({ a: s.auditEvents.action }).from(s.auditEvents).where(eq(s.auditEvents.companyId, A))).map((r) => r.a);
  for (const a of ['client.created', 'commercial_terms.created', 'commission.created', 'commission.recalculated', 'commission.reversed', 'monthly_fee.paid', 'tracking.outcome_changed']) assert.ok(actions.includes(a), a);
  const internal = await companyActivity(db, admin, A, { limit: 200 });
  assert.ok(internal.items.some((i) => i.action === 'commission.created'));
  const forClient = await companyActivity(db, clientA, A, { limit: 200 });
  assert.ok(forClient.items.length > 0);
  assert.ok(forClient.items.every((i) => !/^(commission|monthly_fee|commercial_terms|client|authz)\./.test(i.action) && i.metadata === undefined));
  await denied(companyActivity(db, clientA, B));
  // Desativar o cliente corta o acesso dos seus usuários imediatamente.
  await updateClient(db, admin, B, { status: 'suspended' }, ctx);
  const [mb] = await db.select().from(s.memberships).where(and(eq(s.memberships.companyId, B), inArray(s.memberships.role, ['consultant'])));
  if (mb) await denied(authorizeCompany(db, sess(mb.userId, 'nett_consultant'), B, 'viewer'));
});
