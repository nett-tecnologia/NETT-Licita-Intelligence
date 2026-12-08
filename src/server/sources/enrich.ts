/**
 * `source.enrich` (T-211, ADR-021): retenta o enriquecimento (itens e arquivos) de um SourceRecord que casou com
 * um SearchProfile mas ficou só com a listagem porque a fonte falhou. Grava uma NOVA versão enriquecida (a antiga
 * nunca é alterada) e enfileira `source.normalize` na mesma transação. Idempotente: se já existe versão
 * enriquecida mais nova do mesmo externalId, não faz nada. Esgotadas as tentativas, registra AuditEvent.
 */
import { and, desc, eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import type { Pool } from 'pg';
import type { PgBoss } from 'pg-boss';
import { recordAudit } from '../audit';
import * as s from '../db/schema';
import { enqueueWith } from '../jobs/enqueue';
import type { SyncableConnector } from './connector';
import { payloadHash } from './sync';

export type EnrichDeps = { pool: Pool; boss: PgBoss; connectors: ReadonlyMap<string, SyncableConnector> };
export type EnrichOutcome = 'enriched' | 'already_enriched' | 'superseded' | 'not_found' | 'unsupported';

export async function enrichSourceRecord(deps: EnrichDeps, sourceRecordId: string): Promise<EnrichOutcome> {
  const db = drizzle(deps.pool, { schema: s, casing: 'snake_case' });
  const [rec] = await db
    .select({ r: s.sourceRecords, sourceKey: s.sources.key })
    .from(s.sourceRecords)
    .innerJoin(s.sources, eq(s.sources.id, s.sourceRecords.sourceId))
    .where(eq(s.sourceRecords.id, sourceRecordId))
    .limit(1);
  if (!rec) return 'not_found';
  const connector = deps.connectors.get(rec.sourceKey);
  if (!connector?.enrich) return 'unsupported';
  if (connector.isEnriched?.(rec.r.payload)) return 'already_enriched';

  // Só a versão mais recente interessa: se a fonte já trouxe outra depois, o sync cuida dela.
  const [latest] = await db
    .select({ id: s.sourceRecords.id, payload: s.sourceRecords.payload })
    .from(s.sourceRecords)
    .where(and(eq(s.sourceRecords.sourceId, rec.r.sourceId), eq(s.sourceRecords.externalId, rec.r.externalId)))
    .orderBy(desc(s.sourceRecords.fetchedAt))
    .limit(1);
  if (latest && latest.id !== rec.r.id) return connector.isEnriched?.(latest.payload) ? 'already_enriched' : 'superseded';

  const enriched = await connector.enrich(rec.r.payload); // erro → pg-boss retenta (3x com backoff)
  const client = await deps.pool.connect();
  try {
    await client.query('begin');
    const tx = drizzle(client, { schema: s, casing: 'snake_case' });
    const [inserted] = await tx
      .insert(s.sourceRecords)
      .values({ sourceId: rec.r.sourceId, externalId: rec.r.externalId, payload: enriched, payloadHash: payloadHash(enriched) })
      .onConflictDoNothing({ target: [s.sourceRecords.sourceId, s.sourceRecords.externalId, s.sourceRecords.payloadHash] })
      .returning({ id: s.sourceRecords.id });
    if (inserted) await enqueueWith(deps.boss, 'source.normalize', { sourceRecordId: inserted.id }, { tx: client });
    await client.query('commit');
  } catch (error) {
    await client.query('rollback');
    throw error;
  } finally {
    client.release();
  }
  return 'enriched';
}

/** Última tentativa falhou: a oportunidade fica só com a listagem (visível, sem itens). */
export async function recordEnrichGaveUp(pool: Pool, sourceRecordId: string, message: string) {
  const db = drizzle(pool, { schema: s, casing: 'snake_case' });
  await recordAudit(db, {
    action: 'source.enrich', outcome: 'failure', actorType: 'job', entityType: 'source_record', entityId: sourceRecordId,
    metadata: { error: message.slice(0, 300) },
  });
}
