/**
 * Gestão de clientes (1.8.0). A empresa é o tenant: cadastrá-la cria o ambiente isolado (todas as tabelas de
 * dados do cliente referenciam `company_id`). Acesso:
 *  - listar/consultar: administrador e gestor (todas), analista (só atribuídas);
 *  - cadastrar/editar/ativar/desativar: administrador e gestor;
 *  - condições comerciais: quem tem a permissão `finance` (administrador sempre).
 */
import { and, asc, count, desc, eq, ilike, inArray, isNull, or, sql } from 'drizzle-orm';
import { recordAudit } from '../audit';
import { forbidden } from '../auth/errors';
import { hasPermission, isConsultancyWide, isInternal } from '../auth/guard';
import type { Session } from '../auth/session';
import type { Db } from '../db';
import { commercialTerms, companies, memberships, monthlyFees, opportunityTrackings, userAccounts } from '../db/schema';
import { conflict, notFound, unprocessable } from '../http/errors';
import type { RequestContext } from '../http/request';
import { addDays } from './dates';
import type { ClientCreate, ClientPatch, TermsInput } from './dto';

type Ctx = RequestContext;
type Company = typeof companies.$inferSelect;

export function requireClientManager(s: Session) {
  if (!isConsultancyWide(s)) throw forbidden();
}
export function requireFinance(s: Session) {
  if (!hasPermission(s, 'finance')) throw forbidden();
}

/** Ids visíveis na gestão de clientes (null = todos). Cliente final não usa este módulo. */
async function visibleIds(db: Db, s: Session): Promise<string[] | null> {
  if (!isInternal(s)) throw forbidden();
  if (isConsultancyWide(s)) return null;
  return (await db.select({ id: memberships.companyId }).from(memberships).where(eq(memberships.userId, s.user.id))).map((r) => r.id);
}

export async function assertClientVisible(db: Db, s: Session, companyId: string) {
  const ids = await visibleIds(db, s);
  if (ids !== null && !ids.includes(companyId)) throw notFound('Cliente não encontrado.');
  const [c] = await db.select().from(companies).where(eq(companies.id, companyId)).limit(1);
  if (!c) throw notFound('Cliente não encontrado.');
  return c;
}

const view = (c: Company) => ({
  ...c,
  createdAt: c.createdAt.toISOString(),
  updatedAt: (c.updatedAt ?? c.createdAt).toISOString(),
});

export async function listClients(db: Db, s: Session, q: { q?: string; status?: 'active' | 'suspended' | 'archived'; serviceModel?: 'consulting' | 'self_service' } = {}) {
  const ids = await visibleIds(db, s);
  if (ids !== null && ids.length === 0) return { items: [] };
  const where = and(
    ids === null ? undefined : inArray(companies.id, ids),
    q.status ? eq(companies.status, q.status) : undefined,
    q.serviceModel ? eq(companies.serviceModel, q.serviceModel) : undefined,
    q.q ? or(ilike(companies.legalName, `%${q.q}%`), ilike(companies.tradeName, `%${q.q}%`), ilike(companies.cnpj, `%${q.q.replace(/\D/g, '') || q.q}%`)) : undefined,
  );
  const rows = await db.select().from(companies).where(where).orderBy(asc(companies.legalName)).limit(1000);
  const cids = rows.map((r) => r.id);
  const users = cids.length ? await db.select({ companyId: memberships.companyId, n: count() }).from(memberships).where(inArray(memberships.companyId, cids)).groupBy(memberships.companyId) : [];
  const tracks = cids.length
    ? await db.select({ companyId: opportunityTrackings.companyId, n: count() }).from(opportunityTrackings).where(and(inArray(opportunityTrackings.companyId, cids), isNull(opportunityTrackings.discardedAt))).groupBy(opportunityTrackings.companyId)
    : [];
  const terms = cids.length ? await currentTermsFor(db, cids) : new Map();
  const finance = hasPermission(s, 'finance');
  return {
    items: rows.map((c) => ({
      ...view(c),
      userCount: users.find((u) => u.companyId === c.id)?.n ?? 0,
      pipelineCount: tracks.find((t) => t.companyId === c.id)?.n ?? 0,
      // Valores comerciais só para quem tem acesso financeiro.
      currentTerms: finance ? (terms.get(c.id) ?? null) : undefined,
    })),
  };
}

