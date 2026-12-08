/**
 * Indicadores (1.8.0) — sempre calculados sobre os dados gravados; nada fictício.
 *
 * Definições (documentadas também em docs/coordination/DECISIONS.md, ADR-027):
 *  - Período: [from, to] em datas de Brasília; padrão = últimos 12 meses até hoje.
 *  - Mensalidades do período: competência dentro do período; canceladas ficam fora do previsto.
 *  - Inadimplência (%) = valor em atraso ÷ valor previsto já vencido (vencimento ≤ hoje) × 100.
 *  - Receita recorrente contratada = soma das mensalidades das condições vigentes hoje (clientes ativos).
 *  - Licitação ganha/perdida = acompanhamento com outcome won/lost; data do resultado = data da vitória
 *    registrada na comissão ou, sem comissão, a última atualização do acompanhamento.
 *  - Taxa de sucesso = ganhas ÷ (ganhas + perdidas) × 100. Em andamento, desistências e descartes fora do
 *    denominador.
 *  - Valor ganho = valor ganho informado no pipeline (proposalValue).
 */
import { and, eq, inArray, isNull, sql } from 'drizzle-orm';
import { forbidden } from '../auth/errors';
import { authorizeCompany, hasPermission, isConsultancyWide, isInternal } from '../auth/guard';
import type { Session } from '../auth/session';
import type { Db } from '../db';
import { commercialTerms, commissions, companies, memberships, monthlyFees, opportunities, opportunityTrackings } from '../db/schema';
import { addDays, todayBr } from './dates';
import { amountDue, DUE_SOON_DAYS, feeStatus } from './fees';
import { sum, toUnits, fromUnits } from './money';
import type { PeriodQuery } from './dto';

const pct = (num: number, den: number) => (den === 0 ? null : Math.round((num / den) * 10_000) / 100);
const ratio = (num: bigint, den: bigint) => (den === 0n ? null : Number((num * 10_000n) / den) / 100);

function period(q: PeriodQuery, now: Date) {
  const to = q.to ?? todayBr(now);
  const from = q.from ?? `${addDays(to, -365).slice(0, 7)}-01`;
  return { from, to };
}

function months(from: string, to: string) {
  const out: string[] = [];
  let [y, m] = from.split('-').map(Number) as [number, number];
  const end = to.slice(0, 7);
  while (out.length < 120) {
    const k = `${y}-${String(m).padStart(2, '0')}`;
    if (k > end) break;
    out.push(k);
    m === 12 ? ((y += 1), (m = 1)) : (m += 1);
  }
  return out;
}

/** Ids de empresas no escopo do indicador consolidado (null = todas). */
async function scopeIds(db: Db, s: Session, companyId?: string): Promise<string[] | null> {
  if (!isInternal(s)) throw forbidden();
  if (isConsultancyWide(s)) return companyId ? [companyId] : null;
  const mine = (await db.select({ id: memberships.companyId }).from(memberships).where(eq(memberships.userId, s.user.id))).map((r) => r.id);
  if (companyId) return mine.includes(companyId) ? [companyId] : [];
  return mine;
}
const inIds = (col: Parameters<typeof inArray>[0], ids: string[] | null) => (ids === null ? undefined : ids.length ? inArray(col, ids) : sql`false`);

/* ------------------------------ carteira + mensalidades ------------------------------ */

