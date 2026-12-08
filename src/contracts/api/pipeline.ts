/** DTOs do pipeline persistido (T-406): /api/v1/companies/{cid}/trackings. */
import { z } from 'zod';
import { opportunityTracking, pipelineStage } from '../company';
import { decimal, uuid } from '../common';
import { opportunityView } from './opportunities';

export const trackingView = opportunityTracking.extend({ opportunity: opportunityView });
export type TrackingView = z.infer<typeof trackingView>;
export const trackingList = z.object({ items: z.array(trackingView) });

/** Acompanhar (ou reativar) uma oportunidade. Aceita o id interno ou a chave canônica (ex.: `pncp:{cnpj}-{ano}-{seq}`). */
export const trackingCreate = z
  .object({
    opportunityId: uuid.optional(),
    canonicalKey: z.string().regex(/^[a-z0-9_]{2,20}:[A-Za-z0-9._-]{3,120}$/).optional(),
    stage: z.enum(['triage', 'analysis', 'documentation']).default('triage'),
    /** true = descartar do radar (cria o acompanhamento já descartado). */
    discarded: z.boolean().default(false),
    /** De onde veio: `radar` (com o perfil de busca usado) ou `manual`. Aderência e parâmetros são lidos no servidor. */
    origin: z.enum(['radar', 'manual']).default('manual'),
    searchProfileId: uuid.optional(),
  })
  .strict()
  .refine((v) => Boolean(v.opportunityId) !== Boolean(v.canonicalKey), { message: 'Informe opportunityId OU canonicalKey', path: ['opportunityId'] });
export type TrackingCreate = z.output<typeof trackingCreate>;

export const trackingPatch = z
  .object({
    stage: pipelineStage.optional(),
    notes: z.string().max(10_000).optional(),
    proposalValue: decimal.nullable().optional(),
    outcome: z.enum(['won', 'lost', 'withdrawn']).nullable().optional(),
    discarded: z.boolean().optional(),
    /**
     * Para avançar a `proposal` ou além é preciso uma decisão humana de disputar (HumanReview bid_decision).
     * `true` registra essa decisão em nome de quem move o card; alternativamente informe `bidDecisionReviewId`.
     */
    decideToBid: z.boolean().optional(),
    bidDecisionReviewId: uuid.optional(),
  })
  .strict();
export type TrackingPatch = z.output<typeof trackingPatch>;
