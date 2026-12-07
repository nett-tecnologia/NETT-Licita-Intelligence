/**
 * Contas internas (ADR-026). Usa DATABASE_URL. A senha vem de NEW_USER_PASSWORD ou da entrada padrão
 * (nunca por argumento, para não ficar no histórico do shell).
 *
 *   npm run users -- upsert --email a@nett.com.br --name "Ana" [--role nett_admin|nett_consultant]
 *   npm run users -- upsert --email a@nett.com.br --name "Ana" --keep-password
 *   npm run users -- deactivate --email a@nett.com.br    |   activate --email ...
 *   npm run users -- grant --email a@nett.com.br --company <uuid> --company-role company_admin|consultant|viewer
 */
import { parseArgs } from 'node:util';
import { eq } from 'drizzle-orm';
import { closeDb, getDb } from '../../src/server/db';
import { userCredentials } from '../../src/server/db/schema';
import { normalizeEmail } from '../../src/server/auth/session';
import { grantMembership, setUserActive, upsertUser } from '../../src/server/auth/users';

async function readPassword(): Promise<string> {
  if (process.env.NEW_USER_PASSWORD) return process.env.NEW_USER_PASSWORD;
  if (process.stdin.isTTY) process.stderr.write('Senha (mín. 12 caracteres), Enter para terminar: ');
  let data = '';
  for await (const chunk of process.stdin) {
    data += chunk;
    if (data.includes('\n')) break;
  }
  return data.split(/\r?\n/)[0];
}

async function main() {
  const [cmd, ...rest] = process.argv.slice(2);
  const { values: a } = parseArgs({
    args: rest,
    options: {
      email: { type: 'string' }, name: { type: 'string' }, role: { type: 'string', default: 'nett_consultant' },
      'keep-password': { type: 'boolean', default: false }, company: { type: 'string' }, 'company-role': { type: 'string', default: 'consultant' },
    },
  });
  if (!a.email) throw new Error('--email obrigatório');
  const db = getDb();
  if (cmd === 'upsert') {
    if (!a.name) throw new Error('--name obrigatório');
    if (a.role !== 'nett_admin' && a.role !== 'nett_consultant') throw new Error('--role inválido');
    const password = a['keep-password'] ? undefined : await readPassword();
    const r = await upsertUser(db, { email: a.email, name: a.name, globalRole: a.role, password });
    console.log(`[users] ${r.created ? 'criado' : 'atualizado'}: ${normalizeEmail(a.email)} (${r.userId})`);
  } else if (cmd === 'activate' || cmd === 'deactivate') {
    await setUserActive(db, a.email, cmd === 'activate');
    console.log(`[users] ${cmd === 'activate' ? 'ativado' : 'desativado'}: ${normalizeEmail(a.email)}`);
  } else if (cmd === 'grant') {
    const role = a['company-role'];
    if (!a.company || !['company_admin', 'consultant', 'viewer'].includes(role!)) throw new Error('--company e --company-role válidos obrigatórios');
    const [cred] = await db.select({ userId: userCredentials.userId }).from(userCredentials).where(eq(userCredentials.loginEmail, normalizeEmail(a.email))).limit(1);
    if (!cred) throw new Error('Usuário não encontrado');
    await grantMembership(db, cred.userId, a.company, role as 'company_admin' | 'consultant' | 'viewer');
    console.log(`[users] vínculo ${role} em ${a.company}: ${normalizeEmail(a.email)}`);
  } else {
    throw new Error('Comando: upsert | activate | deactivate | grant');
  }
}

main()
  .catch((e) => { console.error('[users]', e instanceof Error ? e.message : e); process.exitCode = 1; })
  .finally(() => closeDb());
