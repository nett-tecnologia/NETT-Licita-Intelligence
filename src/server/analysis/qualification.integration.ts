/**
 * ADR-026 — cadeia sem IA, com Postgres (DATABASE_URL_TEST): importação do cadastro de habilitação →
 * document.fetch (anti-SSRF, limites) → document.extract (texto por página) → analysis.run (motor por regras).
 * Storage em memória (mesma interface do S3). Executar: npm run test:analysis:integration
 */
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import { PdfBuilder } from '../../lib/pdf/builder';
import type { Db } from '../db';
import * as s from '../db/schema';
import { assertValidKey, sha256Hex, type ObjectStorage } from '../storage';
import { importCompanyQualification } from '../profiles/company-import';
import { download, fetchDocument, FetchRejected } from '../sources/documents/fetch';
import { extractDocumentText, readPages } from './extract';
import { latestQualification, requestQualification, runQualification } from './qualification-run';
import type { FitAssessmentResult } from './fit';

const url = process.env.DATABASE_URL_TEST;
if (!url) throw new Error('DATABASE_URL_TEST não configurada');
const pool = new Pool({ connectionString: url, max: 3 });
const db = drizzle(pool, { schema: s, casing: 'snake_case' }) as unknown as Db;
const run = Date.now().toString().slice(-9);
const cnpj = `7${run}0000`.slice(0, 14);

class MemoryStorage implements ObjectStorage {
  readonly objects = new Map<string, Uint8Array>();
  async put(key: string, body: Uint8Array) {
    assertValidKey(key);
    this.objects.set(key, body);
    return { sha256: sha256Hex(body), sizeBytes: body.byteLength };
  }
  async get(key: string) {
    const b = this.objects.get(key);
    if (!b) throw new Error(`sem objeto ${key}`);
    return b;
  }
  async signedUrl() {
    return 'https://storage.invalid/x';
  }
}
const storage = new MemoryStorage();

const EDITAL = [
  'EDITAL DE PREGÃO ELETRÔNICO Nº 12/2027',
  '1. DO OBJETO. Contratação de consultoria em adequação à LGPD, mapeamento de dados pessoais e DPO as a service.',
  '8. DA HABILITAÇÃO. 8.1 Regularidade fiscal: prova de regularidade para com a Fazenda Federal e a Dívida Ativa da União;',
  'prova de regularidade relativa ao FGTS (CRF); prova de inexistência de débitos trabalhistas (CNDT);',
  'prova de regularidade com a Fazenda Estadual e com a Fazenda Municipal do domicílio da licitante.',
  '8.2 Qualificação econômico-financeira: certidão negativa de falência e recuperação judicial; balanço patrimonial do último exercício;',
  'índices de Liquidez Geral (LG) igual ou superior a 1,0; Liquidez Corrente (LC) igual ou superior a 1,0;',
  'Solvência Geral (SG) igual ou superior a 10,0.',
];
function editalPdf(): Uint8Array {
  const b = new PdfBuilder();
  b.heading('Edital');
  for (const p of EDITAL) b.text(p);
  for (let i = 0; i < 3; i++) b.text('Texto complementar do edital com as demais condições de participação e execução contratual. '.repeat(3));
  return new Uint8Array(b.build({ title: 'Edital' }));
}
const pdfStub = (tag: string) => new TextEncoder().encode(`%PDF-1.4 ${tag} ${run}`);

let companyId: string, user: string, src: string, opp: string, profile: string, docId: string;
const pncpUrl = `https://pncp.gov.br/pncp-api/v1/orgaos/0/compras/2027/${run}/arquivos/1`;

