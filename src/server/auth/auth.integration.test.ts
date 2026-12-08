/**
 * Integração com Postgres (DATABASE_URL_TEST, papel nett_app). Login por e-mail e senha (ADR-026).
 * Executar: npm run test:auth:integration
 */
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import type { Db } from '../db';
import * as s from '../db/schema';
import { authorizeCompany } from './guard';
import { grantMembership, setUserActive, upsertUser } from './users';
import { authenticateWithPassword, createSession, listAccessibleCompanies, resolveSession, revokeSession, type Session } from './session';

const url = process.env.DATABASE_URL_TEST;
if (!url) throw new Error('DATABASE_URL_TEST não configurada');
const pool = new Pool({ connectionString: url, max: 2 });
const db = drizzle(pool, { schema: s, casing: 'snake_case' }) as unknown as Db;
const run = `${Date.now()}`.slice(-9);
let companyA: string, companyB: string, suspended: string;

const sessionFor = (id: string, roles: Session['realmRoles'] = []): Session => ({ id: 'x', user: { id, email: 'e', name: 'n' }, realmRoles: roles, permissions: [], expiresAt: new Date() });
const rejects403 = (p: Promise<unknown>) => assert.rejects(p, (e: { status?: number }) => e.status === 403);

const PW = 'senha-de-teste-longa';
/** Cria conta com senha e devolve o usuário (substitui o provisionamento pelo Keycloak). */
const mkUser = async (tag: string) => {
  const { userId } = await upsertUser(db, { email: `${tag}-${run}@x.test`, name: tag, globalRole: 'nett_consultant', password: PW });
  return { id: userId };
};

before(async () => {
  const mk = (n: string, status: 'active' | 'suspended' = 'active') =>
    db.insert(s.companies).values({ legalName: n, cnpj: `${n.charCodeAt(0)}${run}`.padEnd(14, '7').slice(0, 14), size: 'EPP', status }).returning({ id: s.companies.id });
  [{ id: companyA }] = await mk('A');
  [{ id: companyB }] = await mk('B');
  [{ id: suspended }] = await mk('S', 'suspended');
});
after(() => pool.end());

test('login por senha: sucesso, senha errada, e-mail inexistente, inativo, troca de senha revoga sessões', async () => {
  const email = `Login-${run}@X.test`;
  const r1 = await upsertUser(db, { email, name: 'L', globalRole: 'nett_admin', password: PW });
  assert.equal(r1.created, true);
  await assert.rejects(upsertUser(db, { email: `outro-${run}@x.test`, name: 'O', globalRole: 'nett_consultant' }), /Senha obrigatória/);
  await assert.rejects(upsertUser(db, { email: `curta-${run}@x.test`, name: 'C', globalRole: 'nett_consultant', password: 'curta' }), /entre 12/);

  const u = await authenticateWithPassword(db, `  login-${run}@x.TEST `, PW);
  assert.equal(u.id, r1.userId);
  assert.deepEqual(u.realmRoles, ['nett_admin']);
  const [cred] = await db.select().from(s.userCredentials).where(eq(s.userCredentials.userId, u.id));
  assert.ok(cred.passwordHash.startsWith('scrypt$') && !cred.passwordHash.includes(PW));

  const invalid = (e: { code?: string; status?: number }) => e.code === 'INVALID_CREDENTIALS' && e.status === 401;
  await assert.rejects(authenticateWithPassword(db, email, PW + 'x'), invalid);
  await assert.rejects(authenticateWithPassword(db, `nao-existe-${run}@x.test`, PW), invalid);

  const { token } = await createSession(db, u.id, u.realmRoles);
  const r2 = await upsertUser(db, { email, name: 'L2', globalRole: 'nett_consultant', password: PW + '2' });
  assert.equal(r2.created, false);
  assert.equal(await resolveSession(db, token), null, 'troca de senha revoga sessão');
  await assert.rejects(authenticateWithPassword(db, email, PW), invalid);
  assert.deepEqual((await authenticateWithPassword(db, email, PW + '2')).realmRoles, ['nett_consultant']);

  const { token: t2 } = await createSession(db, u.id, ['nett_consultant']);
  await setUserActive(db, email, false);
  assert.equal(await resolveSession(db, t2), null, 'desativar revoga sessão');
  await assert.rejects(authenticateWithPassword(db, email, PW + '2'), (e: { code?: string }) => e.code === 'USER_INACTIVE');
  await setUserActive(db, email, true);
  await authenticateWithPassword(db, email, PW + '2');
});

test('sessão: só hash no banco; expira por idade, ociosidade e revogação', async () => {
  const u = await mkUser('sess');
  const t0 = new Date('2026-11-13T12:00:00Z');
  const { token } = await createSession(db, u.id, ['nett_consultant'], t0);
  const [row] = await db.select().from(s.sessions).where(eq(s.sessions.userId, u.id));
  assert.notEqual(row.tokenHash, token);
  const ok = await resolveSession(db, token, new Date(t0.getTime() + 10 * 60_000));
  assert.deepEqual(ok?.realmRoles, ['nett_consultant']);
  assert.equal(await resolveSession(db, token, new Date(t0.getTime() + 8 * 3600_000 + 1)), null, 'idade');
  const { token: t2 } = await createSession(db, u.id, [], t0);
  assert.equal(await resolveSession(db, t2, new Date(t0.getTime() + 31 * 60_000)), null, 'ociosa');
  const { token: t3 } = await createSession(db, u.id, []);
  await revokeSession(db, t3);
  assert.equal(await resolveSession(db, t3), null, 'revogada');
  assert.equal(await resolveSession(db, 'inexistente'), null);
  assert.equal(await resolveSession(db, undefined), null);
});

test('authorizeCompany: membro, hierarquia de papel, outra empresa, suspensa, admin', async () => {
  const u = await mkUser('authz');
  await grantMembership(db, u.id, companyA, 'viewer');
  await grantMembership(db, u.id, companyA, 'consultant'); // idempotente: atualiza o papel
  await grantMembership(db, u.id, suspended, 'company_admin');
  const sess = sessionFor(u.id, ['nett_consultant']);
  assert.equal(await authorizeCompany(db, sess, companyA, 'viewer'), 'consultant');
  assert.equal(await authorizeCompany(db, sess, companyA, 'consultant'), 'consultant');
  await rejects403(authorizeCompany(db, sess, companyA, 'company_admin'));
  await rejects403(authorizeCompany(db, sess, companyB, 'viewer'));
  await rejects403(authorizeCompany(db, sess, suspended, 'viewer'));
  await rejects403(authorizeCompany(db, sess, 'nao-e-uuid', 'viewer'));
  assert.equal(await authorizeCompany(db, sessionFor(u.id, ['nett_admin']), companyB, 'company_admin'), 'company_admin');
  const visiveis = (await listAccessibleCompanies(db, sess)).map((c) => c.id);
  assert.deepEqual(visiveis, [companyA]);
});
