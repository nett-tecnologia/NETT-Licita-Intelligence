/**
 * Acesso às páginas, calculado no servidor (mesma regra de acessoDe). Páginas fora do perfil redirecionam;
 * os dados continuam protegidos pelas APIs (guard.ts), independentemente disto.
 */
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { COOKIE_EMPRESA, escolherEmpresa } from '@/components/sessao/empresa-atual';
import { acessoDe, type Acesso } from '@/components/sessao/acesso';
import { getSession } from '@/server/auth';
import { listAccessibleCompanies } from '@/server/auth/session';
import { getDb } from '@/server/db';

export async function acessoServidor(): Promise<Acesso> {
  const session = await getSession();
  if (!session) redirect('/login');
  const empresas = await listAccessibleCompanies(getDb(), session);
  const empresaAtual = escolherEmpresa(empresas, (await cookies()).get(COOKIE_EMPRESA)?.value);
  return acessoDe({ papeisGlobais: session.realmRoles, permissoes: session.permissions, empresaAtual });
}

/** Redireciona ao painel quando a página não é do perfil. */
export async function exigir(regra: (a: Acesso) => boolean): Promise<Acesso> {
  const a = await acessoServidor();
  if (!regra(a)) redirect('/');
  return a;
}
