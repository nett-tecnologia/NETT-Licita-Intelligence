/**
 * Gestão de usuários e permissões (1.8.0).
 *  - Consultoria: administrador (tudo) e gestor com permissão `users`. Só o administrador cria/promove
 *    administradores e gestores ou concede permissões (evita escalada de privilégio).
 *  - Administrador do cliente (Membership company_admin): gerencia apenas usuários `client` da própria empresa,
 *    com papéis viewer/company_admin.
 *  - Ninguém altera o próprio papel, permissões ou desativa a si mesmo.
 *  - Mudar papel, permissões ou desativar revoga as sessões abertas do usuário.
 */
import { and, asc, eq, inArray, isNull } from 'drizzle-orm';
import { recordAudit } from '../audit';
import { forbidden } from '../auth/errors';
import { authorizeCompany, hasPermission, isInternal } from '../auth/guard';
import type { Session } from '../auth/session';
import { normalizeEmail } from '../auth/session';
import { hashPassword } from '../auth/password';
import type { Db } from '../db';
import { companies, memberships, sessions, userAccounts, userCredentials } from '../db/schema';
import { conflict, notFound, unprocessable } from '../http/errors';
import type { RequestContext } from '../http/request';
import type { z } from 'zod';
import type { membershipInput, userCreate, userPatch } from './dto';

type GlobalRole = 'nett_admin' | 'nett_manager' | 'nett_consultant' | 'client';
const isAdmin = (s: Session) => s.realmRoles.includes('nett_admin');
const PRIVILEGED: GlobalRole[] = ['nett_admin', 'nett_manager'];

function assertCanAssign(s: Session, role: GlobalRole, permissions: string[] | undefined) {
  if ((PRIVILEGED.includes(role) || (permissions && permissions.length > 0)) && !isAdmin(s)) throw forbidden();
}

const userView = (u: typeof userAccounts.$inferSelect) => ({
  id: u.id, email: u.email, name: u.name, active: u.active, globalRole: u.globalRole as GlobalRole, permissions: u.permissions,
  createdAt: u.createdAt.toISOString(), updatedAt: (u.updatedAt ?? u.createdAt).toISOString(),
});

async function membershipsOf(db: Db, userIds: string[]) {
  if (!userIds.length) return [];
  return db
    .select({ userId: memberships.userId, companyId: memberships.companyId, role: memberships.role, legalName: companies.legalName, serviceModel: companies.serviceModel })
    .from(memberships)
    .innerJoin(companies, eq(companies.id, memberships.companyId))
    .where(inArray(memberships.userId, userIds));
}

/** Todos os usuários (consultoria) — requer permissão `users`. */
export async function listUsers(db: Db, s: Session) {
  if (!hasPermission(s, 'users')) throw forbidden();
  const rows = await db.select().from(userAccounts).orderBy(asc(userAccounts.name)).limit(2000);
  const ms = await membershipsOf(db, rows.map((r) => r.id));
  return { items: rows.map((u) => ({ ...userView(u), memberships: ms.filter((m) => m.userId === u.id).map(({ userId: _u, ...m }) => m) })) };
}

/** Usuários de uma empresa: consultoria com `users`, ou administrador do próprio cliente. */
export async function listCompanyUsers(db: Db, s: Session, companyId: string) {
  if (!hasPermission(s, 'users')) await authorizeCompany(db, s, companyId, 'company_admin', { clientAdmin: true });
  const rows = await db
    .select({ u: userAccounts, role: memberships.role })
    .from(memberships)
    .innerJoin(userAccounts, eq(userAccounts.id, memberships.userId))
    .where(eq(memberships.companyId, companyId))
    .orderBy(asc(userAccounts.name));
  // O cliente não vê os profissionais da consultoria vinculados à sua empresa, só os próprios usuários.
  const visible = isInternal(s) ? rows : rows.filter((r) => r.u.globalRole === 'client');
  return { items: visible.map((r) => ({ ...userView(r.u), role: r.role })) };
}

async function createAccount(tx: Db, input: { email: string; name: string; globalRole: GlobalRole; permissions: string[]; password: string }) {
  const loginEmail = normalizeEmail(input.email);
  const [dup] = await tx.select({ id: userCredentials.userId }).from(userCredentials).where(eq(userCredentials.loginEmail, loginEmail)).limit(1);
  if (dup) throw conflict('Já existe um usuário com este e-mail.');
  const [u] = await tx.insert(userAccounts).values({ email: loginEmail, name: input.name, globalRole: input.globalRole, permissions: input.permissions }).returning();
  await tx.insert(userCredentials).values({ userId: u!.id, loginEmail, passwordHash: await hashPassword(input.password) });
  return u!;
}

export async function createUser(db: Db, s: Session, input: z.output<typeof userCreate>, ctx: RequestContext) {
  if (!hasPermission(s, 'users')) throw forbidden();
  assertCanAssign(s, input.globalRole, input.permissions);
  if (input.globalRole !== 'nett_manager' && input.permissions.length) throw unprocessable('Permissões extras só se aplicam ao gestor.');
  const cids = [...new Set(input.memberships.map((m) => m.companyId))];
  if (cids.length && (await db.select({ id: companies.id }).from(companies).where(inArray(companies.id, cids))).length !== cids.length) throw unprocessable('Empresa inexistente nos vínculos.');
  return db.transaction(async (tx) => {
    const u = await createAccount(tx as unknown as Db, input);
    for (const m of input.memberships) await tx.insert(memberships).values({ userId: u.id, companyId: m.companyId, role: m.role });
    await recordAudit(tx, { action: 'user.created', outcome: 'success', actorUserId: s.user.id, entityType: 'user', entityId: u.id, ...ctx, metadata: { globalRole: u.globalRole, permissions: u.permissions, memberships: input.memberships } });
    return userView(u);
  });
}

