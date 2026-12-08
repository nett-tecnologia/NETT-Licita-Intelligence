/** Troca de senha pelo próprio usuário (ADR-026) com Postgres (DATABASE_URL_TEST). */
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import type { Db } from '../db';
import * as s from '../db/schema';
import { authenticateWithPassword, createSession, resolveSession } from './session';
import { changeOwnPassword, PasswordChangeError, upsertUser } from './users';

const url = process.env.DATABASE_URL_TEST;
if (!url) throw new Error('DATABASE_URL_TEST não configurada');
const pool = new Pool({ connectionString: url, max: 2 });
const db = drizzle(pool, { schema: s, casing: 'snake_case' }) as unknown as Db;
after(() => pool.end());

test('confere a senha atual, valida a nova, troca o hash e encerra só as outras sessões', async () => {
  const email = `pw-${Date.now()}@x.test`;
  const { userId } = await upsertUser(db, { email, name: 'P', globalRole: 'nett_consultant', password: 'senha-antiga-123' });
  const a = await createSession(db, userId, ['nett_consultant']);
  const b = await createSession(db, userId, ['nett_consultant']);
  const atual = (await resolveSession(db, a.token))!;
  const tentar = (currentPassword: string, newPassword: string) => changeOwnPassword(db, { userId, currentPassword, newPassword, keepSessionId: atual.id });

  await assert.rejects(tentar('errada-errada-1', 'senha-nova-segura-1'), (e) => e instanceof PasswordChangeError && e.code === 'INVALID_CREDENTIALS');
  await assert.rejects(tentar('senha-antiga-123', 'curta'), (e) => e instanceof PasswordChangeError && e.code === 'WEAK_PASSWORD');
  await assert.rejects(tentar('senha-antiga-123', 'senha-antiga-123'), (e) => e instanceof PasswordChangeError && e.code === 'WEAK_PASSWORD');
  assert.ok(await resolveSession(db, b.token), 'tentativas recusadas não encerram sessões');

  await tentar('senha-antiga-123', 'senha-nova-segura-1');
  await assert.rejects(authenticateWithPassword(db, email, 'senha-antiga-123'));
  assert.equal((await authenticateWithPassword(db, email, 'senha-nova-segura-1')).id, userId);
  assert.ok(await resolveSession(db, a.token), 'sessão atual continua');
  assert.equal(await resolveSession(db, b.token), null, 'outra sessão encerrada');
});
