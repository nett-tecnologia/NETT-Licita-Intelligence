/**
 * Autorização por empresa (tenant) — CONTRACTS §4, multi-tenant 1.8.0. Regras (sempre no servidor):
 *  - nett_admin / nett_manager: todas as empresas (inclusive suspensas), papel efetivo company_admin.
 *  - nett_consultant (analista): só empresas atribuídas (Membership), com o papel do vínculo; empresa ativa.
 *  - client em empresa `self_service` (contratou só a plataforma): mesmas regras do analista, inclusive Radar,
 *    restrito às próprias empresas e ao papel do vínculo.
 *  - client em empresa `consulting`: só as próprias empresas (Membership), empresa ativa, e SOMENTE leitura (`viewer`), exceto
 *    ações marcadas `clientAdmin` (gestão dos usuários da própria empresa, papel company_admin).
 *    Rotas internas (`internalOnly`: Radar, perfis de busca, capacidades, revisões) negam o cliente.
 *  - companyId inválido ou sem vínculo => 403 (não revela existência). Toda negação é auditada.
 */
import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import type { Db } from '../db';
import { companies, memberships } from '../db/schema';
import { recordAuditSafe } from '../audit';
import { forbidden } from './errors';
import type { Permission, RealmRole, Session } from './session';

export type CompanyRole = 'viewer' | 'consultant' | 'company_admin';
export const ROLE_RANK: Record<CompanyRole, number> = { viewer: 1, consultant: 2, company_admin: 3 };
export type AccessOptions = { internalOnly?: boolean; clientAdmin?: boolean };

export const isConsultancyWide = (s: Session) => s.realmRoles.includes('nett_admin') || s.realmRoles.includes('nett_manager');
export const isInternal = (s: Session) => isConsultancyWide(s) || s.realmRoles.includes('nett_consultant');
export const isClient = (s: Session) => !isInternal(s);
export const hasPermission = (s: Session, p: Permission) =>
  s.realmRoles.includes('nett_admin') || (s.realmRoles.includes('nett_manager') && s.permissions.includes(p));

async function deny(db: Db, session: Session, companyId: string, minRole: CompanyRole, reason: string): Promise<never> {
  await recordAuditSafe(db, {
    action: 'authz.denied',
    outcome: 'denied',
    actorUserId: session.user.id,
    entityType: 'company',
    metadata: { requestedCompanyId: String(companyId).slice(0, 64), minRole, reason },
  });
  throw forbidden();
}

export async function authorizeCompany(db: Db, session: Session, companyId: string, minRole: CompanyRole, opts: AccessOptions = {}): Promise<CompanyRole> {
  if (!z.uuid().safeParse(companyId).success) return deny(db, session, companyId, minRole, 'invalid_id');
  if (isConsultancyWide(session)) {
    const [c] = await db.select({ id: companies.id }).from(companies).where(eq(companies.id, companyId)).limit(1);
    if (!c) return deny(db, session, companyId, minRole, 'not_found');
    return 'company_admin';
  }
  const [row] = await db
    .select({ role: memberships.role, status: companies.status, serviceModel: companies.serviceModel })
    .from(memberships)
    .innerJoin(companies, eq(companies.id, memberships.companyId))
    .where(and(eq(memberships.userId, session.user.id), eq(memberships.companyId, companyId)))
    .limit(1);
  if (!row) return deny(db, session, companyId, minRole, 'no_membership');
  if (row.status !== 'active') return deny(db, session, companyId, minRole, 'company_inactive');
  const client = isClient(session) && row.serviceModel === 'consulting';
  if (client && opts.internalOnly) return deny(db, session, companyId, minRole, 'internal_only');
  if (client) {
    // Cliente: leitura; escrita só nas ações explicitamente liberadas ao administrador do cliente.
    if (minRole !== 'viewer' && !(opts.clientAdmin && row.role === 'company_admin')) return deny(db, session, companyId, minRole, 'client_read_only');
    return row.role;
  }
  if (ROLE_RANK[row.role] < ROLE_RANK[minRole]) return deny(db, session, companyId, minRole, 'insufficient_role');
  return row.role;
}

/** Exige um dos papéis globais (nett_admin sempre passa). */
export function requireRealmRole(session: Session, ...roles: RealmRole[]) {
  if (session.realmRoles.includes('nett_admin')) return;
  if (!roles.some((r) => session.realmRoles.includes(r))) throw forbidden();
}
export function requireInternal(session: Session) {
  if (!isInternal(session)) throw forbidden();
}
export function requirePermission(session: Session, p: Permission) {
  if (!hasPermission(session, p)) throw forbidden();
}

/** Empresas cujo dado a sessão pode ler (null = todas). Usado para escopar consultas globais. */
export async function readableCompanyIds(db: Db, session: Session): Promise<string[] | null> {
  if (isConsultancyWide(session)) return null;
  const rows = await db
    .select({ id: memberships.companyId })
    .from(memberships)
    .innerJoin(companies, eq(companies.id, memberships.companyId))
    .where(and(eq(memberships.userId, session.user.id), eq(companies.status, 'active')));
  return rows.map((r) => r.id);
}

/**
 * Escopo do catálogo de oportunidades para a sessão: null = tudo (consultoria ou empresa self_service);
 * senão, ids das empresas-clientes da consultoria (só o que está no pipeline delas).
 */
export async function opportunityScopeFor(db: Db, session: Session): Promise<string[] | null> {
  if (isInternal(session)) return null;
  const rows = await db
    .select({ id: companies.id, serviceModel: companies.serviceModel })
    .from(memberships)
    .innerJoin(companies, eq(companies.id, memberships.companyId))
    .where(and(eq(memberships.userId, session.user.id), eq(companies.status, 'active')));
  if (rows.some((r) => r.serviceModel === 'self_service')) return null;
  return rows.map((r) => r.id);
}
