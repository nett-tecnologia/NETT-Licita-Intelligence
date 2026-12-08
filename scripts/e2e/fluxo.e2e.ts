/**
 * E2E (T-501 + multi-tenant): analista faz login → radar → oportunidade → pipeline; depois o usuário do cliente
 * da consultoria vê a licitação no pipeline dele, sem acesso ao Radar (tela e API). Contra o banco de teste.
 * Sobe `next dev` com DATABASE_URL = DATABASE_URL_TEST (ou reaproveita E2E_BASE_URL) e semeia
 * empresa, usuário, perfil, oportunidade e nota de aderência fictícios.
 *
 *   DATABASE_URL_TEST=... AUTH_SECRET=... npm run test:e2e
 */
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { inArray } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import { chromium } from 'playwright';
import type { Db } from '../../src/server/db';
import * as s from '../../src/server/db/schema';
import { grantMembership, upsertUser } from '../../src/server/auth/users';

const url = process.env.DATABASE_URL_TEST;
if (!url) throw new Error('DATABASE_URL_TEST não configurada');
if (!process.env.AUTH_SECRET) throw new Error('AUTH_SECRET não configurada');
const PORT = Number(process.env.E2E_PORT ?? 3311);
const BASE = process.env.E2E_BASE_URL ?? `http://localhost:${PORT}`;

const pool = new Pool({ connectionString: url, max: 2 });
const db = drizzle(pool, { schema: s, casing: 'snake_case' }) as unknown as Db;
const run = Date.now().toString().slice(-8);
const cnpjOrgao = `9${run}00000`.slice(0, 14);
const email = `e2e-${run}@nett.test`;
const emailCliente = `e2e-cli-${run}@nett.test`;
const senha = randomBytes(12).toString('base64url');
const objeto = `Licença de software de gestão E2E ${run}`;
const close = new Date(Date.now() + 10 * 86_400_000);

async function semear() {
  const [{ id: companyId }] = (await db.insert(s.companies).values({ legalName: `E2E ${run}`, cnpj: `8${run}00000`.slice(0, 14), size: 'ME', serviceModel: 'consulting' }).returning({ id: s.companies.id })) as [{ id: string }];
  const user = await upsertUser(db, { email, name: 'E2E', globalRole: 'nett_consultant', password: senha });
  await grantMembership(db, user.userId, companyId, 'consultant');
  const cliente = await upsertUser(db, { email: emailCliente, name: 'Cliente E2E', globalRole: 'client', password: senha });
  await grantMembership(db, cliente.userId, companyId, 'viewer');
  const [{ id: src }] = (await db.insert(s.sources).values({ key: `e2e_${run}`, name: 'PNCP', kind: 'api', rateLimit: { requestsPerMinute: 30, maxConcurrency: 3 } }).returning({ id: s.sources.id })) as [{ id: string }];
  const [{ id: opp }] = (await db.insert(s.opportunities).values({
    canonicalKey: `pncp:${cnpjOrgao}-2026-1`, primarySourceId: src, title: 'Pregão Eletrônico 1/2026', objectDescription: objeto,
    agencyName: 'Prefeitura E2E', agencyCnpj: cnpjOrgao, sphere: 'municipal', status: 'receiving_proposals', uf: 'SP', city: 'São Paulo',
    modalityCode: 6, modalityName: 'Pregão Eletrônico', estimatedValue: '150000.00', url: 'https://pncp.gov.br/app/editais',
    publishedAt: new Date(), proposalsCloseAt: close, contentHash: 'e'.repeat(64),
  }).returning({ id: s.opportunities.id })) as [{ id: string }];
  const [{ id: perfil }] = (await db.insert(s.searchProfiles).values({ companyId, name: 'Software', includeTerms: ['software'], ownerUserId: user.userId, active: true }).returning({ id: s.searchProfiles.id })) as [{ id: string }];
  await db.insert(s.matchScores).values({ searchProfileId: perfil, companyId, opportunityId: opp, score: 88, factors: [], algorithmVersion: 'e2e', opportunityContentHash: 'e'.repeat(64), primaryCategory: 'software' });
  return { opp, companyId };
}

