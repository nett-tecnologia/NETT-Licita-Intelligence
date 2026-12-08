'use client';

import Link from 'next/link';
import { useState } from 'react';
import type { getClient } from '@/server/consultancy/clients';
import type { commissionsDashboard } from '@/server/consultancy/dashboards';
import type { listFees } from '@/server/consultancy/fees';
import type { TrackingView } from '@/contracts/api/pipeline';
import { useAcesso } from '@/components/sessao/sessao-provider';
import { cnpjFormatado } from '@/lib/plataforma/formato';
import { botaoPrimario, botaoSecundario, PageHeader, Painel } from '@/components/plataforma/ui';
import { ApiErro, dataBr, dinheiro, enviar, Estado, mesBr, Selo, Tabela, td, useApi } from './base';
import { CamposCliente, clienteParaApi, type ClienteForm, MensagemErro, useUsuariosInternos } from './clientes';
import { condicaoParaApi, condicaoVazia, type CondicaoForm, FormCondicao } from './condicao-form';
import { HistoricoEmpresa, IndicadoresEmpresa } from './empresa-blocos';
import { NovoUsuarioEmpresa } from './usuarios';

type Cliente = Awaited<ReturnType<typeof getClient>>;
type Aba = 'dados' | 'usuarios' | 'pipeline' | 'documentos' | 'condicoes' | 'mensalidades' | 'comissoes' | 'indicadores' | 'historico';

export function ClienteDetalhe({ id }: { id: string }) {
  const { financeiro, gestaoUsuarios } = useAcesso();
  const r = useApi<Cliente>(`/api/v1/consultancy/clients/${id}`);
  const [aba, setAba] = useState<Aba>('dados');
  const abas: Array<[Aba, string, boolean]> = [
    ['dados', 'Cadastro', true], ['usuarios', 'Usuários', true], ['pipeline', 'Pipeline', true], ['documentos', 'Documentos', true],
    ['condicoes', 'Condições comerciais', financeiro], ['mensalidades', 'Mensalidades', financeiro], ['comissoes', 'Comissões', financeiro],
    ['indicadores', 'Indicadores', true], ['historico', 'Histórico', true],
  ];
  return (
    <Estado r={r}>
      {(c) => (
        <>
          <PageHeader
            eyebrow={<Link href="/consultoria/clientes" className="hover:text-nett-gold">← Clientes</Link>}
            titulo={c.tradeName || c.legalName}
            descricao={`${c.legalName} · CNPJ ${cnpjFormatado(c.cnpj)}`}
            acoes={<div className="flex gap-2"><Selo s={c.serviceModel} /><Selo s={c.status} /></div>}
          />
          <nav className="mb-5 flex gap-1 overflow-x-auto border-b border-nett-text-muted/15" aria-label="Seções do cliente">
            {abas.filter(([, , ok]) => ok).map(([k, rot]) => (
              <button key={k} type="button" onClick={() => setAba(k)} aria-current={aba === k ? 'page' : undefined}
                className={`whitespace-nowrap border-b-2 px-3 py-2 text-sm transition ${aba === k ? 'border-nett-gold font-semibold text-nett-text' : 'border-transparent text-nett-text-muted hover:text-nett-text'}`}>
                {rot}
              </button>
            ))}
          </nav>
          {aba === 'dados' ? <Cadastro c={c} onSalvo={r.recarregar} /> : null}
          {aba === 'usuarios' ? <UsuariosCliente c={c} podeCriar={gestaoUsuarios} onCriado={r.recarregar} /> : null}
          {aba === 'pipeline' ? <PipelineCliente id={id} /> : null}
          {aba === 'documentos' ? <DocumentosCliente id={id} /> : null}
          {aba === 'condicoes' ? <Condicoes c={c} onSalvo={r.recarregar} /> : null}
          {aba === 'mensalidades' ? <MensalidadesCliente id={id} /> : null}
          {aba === 'comissoes' ? <ComissoesCliente id={id} /> : null}
          {aba === 'indicadores' ? <IndicadoresEmpresa companyId={id} /> : null}
          {aba === 'historico' ? <HistoricoEmpresa companyId={id} /> : null}
        </>
      )}
    </Estado>
  );
}

