/** Administração de contas internas (ADR-026, T-504): cria/atualiza usuário e senha, desativa, vincula a empresa. */
import { eq } from 'drizzle-orm';
import type { Db } from '../db';
import { memberships, sessions, userAccounts, userCredentials } from '../db/schema';
import { hashPassword } from './password';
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
