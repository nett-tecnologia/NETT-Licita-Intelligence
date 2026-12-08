/**
 * Mensalidades (1.8.0). Geradas por competência a partir da condição comercial VIGENTE naquela competência
 * (modelo `monthly`); gerar de novo não duplica nem altera mensalidades existentes (únicas por empresa+competência).
 *
 * Situação efetiva (derivada, nunca gravada como "atrasado"):
 *   paid / cancelled  → como gravado;
 *   open, vencimento < hoje            → overdue  (atrasado);
 *   open, vencimento em até 7 dias     → pending  (pendente: próxima do vencimento);
 *   open, vencimento depois de 7 dias  → upcoming (a vencer).
 * Valor devido = amount − discount + surcharge. Pagamento registra data e valor efetivamente recebido.
 */
import { and, asc, desc, eq, gte, inArray, lte, sql, type SQL } from 'drizzle-orm';
import { recordAudit } from '../audit';
import type { Session } from '../auth/session';
import type { Db } from '../db';
import { commercialTerms, companies, monthlyFees } from '../db/schema';
import { conflict, notFound } from '../http/errors';
import type { RequestContext } from '../http/request';
import { requireFinance } from './clients';
import { addDays, dueDateIn, nextMonth, todayBr } from './dates';
import { sub, sum } from './money';

export const DUE_SOON_DAYS = 7;
type Fee = typeof monthlyFees.$inferSelect;
export type FeeStatus = 'upcoming' | 'pending' | 'overdue' | 'paid' | 'cancelled';

export function feeStatus(f: Pick<Fee, 'status' | 'dueDate'>, today: string): FeeStatus {
  if (f.status === 'paid' || f.status === 'cancelled') return f.status;
  if (f.dueDate < today) return 'overdue';
  if (f.dueDate <= addDays(today, DUE_SOON_DAYS)) return 'pending';
  return 'upcoming';
}

/** Condição SQL equivalente a feeStatus (testada contra a função JS). */
export function feeStatusCondition(status: FeeStatus, today: string): SQL {
  const soon = addDays(today, DUE_SOON_DAYS);
  switch (status) {
    case 'paid':
    case 'cancelled':
      return eq(monthlyFees.status, status);
    case 'overdue':
      return sql`${monthlyFees.status} = 'open' and ${monthlyFees.dueDate} < ${today}`;
    case 'pending':
      return sql`${monthlyFees.status} = 'open' and ${monthlyFees.dueDate} >= ${today} and ${monthlyFees.dueDate} <= ${soon}`;
    case 'upcoming':
      return sql`${monthlyFees.status} = 'open' and ${monthlyFees.dueDate} > ${soon}`;
  }
}

export const amountDue = (f: Pick<Fee, 'amount' | 'discount' | 'surcharge'>) => sub(sum(f.amount, f.surcharge), f.discount);

export const feeView = (f: Fee, today: string, companyName?: string) => ({
  ...f,
  companyName: companyName ?? null,
  amountDue: amountDue(f),
  effectiveStatus: feeStatus(f, today),
  createdAt: f.createdAt.toISOString(),
  updatedAt: (f.updatedAt ?? f.createdAt).toISOString(),
});

/** Gera as mensalidades de [from, to] (YYYY-MM) para uma empresa ou para todas as ativas com cobrança mensal. */
export async function generateFees(db: Db, s: Session, input: { from: string; to: string; companyId?: string }, ctx: RequestContext) {
  requireFinance(s);
  const start = `${input.from}-01`;
  const end = `${input.to}-01`;
  const comps: string[] = [];
  for (let c = start; c <= end && comps.length < 36; c = nextMonth(c)) comps.push(c);
  const targets = await db
    .select({ id: companies.id })
    .from(companies)
    .where(and(eq(companies.status, 'active'), input.companyId ? eq(companies.id, input.companyId) : undefined));
  if (input.companyId && !targets.length) throw notFound('Cliente não encontrado ou inativo.');
  let created = 0;
  let skipped = 0;
  await db.transaction(async (tx) => {
    for (const { id: companyId } of targets) {
      for (const competence of comps) {
        // Condição vigente na competência (no 1º dia do mês).
        const [t] = await tx
          .select()
          .from(commercialTerms)
          .where(and(eq(commercialTerms.companyId, companyId), lte(commercialTerms.validFrom, competence), sql`(${commercialTerms.validTo} is null or ${commercialTerms.validTo} >= ${competence})`))
          .orderBy(desc(commercialTerms.validFrom))
          .limit(1);
        if (!t || t.billingModel !== 'monthly' || t.monthlyFee === null || t.dueDay === null) {
          skipped += 1;
          continue;
        }
        const [row] = await tx
          .insert(monthlyFees)
          .values({ companyId, termsId: t.id, competence, dueDate: dueDateIn(competence, t.dueDay), amount: t.monthlyFee })
          .onConflictDoNothing()
          .returning({ id: monthlyFees.id });
        if (row) {
          created += 1;
          await recordAudit(tx, { action: 'monthly_fee.created', outcome: 'success', actorUserId: s.user.id, companyId, entityType: 'monthly_fee', entityId: row.id, ...ctx, metadata: { competence, amount: t.monthlyFee, termsId: t.id } });
        } else skipped += 1;
      }
    }
  });
  return { created, skipped, competences: comps.length, companies: targets.length };
}