const paraForm = (c: Cliente): ClienteForm => ({
  legalName: c.legalName, tradeName: c.tradeName ?? '', cnpj: c.cnpj, size: c.size as ClienteForm['size'], serviceModel: c.serviceModel, stateRegistration: c.stateRegistration ?? '',
  address: c.address ?? '', segment: c.segment ?? '', contactName: c.contactName ?? '', contactEmail: c.contactEmail ?? '', contactPhone: c.contactPhone ?? '',
  accountManagerId: c.accountManagerId ?? '', contractStartDate: c.contractStartDate ?? '', internalNotes: c.internalNotes ?? '',
});

function Cadastro({ c, onSalvo }: { c: Cliente; onSalvo: () => void }) {
  const { carteira } = useAcesso();
  const usuarios = useUsuariosInternos();
  const [f, setF] = useState(() => paraForm(c));
  const [erro, setErro] = useState<ApiErro | null>(null);
  const [ok, setOk] = useState(false);
  const salvar = async (extra: Record<string, unknown> = {}) => {
    setErro(null); setOk(false);
    try { await enviar(`/api/v1/consultancy/clients/${c.id}`, 'PATCH', { ...clienteParaApi(f), ...extra }); setOk(true); onSalvo(); } catch (e) { setErro(e as ApiErro); }
  };
  return (
    <Painel titulo="Dados cadastrais" descricao={c.accountManager ? `Responsável interno: ${c.accountManager.name}` : 'Sem responsável interno definido.'}>
      <form className="space-y-5" onSubmit={(e) => { e.preventDefault(); void salvar(); }}>
        <fieldset disabled={!carteira} className="contents"><CamposCliente f={f} set={setF} usuarios={usuarios.dados?.items ?? []} /></fieldset>
        <MensagemErro erro={erro} />
        {ok ? <p role="status" className="text-sm text-nett-gold">Alterações salvas e registradas no histórico.</p> : null}
        {carteira ? (
          <div className="flex flex-wrap gap-2">
            <button type="submit" className={botaoPrimario}>Salvar alterações</button>
            {c.status === 'active' ? (
              <button type="button" className={botaoSecundario} onClick={() => confirm('Inativar este cliente? Os usuários dele deixam de acessar a plataforma.') && void salvar({ status: 'suspended' })}>Inativar cliente</button>
            ) : (
              <button type="button" className={botaoSecundario} onClick={() => void salvar({ status: 'active' })}>Reativar cliente</button>
            )}
          </div>
        ) : null}
      </form>
    </Painel>
  );
}

const PAPEL_EMPRESA: Record<string, string> = { company_admin: 'Administrador do cliente', consultant: 'Analista', viewer: 'Usuário' };

function UsuariosCliente({ c, podeCriar, onCriado }: { c: Cliente; podeCriar: boolean; onCriado: () => void }) {
  return (
    <div className="space-y-5">
      <Painel titulo="Pessoas com acesso a este cliente" semPadding>
        <Tabela cabecalho={['Nome', 'E-mail', 'Tipo', 'Papel no cliente', 'Situação']} temLinhas={c.users.length > 0} vazio="Nenhum usuário vinculado.">
          {c.users.map((u) => (
            <tr key={u.id}>
              <td className={`${td} font-medium text-nett-text`}>{u.name}</td>
              <td className={td}>{u.email}</td>
              <td className={td}>{u.globalRole === 'client' ? 'Cliente' : 'Consultoria'}</td>
              <td className={td}>{PAPEL_EMPRESA[u.role] ?? u.role}</td>
              <td className={td}><Selo s={u.active ? 'active' : 'suspended'} /></td>
            </tr>
          ))}
        </Tabela>
      </Painel>
      {podeCriar ? <NovoUsuarioEmpresa companyId={c.id} onCriado={onCriado} /> : null}
      <p className="text-xs text-nett-text-muted">Analistas da consultoria são vinculados a clientes em <Link href="/consultoria/usuarios" className="underline">Usuários</Link>.</p>
    </div>
  );
}

const ETAPA: Record<string, string> = { triage: 'Triagem', analysis: 'Análise', documentation: 'Documentação', proposal: 'Proposta', dispute: 'Disputa', result: 'Resultado' };
const ORIGEM: Record<string, string> = { radar: 'Radar', manual: 'Manual', legacy: 'Anterior à rastreabilidade' };
const RESULTADO: Record<string, string> = { won: 'Ganha', lost: 'Perdida', withdrawn: 'Desistência' };

