'use client';

import { createContext, useContext } from 'react';
import type { EmpresaAcessivel } from './empresa-atual';
import { acessoDe, type Acesso } from './acesso';

export { acessoDe, type Acesso };

export type SessaoCliente = {
  usuario: { nome: string; email: string };
  papeisGlobais: Array<'nett_admin' | 'nett_manager' | 'nett_consultant' | 'client'>;
  permissoes: Array<'finance' | 'users'>;
  empresas: EmpresaAcessivel[];
  empresaAtual: EmpresaAcessivel | null;
};

const Contexto = createContext<SessaoCliente | null>(null);

/** Dados da sessão já autorizados no servidor (layout). Sem tokens nem segredos. */
export function SessaoProvider({ valor, children }: { valor: SessaoCliente; children: React.ReactNode }) {
  return <Contexto.Provider value={valor}>{children}</Contexto.Provider>;
}

export function useAcesso(): Acesso {
  return acessoDe(useSessao());
}

export function useSessao(): SessaoCliente {
  const valor = useContext(Contexto);
  if (!valor) throw new Error('useSessao fora do SessaoProvider');
  return valor;
}
