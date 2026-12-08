/**
 * Radar da empresa (T-217): oportunidades com MatchScore da empresa, uma linha por oportunidade (melhor nota
 * entre os perfis ATIVOS), filtros de /opportunities + nota mínima, categoria e perfil. Keyset por (nota, id)
 * ou (encerramento, id). Dados de uma empresa só: o chamador já autorizou `companyId`.
 */
import { and, eq, sql, type SQL } from 'drizzle-orm';
import type { RadarItem, RadarQuery } from '@/contracts/api';
import type { Db } from '../db';
import { matchScores, opportunities, opportunityTrackings, searchProfiles, sources } from '../db/schema';
import { decodeCursor, encodeCursor } from '../sources/read/cursor';
import { opportunityFilters, toOpportunityView } from '../sources/read/opportunities';

const iso = (d: Date | null) => (d ? d.toISOString() : null);

export async function listRadar(db: Db, companyId: string, q: RadarQuery, now = new Date()): Promise<{ items: RadarItem[]; nextCursor: string | null }> {
  // Melhor nota por oportunidade entre os perfis ativos (DISTINCT ON usa match_scores_company_score_idx).
  const best = db
    .selectDistinctOn([matchScores.opportunityId], {
      id: matchScores.id,
      opportunityId: matchScores.opportunityId,
      searchProfileId: matchScores.searchProfileId,
      score: matchScores.score,
      factors: matchScores.factors,
      caps: matchScores.caps,
      primaryCategory: matchScores.primaryCategory,
      computedAt: matchScores.computedAt,
    })
    .from(matchScores)
    .innerJoin(searchProfiles, and(eq(searchProfiles.id, matchScores.searchProfileId), eq(searchProfiles.active, true)))
    .where(and(eq(matchScores.companyId, companyId), q.profileId ? eq(matchScores.searchProfileId, q.profileId) : undefined))
    .orderBy(matchScores.opportunityId, sql`${matchScores.score} desc`, matchScores.computedAt)
    .as('best');

  const closeKey = sql<string>`coalesce(${opportunities.proposalsCloseAt}, 'infinity'::timestamptz)`;
  // Radar só mostra o que ainda recebe proposta, salvo filtro de situação explícito.
  const where: SQL[] = opportunityFilters({ ...q, status: q.status ?? ['published', 'receiving_proposals'] }, now);
  where.push(sql`${best.score} >= ${q.minScore}`);
  if (q.categories) where.push(sql`${best.primaryCategory} in (${sql.join(q.categories.map((c) => sql`${c}`), sql`, `)})`);
  if (!q.includeDiscarded) where.push(sql`${opportunityTrackings.discardedAt} is null`);
  if (q.cursor) {
    const c = decodeCursor(q.cursor, q.sort);
    where.push(
      q.sort === 'score_desc'
        ? sql`(${best.score}, ${opportunities.id}) < (${Number(c.k)}, ${c.id}::uuid)`
        : sql`(${closeKey}, ${opportunities.id}) > (coalesce(${c.k}::timestamptz, 'infinity'::timestamptz), ${c.id}::uuid)`,
    );
  }
  const order = q.sort === 'score_desc' ? [sql`${best.score} desc`, sql`${opportunities.id} desc`] : [sql`${closeKey} asc`, sql`${opportunities.id} asc`];

  const rows = await db
    .select({
      o: opportunities, sourceKey: sources.key, stage: opportunityTrackings.stage,
      mId: best.id, mProfile: best.searchProfileId, mScore: best.score, mFactors: best.factors, mCaps: best.caps, mCategory: best.primaryCategory, mAt: best.computedAt,
    })
    .from(best)
    .innerJoin(opportunities, eq(opportunities.id, best.opportunityId))
    .innerJoin(sources, eq(sources.id, opportunities.primarySourceId))
    .leftJoin(opportunityTrackings, and(eq(opportunityTrackings.companyId, companyId), eq(opportunityTrackings.opportunityId, opportunities.id)))
    .where(and(...where))
    .orderBy(...order)
    .limit(q.limit + 1);

  const page = rows.slice(0, q.limit);
  const last = page.at(-1);
  return {
    items: page.map((r) => ({
      opportunity: toOpportunityView(r.o, r.sourceKey, now),
      match: { id: r.mId, searchProfileId: r.mProfile, score: r.mScore, factors: r.mFactors, caps: r.mCaps, primaryCategory: r.mCategory, computedAt: r.mAt.toISOString() },
      trackingStage: r.stage ?? null,
    })),
    nextCursor:
      rows.length > q.limit && last
        ? encodeCursor({ s: q.sort, k: q.sort === 'score_desc' ? String(last.mScore) : iso(last.o.proposalsCloseAt), id: last.o.id })
        : null,
  };
}
