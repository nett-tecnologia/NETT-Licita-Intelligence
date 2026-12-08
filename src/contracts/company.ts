/**
 * CompanyCapability, SearchProfile e OpportunityTracking — dados PRIVADOS da empresa (company_id obrigatório).
 * CompanyCapability/SearchProfile: API do agente 03. OpportunityTracking (pipeline): API do agente 04.
 */
import { z } from 'zod';
import { decimal, isoDate, isoDateTime, timestamps, uf, uuid } from './common';

/* --------------------------- CompanyCapability --------------------------- */

export const capabilityKind = z.enum([
  'product',
  'service',
  'certification',
  'technical_attestation',
  'license',
  'geographic_coverage',
  'financial_capacity',
]);

/** Quem possui a capacidade: a empresa ou um profissional dela (certificação pessoal, ex.: EXIN PDPF). */
export const capabilitySubject = z.enum(['company', 'professional']);

/** Indicadores contábeis exigidos em habilitação econômico-financeira. Decimais em string. */
export const financialIndicators = z.object({
  /** Fim do exercício a que os indicadores se referem. */
  referenceDate: isoDate,
  currentLiquidity: decimal.nullable(),
  generalLiquidity: decimal.nullable(),
  generalSolvency: decimal.nullable(),
  netWorth: decimal.nullable(),
});
export type FinancialIndicators = z.infer<typeof financialIndicators>;

export const companyCapability = z
  .object({
    id: uuid,
    companyId: uuid,
    kind: capabilityKind,
    /** 1.2.0. `professional` só faz sentido para `certification`/`technical_attestation`. */
    subject: capabilitySubject,
    name: z.string().min(1),
    description: z.string(),
    keywords: z.array(z.string().min(1)),
    /** Códigos CATMAT/CATSER quando conhecidos. */
    catalogCodes: z.array(z.string()),
    ufs: z.array(uf),
    maxContractValue: decimal.nullable(),
    /** Documento que comprova (atestado, certidão, licença). */
    evidenceDocumentId: uuid.nullable(),
    validUntil: isoDate.nullable(),
    active: z.boolean(),
    /** 1.2.0. Preenchido somente quando kind = 'financial_capacity'. */
    financialIndicators: financialIndicators.nullable(),
    ...timestamps,
  })
  .refine((c) => c.financialIndicators === null || c.kind === 'financial_capacity', {
    message: 'financialIndicators só vale para kind = financial_capacity',
  })
  .refine((c) => c.subject === 'company' || c.kind === 'certification' || c.kind === 'technical_attestation', {
    message: "subject 'professional' só vale para certification ou technical_attestation",
  });
export type CompanyCapability = z.infer<typeof companyCapability>;

/* ----------------------------- SearchProfile ----------------------------- */

/** Evolução do `PerfilAderencia` do LicitaFlow, agora no servidor e por empresa. */
export const searchProfile = z
  .object({
    id: uuid,
    companyId: uuid,
    name: z.string().min(1),
    includeTerms: z.array(z.string().min(1)).min(1),
    excludeTerms: z.array(z.string().min(1)),
    /** Vazio = abrangência nacional. */
    ufs: z.array(uf),
    modalityCodes: z.array(z.number().int()),
    minValue: decimal.nullable(),
    maxValue: decimal.nullable(),
    /** Vazio = todas as fontes habilitadas. */
    sourceKeys: z.array(z.string()),
    /** Parâmetros próprios do cliente (1.8.0): segmentos de interesse, CNAEs e municípios. */
    segments: z.array(z.string().min(1)),
    cnaeCodes: z.array(z.string().regex(/^\d{4,7}(-?\d)?(\/\d{2})?$/)),
    cities: z.array(z.string().min(1)),
    /** Nota mínima para entrar no radar e gerar alerta. */
    minScore: z.number().int().min(0).max(100),
    alertChannel: z.enum(['none', 'in_app', 'email']),
    ownerUserId: uuid,
    active: z.boolean(),
    ...timestamps,
  })
  .refine((p) => p.minValue === null || p.maxValue === null || Number(p.minValue) <= Number(p.maxValue), {
    message: 'minValue deve ser <= maxValue',
  });
export type SearchProfile = z.infer<typeof searchProfile>;

/* --------------------------- OpportunityTracking ------------------------- */

/** Etapas herdadas do pipeline do LicitaFlow. */
export const pipelineStage = z.enum(['triage', 'analysis', 'documentation', 'proposal', 'dispute', 'result']);

export const trackingOrigin = z.enum(['radar', 'manual', 'legacy']);

export const opportunityTracking = z.object({
    id: uuid,
  companyId: uuid,
  opportunityId: uuid,
  stage: pipelineStage,
  assignedConsultantId: uuid.nullable(),
  proposalValue: decimal.nullable(),
  outcome: z.enum(['won', 'lost', 'withdrawn']).nullable(),
  /** HumanReview(subjectType = bid_decision) que autorizou disputar. Obrigatório a partir de `proposal`. */
  bidDecisionReviewId: uuid.nullable(),
  notes: z.string(),
  discardedAt: isoDateTime.nullable(),
  /** Rastreabilidade da inclusão (1.8.0): quem, de onde e com quais parâmetros/aderência. */
  addedByUserId: uuid.nullable(),
  origin: trackingOrigin,
  searchProfileId: uuid.nullable(),
  matchScoreAtAdd: z.number().int().min(0).max(100).nullable(),
  /** Parâmetros do perfil de busca no momento da inclusão (cópia, para auditoria). */
  searchSnapshot: z.record(z.string(), z.unknown()).nullable(),
  ...timestamps,
});
export type OpportunityTracking = z.infer<typeof opportunityTracking>;