/** Administrador do cliente cria usuário da própria empresa (sempre `client`). */
export async function createCompanyUser(db: Db, s: Session, companyId: string, input: { email: string; name: string; password: string; role: 'viewer' | 'company_admin' }, ctx: RequestContext) {
  if (!hasPermission(s, 'users')) await authorizeCompany(db, s, companyId, 'company_admin', { clientAdmin: true });
  return db.transaction(async (tx) => {
    const u = await createAccount(tx as unknown as Db, { ...input, globalRole: 'client', permissions: [] });
    await tx.insert(memberships).values({ userId: u.id, companyId, role: input.role });
    await recordAudit(tx, { action: 'user.created', outcome: 'success', actorUserId: s.user.id, companyId, entityType: 'user', entityId: u.id, ...ctx, metadata: { globalRole: 'client', role: input.role } });
    return { ...userView(u), role: input.role };
  });
}

export async function updateUser(db: Db, s: Session, userId: string, patch: z.output<typeof userPatch>, ctx: RequestContext) {
  if (!hasPermission(s, 'users')) throw forbidden();
  if (userId === s.user.id && (patch.globalRole !== undefined || patch.permissions !== undefined || patch.active === false)) throw forbidden();
  const [cur] = await db.select().from(userAccounts).where(eq(userAccounts.id, userId)).limit(1);
  if (!cur) throw notFound('Usuário não encontrado.');
  // Gestor não mexe em administradores/gestores nem concede papéis privilegiados.
  if (!isAdmin(s) && PRIVILEGED.includes(cur.globalRole as GlobalRole)) throw forbidden();
  const role = (patch.globalRole ?? cur.globalRole) as GlobalRole;
  assertCanAssign(s, role, patch.permissions);
  const permissions = role === 'nett_manager' ? (patch.permissions ?? cur.permissions) : [];
  return db.transaction(async (tx) => {
    const [u] = await tx.update(userAccounts).set({ ...patch, permissions, updatedAt: new Date() }).where(eq(userAccounts.id, userId)).returning();
    const sensitive = role !== cur.globalRole || permissions.join() !== cur.permissions.join() || patch.active === false;
    if (sensitive) await tx.update(sessions).set({ revokedAt: new Date() }).where(and(eq(sessions.userId, userId), isNull(sessions.revokedAt)));
    await recordAudit(tx, {
      action: role !== cur.globalRole || permissions.join() !== cur.permissions.join() ? 'user.permissions_changed' : patch.active !== undefined && patch.active !== cur.active ? (patch.active ? 'user.activated' : 'user.deactivated') : 'user.updated',
      outcome: 'success', actorUserId: s.user.id, entityType: 'user', entityId: userId, ...ctx,
      metadata: { before: { globalRole: cur.globalRole, permissions: cur.permissions, active: cur.active }, after: { globalRole: u!.globalRole, permissions: u!.permissions, active: u!.active }, sessionsRevoked: sensitive },
    });
    return userView(u!);
  });
}

/** Atribui (ou altera o papel de) um usuário numa empresa. Atribuir um analista = dar acesso ao cliente. */
export async function setMembership(db: Db, s: Session, userId: string, input: z.output<typeof membershipInput>, ctx: RequestContext) {
  if (!hasPermission(s, 'users')) throw forbidden();
  const [u] = await db.select().from(userAccounts).where(eq(userAccounts.id, userId)).limit(1);
  const [c] = await db.select({ id: companies.id }).from(companies).where(eq(companies.id, input.companyId)).limit(1);
  if (!u || !c) throw notFound('Usuário ou empresa não encontrado.');
  if (u.globalRole === 'client' && input.role === 'consultant') throw unprocessable('Usuário de cliente usa os papéis viewer ou company_admin.');
  return db.transaction(async (tx) => {
    const [prev] = await tx.select().from(memberships).where(and(eq(memberships.userId, userId), eq(memberships.companyId, input.companyId))).limit(1);
    await tx.insert(memberships).values({ userId, companyId: input.companyId, role: input.role }).onConflictDoUpdate({ target: [memberships.userId, memberships.companyId], set: { role: input.role, updatedAt: new Date() } });
    await recordAudit(tx, { action: 'membership.granted', outcome: 'success', actorUserId: s.user.id, companyId: input.companyId, entityType: 'user', entityId: userId, ...ctx, metadata: { before: prev?.role ?? null, after: input.role } });
    return { userId, companyId: input.companyId, role: input.role };
  });
}

export async function removeMembership(db: Db, s: Session, userId: string, companyId: string, ctx: RequestContext) {
  if (!hasPermission(s, 'users')) throw forbidden();
  return db.transaction(async (tx) => {
    const [gone] = await tx.delete(memberships).where(and(eq(memberships.userId, userId), eq(memberships.companyId, companyId))).returning();
    if (!gone) throw notFound('Vínculo não encontrado.');
    await recordAudit(tx, { action: 'membership.revoked', outcome: 'success', actorUserId: s.user.id, companyId, entityType: 'user', entityId: userId, ...ctx, metadata: { before: gone.role } });
  });
}
