'use client';

/** Páginas do ambiente do cliente: sempre sobre a empresa atual (isolamento garantido pelas APIs). */
import Link from 'next/link';
import { HistoricoEmpresa, IndicadoresEmpresa } from '@/components/consultoria/empresa-blocos';
import { NovoUsuarioEmpresa, PAPEL_GLOBAL } from '@/components/consultoria/usuarios';
import { Estado, Selo, Tabela, td, useApi } from '@/components/consultoria/base';
import { useAcesso, useSessao } from '@/components/sessao/sessao-provider';
import { botaoSecundario, PageHeader, Painel, Vazio } from '@/components/plataforma/ui';
import { IconBuilding, IconLock } from '@/components/icons';

function SemEmpresa() {
  return <Vazio icone={<IconBuilding size={22} />} titulo="Nenhuma empresa vinculada">Peça a um administrador para vincular seu usuário a uma empresa.</Vazio>;
}

export function IndicadoresCliente() {
  const { empresaAtual } = useSessao();
  return (
    <>
      <PageHeader eyebrow={empresaAtual?.legalName} titulo="Indicadores" descricao="Resultados das licitações acompanhadas para a sua empresa." />
      {empresaAtual ? <IndicadoresEmpresa companyId={empresaAtual.id} /> : <SemEmpresa />}
    </>
  );
}

export function HistoricoCliente() {
  const { empresaAtual } = useSessao();
  return (
    <>
      <PageHeader eyebrow={empresaAtual?.legalName} titulo="Histórico" descricao="Atividades registradas no ambiente da sua empresa: pipeline, documentos e usuários." />
      {empresaAtual ? <HistoricoEmpresa companyId={empresaAtual.id} /> : <SemEmpresa />}
    </>
  );
}

const PAPEL: Record<string, string> = { company_admin: 'Administrador', consultant: 'Analista', viewer: 'Usuário' };
type Usuarios = { items: Array<{ id: string; name: string; email: string; active: boolean; role: string }> };

export function UsuariosEmpresa() {
  const { empresaAtual } = useSessao();
  const r = useApi<Usuarios>(empresaAtual ? `/api/v1/companies/${empresaAtual.id}/users` : null);
  if (!empresaAtual) return <SemEmpresa />;
  return (
    <>
      <PageHeader eyebrow={empresaAtual.legalName} titulo="Usuários" descricao="Pessoas da sua empresa com acesso à plataforma." />
      <div className="space-y-5">
        <Painel semPadding>
          <Estado r={r}>
            {(d) => (
              <Tabela cabecalho={['Nome', 'E-mail', 'Perfil', 'Situação']} temLinhas={d.items.length > 0} vazio="Nenhum usuário.">
                {d.items.map((u) => (
                  <tr key={u.id}>
                    <td className={`${td} font-medium text-nett-text`}>{u.name}</td>
                    <td className={td}>{u.email}</td>
                    <td className={td}>{PAPEL[u.role] ?? u.role}</td>
                    <td className={td}><Selo s={u.active ? 'active' : 'suspended'} /></td>
                  </tr>
                ))}
              </Tabela>
            )}
          </Estado>
        </Painel>
        <NovoUsuarioEmpresa companyId={empresaAtual.id} onCriado={r.recarregar} />
      </div>
    </>
  );
}

export function ContaView() {
  const s = useSessao();
  const a = useAcesso();
  return (
    <>
      <PageHeader titulo="Configurações da conta" descricao="Seus dados de acesso e a empresa em que você está trabalhando." />
      <div className="grid gap-5 lg:grid-cols-2">
        <Painel titulo="Seu usuário" acao={<Link href="/conta/senha" className={botaoSecundario}><IconLock size={16} /> Trocar senha</Link>}>
          <dl className="grid grid-cols-[8rem_1fr] gap-y-2 text-sm">
            <dt className="text-nett-text-muted">Nome</dt><dd className="text-nett-text">{s.usuario.nome}</dd>
            <dt className="text-nett-text-muted">E-mail</dt><dd className="text-nett-text">{s.usuario.email}</dd>
            <dt className="text-nett-text-muted">Papel</dt><dd className="text-nett-text">{s.papeisGlobais.map((p) => PAPEL_GLOBAL[p] ?? p).join(', ')}</dd>
          </dl>
        </Painel>
        <Painel titulo="Empresa atual">
          {s.empresaAtual ? (
            <dl className="grid grid-cols-[8rem_1fr] gap-y-2 text-sm">
              <dt className="text-nett-text-muted">Razão social</dt><dd className="text-nett-text">{s.empresaAtual.legalName}</dd>
              <dt className="text-nett-text-muted">Seu perfil</dt><dd className="text-nett-text">{PAPEL[s.empresaAtual.role] ?? s.empresaAtual.role}</dd>
              <dt className="text-nett-text-muted">Atendimento</dt><dd className="text-nett-text">{s.empresaAtual.serviceModel === 'consulting' ? 'Consultoria' : 'Plataforma direta'}</dd>
            </dl>
          ) : <p className="text-sm text-nett-text-muted">Nenhuma empresa vinculada.</p>}
          {a.clienteConsultoria ? <p className="mt-4 text-xs text-nett-text-muted">Alterações cadastrais são feitas pela consultoria. Fale com seu responsável.</p> : null}
        </Painel>
      </div>
    </>
  );
}