before(async () => {
  const r = await importCompanyQualification({ db, storage, readFile: async (f) => pdfStub(f) }, {
    company: { legalName: `Nett Teste ${run}`, tradeName: null, cnpj, size: 'ME' },
    documents: [
      { file: 'federal.pdf', title: 'CND federal', category: 'fiscal', issuer: 'Receita Federal do Brasil / PGFN', issuedAt: '2027-01-10', validUntil: '2027-07-09' },
      { file: 'fgts.pdf', title: 'CRF FGTS', category: 'fiscal', issuer: 'Caixa Econômica Federal (FGTS)', issuedAt: '2027-01-10', validUntil: '2027-02-08' },
      { file: 'cndt.pdf', title: 'CNDT', category: 'trabalhista', issuer: 'Justiça do Trabalho', issuedAt: '2027-01-10', validUntil: '2027-07-09' },
      { file: 'estadual.pdf', title: 'CND estadual', category: 'fiscal', issuer: 'Secretaria da Fazenda Estadual de SP', issuedAt: '2027-01-10', validUntil: '2027-04-10' },
      { file: 'municipal.pdf', title: 'CND municipal', category: 'fiscal', issuer: 'Prefeitura de São Paulo', issuedAt: '2027-01-10', validUntil: '2027-01-15' },
      { file: 'falencia.pdf', title: 'Certidão de falência', category: 'juridica', issuer: 'Tribunal de Justiça de SP', issuedAt: '2027-01-10', validUntil: '2027-02-09' },
      { file: 'balanco.pdf', title: 'Balanço 2025', category: 'economica', issuer: 'Sped', issuedAt: null, validUntil: null, ref: 'balanco' },
    ],
    financial: { name: 'Índices 2025', evidenceRef: 'balanco', indicators: { referenceDate: '2025-12-31', currentLiquidity: '6.49', generalLiquidity: '6.49', generalSolvency: '6.49', netWorth: '34721.81' } },
  });
  companyId = r.companyId;
  [{ id: user }] = await db.insert(s.userAccounts).values({ email: `q-${run}@x.test`, name: 'Q' }).returning({ id: s.userAccounts.id });
  [{ id: src }] = await db.insert(s.sources).values({ key: `q_${run}`, name: 'PNCP', kind: 'api', rateLimit: { requestsPerMinute: 30, maxConcurrency: 3 } }).returning({ id: s.sources.id });
  [{ id: opp }] = await db.insert(s.opportunities).values({
    canonicalKey: `pncp:q${run}-2027-1`, primarySourceId: src, title: 'Pregão 12/2027',
    objectDescription: 'Consultoria em adequação à LGPD, mapeamento de dados pessoais e DPO as a service',
    agencyName: 'Prefeitura Fictícia', sphere: 'municipal', status: 'receiving_proposals', uf: 'SP', modalityCode: 6,
    modalityName: 'Pregão - Eletrônico', estimatedValue: '180000', proposalsCloseAt: new Date('2027-02-01T12:00:00Z'),
    url: 'https://pncp.gov.br/x', contentHash: 'e'.repeat(64),
  }).returning({ id: s.opportunities.id });
  [{ id: profile }] = await db.insert(s.searchProfiles).values({ companyId, name: 'LGPD', includeTerms: ['lgpd'], ownerUserId: user, active: false }).returning({ id: s.searchProfiles.id });
  // Aderência já calculada (o match.score é coberto em matching.integration).
  await db.insert(s.matchScores).values({ opportunityId: opp, companyId, searchProfileId: profile, score: 80, factors: [], algorithmVersion: 't', opportunityContentHash: 'e'.repeat(64) });
  [{ id: docId }] = await db.insert(s.documents).values({ opportunityId: opp, kind: 'tender_notice', origin: 'source', title: 'Edital', sourceUrl: pncpUrl, mimeType: 'application/pdf' }).returning({ id: s.documents.id });
});

after(async () => {
  try {
    await pool.query('delete from ai_analyses where opportunity_id = $1', [opp]);
    await pool.query('delete from match_scores where opportunity_id = $1', [opp]);
    await pool.query('delete from company_capabilities where company_id = $1', [companyId]);
    await pool.query('delete from documents where company_id = $1', [companyId]);
    await pool.query('delete from documents where opportunity_id = $1', [opp]);
    await pool.query('delete from search_profiles where company_id = $1', [companyId]);
    await pool.query('delete from opportunities where id = $1', [opp]);
    await pool.query('delete from sources where id = $1', [src]);
    await pool.query('delete from companies where id = $1', [companyId]);
    await pool.query('delete from user_accounts where id = $1', [user]);
  } finally {
    await pool.end();
  }
});

const respond = (body: Uint8Array | null, init: ResponseInit = {}) => new Response(body as BodyInit | null, init);

test('download: só PNCP via https; redirecionamento para fora é recusado; limite de tamanho', async () => {
  const pdf = editalPdf();
  await assert.rejects(download('http://pncp.gov.br/a', { fetcher: async () => respond(pdf) }), FetchRejected);
  await assert.rejects(download('https://169.254.169.254/latest', { fetcher: async () => respond(pdf) }), FetchRejected);
  await assert.rejects(download(pncpUrl, { fetcher: async () => respond(null, { status: 302, headers: { location: 'https://evil.test/x' } }) }), FetchRejected);
  await assert.rejects(download(pncpUrl, { fetcher: async () => respond(pdf), limits: { maxBytes: 100 } }), FetchRejected);
  let hops = 0;
  const ok = await download(pncpUrl, {
    fetcher: async (u) => (hops++ === 0 ? respond(null, { status: 301, headers: { location: '/pncp-api/v1/arquivo-final' } }) : (assert.match(u, /^https:\/\/pncp\.gov\.br\/pncp-api\/v1\/arquivo-final$/), respond(pdf))),
  });
  assert.equal(ok.body.byteLength, pdf.byteLength);
});

