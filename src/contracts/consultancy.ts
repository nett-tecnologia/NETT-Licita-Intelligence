/**
 * Gestão da consultoria (1.8.0): condições comerciais com vigência, mensalidades e comissões.
 * Valores financeiros nunca são assumidos: sem condição comercial vigente não há mensalidade nem comissão.
 */
import { z } from 'zod';
import { decimal, isoDate, isoDateTime, timestamps, uuid } from './common';

export const billingModel = z.enum(['monthly', 'none', 'custom']);
/** percent: % sobre a base · fixed: valor fixo por licitação ganha · percent_plus_fixed · none. */
export const commissionModel = z.enum(['percent', 'fixed', 'percent_plus_fixed', 'none']);
/** Base de cálculo: valor ganho informado no pipeline (proposalValue) ou valor estimado do edital. */
export const commissionBase = z.enum(['won_value', 'estimated_value']);

/** Condição comercial vigente de [validFrom, validTo]. Nova versão fecha a anterior; nunca se edita o passado. */
export const commercialTerms = z.object({
  id: uuid,
  companyId: uuid,
  validFrom: isoDate,
  validTo: isoDate.nullable(),
  billingModel,
  monthlyFee: decimal.nullable(),
  /** Dia de vencimento 1–28. */
  dueDay: z.number().int().min(1).max(28).nullable(),
  commissionModel,
  commissionPercent: decimal.nullable(),
  commissionBase: commissionBase.nullable(),
  commissionFixed: decimal.nullable(),
  /** Prazo em dias para receber a comissão após a vitória (controle de atraso). */
  commissionDueDays: z.number().int().min(0).max(3650).nullable(),
  billingRules: z.string(),
  notes: z.string(),
  createdByUserId: uuid.nullable(),
  ...timestamps,
});
export type CommercialTerms = z.infer<typeof commercialTerms>;

/** Status gravado. O efetivo (a vencer/pendente/atrasado) é derivado da data, ver monthlyFeeEffectiveStatus. */
export const monthlyFeeStatus = z.enum(['open', 'paid', 'cancelled']);
export const monthlyFeeEffectiveStatus = z.enum(['upcoming', 'pending', 'overdue', 'paid', 'cancelled']);

export const monthlyFee = z.object({
  id: uuid,
  companyId: uuid,
  termsId: uuid.nullable(),
  /** Competência: primeiro dia do mês. */
  competence: isoDate,
  dueDate: isoDate,
  amount: decimal,
  discount: decimal,
  surcharge: decimal,
  status: monthlyFeeStatus,
  paidAt: isoDate.nullable(),
  paidAmount: decimal.nullable(),
  notes: z.string(),
  ...timestamps,
});
export type MonthlyFee = z.infer<typeof monthlyFee>;

/** estimated: base sem valor ainda · receivable: a receber · received · reversed (vitória revertida/cancelada). */
export const commissionStatus = z.enum(['estimated', 'receivable', 'received', 'reversed']);

export const commission = z.object({
  id: uuid,
  companyId: uuid,
  trackingId: uuid,
  termsId: uuid.nullable(),
  model: commissionModel,
  base: commissionBase.nullable(),
  baseValue: decimal.nullable(),
  percent: decimal.nullable(),
  fixed: decimal.nullable(),
  amount: decimal.nullable(),
  status: commissionStatus,
  wonAt: isoDateTime,
  dueDate: isoDate.nullable(),
  receivedAt: isoDate.nullable(),
  receivedAmount: decimal.nullable(),
  ...timestamps,
});
export type Commission = z.infer<typeof commission>;

/** Histórico append-only de cada cálculo/ajuste de comissão. */
export const commissionAdjustment = z.object({
  id: uuid,
  commissionId: uuid,
  companyId: uuid,
  reason: z.enum(['created', 'recalculated', 'reversed', 'restored', 'received']),
  previousAmount: decimal.nullable(),
  newAmount: decimal.nullable(),
  actorUserId: uuid.nullable(),
  detail: z.record(z.string(), z.unknown()),
  createdAt: isoDateTime,
});
export type CommissionAdjustment = z.infer<typeof commissionAdjustment>;