async function esperarServidor(ms: number) {
  const fim = Date.now() + ms;
  while (Date.now() < fim) {
    try {
      if ((await fetch(`${BASE}/api/health`)).ok) return;
    } catch { /* ainda subindo */ }
    await new Promise((r) => setTimeout(r, 1000));
  }
  throw new Error(`servidor não respondeu em ${BASE}`);
}

async function main() {
  let server: ChildProcess | undefined;
  let semente: { opp: string; companyId: string } | undefined;
  try {
    semente = await semear();
    if (!process.env.E2E_BASE_URL) {
      server = spawn('npx', ['next', 'dev', '-p', String(PORT)], {
        env: { ...process.env, DATABASE_URL: url, APP_URL: BASE, NODE_ENV: 'development' }, stdio: ['ignore', 'ignore', 'inherit'], detached: true,
      });
    }
    await esperarServidor(180_000);

    const browser = await chromium.launch();
    const page = await browser.newPage();
    page.setDefaultTimeout(60_000);
    try {
      await page.goto(`${BASE}/radar`);
      await page.waitForURL(/\/login/);
      await page.fill('input[name=email]', email);
      await page.fill('input[name=password]', senha);
      await page.click('button[type=submit]');
      await page.waitForURL((u) => !u.pathname.startsWith('/login'));
      console.log('  ✓ login');

      await page.goto(`${BASE}/radar`);
      await page.getByText(objeto).first().waitFor();
      console.log('  ✓ radar mostra a oportunidade pontuada');

      await page.goto(`${BASE}/radar/${cnpjOrgao}/2026/1`);
      await page.getByText(objeto).first().waitFor();
      await page.getByRole('button', { name: /Pipeline/ }).first().click();
      await page.getByRole('link', { name: /No pipeline/ }).first().waitFor();
      console.log('  ✓ oportunidade adicionada ao pipeline');

      await page.goto(`${BASE}/pipeline`);
      await page.getByText(objeto).first().waitFor();
      const [t] = await db.select().from(s.opportunityTrackings).where(inArray(s.opportunityTrackings.opportunityId, [semente.opp]));
      assert.equal(t?.companyId, semente.companyId, 'acompanhamento persistido');
      assert.equal(t?.origin, 'radar', 'origem registrada');
      console.log('  ✓ pipeline persistido no banco (origem radar)');

      const ctx = await browser.newContext();
      const cli = await ctx.newPage();
      cli.setDefaultTimeout(60_000);
      await cli.goto(`${BASE}/login`);
      await cli.fill('input[name=email]', emailCliente);
      await cli.fill('input[name=password]', senha);
      await cli.click('button[type=submit]');
      await cli.waitForURL((u) => !u.pathname.startsWith('/login'));
      await cli.goto(`${BASE}/radar`);
      await cli.waitForURL((u) => u.pathname === '/');
      const api = await cli.request.get(`${BASE}/api/v1/companies/${semente.companyId}/radar`);
      assert.equal(api.status(), 403, 'cliente da consultoria não usa a API do radar');
      console.log('  ✓ cliente sem acesso ao Radar (tela e API)');
      await cli.goto(`${BASE}/pipeline`);
      await cli.getByText(objeto).first().waitFor();
      console.log('  ✓ cliente vê a licitação no próprio pipeline');
      await ctx.close();
    } catch (e) {
      await page.screenshot({ path: 'test-output/e2e-falha.png', fullPage: true }).catch(() => {});
      throw e;
    } finally {
      await browser.close();
    }
    console.log('E2E ok');
  } finally {
    if (server?.pid) try { process.kill(-server.pid, 'SIGTERM'); } catch { /* já saiu */ }
    if (semente) {
      await db.delete(s.opportunityTrackings).where(inArray(s.opportunityTrackings.opportunityId, [semente.opp]));
      await db.delete(s.matchScores).where(inArray(s.matchScores.opportunityId, [semente.opp]));
    }
    await pool.end();
  }
}

main().then(() => process.exit(0), (e) => { console.error(e); process.exit(1); });
