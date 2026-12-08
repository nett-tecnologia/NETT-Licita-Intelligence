/** Administração de contas internas (ADR-026, T-504): cria/atualiza usuário e senha, desativa, vincula a empresa. */
import { and, eq, isNull, ne } from 'drizzle-orm';
import type { Db } from '../db';
import { memberships, sessions, userAccounts, userCredentials } from '../db/schema';
import { hashPassword, PASSWORD_MAX, PASSWORD_MIN, verifyPassword } from './password';
import { normalizeEmail, type RealmRole } from './session';
import type { CompanyRole } from './guard';

export type UpsertUserInput = { email: string; name: string; globalRole: RealmRole; password?: string };

/** Cria a conta ou atualiza nome/papel. Troca de senha revoga as sessões abertas do usuário. */
export async function upsertUser(db: Db, input: UpsertUserInput) {
  const loginEmail = normalizeEmail(input.email);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(loginEmail)) throw new Error('E-mail inválido');
  const hash = input.password !== undefined ? await hashPassword(input.password) : undefined;
  return db.transaction(async (tx) => {
    const [cred] = await tx.select({ userId: userCredentials.userId }).from(userCredentials).where(eq(userCredentials.loginEmail, loginEmail)).limit(1);
    let userId = cred?.userId;
    if (userId) {
      await tx.update(userAccounts).set({ name: input.name, globalRole: input.globalRole, updatedAt: new Date() }).where(eq(userAccounts.id, userId));
      if (hash) {
        await tx.update(userCredentials).set({ passwordHash: hash, updatedAt: new Date() }).where(eq(userCredentials.userId, userId));
        await tx.update(sessions).set({ revokedAt: new Date() }).where(eq(sessions.userId, userId));
      }
    } else {
      if (!hash) throw new Error('Senha obrigatória para criar usuário');
      [{ id: userId }] = await tx.insert(userAccounts).values({ email: loginEmail, name: input.name, globalRole: input.globalRole }).returning({ id: userAccounts.id });
      await tx.insert(userCredentials).values({ userId, loginEmail, passwordHash: hash });
    }
    return { userId: userId!, created: !cred };
  });
}

export async function setUserActive(db: Db, email: string, active: boolean) {
  const [cred] = await db.select({ userId: userCredentials.userId }).from(userCredentials).where(eq(userCredentials.loginEmail, normalizeEmail(email))).limit(1);
  if (!cred) throw new Error('Usuário não encontrado');
  await db.update(userAccounts).set({ active, updatedAt: new Date() }).where(eq(userAccounts.id, cred.userId));
  if (!active) await db.update(sessions).set({ revokedAt: new Date() }).where(eq(sessions.userId, cred.userId));
  return cred.userId;
}

export async function grantMembership(db: Db, userId: string, companyId: string, role: CompanyRole) {
  await db.insert(memberships).values({ userId, companyId, role })
    .onConflictDoUpdate({ target: [memberships.userId, memberships.companyId], set: { role, updatedAt: new Date() } });
}

/**
 * Troca de senha pelo próprio usuário: confere a senha atual, exige uma nova diferente (12–256) e revoga as
 * demais sessões abertas (mantém a atual). Erros: INVALID_CREDENTIALS (senha atual) e WEAK_PASSWORD.
 */
export async function changeOwnPassword(db: Db, input: { userId: string; currentPassword: string; newPassword: string; keepSessionId: string }) {
  const [cred] = await db.select().from(userCredentials).where(eq(userCredentials.userId, input.userId)).limit(1);
  if (!cred || !(await verifyPassword(input.currentPassword, cred.passwordHash))) throw new PasswordChangeError('INVALID_CREDENTIALS', 'Senha atual incorreta.');
  if (input.newPassword.length < PASSWORD_MIN || input.newPassword.length > PASSWORD_MAX) {
    throw new PasswordChangeError('WEAK_PASSWORD', `A nova senha deve ter entre ${PASSWORD_MIN} e ${PASSWORD_MAX} caracteres.`);
  }
  if (input.newPassword === input.currentPassword) throw new PasswordChangeError('WEAK_PASSWORD', 'A nova senha deve ser diferente da atual.');
  const hash = await hashPassword(input.newPassword);
  await db.transaction(async (tx) => {
    await tx.update(userCredentials).set({ passwordHash: hash, updatedAt: new Date() }).where(eq(userCredentials.userId, input.userId));
    await tx.update(sessions).set({ revokedAt: new Date() }).where(and(eq(sessions.userId, input.userId), ne(sessions.id, input.keepSessionId), isNull(sessions.revokedAt)));
  });
}

export class PasswordChangeError extends Error {
  constructor(readonly code: 'INVALID_CREDENTIALS' | 'WEAK_PASSWORD', message: string) {
    super(message);
  }
}
