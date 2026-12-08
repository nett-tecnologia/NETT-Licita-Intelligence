/**
 * Histórico de atividades de uma empresa, lido da trilha de auditoria (append-only).
 * Usuário de cliente vê só ações operacionais da própria empresa (pipeline, documentos, usuários); nunca
 * registros financeiros internos (condições comerciais, mensalidades, comissões), negações de acesso ou
 * dados internos do cadastro.
 */
import { and, desc, eq, inArray, lt, notInArray, or, sql } from 'drizzle-orm';
import { authorizeCompany, isInternal } from '../auth/guard';
import type { Session } from '../auth/session';
import type { Db } from '../db';
import { auditEvents, userAccounts } from '../db/schema';

const CLIENT_VISIBLE_ENTITIES = ['opportunity_tracking', 'document', 'certificate', 'user'];
const INTERNAL_ONLY_ACTIONS = ['authz.denied', 'commission.not_applicable'];

export async function companyActivity(db: Db, s: Session, companyId: string, q: { before?: string; limit?: number } = {}) {
  await authorizeCompany(db, s, companyId, 'viewer');
  const internal = isInternal(s);
  const limit = Math.min(Math.max(q.limit ?? 50, 1), 200);
  const rows = await db
    .select({ e: auditEvents, actorName: userAccounts.name, actorRole: userAccounts.globalRole })
    .from(auditEvents)
    .leftJoin(userAccounts, eq(userAccounts.id, auditEvents.actorUserId))
    .where(
      and(
        eq(auditEvents.companyId, companyId),
        q.before ? lt(auditEvents.occurredAt, new Date(q.before)) : undefined,
        internal ? undefined : and(inArray(auditEvents.entityType, CLIENT_VISIBLE_ENTITIES), notInArray(auditEvents.action, INTERNAL_ONLY_ACTIONS), eq(auditEvents.outcome, 'success')),
        internal ? undefined : or(sql`${auditEvents.entityType} <> 'user'`, sql`${auditEvents.action} like 'user.%'`),
      ),
    )
    .orderBy(desc(auditEvents.occurredAt))
    .limit(limit);
  return {
    items: rows.map(({ e, actorName, actorRole }) => ({
      id: e.id, occurredAt: e.occurredAt.toISOString(), action: e.action, entityType: e.entityType, entityId: e.entityId, outcome: e.outcome,
      actor: e.actorUserId ? { id: e.actorUserId, name: internal || actorRole === 'client' ? actorName : 'Consultoria' } : null,
      // Cliente não recebe metadados (podem conter valores internos); a consultoria vê antes/depois.
      metadata: internal ? e.metadata : undefined,
    })),
    nextBefore: rows.length === limit ? rows.at(-1)!.e.occurredAt.toISOString() : null,
  };
}