async function currentTermsFor(db: Db, companyIds: string[], day = new Date().toISOString().slice(0, 10)) {
  const rows = await db
    .select()
    .from(commercialTerms)
    .where(and(inArray(commercialTerms.companyId, companyIds), sql`${commercialTerms.validFrom} <= ${day}`, or(isNull(commercialTerms.validTo), sql`${commercialTerms.validTo} >= ${day}`)))
    .orderBy(desc(commercialTerms.validFrom));
  const m = new Map<string, typeof commercialTerms.$inferSelect>();
  for (const r of rows) if (!m.has(r.companyId)) m.set(r.companyId, r);
  return m;
}

export async function getClient(db: Db, s: Session, companyId: string) {
  const c = await assertClientVisible(db, s, companyId);
  const users = await db
    .select({ id: userAccounts.id, name: userAccounts.name, email: userAccounts.email, globalRole: userAccounts.globalRole, active: userAccounts.active, role: memberships.role })
    .from(memberships)
    .innerJoin(userAccounts, eq(userAccounts.id, memberships.userId))
    .where(eq(memberships.companyId, companyId))
    .orderBy(asc(userAccounts.name));
  const [manager] = c.accountManagerId ? await db.select({ id: userAccounts.id, name: userAccounts.name, email: userAccounts.email }).from(userAccounts).where(eq(userAccounts.id, c.accountManagerId)) : [];
  const finance = hasPermission(s, 'finance');
  const terms = finance ? await db.select().from(commercialTerms).where(eq(commercialTerms.companyId, companyId)).orderBy(desc(commercialTerms.validFrom)) : undefined;
  return { ...view(c), accountManager: manager ?? null, users, terms };
}

async function assertManager(db: Db, userId: string | null) {
  if (!userId) return;
  const [u] = await db.select({ role: userAccounts.globalRole, active: userAccounts.active }).from(userAccounts).where(eq(userAccounts.id, userId));
  if (!u || !u.active || u.role === 'client') throw unprocessable('Responsável interno inválido.', [{ path: 'accountManagerId', message: 'precisa ser um usuário ativo da consultoria' }]);
}

export async function createClient(db: Db, s: Session, input: ClientCreate, ctx: Ctx) {
  requireClientManager(s);
  if (input.terms) requireFinance(s);
  await assertManager(db, input.accountManagerId);
  const [dup] = await db.select({ id: companies.id }).from(companies).where(eq(companies.cnpj, input.cnpj)).limit(1);
  if (dup) throw conflict('Já existe uma empresa com este CNPJ.');
  const { terms, ...fields } = input;
  return db.transaction(async (tx) => {
    const [c] = await tx.insert(companies).values({ ...fields, status: 'active' }).returning();
    // O responsável interno passa a enxergar o cliente (atribuição = vínculo de analista).
    if (fields.accountManagerId) await tx.insert(memberships).values({ userId: fields.accountManagerId, companyId: c!.id, role: 'consultant' }).onConflictDoNothing();
    await recordAudit(tx, { action: 'client.created', outcome: 'success', actorUserId: s.user.id, companyId: c!.id, entityType: 'company', entityId: c!.id, ...ctx, metadata: { cnpj: c!.cnpj, serviceModel: c!.serviceModel } });
    if (terms) await insertTerms(tx as unknown as Db, s, c!.id, terms, ctx);
    return view(c!);
  });
}

