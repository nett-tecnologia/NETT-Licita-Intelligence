/**
 * Comissões sobre licitações ganhas (1.8.0).
 *
 * Regras:
 *  - Calculada com a CondiçãoComercial vigente na data da vitória (nunca um percentual global). Sem condição
 *    vigente, ou com modelo `none`, não há comissão (decisão documentada: não assumir valores).
 *  - Base `won_value` = valor ganho informado no pipeline (`proposalValue`); `estimated_value` = valor estimado
 *    do edital. Base ausente => comissão `estimated` sem valor, recalculada quando a base chegar.
 *  - Mudança do valor da licitação recalcula com a MESMA condição (a da vitória) e registra o ajuste.
 *  - Deixar de ser `won` reverte (status `reversed`) sem apagar nada; voltar a `won` restaura.
 *  - Comissão já recebida não é recalculada automaticamente (o ajuste fica registrado como pendência).
 *  - Cada passo grava `commission_adjustments` (append-only) e `audit_events`.
 */
import { and, desc, eq, gte, isNull, lte, or } from 'drizzle-orm';
import { recordAudit } from '../audit';
import type { Db } from '../db';
import { commercialTerms, commissionAdjustments, commissions, opportunities } from '../db/schema';
import { eqMoney, percentOf, sum } from './money';
import { addDays, todayBr } from './dates';

type Tx = Pick<Db, 'select' | 'insert' | 'update'>;
type Terms = typeof commercialTerms.$inferSelect;
type Tracking = { id: string; companyId: string; opportunityId: string; outcome: 'won' | 'lost' | 'withdrawn' | null; proposalValue: string | null };

export async function termsAt(tx: Tx, companyId: string, day: string): Promise<Terms | null> {
  const [t] = await tx
    .select()
    .from(commercialTerms)
    .where(and(eq(commercialTerms.companyId, companyId), lte(commercialTerms.validFrom, day), or(isNull(commercialTerms.validTo), gte(commercialTerms.validTo, day))))
    .orderBy(desc(commercialTerms.validFrom))
    .limit(1);
  return t ?? null;
}

export type Calc = { base: Terms['commissionBase']; baseValue: string | null; percent: string | null; fixed: string | null; amount: string | null };

/** Cálculo puro a partir da condição e dos valores disponíveis. */
export function calculate(terms: Pick<Terms, 'commissionModel' | 'commissionPercent' | 'commissionBase' | 'commissionFixed'>, values: { wonValue: string | null; estimatedValue: string | null }): Calc {
  const base = terms.commissionBase;
  const baseValue = base === 'won_value' ? values.wonValue : base === 'estimated_value' ? values.estimatedValue : null;
  const pct = terms.commissionPercent;
  const fixed = terms.commissionFixed;
  switch (terms.commissionModel) {
    case 'percent':
      return { base, baseValue, percent: pct, fixed: null, amount: baseValue && pct ? percentOf(baseValue, pct) : null };
    case 'fixed':
      return { base: null, baseValue: null, percent: null, fixed, amount: fixed ? sum(fixed) : null };
    case 'percent_plus_fixed':
      return { base, baseValue, percent: pct, fixed, amount: baseValue && pct && fixed ? sum(percentOf(baseValue, pct), fixed) : null };
    default:
      return { base: null, baseValue: null, percent: null, fixed: null, amount: null };
  }
}

/**
 * Mantém a comissão coerente com o acompanhamento depois de uma alteração (chamar na MESMA transação).
 * `actorUserId` = quem alterou o pipeline.
 */