export async function portfolioDashboard(db: Db, s: Session, q: PeriodQuery, now = new Date()) {
  if (!isConsultancyWide(s)) throw forbidden();
  const { from, to } = period(q, now);
  const today = todayBr(now);
  const ids = q.companyId ? [q.companyId] : null;
  const cs = await db.select().from(companies).where(inIds(companies.id, ids));
  const terms = await db
    .select()
    .from(commercialTerms)
    .where(and(inIds(commercialTerms.companyId, ids), sql`${commercialTerms.validFrom} <= ${today}`, sql`(${commercialTerms.validTo} is null or ${commercialTerms.validTo} >= ${today})`));
  const current = new Map(terms.map((t) => [t.companyId, t]));
  const active = cs.filter((c) => c.status === 'active');
  const clients = {
    total: cs.length,
    active: active.length,
    inactive: cs.length - active.length,
    newInPeriod: cs.filter((c) => { const d = todayBr(c.createdAt); return d >= from && d <= to; }).length,
    withCurrentContract: active.filter((c) => current.has(c.id)).length,
    consulting: cs.filter((c) => c.serviceModel === 'consulting').length,
    selfService: cs.filter((c) => c.serviceModel === 'self_service').length,
  };
  const clientGrowth = months(from, to).map((m) => ({ month: m, clients: cs.filter((c) => todayBr(c.createdAt).slice(0, 7) <= m).length }));

  if (!hasPermission(s, 'finance')) return { period: { from, to }, clients, clientGrowth, finance: null };

  const name = new Map(cs.map((c) => [c.id, c.legalName]));
  const fees = await db
    .select()
    .from(monthlyFees)
    .where(and(inIds(monthlyFees.companyId, ids), sql`${monthlyFees.competence} >= ${`${from.slice(0, 7)}-01`}`, sql`${monthlyFees.competence} <= ${to}`));
  const live = fees.filter((f) => f.status !== 'cancelled');
  const st = (f: (typeof fees)[number]) => feeStatus(f, today);
  const total = (list: typeof fees, pick: (f: (typeof fees)[number]) => string | null) => sum(...list.map(pick));
  const overdue = live.filter((f) => st(f) === 'overdue');
  const dueAlready = live.filter((f) => f.dueDate <= today);
  const open = live.filter((f) => f.status === 'open');
  const mrr = sum(...active.map((c) => current.get(c.id)).filter((t) => t?.billingModel === 'monthly').map((t) => t!.monthlyFee));

  const byMonth = months(from, to).map((m) => {
    const list = live.filter((f) => f.competence.startsWith(m));
    return {
      month: m,
      expected: total(list, amountDue),
      received: total(list.filter((f) => f.status === 'paid'), (f) => f.paidAmount),
      paid: list.filter((f) => f.status === 'paid').length,
      pending: list.filter((f) => st(f) === 'pending' || st(f) === 'upcoming').length,
      overdue: list.filter((f) => st(f) === 'overdue').length,
    };
  });
  const feeRow = (f: (typeof fees)[number]) => ({ id: f.id, companyId: f.companyId, companyName: name.get(f.companyId) ?? '', competence: f.competence, dueDate: f.dueDate, amountDue: amountDue(f), effectiveStatus: st(f) });
  const soon = addDays(today, DUE_SOON_DAYS);
  // Próximas a vencer e vencidas: olham todas as mensalidades em aberto, não só as do período.
  const openAll = await db.select().from(monthlyFees).where(and(inIds(monthlyFees.companyId, ids), eq(monthlyFees.status, 'open')));
  return {
    period: { from, to },
    clients,
    clientGrowth,
    finance: {
      expected: total(live, amountDue),
      received: total(live.filter((f) => f.status === 'paid'), (f) => f.paidAmount),
      open: total(open.filter((f) => st(f) !== 'overdue'), amountDue),
      overdue: total(overdue, amountDue),
      paidCount: live.filter((f) => f.status === 'paid').length,
      pendingCount: open.filter((f) => st(f) !== 'overdue').length,
      overdueCount: overdue.length,
      delinquencyPercent: ratio(toUnits(total(overdue, amountDue))!, toUnits(total(dueAlready, amountDue))!),
      monthlyRecurringRevenue: mrr,
      byMonth,
      ranking: active
        .map((c) => ({ companyId: c.id, companyName: c.legalName, monthlyFee: current.get(c.id)?.billingModel === 'monthly' ? current.get(c.id)!.monthlyFee : null }))
        .filter((r) => r.monthlyFee !== null)
        .sort((a, b) => Number(toUnits(b.monthlyFee)! - toUnits(a.monthlyFee)!))
        .slice(0, 20),
      dueSoon: openAll.filter((f) => f.dueDate >= today && f.dueDate <= soon).sort((a, b) => a.dueDate.localeCompare(b.dueDate)).map(feeRow),
      overdueList: openAll.filter((f) => f.dueDate < today).sort((a, b) => a.dueDate.localeCompare(b.dueDate)).map(feeRow),
    },
  };
}

/* ------------------------------ resultados (ganhas/perdidas) ------------------------------ */