export async function updateClient(db: Db, s: Session, companyId: string, patch: ClientPatch, ctx: Ctx) {
  requireClientManager(s);
  const cur = await assertClientVisible(db, s, companyId);
  if (patch.accountManagerId !== undefined) await assertManager(db, patch.accountManagerId);
  if (patch.cnpj && patch.cnpj !== cur.cnpj) {
    const [dup] = await db.select({ id: companies.id }).from(companies).where(eq(companies.cnpj, patch.cnpj)).limit(1);
    if (dup) throw conflict('Já existe uma empresa com este CNPJ.');
  }
  return db.transaction(async (tx) => {
    const [c] = await tx.update(companies).set({ ...patch, updatedAt: new Date() }).where(eq(companies.id, companyId)).returning();
    if (patch.accountManagerId) await tx.insert(memberships).values({ userId: patch.accountManagerId, companyId, role: 'consultant' }).onConflictDoNothing();
    const changes: Record<string, { from: unknown; to: unknown }> = {};
    for (const k of Object.keys(patch) as (keyof ClientPatch)[]) {
      // Observações internas: registra que mudou, sem copiar o texto para a trilha.
      if (patch[k] !== undefined && (cur as Record<string, unknown>)[k] !== patch[k]) changes[k] = k === 'internalNotes' ? { from: '…', to: '…' } : { from: (cur as Record<string, unknown>)[k], to: patch[k] };
    }
    const action = patch.status && patch.status !== cur.status ? (patch.status === 'active' ? 'client.activated' : 'client.deactivated') : 'client.updated';
    await recordAudit(tx, { action, outcome: 'success', actorUserId: s.user.id, companyId, entityType: 'company', entityId: companyId, ...ctx, metadata: { changes } });
    return view(c!);
  });
}

/**
 * Nova versão da condição comercial a partir de `validFrom`. A versão vigente anterior é encerrada no dia
 * anterior; versões passadas e mensalidades já geradas não mudam (vigência preservada).
 */
async function insertTerms(tx: Db, s: Session, companyId: string, t: TermsInput, ctx: Ctx) {
  const [later] = await tx.select({ id: commercialTerms.id }).from(commercialTerms).where(and(eq(commercialTerms.companyId, companyId), sql`${commercialTerms.validFrom} >= ${t.validFrom}`)).limit(1);
  if (later) throw conflict('Já existe condição comercial com início nesta data ou depois. Cadastre uma vigência posterior.');
  const [prev] = await tx
    .select()
    .from(commercialTerms)
    .where(and(eq(commercialTerms.companyId, companyId), or(isNull(commercialTerms.validTo), sql`${commercialTerms.validTo} >= ${t.validFrom}`)))
    .orderBy(desc(commercialTerms.validFrom))
    .limit(1);
  if (prev) await tx.update(commercialTerms).set({ validTo: addDays(t.validFrom, -1), updatedAt: new Date() }).where(eq(commercialTerms.id, prev.id));
  const [row] = await tx.insert(commercialTerms).values({ companyId, ...t, createdByUserId: s.user.id }).returning();
  await recordAudit(tx, {
    action: 'commercial_terms.created', outcome: 'success', actorUserId: s.user.id, companyId, entityType: 'commercial_terms', entityId: row!.id, ...ctx,
    metadata: { validFrom: t.validFrom, previousTermsId: prev?.id ?? null, before: prev ? termsSummary(prev) : null, after: termsSummary(row!) },
  });
  return row!;
}

const termsSummary = (t: typeof commercialTerms.$inferSelect) => ({
  billingModel: t.billingModel, monthlyFee: t.monthlyFee, dueDay: t.dueDay, commissionModel: t.commissionModel,
  commissionPercent: t.commissionPercent, commissionBase: t.commissionBase, commissionFixed: t.commissionFixed,
});

export async function addTerms(db: Db, s: Session, companyId: string, t: TermsInput, ctx: Ctx) {
  requireFinance(s);
  await assertClientVisible(db, s, companyId);
  return db.transaction((tx) => insertTerms(tx as unknown as Db, s, companyId, t, ctx));
}

export async function listTerms(db: Db, s: Session, companyId: string) {
  requireFinance(s);
  await assertClientVisible(db, s, companyId);
  return { items: await db.select().from(commercialTerms).where(eq(commercialTerms.companyId, companyId)).orderBy(desc(commercialTerms.validFrom)) };
}

export async function clientFees(db: Db, s: Session, companyId: string) {
  requireFinance(s);
  await assertClientVisible(db, s, companyId);
  return db.select().from(monthlyFees).where(eq(monthlyFees.companyId, companyId)).orderBy(desc(monthlyFees.competence));
}
