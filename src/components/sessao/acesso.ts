/** Regras de exibição por perfil (sem 'use client': usadas também no servidor). */
import type { EmpresaAcessivel } from './empresa-atual';

/**
 * O que a interface oferece a esta sessão. Espelha as regras do servidor (guard.ts), que continuam sendo a
 * única proteção real: esconder um menu aqui é só experiência.
 */
export type Acesso = {
  /** Profissional da consultoria (administrador, gestor ou analista). */
  interno: boolean;
  /** Administrador ou gestor: carteira inteira. */
  carteira: boolean;
  financeiro: boolean;
  gestaoUsuarios: boolean;
  /** Radar e perfis de busca: consultoria ou empresa que contratou só a plataforma. */
  usaRadar: boolean;
  /** Pode alterar pipeline/documentos da empresa atual. */
  edita: boolean;
  /** Usuário de cliente da consultoria (ambiente do cliente, só leitura). */
  clienteConsultoria: boolean;
  /** Administrador da própria empresa (gerencia os usuários dela). */
  adminCliente: boolean;
};

export function acessoDe(s: {
  papeisGlobais: readonly string[];
  permissoes: readonly string[];
  empresaAtual: Pick<EmpresaAcessivel, 'role' | 'serviceModel'> | null;
}): Acesso {
  const admin = s.papeisGlobais.includes('nett_admin');
  const gestor = s.papeisGlobais.includes('nett_manager');
  const interno = admin || gestor || s.papeisGlobais.includes('nett_consultant');
  const direta = s.empresaAtual?.serviceModel === 'self_service';
  const clienteConsultoria = !interno && !direta;
  return {
    interno,
    carteira: admin || gestor,
    financeiro: admin || (gestor && s.permissoes.includes('finance')),
    gestaoUsuarios: admin || (gestor && s.permissoes.includes('users')),
    usaRadar: interno || direta,
    edita: interno ? s.empresaAtual?.role !== 'viewer' || admin || gestor : direta && s.empresaAtual?.role !== 'viewer',
    clienteConsultoria,
    adminCliente: !interno && s.empresaAtual?.role === 'company_admin',
  };
}

