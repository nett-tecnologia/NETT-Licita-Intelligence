/** Sessões server-side: token aleatório no cookie, hash no banco, expiração absoluta e por inatividade. */
import { createHash, randomBytes } from 'node:crypto';
import { and, eq, isNull } from 'drizzle-orm';
import type { Db } from '../db';
import { companies, memberships, sessions, userAccounts, userCredentials } from '../db/schema';
import { SESSION_IDLE_S, SESSION_MAX_AGE_S } from './config';
import { dummyHash, verifyPassword } from './password';
import { AuthError } from './errors';

export type RealmRole = 'nett_admin' | 'nett_manager' | 'nett_consultant' | 'client';
export type Permission = 'finance' | 'users';
const REALM_ROLES: readonly string[] = ['nett_admin', 'nett_manager', 'nett_consultant', 'client'];
export type Session = {
  id: string;
  user: { id: string; email: string; name: string };
  realmRoles: RealmRole[];
  /** Permissões extras do gestor (administrador tem todas). Lidas do usuário a cada requisição. */
  permissions: Permission[];
  expiresAt: Date;
};

const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');

export const normalizeEmail = (email: string) => email.trim().toLowerCase();

/**
 * Login por e-mail e senha (ADR-026). Resposta única para e-mail inexistente, sem senha ou senha errada;
 * o hash fictício mantém o tempo de resposta parecido. Usuário desativado no app não entra.
 */
export async function authenticateWithPassword(db: Db, email: string, password: string) {
  const [row] = await db
    .select({ u: userAccounts, hash: userCredentials.passwordHash })
    .from(userCredentials)
    .innerJoin(userAccounts, eq(userAccounts.id, userCredentials.userId))
    .where(eq(userCredentials.loginEmail, normalizeEmail(email)))
    .limit(1);
  const ok = await verifyPassword(password, row?.hash ?? (await dummyHash()));
  if (!row || !ok) throw new AuthError('INVALID_CREDENTIALS', 401, 'E-mail ou senha inválidos.');
  if (!row.u.active) throw new AuthError('USER_INACTIVE', 403, 'Usuário desativado.');
  return { ...row.u, realmRoles: [row.u.globalRole] as RealmRole[] };
}

export async function createSession(db: Db, userId: string, realmRoles: RealmRole[], now = new Date()) {
  const token = randomBytes(32).toString('base64url');
  const expiresAt = new Date(now.getTime() + SESSION_MAX_AGE_S * 1000);
  await db.insert(sessions).values({ tokenHash: hashToken(token), userId, realmRoles, createdAt: now, lastSeenAt: now, expiresAt });
  return { token, expiresAt };
}

/** Resolve o token do cookie. Retorna null se ausente, revogada, expirada, ociosa ou usuário inativo. */
export async function resolveSession(db: Db, token: string | undefined, now = new Date()): Promise<Session | null> {
  if (!token || token.length > 128) return null;
  const [row] = await db
    .select({ s: sessions, u: userAccounts })
    .from(sessions)
    .innerJoin(userAccounts, eq(userAccounts.id, sessions.userId))
    .where(and(eq(sessions.tokenHash, hashToken(token)), isNull(sessions.revokedAt)))
    .limit(1);
  if (!row || !row.u.active) return null;
  if (row.s.expiresAt <= now || now.getTime() - row.s.lastSeenAt.getTime() > SESSION_IDLE_S * 1000) return null;
  if (now.getTime() - row.s.lastSeenAt.getTime() > 60_000) {
    await db.update(sessions).set({ lastSeenAt: now }).where(eq(sessions.id, row.s.id));
  }
  return {
    id: row.s.id,
    user: { id: row.u.id, email: row.u.email, name: row.u.name },
    // Papel e permissões vêm do usuário (não do snapshot do login): rebaixar alguém vale na hora.
    realmRoles: REALM_ROLES.includes(row.u.globalRole) ? [row.u.globalRole as RealmRole] : [],
    permissions: row.u.permissions.filter((p): p is Permission => p === 'finance' || p === 'users'),
    expiresAt: row.s.expiresAt,
  };
}

export async function revokeSession(db: Db, token: string | undefined, now = new Date()) {
  if (!token) return;
  await db.update(sessions).set({ revokedAt: now }).where(and(eq(sessions.tokenHash, hashToken(token)), isNull(sessions.revokedAt)));
}

/** Empresas visíveis para a sessão (administrador e gestor da consultoria veem todas as ativas). */
export async function listAccessibleCompanies(db: Db, session: Session) {
  if (session.realmRoles.includes('nett_admin') || session.realmRoles.includes('nett_manager')) {
    const rows = await db.select({ id: companies.id, legalName: companies.legalName, serviceModel: companies.serviceModel }).from(companies).where(eq(companies.status, 'active'));
    return rows.map((r) => ({ ...r, role: 'company_admin' as const }));
  }
  return db
    .select({ id: companies.id, legalName: companies.legalName, serviceModel: companies.serviceModel, role: memberships.role })
    .from(memberships)
    .innerJoin(companies, eq(companies.id, memberships.companyId))
    .where(and(eq(memberships.userId, session.user.id), eq(companies.status, 'active')));
}