async function results(db: Db, ids: string[] | null) {
  return db
    .select({
      trackingId: opportunityTrackings.id, companyId: opportunityTrackings.companyId, outcome: opportunityTrackings.outcome,
      wonValue: opportunityTrackings.proposalValue, estimatedValue: opportunities.estimatedValue, title: opportunities.title, object: opportunities.objectDescription,
      resultAt: sql<Date>`coalesce(${commissions.wonAt}, ${opportunityTrackings.updatedAt}, ${opportunityTrackings.createdAt})`,
      discardedAt: opportunityTrackings.discardedAt,
      commissionId: commissions.id, commissionAmount: commissions.amount, commissionStatus: commissions.status, commissionDue: commissions.dueDate,
      commissionReceived: commissions.receivedAmount, commissionPercent: commissions.percent, commissionBase: commissions.base, commissionBaseValue: commissions.baseValue,
    })
    .from(opportunityTrackings)
    .innerJoin(opportunities, eq(opportunities.id, opportunityTrackings.opportunityId))
    .leftJoin(commissions, eq(commissions.trackingId, opportunityTrackings.id))
    .where(inIds(opportunityTrackings.companyId, ids));
}

const day = (d: Date | string) => todayBr(new Date(d));

/** Taxa de sucesso consolidada, por cliente e por mês. Administrador/gestor: carteira; analista: atribuídas. */
export async function performanceDashboard(db: Db, s: Session, q: PeriodQuery, now = new Date()) {
  const ids = await scopeIds(db, s, q.companyId);
  const { from, to } = period(q, now);
  const rows = await results(db, ids);
  const names = new Map((await db.select({ id: companies.id, name: companies.legalName }).from(companies).where(inIds(companies.id, ids))).map((c) => [c.id, c.name]));
  const inPeriod = rows.filter((r) => r.outcome === 'won' || r.outcome === 'lost').filter((r) => { const d = day(r.resultAt); return d >= from && d <= to; });
  const tracked = rows.filter((r) => !r.discardedAt);
  const summarize = (list: typeof rows) => {
    const won = list.filter((r) => r.outcome === 'won');
    const lost = list.filter((r) => r.outcome === 'lost');
    return { won: won.length, lost: lost.length, successRate: pct(won.length, won.length + lost.length), wonValue: sum(...won.map((r) => r.wonValue)) };
  };
  const all = summarize(inPeriod);
  return {
    period: { from, to },
    definition: 'ganhas ÷ (ganhas + perdidas) × 100; em andamento, desistências e descartes não entram no denominador',
    tracked: tracked.length,
    inProgress: tracked.filter((r) => r.outcome === null).length,
    ...all,
    byClient: [...new Set(rows.map((r) => r.companyId))]
      .map((cid) => ({ companyId: cid, companyName: names.get(cid) ?? '', tracked: tracked.filter((r) => r.companyId === cid).length, ...summarize(inPeriod.filter((r) => r.companyId === cid)) }))
      .sort((a, b) => (b.successRate ?? -1) - (a.successRate ?? -1) || b.won - a.won),
    byMonth: months(from, to).map((m) => ({ month: m, ...summarize(inPeriod.filter((r) => day(r.resultAt).startsWith(m))) })),
  };
}

