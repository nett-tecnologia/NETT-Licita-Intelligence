/**
 * Habilitação por regras (ADR-026, T-303 sem IA): `analysis.run` executa o motor `fit_assessment`
 * com `engine = local_rules` (nenhum LLM) sobre os documentos públicos já extraídos (T-302) e os dados
 * de habilitação da empresa (cofre de certidões + capacidades, inclusive índices contábeis).
 *
 * Gatilho: cada documento extraído de uma oportunidade pede uma análise para cada empresa ativa que
 * tem MatchScore nela (aderência comercial). Pedido duplicado (já há uma na fila) é ignorado; na
 * execução, entrada igual à da última análise concluída (mesmo inputHash) é cancelada como repetida.
 */
import { createHash } from 'node:crypto';
import { and, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import {
  company as companySchema,
  companyCapability,
  document as documentSchema,
  opportunityItem,
  type Document,
} from '../../contracts';
import type { Db } from '../db';
import { aiAnalyses, companies, companyCapabilities, documents, matchScores, opportunities, opportunityItems, searchProfiles } from '../db/schema';
import type { ObjectStorage } from '../storage';
import { toOpportunity, toSearchProfile } from '../matching/service';
import { readPages } from './extract';
import { runFitAssessment, toAIAnalysis, InvalidFitInput } from './fit';

/** Converte Date → ISO (timestamptz) para validar a linha contra o contrato. */
const isoRow = <T extends Record<string, unknown>>(row: T) =>
  Object.fromEntries(Object.entries(row).map(([k, v]) => [k, v instanceof Date ? v.toISOString() : v]));

const PENDING_HASH = (opportunityId: string, companyId: string) => createHash('sha256').update(`queued:${opportunityId}:${companyId}`).digest('hex');

export type RequestDeps = { db: Db; enqueue: (analysisId: string) => Promise<unknown> };

/** Pede análise de habilitação da oportunidade para as empresas com aderência nela. Devolve quantas foram pedidas. */
export async function requestQualification(deps: RequestDeps, opportunityId: string): Promise<number> {
  const docs = await deps.db.select({ id: documents.id }).from(documents)
    .where(and(eq(documents.opportunityId, opportunityId), isNull(documents.companyId), eq(documents.textStatus, 'extracted')));
  if (!docs.length) return 0;
  const targets = await deps.db.selectDistinct({ companyId: matchScores.companyId }).from(matchScores)
    .innerJoin(companies, eq(companies.id, matchScores.companyId))
    .where(and(eq(matchScores.opportunityId, opportunityId), eq(companies.status, 'active')));
  let requested = 0;
  for (const { companyId } of targets) {
    const [pending] = await deps.db.select({ id: aiAnalyses.id }).from(aiAnalyses).where(and(
      eq(aiAnalyses.opportunityId, opportunityId), eq(aiAnalyses.companyId, companyId), eq(aiAnalyses.kind, 'fit_assessment'), eq(aiAnalyses.status, 'queued'),
    )).limit(1);
    if (pending) continue;
    const [row] = await deps.db.insert(aiAnalyses).values({
      opportunityId, companyId, kind: 'fit_assessment', status: 'queued', engine: 'local_rules',
      documentIds: docs.map((d) => d.id), promptVersion: 'rules', resultSchemaVersion: 'pending', inputHash: PENDING_HASH(opportunityId, companyId),
    }).returning({ id: aiAnalyses.id });
    await deps.enqueue(row!.id);
    requested++;
  }
  return requested;
}

export type RunDeps = { db: Db; storage: ObjectStorage; now?: () => Date };
export type RunOutcome = 'succeeded' | 'repeated' | 'failed' | 'skipped';

export async function runQualification(deps: RunDeps, analysisId: string): Promise<RunOutcome> {
  const { db } = deps;
  const now = deps.now?.() ?? new Date();
  // Reserva a linha: só uma execução sai de queued para running.
  const [row] = await db.update(aiAnalyses).set({ status: 'running', startedAt: now })
    .where(and(eq(aiAnalyses.id, analysisId), eq(aiAnalyses.status, 'queued'), eq(aiAnalyses.kind, 'fit_assessment')))
    .returning();
  if (!row || !row.companyId) return 'skipped';
  const fail = async (code: string, message: string) => {
    await db.update(aiAnalyses).set({ status: 'failed', errorCode: code, errorMessage: message.slice(0, 1000), finishedAt: new Date() }).where(eq(aiAnalyses.id, row.id));
    return 'failed' as const;
  };

  try {
    const [oppRow] = await db.select().from(opportunities).where(eq(opportunities.id, row.opportunityId));
    const [compRow] = await db.select().from(companies).where(eq(companies.id, row.companyId));
    if (!oppRow || !compRow) return await fail('NOT_FOUND', 'Oportunidade ou empresa inexistente');

    const items = (await db.select().from(opportunityItems).where(eq(opportunityItems.opportunityId, oppRow.id))).map((i) => opportunityItem.parse(isoRow(i)));
    const docRows = await db.select().from(documents)
      .where(and(eq(documents.opportunityId, oppRow.id), isNull(documents.companyId), eq(documents.textStatus, 'extracted')));
    const fitDocs = [];
    for (const d of docRows) {
      const pages = await readPages(deps.storage, d);
      if (pages.length) fitDocs.push({ document: documentSchema.parse(isoRow(d)) as Document, pages });
    }
    if (!fitDocs.length) return await fail('NO_DOCUMENTS', 'Nenhum documento com texto extraído');

    const capabilities = (await db.select().from(companyCapabilities).where(and(eq(companyCapabilities.companyId, compRow.id), eq(companyCapabilities.active, true))))
      .map((c) => companyCapability.parse(isoRow(c)));
    const certificates = (await db.select().from(documents).where(and(eq(documents.companyId, compRow.id), eq(documents.kind, 'company_certificate'))))
      .map((d) => documentSchema.parse(isoRow(d)) as Document);
    // Perfil que deu a melhor aderência (para a parte comercial do parecer).
    const [best] = await db.select({ p: searchProfiles }).from(matchScores)
      .innerJoin(searchProfiles, eq(searchProfiles.id, matchScores.searchProfileId))
      .where(and(eq(matchScores.opportunityId, oppRow.id), eq(matchScores.companyId, compRow.id)))
      .orderBy(desc(matchScores.score)).limit(1);

    const result = await runFitAssessment({
      opportunity: toOpportunity(oppRow), items, documents: fitDocs,
      company: companySchema.parse(isoRow(compRow)), capabilities, certificates,
      searchProfile: best ? toSearchProfile(best.p) : null,
    }, { now });

    const [previous] = await db.select({ id: aiAnalyses.id }).from(aiAnalyses).where(and(
      eq(aiAnalyses.opportunityId, oppRow.id), eq(aiAnalyses.companyId, compRow.id), eq(aiAnalyses.kind, 'fit_assessment'),
      eq(aiAnalyses.status, 'succeeded'), eq(aiAnalyses.inputHash, result.inputHash),
    )).limit(1);
    if (previous) {
      await db.update(aiAnalyses).set({ status: 'cancelled', inputHash: result.inputHash, errorCode: 'REPEATED', errorMessage: `Mesma entrada da análise ${previous.id}`, finishedAt: new Date() }).where(eq(aiAnalyses.id, row.id));
      return 'repeated';
    }

    const a = toAIAnalysis(result, {
      id: row.id, requestedByUserId: row.requestedByUserId, queuedAt: row.queuedAt.toISOString(), startedAt: now.toISOString(),
      durationMs: Math.max(0, Date.now() - now.getTime()),
    });
    await db.update(aiAnalyses).set({
      status: 'succeeded', engine: a.engine, documentIds: a.documentIds, promptVersion: a.promptVersion, resultSchemaVersion: a.resultSchemaVersion,
      inputHash: a.inputHash, result: a.result, confidence: a.confidence, warnings: a.warnings, durationMs: a.durationMs, finishedAt: new Date(a.finishedAt!),
    }).where(eq(aiAnalyses.id, row.id));
    return 'succeeded';
  } catch (e) {
    if (e instanceof InvalidFitInput) return fail('INVALID_INPUT', e.message);
    // Falha transitória: devolve à fila para a retentativa do pg-boss.
    await db.update(aiAnalyses).set({ status: 'queued', startedAt: null }).where(eq(aiAnalyses.id, row.id));
    throw e;
  }
}

/** Resumo de habilitação da última análise concluída (para o radar/oportunidade). */
export async function latestQualification(db: Db, companyId: string, opportunityIds: string[]) {
  if (!opportunityIds.length) return new Map<string, { analysisId: string; score: number | null; band: string | null; impediments: string[]; finishedAt: Date | null }>();
  const rows = await db.selectDistinctOn([aiAnalyses.opportunityId], {
    analysisId: aiAnalyses.id, opportunityId: aiAnalyses.opportunityId, finishedAt: aiAnalyses.finishedAt,
    score: sql<number | null>`(${aiAnalyses.result}->'qualification'->>'score')::int`,
    band: sql<string | null>`${aiAnalyses.result}->'qualification'->>'band'`,
    impediments: sql<string[]>`coalesce(array(select jsonb_array_elements_text(${aiAnalyses.result}->'qualification'->'eliminatoryImpediments')), '{}')`,
  }).from(aiAnalyses).where(and(
    eq(aiAnalyses.companyId, companyId), eq(aiAnalyses.kind, 'fit_assessment'), eq(aiAnalyses.status, 'succeeded'), inArray(aiAnalyses.opportunityId, opportunityIds),
  )).orderBy(aiAnalyses.opportunityId, desc(aiAnalyses.finishedAt));
  return new Map(rows.map(({ opportunityId, ...r }) => [opportunityId, r]));
}