export async function listFees(db: Db, s: Session, q: { companyId?: string; competenceFrom?: string; competenceTo?: string; status?: FeeStatus }, now = new Date()) {
  requireFinance(s);
  const today = todayBr(now);
  const rows = await db
    .select({ f: monthlyFees, name: companies.legalName })
    .from(monthlyFees)
    .innerJoin(companies, eq(companies.id, monthlyFees.companyId))
    .where(
      and(
        q.companyId ? eq(monthlyFees.companyId, q.companyId) : undefined,
        q.competenceFrom ? gte(monthlyFees.competence, `${q.competenceFrom}-01`) : undefined,
        q.competenceTo ? lte(monthlyFees.competence, `${q.competenceTo}-01`) : undefined,
        q.status ? feeStatusCondition(q.status, today) : undefined,
      ),
    )
    .orderBy(asc(monthlyFees.dueDate), asc(companies.legalName))
    .limit(2000);
  return { items: rows.map((r) => feeView(r.f, today, r.name)) };
}

async function loadFee(tx: Pick<Db, 'select'>, id: string) {
  const [f] = await tx.select().from(monthlyFees).where(eq(monthlyFees.id, id)).limit(1).for('update');
  if (!f) throw notFound('Mensalidade não encontrada.');
  return f;
}

export async function payFee(db: Db, s: Session, id: string, input: { paidAt: string; paidAmount: string; notes?: string }, ctx: RequestContext, now = new Date()) {
  requireFinance(s);
  return db.transaction(async (tx) => {
    const f = await loadFee(tx, id);
    if (f.status === 'cancelled') throw conflict('Mensalidade cancelada não pode ser paga.');
    if (f.status === 'paid') throw conflict('Mensalidade já está paga.');
    const [row] = await tx
      .update(monthlyFees)
      .set({ status: 'paid', paidAt: input.paidAt, paidAmount: input.paidAmount, ...(input.notes !== undefined ? { notes: input.notes } : {}), updatedAt: now })
      .where(eq(monthlyFees.id, id))
      .returning();
    await recordAudit(tx, {
      action: 'monthly_fee.paid', outcome: 'success', actorUserId: s.user.id, companyId: f.companyId, entityType: 'monthly_fee', entityId: id, ...ctx,
      metadata: { competence: f.competence, amountDue: amountDue(f), paidAmount: input.paidAmount, paidAt: input.paidAt, statusBefore: feeStatus(f, todayBr(now)) },
    });
    return feeView(row!, todayBr(now));
  });
}

export async function updateFee(db: Db, s: Session, id: string, patch: { discount?: string; surcharge?: string; dueDate?: string; notes?: string; status?: 'open' | 'cancelled' }, ctx: RequestContext, now = new Date()) {
  requireFinance(s);
  return db.transaction(async (tx) => {
    const f = await loadFee(tx, id);
    if (f.status === 'paid') throw conflict('Mensalidade paga não pode ser alterada. Registre um estorno manual nas observações.');
    const [row] = await tx.update(monthlyFees).set({ ...patch, updatedAt: now }).where(eq(monthlyFees.id, id)).returning();
    const changes: Record<string, { from: unknown; to: unknown }> = {};
    for (const k of Object.keys(patch) as (keyof typeof patch)[]) if (patch[k] !== undefined && f[k] !== patch[k]) changes[k] = { from: f[k], to: patch[k] };
    await recordAudit(tx, { action: patch.status === 'cancelled' ? 'monthly_fee.cancelled' : 'monthly_fee.updated', outcome: 'success', actorUserId: s.user.id, companyId: f.companyId, entityType: 'monthly_fee', entityId: id, ...ctx, metadata: { competence: f.competence, changes } });
    return feeView(row!, todayBr(now));
  });
}

export async function feesByIds(db: Db, ids: string[]) {
  return ids.length ? db.select().from(monthlyFees).where(inArray(monthlyFees.id, ids)) : [];
}
