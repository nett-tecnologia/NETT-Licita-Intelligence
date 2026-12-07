/**
 * Prepara a empresa operadora (uso interno, ADR-026): cria/atualiza a empresa, vincula o usuário como
 * company_admin e cria o perfil de busca inicial (enfileira `match.profile`). Idempotente: não duplica o perfil.
 *
 *   npm run company:setup -- --cnpj 00000000000000 --name "RAZÃO SOCIAL" --trade "FANTASIA" --size ME --owner-email voce@empresa.com
 */
import { parseArgs } from 'node:util';
import { and, eq } from 'drizzle-orm';
import { closeDb, getDb } from '../../src/server/db';
import { companies, searchProfiles, userCredentials } from '../../src/server/db/schema';
import { enqueue } from '../../src/server/jobs/enqueue';
import { stopBoss } from '../../src/server/jobs/boss';
import { normalizeEmail } from '../../src/server/auth/session';
import { grantMembership } from '../../src/server/auth/users';
import { createSearchProfile } from '../../src/server/profiles/service';
import { NETT_INITIAL_PROFILE } from '../../src/server/profiles/initial-profile';
import { searchProfileCreate } from '../../src/server/profiles/dto';

async function main() {
  const { values: a } = parseArgs({ options: { cnpj: { type: 'string' }, name: { type: 'string' }, trade: { type: 'string' }, size: { type: 'string', default: 'ME' }, 'owner-email': { type: 'string' } } });
  const cnpj = (a.cnpj ?? '').replace(/\D/g, '');
  if (cnpj.length !== 14 || !a.name || !a['owner-email']) throw new Error('--cnpj (14 dígitos), --name e --owner-email obrigatórios');
  if (!['ME', 'EPP', 'DEMAIS'].includes(a.size!)) throw new Error('--size: ME | EPP | DEMAIS');
  const db = getDb();
  const [owner] = await db.select({ userId: userCredentials.userId }).from(userCredentials).where(eq(userCredentials.loginEmail, normalizeEmail(a['owner-email']))).limit(1);
  if (!owner) throw new Error('Usuário não encontrado: crie antes com npm run users -- upsert');

  const [company] = await db.insert(companies).values({ cnpj, legalName: a.name, tradeName: a.trade ?? null, size: a.size as 'ME' })
    .onConflictDoUpdate({ target: companies.cnpj, set: { legalName: a.name, tradeName: a.trade ?? null, size: a.size as 'ME', updatedAt: new Date() } })
    .returning({ id: companies.id });
  await grantMembership(db, owner.userId, company!.id, 'company_admin');
  console.log(`[company:setup] empresa ${company!.id}; ${normalizeEmail(a['owner-email'])} é company_admin`);

  const [existing] = await db.select({ id: searchProfiles.id }).from(searchProfiles)
    .where(and(eq(searchProfiles.companyId, company!.id), eq(searchProfiles.name, NETT_INITIAL_PROFILE.name))).limit(1);
  if (existing) {
    console.log(`[company:setup] perfil inicial já existe (${existing.id})`);
    return;
  }
  const r = await createSearchProfile(db, (searchProfileId) => enqueue('match.profile', { searchProfileId }), {
    companyId: company!.id, actorUserId: owner.userId, input: searchProfileCreate.parse(NETT_INITIAL_PROFILE), ctx: { ipHash: null, requestId: null },
  });
  console.log(`[company:setup] perfil inicial criado: ${JSON.stringify(r).slice(0, 200)}`);
}

main()
  .catch((e) => { console.error('[company:setup]', e instanceof Error ? e.message : e); process.exitCode = 1; })
  .finally(async () => { await stopBoss().catch(() => undefined); await closeDb(); });