function PipelineCliente({ id }: { id: string }) {
  const r = useApi<{ items: TrackingView[] }>(`/api/v1/companies/${id}/trackings`);
  return (
    <Painel semPadding descricao="Para mover etapas ou registrar resultados, selecione o cliente no seletor do topo e abra o Pipeline.">
      <Estado r={r}>
        {(d) => {
          const ativos = d.items.filter((t) => !t.discardedAt);
          return (
            <Tabela cabecalho={['Licitação', 'Órgão', 'Etapa', 'Resultado', 'Origem', 'Aderência na inclusão', 'Incluída em']} temLinhas={ativos.length > 0} vazio="Nenhuma licitação no pipeline deste cliente.">
              {ativos.map((t) => (
                <tr key={t.id}>
                  <td className={td}><span className="line-clamp-2 font-medium text-nett-text">{t.opportunity.title}</span></td>
                  <td className={td}>{t.opportunity.agencyName}</td>
                  <td className={td}>{ETAPA[t.stage] ?? t.stage}</td>
                  <td className={td}>{t.outcome ? RESULTADO[t.outcome] : '—'}</td>
                  <td className={td}>{ORIGEM[t.origin] ?? t.origin}</td>
                  <td className={`${td} font-mono`}>{t.matchScoreAtAdd ?? '—'}</td>
                  <td className={td}>{dataBr(t.createdAt)}</td>
                </tr>
              ))}
            </Tabela>
          );
        }}
      </Estado>
    </Painel>
  );
}

type Certidao = { id: string; title: string; category: string; issuer: string; validUntil: string | null };

function DocumentosCliente({ id }: { id: string }) {
  const r = useApi<{ data: Certidao[] }>(`/api/v1/companies/${id}/certificates`);
  return (
    <Painel semPadding descricao="Documentos do cofre deste cliente. Para enviar novos, selecione o cliente no topo e abra Documentos.">
      <Estado r={r}>
        {(d) => (
          <Tabela cabecalho={['Documento', 'Emissor', 'Validade']} temLinhas={d.data.length > 0} vazio="Nenhum documento cadastrado.">
            {d.data.map((c) => (
              <tr key={c.id}>
                <td className={`${td} font-medium text-nett-text`}>{c.title}</td>
                <td className={td}>{c.issuer}</td>
                <td className={td}>{dataBr(c.validUntil)}</td>
              </tr>
            ))}
          </Tabela>
        )}
      </Estado>
    </Painel>
  );
}

const COBRANCA: Record<string, string> = { monthly: 'Mensalidade', custom: 'Personalizado', none: 'Sem cobrança' };
const COMISSAO: Record<string, string> = { percent: 'Percentual', fixed: 'Valor fixo', percent_plus_fixed: 'Percentual + fixo', none: 'Sem comissão' };
const BASE: Record<string, string> = { won_value: 'valor ganho', estimated_value: 'valor estimado' };