test('importação: 7 certidões no cofre e índices contábeis; reimportar não duplica', async () => {
  const certs = await db.select().from(s.documents).where(eq(s.documents.companyId, companyId));
  assert.equal(certs.length, 7);
  assert.ok(certs.every((d) => d.kind === 'company_certificate' && d.storageKey?.startsWith(`companies/${companyId}/`) && d.sha256));
  const caps = await db.select().from(s.companyCapabilities).where(eq(s.companyCapabilities.companyId, companyId));
  assert.equal(caps.length, 1);
  assert.equal(caps[0]!.financialIndicators?.generalLiquidity, '6.49');
  assert.ok(caps[0]!.evidenceDocumentId);
});

test('fetch → extract → analysis.run: habilitação por regras com certidões e índices da empresa', async () => {
  const extracts: string[] = [];
  const pdf = editalPdf();
  assert.equal(await fetchDocument({ db, storage, fetcher: async () => respond(pdf, { headers: { 'content-type': 'application/octet-stream' } }), enqueueExtract: async (id) => extracts.push(id) }, docId), 'fetched');
  assert.deepEqual(extracts, [docId]);
  assert.equal(await fetchDocument({ db, storage, enqueueExtract: async () => assert.fail('não reenfileira') }, docId), 'already');
  const [fetched] = await db.select().from(s.documents).where(eq(s.documents.id, docId));
  assert.equal(fetched!.mimeType, 'application/pdf');
  assert.match(fetched!.storageKey!, new RegExp(`^public/${opp}/[a-f0-9]{64}\\.pdf$`));

  const asked: string[] = [];
  assert.equal(await extractDocumentText({ db, storage, onExtracted: async (d) => asked.push(d.opportunityId!) }, docId), 'extracted');
  assert.deepEqual(asked, [opp]);
  const [extracted] = await db.select().from(s.documents).where(eq(s.documents.id, docId));
  const pages = await readPages(storage, extracted!);
  assert.ok(pages.length >= 1 && pages.some((p) => /Liquidez Geral/.test(p.text)));

  const queued: string[] = [];
  assert.equal(await requestQualification({ db, enqueue: async (id) => queued.push(id) }, opp), 1);
  assert.equal(await requestQualification({ db, enqueue: async (id) => queued.push(id) }, opp), 0, 'já há uma na fila');

  const now = () => new Date('2027-01-20T12:00:00Z');
  assert.equal(await runQualification({ db, storage, now }, queued[0]!), 'succeeded');
  assert.equal(await runQualification({ db, storage, now }, queued[0]!), 'skipped', 'não roda duas vezes');
  const [row] = await db.select().from(s.aiAnalyses).where(eq(s.aiAnalyses.id, queued[0]!));
  assert.equal(row!.engine, 'local_rules');
  assert.equal(row!.model, null);
  const q = (row!.result as FitAssessmentResult).qualification;
  const by = (re: RegExp) => q.requirements.find((r) => re.test(r.description));
  assert.equal(by(/federal/i)?.situation, 'met');
  assert.equal(by(/FGTS/)?.situation, 'met');
  assert.equal(by(/CNDT|trabalhista/i)?.situation, 'met');
  assert.equal(by(/estadual/i)?.situation, 'met');
  assert.equal(by(/municipal/i)?.situation, 'unverified', 'municipal vencida em 2027-01-15');
  assert.match(by(/municipal/i)!.rationale, /vencida/);
  assert.equal(by(/Liquidez Geral/)?.situation, 'met');
  assert.equal(by(/Liquidez Corrente/)?.situation, 'met');
  assert.equal(by(/Solvência Geral/)?.situation, 'not_met');
  assert.match(by(/Solvência Geral/)!.rationale, /6,49, abaixo do mínimo 10/);
  assert.ok(q.eliminatoryImpediments.some((i) => /Solvência Geral/.test(i)));

  const summary = (await latestQualification(db, companyId, [opp])).get(opp);
  assert.equal(summary?.analysisId, row!.id);
  assert.equal(summary?.score, q.score);

  // Mesma entrada outra vez → cancelada como repetida; nada novo gravado.
  const again: string[] = [];
  await requestQualification({ db, enqueue: async (id) => again.push(id) }, opp);
  assert.equal(await runQualification({ db, storage, now }, again[0]!), 'repeated');
});
