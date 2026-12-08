/** Cofre de certidões (T-406 parte) com Postgres (DATABASE_URL_TEST). Executar: npm run test:analysis:integration */
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import { authorizeCompany } from '../auth/guard';
import type { Session } from '../auth/session';
import type { Db } from '../db';
import * as s from '../db/schema';
import { withApi } from '../auth/next';
import { assertValidKey, sha256Hex, type ObjectStorage } from '../storage';
import { certificatesHandlers } from './certificates';

const url = process.env.DATABASE_URL_TEST;
if (!url) throw new Error('DATABASE_URL_TEST não configurada');
process.env.APP_URL ??= 'http://localhost:3000';
process.env.AUTH_SECRET ??= 'x'.repeat(40);
const pool = new Pool({ connectionString: url, max: 2 });
const db = drizzle(pool, { schema: s, casing: 'snake_case' }) as unknown as Db;
const run = Date.now().toString().slice(-9);

const objects = new Map<string, Uint8Array>();
const storage: ObjectStorage = {
  put: async (k, b) => (assertValidKey(k), objects.set(k, b), { sha256: sha256Hex(b), sizeBytes: b.byteLength }),
  get: async (k) => objects.get(k)!,
  signedUrl: async (k) => `https://storage.test/${k}?sig=1`,
};

let A: string, B: string, consultant: Session, viewer: Session;
const sessao = (id: string): Session => ({ id: 'x', user: { id, email: 'e', name: 'n' }, realmRoles: ['nett_consultant' as const], permissions: [], expiresAt: new Date() });
let current: Session;
const h = certificatesHandlers({ db: () => db, storage: () => storage, requireSession: async () => current, authorize: (sess, cid, role) => authorizeCompany(db, sess, cid, role) });
const api = { list: withApi(h.list), create: withApi(h.create), remove: withApi(h.remove), download: withApi(h.download) };
const ctx = (companyId: string, id?: string) => ({ params: Promise.resolve(id ? { companyId, id } : { companyId }) }) as never;
const ORIGIN = 'http://localhost:3000';

function form(file: Uint8Array | null, over: Record<string, string> = {}) {
  const f = new FormData();
  if (file) f.set('file', new File([file as BlobPart], 'c.pdf', { type: 'application/pdf' }));
  const base = { title: 'CNDT', category: 'trabalhista', issuer: 'Justiça do Trabalho', issuedAt: '2026-11-17', validUntil: '2027-05-16', defaultValidityDays: '180', issueUrl: 'https://cndt-certidao.tst.jus.br/' };
  for (const [k, v] of Object.entries({ ...base, ...over })) f.set(k, v);
  return new Request(`${ORIGIN}/api/v1/x`, { method: 'POST', headers: { origin: ORIGIN }, body: f });
}

before(async () => {
  const mk = async (n: string) => (await db.insert(s.companies).values({ legalName: n, cnpj: `${n === 'A' ? 8 : 9}${run}0000`.slice(0, 14), size: 'ME' }).returning({ id: s.companies.id }))[0]!.id;
  A = await mk('A');
  B = await mk('B');
  const [c, v] = await db.insert(s.userAccounts).values([{ email: `cc-${run}@x.test`, name: 'C' }, { email: `cv-${run}@x.test`, name: 'V' }]).returning({ id: s.userAccounts.id });
  consultant = sessao(c!.id);
  viewer = sessao(v!.id);
  await db.insert(s.memberships).values([{ userId: c!.id, companyId: A, role: 'consultant' }, { userId: v!.id, companyId: A, role: 'viewer' }]);
});
after(async () => {
  try {
    await pool.query('delete from documents where company_id = any($1)', [[A, B]]);
    // empresas/usuários ficam: auditoria é append-only (mesmo padrão de profiles.integration)
  } finally {
    await pool.end();
  }
});

const pdf = new TextEncoder().encode(`%PDF-1.4 certidao ${run}`);

test('envio: PDF vai para a chave privada da empresa, metadados validados, duplicado é 409, não-PDF é 422', async () => {
  current = consultant;
  const r = await api.create(form(pdf), ctx(A));
  assert.equal(r.status, 201);
  const c = await r.json();
  assert.equal(c.category, 'trabalhista');
  assert.equal(c.validUntil, '2027-05-16');
  const [row] = await db.select().from(s.documents).where(eq(s.documents.id, c.id));
  assert.match(row!.storageKey!, new RegExp(`^companies/${A}/`));
  assert.equal(row!.kind, 'company_certificate');
  assert.ok(objects.has(row!.storageKey!));
  const [audit] = await db.select().from(s.auditEvents).where(eq(s.auditEvents.entityId, c.id));
  assert.equal(audit?.action, 'certificate.uploaded');

  assert.equal((await api.create(form(pdf), ctx(A))).status, 409);
  assert.equal((await api.create(form(new TextEncoder().encode('<html>')), ctx(A))).status, 422);
  assert.equal((await api.create(form(null), ctx(A))).status, 422);
  assert.equal((await api.create(form(new TextEncoder().encode('%PDF-x2'), { validUntil: '2020-01-01' }), ctx(A))).status, 422, 'validade antes da emissão');
});

test('authz: leitor lista e baixa mas não envia; outra empresa é 403; outra origem é 403', async () => {
  current = viewer;
  const list = await (await api.list(new Request(`${ORIGIN}/a`), ctx(A))).json();
  assert.equal(list.data.length, 1);
  const id = list.data[0].id;
  const dl = await api.download(new Request(`${ORIGIN}/a`), ctx(A, id));
  assert.equal(dl.status, 302);
  assert.match(dl.headers.get('location')!, /^https:\/\/storage\.test\/companies\//);
  assert.equal((await api.create(form(new TextEncoder().encode('%PDF-v')), ctx(A))).status, 403);
  assert.equal((await api.remove(new Request(`${ORIGIN}/a`, { method: 'DELETE', headers: { origin: ORIGIN } }), ctx(A, id))).status, 403);

  current = consultant;
  assert.equal((await api.list(new Request(`${ORIGIN}/a`), ctx(B))).status, 403);
  assert.equal((await api.download(new Request(`${ORIGIN}/a`), ctx(B, id))).status, 403);
  const evil = new Request(`${ORIGIN}/a`, { method: 'POST', headers: { origin: 'https://evil.test' }, body: new FormData() });
  assert.equal((await api.create(evil, ctx(A))).status, 403);
});

test('remoção: desfaz vínculo de prova da capacidade e apaga; id de outra empresa é 404', async () => {
  current = consultant;
  const [{ id }] = (await (await api.list(new Request(`${ORIGIN}/a`), ctx(A))).json()).data;
  const [cap] = await db.insert(s.companyCapabilities).values({ companyId: A, kind: 'financial_capacity', name: 'Índices', evidenceDocumentId: id, financialIndicators: { referenceDate: '2025-12-31', currentLiquidity: '1', generalLiquidity: '1', generalSolvency: '1', netWorth: '1' } }).returning();
  const del = (cid: string) => api.remove(new Request(`${ORIGIN}/a`, { method: 'DELETE', headers: { origin: ORIGIN } }), ctx(cid, id));
  assert.equal((await del(A)).status, 204);
  assert.equal((await del(A)).status, 404);
  const [after] = await db.select().from(s.companyCapabilities).where(eq(s.companyCapabilities.id, cap!.id));
  assert.equal(after!.evidenceDocumentId, null);
  await db.delete(s.companyCapabilities).where(eq(s.companyCapabilities.id, cap!.id));
});