function Condicoes({ c, onSalvo }: { c: Cliente; onSalvo: () => void }) {
  const [nova, setNova] = useState(false);
  const [f, setF] = useState<CondicaoForm>(condicaoVazia);
  const [erro, setErro] = useState<ApiErro | null>(null);
  const terms = c.terms ?? [];
  return (
    <div className="space-y-5">
      <Painel titulo="Histórico de condições comerciais" descricao="Cada alteração cria uma nova vigência. Mensalidades e comissões já calculadas mantêm a condição da época." semPadding
        acao={<button type="button" className={botaoPrimario} onClick={() => setNova((v) => !v)}>Nova vigência</button>}>
        <Tabela cabecalho={['Vigência', 'Cobrança', 'Vencimento', 'Comissão', 'Prazo', 'Observações']} temLinhas={terms.length > 0} vazio="Nenhuma condição comercial cadastrada: não há mensalidades nem comissões para este cliente.">
          {terms.map((t) => (
            <tr key={t.id}>
              <td className={td}>{dataBr(t.validFrom)} → {t.validTo ? dataBr(t.validTo) : <strong className="text-nett-gold">vigente</strong>}</td>
              <td className={td}>{COBRANCA[t.billingModel]}{t.billingModel === 'monthly' ? ` · ${dinheiro(t.monthlyFee)}` : ''}</td>
              <td className={td}>{t.dueDay ? `dia ${t.dueDay}` : '—'}</td>
              <td className={td}>
                {COMISSAO[t.commissionModel]}
                {t.commissionPercent ? ` · ${Number(t.commissionPercent).toLocaleString('pt-BR')}% do ${BASE[t.commissionBase ?? ''] ?? '—'}` : ''}
                {t.commissionFixed ? ` · ${dinheiro(t.commissionFixed)}` : ''}
              </td>
              <td className={td}>{t.commissionDueDays !== null ? `${t.commissionDueDays} dias` : '—'}</td>
              <td className={`${td} max-w-72 text-xs`}>{[t.billingRules, t.notes].filter(Boolean).join(' · ') || '—'}</td>
            </tr>
          ))}
        </Tabela>
      </Painel>
      {nova ? (
        <Painel titulo="Nova vigência">
          <form className="space-y-4" onSubmit={async (e) => {
            e.preventDefault(); setErro(null);
            try { await enviar(`/api/v1/consultancy/clients/${c.id}/terms`, 'POST', condicaoParaApi(f)); setNova(false); setF(condicaoVazia()); onSalvo(); } catch (err) { setErro(err as ApiErro); }
          }}>
            <FormCondicao f={f} set={setF} />
            <MensagemErro erro={erro} />
            <button type="submit" className={botaoPrimario}>Salvar vigência</button>
          </form>
        </Painel>
      ) : null}
    </div>
  );
}

type Fees = Awaited<ReturnType<typeof listFees>>;
function MensalidadesCliente({ id }: { id: string }) {
  const r = useApi<Fees>(`/api/v1/consultancy/fees?companyId=${id}`);
  return (
    <Painel semPadding descricao={<>Gerar, pagar e cancelar em <Link href={`/consultoria/mensalidades?cliente=${id}`} className="underline">Mensalidades</Link>.</>}>
      <Estado r={r}>
        {(d) => (
          <Tabela cabecalho={['Competência', 'Vencimento', 'Valor', 'Pago', 'Situação']} temLinhas={d.items.length > 0} vazio="Nenhuma mensalidade gerada.">
            {d.items.map((f) => (
              <tr key={f.id}>
                <td className={td}>{mesBr(f.competence.slice(0, 7))}</td>
                <td className={td}>{dataBr(f.dueDate)}</td>
                <td className={`${td} font-mono`}>{dinheiro(f.amount)}</td>
                <td className={`${td} font-mono`}>{f.paidAmount ? `${dinheiro(f.paidAmount)} em ${dataBr(f.paidAt)}` : '—'}</td>
                <td className={td}><Selo s={f.effectiveStatus} /></td>
              </tr>
            ))}
          </Tabela>
        )}
      </Estado>
    </Painel>
  );
}

type Comissoes = Awaited<ReturnType<typeof commissionsDashboard>>;
function ComissoesCliente({ id }: { id: string }) {
  const r = useApi<Comissoes>(`/api/v1/consultancy/finance?companyId=${id}&from=2000-01-01`);
  return (
    <Painel semPadding descricao={<>Registrar recebimentos em <Link href="/consultoria/financeiro" className="underline">Financeiro</Link>.</>}>
      <Estado r={r}>
        {(d) => (
          <Tabela cabecalho={['Licitação', 'Ganha em', 'Valor ganho', 'Comissão', 'Vencimento', 'Situação']} temLinhas={d.items.length > 0} vazio="Nenhuma licitação ganha ainda.">
            {d.items.map((i) => (
              <tr key={i.trackingId}>
                <td className={td}><span className="line-clamp-2 text-nett-text">{i.title}</span></td>
                <td className={td}>{dataBr(i.wonAt)}</td>
                <td className={`${td} font-mono`}>{dinheiro(i.wonValue)}</td>
                <td className={`${td} font-mono`}>{dinheiro(i.amount)}</td>
                <td className={td}>{dataBr(i.dueDate)}</td>
                <td className={td}><Selo s={i.overdue ? 'overdue' : i.status} /></td>
              </tr>
            ))}
          </Tabela>
        )}
      </Estado>
    </Painel>
  );
}
