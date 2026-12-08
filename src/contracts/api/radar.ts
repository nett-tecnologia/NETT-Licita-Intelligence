/**
 * DTOs de GET /api/v1/companies/{cid}/radar (T-217): oportunidades com a nota de aderência da empresa.
 * Uma linha por oportunidade (a melhor nota entre os perfis ativos), ordenada por nota.
 */
import { z } from 'zod';
import { matchScore } from '../analysis';
import { pipelineStage } from '../company';
import { nettCategory } from '../fit';
import { pageOf, uuid } from '../common';
import { opportunityListQuery, opportunityView } from './opportunities';

export const radarQuery = opportunityListQuery.omit({ sort: true }).extend({
  minScore: z.coerce.number().int().min(0).max(100).default(0),
  categories: z
    .preprocess((v) => (typeof v === 'string' ? v.split(',').map((x) => x.trim()).filter(Boolean) : v), z.array(nettCategory).min(1).max(6))
    .optional(),
  profileId: uuid.optional(),
  /** Inclui as já descartadas no pipeline (padrão: ocultas). */
  includeDiscarded: z.preprocess((v) => v === 'true' || v === '1' || v === true, z.boolean()).default(false),
  sort: z.enum(['score_desc', 'close_asc']).default('score_desc'),
});
export type RadarQuery = z.infer<typeof radarQuery>;

export const radarItem = z.object({
  opportunity: opportunityView,
  match: matchScore.pick({ id: true, searchProfileId: true, score: true, factors: true, caps: true, primaryCategory: true, computedAt: true }),
  /** Etapa no pipeline da empresa, se acompanhada. */
  trackingStage: pipelineStage.nullable(),
});
export type RadarItem = z.infer<typeof radarItem>;
export const radarPage = pageOf(radarItem);
