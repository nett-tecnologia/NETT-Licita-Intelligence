/**
 * Testes dos contratos canônicos. Executar: `npx tsx --test src/contracts/contracts.test.ts`
 * (migra para o runner padrão definido em ADR-012 quando T-005 for concluída).
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  aiAnalysis,
  companyCapability,
  decimal,
  documentRef,
  fitAssessmentResult,
  nettCategory,
  opportunityItemUpsert,
  opportunityUpsert,
  parseAnalysisResult,
  document,
  humanReview,
  jobs,
  matchScore,
  opportunity,
  searchProfile,
  type JobName,
} from './index';

const id = '0190f5e2-7c1a-7cc3-9d2b-3f4a5b6c7d8e';
const now = '2026-11-13T12:00:00-03:00';
const hash = 'a'.repeat(64);

test('decimal rejeita número com ponto flutuante como string inválida', () => {
  assert.equal(decimal.safeParse('1234.5678').success, true);
  assert.equal(decimal.safeParse('1.23456').success, false);
  assert.equal(decimal.safeParse('1e5').success, false);
});

test('opportunity exige canonicalKey prefixada pela fonte', () => {
  const base = {
    id, canonicalKey: 'pncp:00394460000141-2026-15', primarySourceId: id, title: 't', objectDescription: 'o',
    agencyName: 'a', agencyCnpj: '00394460000141', agencyUnit: null, municipality: null, uf: 'RN', sphere: 'municipal',
    modalityCode: 6, modalityName: 'Pregão', disputeMode: null, legalBasis: null, processNumber: null,
    status: 'receiving_proposals', publishedAt: now, proposalsOpenAt: now, proposalsCloseAt: now, sessionAt: null,
    estimatedValue: '1000.00', awardedValue: null, confidentialBudget: false, priceRegistration: false,
    meEppBenefit: 'unknown', url: 'https://pncp.gov.br/app/editais/x', contentHash: hash,
    firstSeenAt: now, lastSeenAt: now, createdAt: now, updatedAt: now,
  };
  assert.equal(opportunity.safeParse(base).success, true);
  assert.equal(opportunity.safeParse({ ...base, canonicalKey: '00394460000141-2026-15' }).success, false);
});

test('document: certidão exige companyId e bloco certificate', () => {
  const base = {
    id, companyId: null, opportunityId: id, kind: 'company_certificate', origin: 'upload', title: 'CND',
    sourceUrl: null, storageKey: null, mimeType: 'application/pdf', sizeBytes: 1, sha256: hash, pageCount: 1,
    textStatus: 'pending', textStorageKey: null, uploadedByUserId: id, certificate: null, fetchedAt: null,
    createdAt: now, updatedAt: now,
  };
  assert.equal(document.safeParse(base).success, false);
  assert.equal(document.safeParse({ ...base, kind: 'tender_notice' }).success, true);
});

test('humanReview: rejeição exige comentário; aprovação com mudanças exige correções', () => {
  const base = {
    id, companyId: id, subjectType: 'ai_analysis', subjectId: id, reviewerUserId: id,
    decision: 'rejected', corrections: [], comment: null, createdAt: now,
  };
  assert.equal(humanReview.safeParse(base).success, false);
  assert.equal(humanReview.safeParse({ ...base, comment: 'Prazo errado' }).success, true);
  assert.equal(humanReview.safeParse({ ...base, decision: 'approved_with_changes', comment: 'x' }).success, false);
});

test('searchProfile: minValue <= maxValue', () => {
  const base = {
    id, companyId: id, name: 'TI', includeTerms: ['notebook'], excludeTerms: [], ufs: [], modalityCodes: [],
    minValue: '10.00', maxValue: '5.00', sourceKeys: [], segments: [], cnaeCodes: [], cities: [], minScore: 50, alertChannel: 'none', ownerUserId: id,
    active: true, createdAt: now, updatedAt: now,
  };
  assert.equal(searchProfile.safeParse(base).success, false);
  assert.equal(searchProfile.safeParse({ ...base, maxValue: null }).success, true);
});

test('aiAnalysis aceita análise enfileirada sem resultado', () => {
  const r = aiAnalysis.safeParse({
    id, opportunityId: id, companyId: null, documentIds: [id], kind: 'tender_summary', status: 'queued',
    engine: null, provider: null, model: null, promptVersion: 'v1', resultSchemaVersion: 'v1', inputHash: hash,
    result: null, confidence: null, warnings: [], tokensIn: null, tokensOut: null, costUsd: null, durationMs: null,
    errorCode: null, errorMessage: null, reviewStatus: 'pending_review', requestedByUserId: id, queuedAt: now,
    startedAt: null, finishedAt: null,
  });
  assert.equal(r.success, true, JSON.stringify(r.error?.issues));
});

test('toda fila tem dono válido e payload só com campos declarados', () => {
  for (const name of Object.keys(jobs) as JobName[]) {
    assert.match(jobs[name].owner, /^0[1-4]$/);
  }
  assert.equal(jobs['analysis.run'].payload.safeParse({ analysisId: id }).success, true);
  assert.equal(jobs['analysis.run'].payload.safeParse({}).success, false);
});

test('1.2.0: capacidade — subject e indicadores financeiros só onde fazem sentido', () => {
  const base = {
    id, companyId: id, kind: 'certification', subject: 'professional', name: 'EXIN PDPF', description: '', keywords: [],
    catalogCodes: [], ufs: [], maxContractValue: null, evidenceDocumentId: null, validUntil: null, active: true,
    financialIndicators: null, createdAt: now, updatedAt: now,
  };
  assert.equal(companyCapability.safeParse(base).success, true);
  assert.equal(companyCapability.safeParse({ ...base, kind: 'product' }).success, false, 'professional só em certification/attestation');
  const fin = { referenceDate: '2025-12-31', currentLiquidity: '1.5000', generalLiquidity: '1.2000', generalSolvency: '1.1000', netWorth: '250000.00' };
  assert.equal(companyCapability.safeParse({ ...base, subject: 'company', kind: 'financial_capacity', financialIndicators: fin }).success, true);
  assert.equal(companyCapability.safeParse({ ...base, subject: 'company', kind: 'license', financialIndicators: fin }).success, false);
});

test('1.2.0: resultado de análise validado por kind; nettCategory tem 6 valores', () => {
  assert.equal(nettCategory.options.length, 6);
  assert.equal(parseAnalysisResult('fit_assessment', {}).success, false);
  assert.equal(parseAnalysisResult('tender_summary', {}).success, false);
  assert.equal(parseAnalysisResult('risk_review', { qualquer: 'coisa' }).success, true);
  assert.equal(fitAssessmentResult.shape.schemaVersion.value, 'fit-assessment/1.0.0');
});

test('1.2.0: upserts da normalização derivam dos canônicos', () => {
  for (const k of ['id', 'primarySourceId', 'firstSeenAt', 'lastSeenAt', 'createdAt', 'updatedAt']) assert.equal(k in opportunityUpsert.shape, false, k);
  assert.ok('canonicalKey' in opportunityUpsert.shape && 'contentHash' in opportunityUpsert.shape);
  assert.equal('opportunityId' in opportunityItemUpsert.shape, false);
  assert.equal(documentRef.safeParse({ externalId: '1', kind: 'tender_notice', title: 'Edital', sourceUrl: 'http://x', mimeType: 'application/pdf', publishedAt: null }).success, true);
  assert.equal(documentRef.safeParse({ externalId: '', kind: 'tender_notice', title: 'E', sourceUrl: 'nao-url', mimeType: 'x', publishedAt: null }).success, false);
});

test('1.3.0: fila source.enrich — dono 02 e payload só com sourceRecordId', () => {
  assert.equal(jobs['source.enrich'].owner, '02');
  assert.equal(jobs['source.enrich'].payload.safeParse({ sourceRecordId: id }).success, true);
  assert.equal(jobs['source.enrich'].payload.safeParse({ sourceRecordId: 'x' }).success, false);
  assert.equal(jobs['source.enrich'].payload.safeParse({ sourceRecordId: id, payload: {} }).success, true, 'campos extras são descartados, não aceitos como dado');
  assert.deepEqual(jobs['source.enrich'].payload.parse({ sourceRecordId: id, payload: { a: 1 } }), { sourceRecordId: id });
});

test('1.4.0: filas match.refresh e match.profile e MatchScore.primaryCategory', () => {
  assert.equal(jobs['match.refresh'].owner, '03');
  assert.equal(jobs['match.refresh'].payload.safeParse({}).success, true);
  assert.equal(jobs['match.profile'].owner, '03');
  assert.equal(jobs['match.profile'].payload.safeParse({ searchProfileId: id }).success, true);
  assert.equal(jobs['match.profile'].payload.safeParse({}).success, false);
  const base = {
    id, opportunityId: id, companyId: id, searchProfileId: id, score: 80, factors: [], caps: [], algorithmVersion: 'v1',
    opportunityContentHash: hash, computedAt: now,
  };
  assert.equal(matchScore.safeParse({ ...base, primaryCategory: 'lgpd' }).success, true);
  assert.equal(matchScore.safeParse({ ...base, primaryCategory: null }).success, true);
  assert.equal(matchScore.safeParse({ ...base, primaryCategory: 'inexistente' }).success, false);
  assert.equal(matchScore.safeParse(base).success, false, 'campo obrigatório (pode ser null)');
});

test('1.5.0: source.sync aceita feed opcional (updates|proposals)', () => {
  const base = { sourceKey: 'pncp', mode: 'incremental' as const };
  assert.equal(jobs['source.sync'].payload.safeParse(base).success, true);
  assert.equal(jobs['source.sync'].payload.safeParse({ ...base, feed: 'proposals' }).success, true);
  assert.equal(jobs['source.sync'].payload.safeParse({ ...base, feed: 'outro' }).success, false);
});
