/**
 * Handlers registrados no worker. Os de outros agentes (03, 04) entram aqui via PR deles,
 * importando de seus módulos. Filas sem handler acumulam até o dono registrar.
 */
import type { Pool } from 'pg';
import type { PgBoss } from 'pg-boss';
import { JOB_DEFAULTS } from '@/contracts/jobs';
import type { SyncableConnector } from '../sources/connector';
import { markNormalizationError, normalizeSourceRecord } from '../sources/normalize-record';
import { ComprasGovConnector } from '../sources/comprasgov/connector';
import { PncpConnector } from '../sources/pncp/connector';
import { enrichSourceRecord, recordEnrichGaveUp } from '../sources/enrich';
import { syncSource, type SyncLimits } from '../sources/sync';
import { drizzle } from 'drizzle-orm/node-postgres';
import { schema } from '../db';
import { fanOutProfile, refreshOpenOpportunities, scoreOpportunity } from '../matching';
import { enqueueWith } from './enqueue';
import { getStorage, type ObjectStorage } from '../storage';
import { fetchDocument } from '../sources/documents/fetch';
import { extractDocumentText } from '../analysis/extract';
import { requestQualification, runQualification } from '../analysis/qualification-run';
import { JobRegistry } from './registry';

export type HandlerDeps = {
  pool: Pool;
  boss: PgBoss;
  connectors?: ReadonlyMap<string, SyncableConnector>;
  limits?: Partial<SyncLimits>;
  /** Padrão: S3 do ambiente (lido só quando um handler de documento roda). */
  storage?: ObjectStorage;
};

export function defaultConnectors(): ReadonlyMap<string, SyncableConnector> {
  const modalities = (process.env.PNCP_MODALITIES ?? '4,6,8')
    .split(',')
    .map(Number)
    .filter((n) => Number.isInteger(n) && n > 0);
  const pncp = new PncpConnector({ modalities });
  const map = new Map<string, SyncableConnector>([[pncp.key, pncp]]);
  // T-205 (ADR-020): Compras.gov.br funde pela chave do PNCP. Desligável com COMPRASGOV_MODALITIES vazio.
  const cg = (process.env.COMPRASGOV_MODALITIES ?? '3,5,6').split(',').map(Number).filter((n) => Number.isInteger(n) && n > 0);
  if (cg.length) {
    const comprasgov = new ComprasGovConnector({ modalities: cg });
    map.set(comprasgov.key, comprasgov);
  }
  return map;
}

export function buildRegistry(deps: HandlerDeps): JobRegistry {
  const connectors = deps.connectors ?? defaultConnectors();
  const db = () => drizzle(deps.pool, { schema, casing: 'snake_case' });
  const storage = () => deps.storage ?? getStorage();
  const askQualification = (opportunityId: string) =>
    requestQualification({ db: db(), enqueue: (analysisId) => enqueueWith(deps.boss, 'analysis.run', { analysisId }) }, opportunityId);
  return new JobRegistry()
    .register('source.sync', async (payload) => {
      await syncSource({ pool: deps.pool, boss: deps.boss, connectors, limits: deps.limits }, payload);
    })
    // T-211 (ADR-021): retentativa do enriquecimento que falhou na fonte.
    .register('source.enrich', async ({ sourceRecordId }, ctx) => {
      try {
        await enrichSourceRecord({ pool: deps.pool, boss: deps.boss, connectors }, sourceRecordId);
      } catch (error) {
        if (ctx.retryCount >= JOB_DEFAULTS.retryLimit) await recordEnrichGaveUp(deps.pool, sourceRecordId, error instanceof Error ? error.message : String(error));
        throw error;
      }
    })
    .register('source.normalize', async ({ sourceRecordId }, ctx) => {
      try {
        await normalizeSourceRecord({ pool: deps.pool, boss: deps.boss, connectors }, sourceRecordId);
      } catch (error) {
        // Última tentativa: registra o erro no SourceRecord (fica visível e reprocessável).
        if (ctx.retryCount >= JOB_DEFAULTS.retryLimit) await markNormalizationError(deps.pool, sourceRecordId, error instanceof Error ? error.message : String(error));
        throw error;
      }
    })
    // Agente 03 (T-305): uma nota por SearchProfile ativo; idempotente (mesmo hash/versão/perfil → não regrava).
    .register('match.score', async (payload) => {
      const run = await scoreOpportunity(db(), payload);
      // ADR-026: com aderência gravada e edital já extraído, pede a habilitação por regras.
      if (run.written > 0 || run.skipped > 0) await askQualification(payload.opportunityId);
    })
    // T-203 / T-302 / T-303 (ADR-026, sem IA): baixa → extrai texto → habilitação por regras.
    .register('document.fetch', async ({ documentId }) => {
      await fetchDocument({ db: db(), storage: storage(), enqueueExtract: (id) => enqueueWith(deps.boss, 'document.extract', { documentId: id }) }, documentId);
    })
    .register('document.extract', async ({ documentId }) => {
      await extractDocumentText({ db: db(), storage: storage(), onExtracted: async (d) => d.opportunityId && askQualification(d.opportunityId) }, documentId);
    })
    .register('analysis.run', async ({ analysisId }) => {
      await runQualification({ db: db(), storage: storage() }, analysisId);
    })
    // Agente 03 (contratos 1.4.0, ADR-025): só enfileiram match.score; quem pontua é o match.score.
    .register('match.refresh', async () => {
      await refreshOpenOpportunities({ db: drizzle(deps.pool, { schema, casing: 'snake_case' }), enqueue: (p) => enqueueWith(deps.boss, 'match.score', p) });
    })
    .register('match.profile', async ({ searchProfileId }) => {
      await fanOutProfile({ db: drizzle(deps.pool, { schema, casing: 'snake_case' }), enqueue: (p) => enqueueWith(deps.boss, 'match.score', p) }, searchProfileId);
    });
}

/** Agendamentos do agente 02 (cron em America/Sao_Paulo). Desligáveis com valor vazio. */
export function sourceSchedules(env: Record<string, string | undefined> = process.env) {
  const out: Array<{ name: 'source.sync'; cron: string; data: { sourceKey: string; mode: 'incremental' | 'backfill'; feed?: 'proposals' } }> = [];
  // ADR-023/T-213: propostas abertas. Cada execução anda até 10 min (SOURCE_SYNC_TIME_BUDGET_MS) e salva o cursor;
  // a varredura completa leva algumas execuções e recomeça ao terminar.
  const proposals = env.SOURCE_PROPOSALS_CRON ?? '37 * * * *';
  const incremental = env.SOURCE_SYNC_CRON ?? '7 * * * *';
  const backfill = env.SOURCE_BACKFILL_CRON ?? '17 4 * * *';
  if (incremental) out.push({ name: 'source.sync', cron: incremental, data: { sourceKey: 'pncp', mode: 'incremental' } });
  if (backfill) out.push({ name: 'source.sync', cron: backfill, data: { sourceKey: 'pncp', mode: 'backfill' } });
  const comprasgov = env.SOURCE_COMPRASGOV_CRON ?? '47 */3 * * *';
  if (comprasgov) out.push({ name: 'source.sync', cron: comprasgov, data: { sourceKey: 'comprasgov', mode: 'incremental' } });
  if (proposals) out.push({ name: 'source.sync', cron: proposals, data: { sourceKey: 'pncp', mode: 'incremental', feed: 'proposals' } });
  return out;
}