export async function syncCommission(tx: Tx, tracking: Tracking, actorUserId: string | null, now = new Date()): Promise<void> {
  const [existing] = await tx.select().from(commissions).where(eq(commissions.trackingId, tracking.id)).limit(1);
  const [opp] = await tx.select({ estimatedValue: opportunities.estimatedValue }).from(opportunities).where(eq(opportunities.id, tracking.opportunityId)).limit(1);
  const values = { wonValue: tracking.proposalValue, estimatedValue: opp?.estimatedValue ?? null };
  const audit = (action: string, commissionId: string, metadata: Record<string, unknown>) =>
    recordAudit(tx, { action, outcome: 'success', actorUserId, companyId: tracking.companyId, entityType: 'commission', entityId: commissionId, metadata });
  const adjust = (commissionId: string, reason: 'created' | 'recalculated' | 'reversed' | 'restored', previousAmount: string | null, newAmount: string | null, detail: Record<string, unknown>) =>
    tx.insert(commissionAdjustments).values({ commissionId, companyId: tracking.companyId, reason, previousAmount, newAmount, actorUserId, detail });

  if (tracking.outcome !== 'won') {
    if (existing && existing.status !== 'reversed') {
      await tx.update(commissions).set({ status: 'reversed', updatedAt: now }).where(eq(commissions.id, existing.id));
      await adjust(existing.id, 'reversed', existing.amount, '0', { outcome: tracking.outcome, previousStatus: existing.status });
      await audit('commission.reversed', existing.id, { trackingId: tracking.id, previousAmount: existing.amount, outcome: tracking.outcome });
    }
    return;
  }

  if (!existing) {
    const day = todayBr(now);
    const terms = await termsAt(tx, tracking.companyId, day);
    if (!terms || terms.commissionModel === 'none') {
      await recordAudit(tx, { action: 'commission.not_applicable', outcome: 'success', actorUserId, companyId: tracking.companyId, entityType: 'opportunity_tracking', entityId: tracking.id, metadata: { reason: terms ? 'model_none' : 'no_terms', day } });
      return;
    }
    const c = calculate(terms, values);
    const [row] = await tx
      .insert(commissions)
      .values({
        companyId: tracking.companyId, trackingId: tracking.id, termsId: terms.id, model: terms.commissionModel, ...c,
        status: c.amount === null ? 'estimated' : 'receivable', wonAt: now,
        dueDate: terms.commissionDueDays !== null ? addDays(day, terms.commissionDueDays) : null,
      })
      .returning({ id: commissions.id });
    await adjust(row!.id, 'created', null, c.amount, { termsId: terms.id, ...c });
    await audit('commission.created', row!.id, { trackingId: tracking.id, termsId: terms.id, amount: c.amount, base: c.base, baseValue: c.baseValue, percent: c.percent, fixed: c.fixed });
    return;
  }

  if (existing.status === 'received') {
    // Recebida: não altera o valor; registra a divergência para conferência.
    const terms = existing.termsId ? (await tx.select().from(commercialTerms).where(eq(commercialTerms.id, existing.termsId)).limit(1))[0] : undefined;
    const c = terms ? calculate(terms, values) : null;
    if (c && !eqMoney(c.amount, existing.amount)) await audit('commission.divergence_after_receipt', existing.id, { recorded: existing.amount, recalculated: c.amount });
    return;
  }

  const [terms] = existing.termsId ? await tx.select().from(commercialTerms).where(eq(commercialTerms.id, existing.termsId)).limit(1) : [];
  const c = terms ? calculate(terms, values) : { base: existing.base, baseValue: existing.baseValue, percent: existing.percent, fixed: existing.fixed, amount: existing.amount };
  const restoring = existing.status === 'reversed';
  const changed = !eqMoney(c.amount, existing.amount) || !eqMoney(c.baseValue, existing.baseValue);
  if (!restoring && !changed) return;
  await tx
    .update(commissions)
    .set({ ...c, status: c.amount === null ? 'estimated' : 'receivable', updatedAt: now })
    .where(eq(commissions.id, existing.id));
  const reason = restoring ? 'restored' : 'recalculated';
  await adjust(existing.id, reason, restoring ? '0' : existing.amount, c.amount, { baseValue: c.baseValue, previousBaseValue: existing.baseValue });
  await audit(`commission.${reason}`, existing.id, { trackingId: tracking.id, previousAmount: existing.amount, amount: c.amount, baseValue: c.baseValue });
}

/** Registra o recebimento (total ou parcial) de uma comissão. */
export async function receiveCommission(tx: Tx, input: { companyId: string; commissionId: string; receivedAt: string; receivedAmount: string; actorUserId: string }, now = new Date()) {
  const [c] = await tx.select().from(commissions).where(and(eq(commissions.id, input.commissionId), eq(commissions.companyId, input.companyId))).limit(1);
  if (!c) return null;
  if (c.status === 'reversed') throw new Error('REVERSED');
  await tx.update(commissions).set({ status: 'received', receivedAt: input.receivedAt, receivedAmount: input.receivedAmount, updatedAt: now }).where(eq(commissions.id, c.id));
  await tx.insert(commissionAdjustments).values({ commissionId: c.id, companyId: c.companyId, reason: 'received', previousAmount: c.amount, newAmount: c.amount, actorUserId: input.actorUserId, detail: { receivedAt: input.receivedAt, receivedAmount: input.receivedAmount } });
  await recordAudit(tx, { action: 'commission.received', outcome: 'success', actorUserId: input.actorUserId, companyId: c.companyId, entityType: 'commission', entityId: c.id, metadata: { receivedAt: input.receivedAt, receivedAmount: input.receivedAmount, amount: c.amount } });
  return c.id;
}