/** Comissões: consolidado, por cliente, por mês e por licitação. Exige permissão financeira. */
export async function commissionsDashboard(db: Db, s: Session, q: PeriodQuery, now = new Date()) {
  if (!hasPermission(s, 'finance')) throw forbidden();
  const ids = q.companyId ? [q.companyId] : null;
  const { from, to } = period(q, now);
  const today = todayBr(now);
  const names = new Map((await db.select({ id: companies.id, name: companies.legalName }).from(companies).where(inIds(companies.id, ids))).map((c) => [c.id, c.name]));
  const won = (await results(db, ids)).filter((r) => r.outcome === 'won').filter((r) => { const d = day(r.resultAt); return d >= from && d <= to; });
  const withC = won.filter((r) => r.commissionId && r.commissionStatus !== 'reversed');
  const receivable = withC.filter((r) => r.commissionStatus === 'receivable');
  const overdue = receivable.filter((r) => r.commissionDue !== null && r.commissionDue < today);
  const agg = (list: typeof won) => {
    const c = list.filter((r) => r.commissionId && r.commissionStatus !== 'reversed');
    return {
      wonCount: list.length,
      wonValue: sum(...list.map((r) => r.wonValue)),
      commissionEstimated: sum(...c.map((r) => r.commissionAmount)),
      commissionReceived: sum(...c.filter((r) => r.commissionStatus === 'received').map((r) => r.commissionReceived)),
      commissionToReceive: sum(...c.filter((r) => r.commissionStatus === 'receivable').map((r) => r.commissionAmount)),
    };
  };
  const totals = agg(won);
  const valued = won.filter((r) => r.wonValue !== null);
  return {
    period: { from, to },
    ...totals,
    commissionPending: sum(...receivable.filter((r) => !(r.commissionDue !== null && r.commissionDue < today)).map((r) => r.commissionAmount)),
    commissionOverdue: sum(...overdue.map((r) => r.commissionAmount)),
    /** Vitórias sem valor-base ainda (comissão aguardando o valor ganho). */
    awaitingValue: withC.filter((r) => r.commissionStatus === 'estimated').length,
    /** Vitórias sem condição comercial de comissão vigente. */
    withoutTerms: won.filter((r) => !r.commissionId).length,
    averageTicket: valued.length ? fromUnits(toUnits(sum(...valued.map((r) => r.wonValue)))! / BigInt(valued.length)) : null,
    byClient: [...new Set(won.map((r) => r.companyId))]
      .map((cid) => ({ companyId: cid, companyName: names.get(cid) ?? '', ...agg(won.filter((r) => r.companyId === cid)) }))
      .sort((a, b) => Number(toUnits(b.commissionEstimated)! - toUnits(a.commissionEstimated)!)),
    byMonth: months(from, to).map((m) => ({ month: m, ...agg(won.filter((r) => day(r.resultAt).startsWith(m))) })),
    items: won
      .sort((a, b) => +new Date(b.resultAt) - +new Date(a.resultAt))
      .map((r) => ({
        trackingId: r.trackingId, companyId: r.companyId, companyName: names.get(r.companyId) ?? '', title: r.title, object: r.object, wonAt: new Date(r.resultAt).toISOString(),
        wonValue: r.wonValue, commissionId: r.commissionId, base: r.commissionBase, baseValue: r.commissionBaseValue, percent: r.commissionPercent,
        amount: r.commissionAmount, status: r.commissionStatus ?? 'not_applicable', dueDate: r.commissionDue, receivedAmount: r.commissionReceived,
        overdue: r.commissionStatus === 'receivable' && r.commissionDue !== null && r.commissionDue < today,
      })),
  };
}

/** Indicadores da própria empresa (ambiente do cliente). Sem dados financeiros da consultoria. */
export async function companyIndicators(db: Db, s: Session, companyId: string, q: PeriodQuery, now = new Date()) {
  await authorizeCompany(db, s, companyId, 'viewer');
  const { from, to } = period(q, now);
  const rows = (await results(db, [companyId])).filter((r) => !r.discardedAt);
  const stages = await db
    .select({ stage: opportunityTrackings.stage, n: sql<number>`count(*)::int` })
    .from(opportunityTrackings)
    .where(and(eq(opportunityTrackings.companyId, companyId), isNull(opportunityTrackings.discardedAt)))
    .groupBy(opportunityTrackings.stage);
  const decided = rows.filter((r) => (r.outcome === 'won' || r.outcome === 'lost') && day(r.resultAt) >= from && day(r.resultAt) <= to);
  const won = decided.filter((r) => r.outcome === 'won');
  return {
    period: { from, to },
    tracked: rows.length,
    inProgress: rows.filter((r) => r.outcome === null).length,
    won: won.length,
    lost: decided.length - won.length,
    successRate: pct(won.length, decided.length),
    wonValue: sum(...won.map((r) => r.wonValue)),
    byStage: stages,
    byMonth: months(from, to).map((m) => {
      const list = decided.filter((r) => day(r.resultAt).startsWith(m));
      const w = list.filter((r) => r.outcome === 'won').length;
      return { month: m, won: w, lost: list.length - w, successRate: pct(w, list.length) };
    }),
  };
}
