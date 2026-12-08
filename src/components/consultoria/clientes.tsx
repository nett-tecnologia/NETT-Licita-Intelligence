'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import type { listClients } from '@/server/consultancy/clients';
import { IconBuilding, IconPlus, IconSearch } from '@/components/icons';
import { useAcesso } from '@/components/sessao/sessao-provider';
import { cnpjFormatado } from '@/lib/plataforma/formato';
import { botaoPrimario, botaoSecundario, PageHeader, Painel, Vazio } from '@/components/plataforma/ui';
import { ApiErro, campoClasse, campoFiltro, dinheiro, enviar, Estado, rotuloClasse, Selo, Tabela, td, useApi } from './base';
import { FormCondicao, condicaoVazia, type CondicaoForm, condicaoParaApi } from './condicao-form';

type Lista = Awaited<ReturnType<typeof listClients>>;
type Usuario = { id: string; name: string; globalRole: string; active: boolean };

export function ClientesView() {
  const { carteira, financeiro } = useAcesso();
  const [busca, setBusca] = useState('');
  const [status, setStatus] = useState('');
  const [novo, setNovo] = useState(false);
  const qs = new URLSearchParams({ ...(busca ? { q: busca } : {}), ...(status ? { status } : {}) }).toString();
  const r = useApi<Lista>(`/api/v1/consultancy/clients?${qs}`);

  return (
    <>
      <PageHeader
        eyebrow="Consultoria"
        titulo="Clientes"
        descricao="Empresas atendidas. Cada cliente tem um ambiente isolado: documentos, pipeline, usuários e dados financeiros só dele."
        acoes={carteira ? <button type="button" className={botaoPrimario} onClick={() => setNovo((v) => !v)}><IconPlus size={16} /> Novo cliente</button> : null}
      />
      {novo ? <NovoCliente financeiro={financeiro} onFechar={() => setNovo(false)} /> : null}
      <Painel semPadding>
        <div className="flex flex-wrap items-end gap-3 border-b border-nett-text-muted/10 px-5 py-3">
          <label className="relative min-w-60 flex-1">
            <span className="sr-only">Buscar</span>
            <IconSearch size={16} className="absolute left-3 top-3 text-nett-text-muted" />
            <input value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Razão social, nome fantasia ou CNPJ" className={`${campoFiltro} w-full pl-9`} />
          </label>
          <select value={status} onChange={(e) => setStatus(e.target.value)} className={`${campoFiltro} w-44`} aria-label="Situação">
            <option value="">Todas as situações</option>
            <option value="active">Ativos</option>
            <option value="suspended">Inativos</option>
          </select>
        </div>
        <Estado r={r}>
          {(d) =>
            d.items.length === 0 && !busca && !status ? (
              <div className="p-5">
                <Vazio icone={<IconBuilding size={22} />} titulo="Nenhum cliente ainda">{carteira ? 'Cadastre o primeiro cliente para criar o ambiente dele.' : 'Nenhum cliente atribuído a você.'}</Vazio>
              </div>
            ) : (
              <Tabela cabecalho={['Cliente', 'CNPJ', 'Atendimento', 'Situação', 'Usuários', 'Pipeline', ...(financeiro ? ['Mensalidade'] : [])]} temLinhas={d.items.length > 0} vazio="Nenhum cliente encontrado com estes filtros.">
                {d.items.map((c) => (
                  <tr key={c.id} className="transition hover:bg-nett-black">
                    <td className={td}>
                      <Link href={`/consultoria/clientes/${c.id}`} className="font-medium text-nett-text hover:text-nett-gold">{c.tradeName || c.legalName}</Link>
                      {c.tradeName ? <span className="block text-xs text-nett-text-muted">{c.legalName}</span> : null}
                    </td>
                    <td className={`${td} font-mono text-xs`}>{cnpjFormatado(c.cnpj)}</td>
                    <td className={td}><Selo s={c.serviceModel} /></td>
                    <td className={td}><Selo s={c.status} /></td>
                    <td className={td}>{c.userCount}</td>
                    <td className={td}>{c.pipelineCount}</td>
                    {financeiro ? <td className={`${td} font-mono`}>{c.currentTerms?.billingModel === 'monthly' ? dinheiro(c.currentTerms.monthlyFee) : '—'}</td> : null}
                  </tr>
                ))}
              </Tabela>
            )
          }
        </Estado>
      </Painel>
    </>
  );
}

export type ClienteForm = {
  legalName: string; tradeName: string; cnpj: string; size: 'ME' | 'EPP' | 'DEMAIS'; serviceModel: 'consulting' | 'self_service'; stateRegistration: string; address: string;
  segment: string; contactName: string; contactEmail: string; contactPhone: string; accountManagerId: string; contractStartDate: string; internalNotes: string;
};
export const clienteVazio: ClienteForm = { legalName: '', tradeName: '', cnpj: '', size: 'ME', serviceModel: 'consulting', stateRegistration: '', address: '', segment: '', contactName: '', contactEmail: '', contactPhone: '', accountManagerId: '', contractStartDate: '', internalNotes: '' };
export const clienteParaApi = (f: ClienteForm) => ({
  ...f,
  tradeName: f.tradeName || null, stateRegistration: f.stateRegistration || null, address: f.address || null, segment: f.segment || null, contactName: f.contactName || null,
  contactEmail: f.contactEmail || null, contactPhone: f.contactPhone || null, accountManagerId: f.accountManagerId || null, contractStartDate: f.contractStartDate || null,
});

export function CamposCliente({ f, set, usuarios }: { f: ClienteForm; set: (f: ClienteForm) => void; usuarios: Usuario[] }) {
  const c = (k: keyof ClienteForm, rot: string, extra: React.InputHTMLAttributes<HTMLInputElement> = {}) => (
    <label className={rotuloClasse}>
      {rot}
      <input value={f[k]} onChange={(e) => set({ ...f, [k]: e.target.value })} className={campoClasse} {...extra} />
    </label>
  );
  return (
    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
      {c('legalName', 'Razão social *', { required: true, maxLength: 200 })}
      {c('tradeName', 'Nome fantasia')}
      {c('cnpj', 'CNPJ *', { required: true, inputMode: 'numeric', placeholder: '00.000.000/0000-00' })}
      {c('stateRegistration', 'Inscrição estadual')}
      {c('segment', 'Segmento de atuação')}
      <label className={rotuloClasse}>
        Porte
        <select value={f.size} onChange={(e) => set({ ...f, size: e.target.value as ClienteForm['size'] })} className={campoClasse}>
          <option value="ME">ME</option><option value="EPP">EPP</option><option value="DEMAIS">Demais</option>
        </select>
      </label>
      <label className={`${rotuloClasse} sm:col-span-2 lg:col-span-3`}>
        Endereço
        <input value={f.address} onChange={(e) => set({ ...f, address: e.target.value })} className={campoClasse} />
      </label>
      {c('contactName', 'Contato principal')}
      {c('contactEmail', 'E-mail', { type: 'email' })}
      {c('contactPhone', 'Telefone', { inputMode: 'tel' })}
      <label className={rotuloClasse}>
        Responsável interno
        <select value={f.accountManagerId} onChange={(e) => set({ ...f, accountManagerId: e.target.value })} className={campoClasse}>
          <option value="">— sem responsável —</option>
          {usuarios.filter((u) => u.active && u.globalRole !== 'client').map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
        </select>
      </label>
      {c('contractStartDate', 'Início do contrato', { type: 'date' })}
      <label className={rotuloClasse}>
        Modelo de atendimento
        <select value={f.serviceModel} onChange={(e) => set({ ...f, serviceModel: e.target.value as ClienteForm['serviceModel'] })} className={campoClasse}>
          <option value="consulting">Cliente da consultoria (Radar interno)</option>
          <option value="self_service">Plataforma direta (usa o Radar)</option>
        </select>
      </label>
      <label className={`${rotuloClasse} sm:col-span-2 lg:col-span-3`}>
        Observações internas (nunca exibidas ao cliente)
        <textarea value={f.internalNotes} onChange={(e) => set({ ...f, internalNotes: e.target.value })} rows={3} className={`${campoClasse} h-auto py-2`} />
      </label>
    </div>
  );
}

export function useUsuariosInternos() {
  return useApi<{ items: Usuario[] }>('/api/v1/consultancy/users');
}

export function MensagemErro({ erro }: { erro: ApiErro | string | null }) {
  if (!erro) return null;
  const e = typeof erro === 'string' ? { message: erro, detalhes: undefined } : { message: erro.message, detalhes: erro.detalhes };
  return (
    <div role="alert" className="rounded-xl border border-nett-text/30 bg-nett-raised px-4 py-3 text-sm text-nett-text">
      <strong className="font-semibold">Não foi possível salvar.</strong> {e.message}
      {e.detalhes?.length ? <ul className="mt-1 list-disc pl-5 text-xs text-nett-text-muted">{e.detalhes.map((d, i) => <li key={i}>{d.path ? `${d.path}: ` : ''}{d.message}</li>)}</ul> : null}
    </div>
  );
}

function NovoCliente({ financeiro, onFechar }: { financeiro: boolean; onFechar: () => void }) {
  const router = useRouter();
  const usuarios = useUsuariosInternos();
  const [f, setF] = useState<ClienteForm>(clienteVazio);
  const [comCondicao, setComCondicao] = useState(false);
  const [cond, setCond] = useState<CondicaoForm>(condicaoVazia());
  const [erro, setErro] = useState<ApiErro | null>(null);
  const [salvando, setSalvando] = useState(false);
  return (
    <Painel titulo="Novo cliente" className="mb-5">
      <form
        className="space-y-5"
        onSubmit={async (e) => {
          e.preventDefault();
          setSalvando(true);
          setErro(null);
          try {
            const c = await enviar<{ id: string }>('/api/v1/consultancy/clients', 'POST', { ...clienteParaApi(f), ...(comCondicao ? { terms: condicaoParaApi(cond) } : {}) });
            router.push(`/consultoria/clientes/${c.id}`);
          } catch (err) {
            setErro(err as ApiErro);
          } finally {
            setSalvando(false);
          }
        }}
      >
        <CamposCliente f={f} set={setF} usuarios={usuarios.dados?.items ?? []} />
        {financeiro ? (
          <fieldset className="rounded-xl border border-nett-text-muted/15 p-4">
            <legend className="px-1 text-sm font-semibold text-nett-text">
              <label className="inline-flex items-center gap-2">
                <input type="checkbox" checked={comCondicao} onChange={(e) => setComCondicao(e.target.checked)} /> Cadastrar condições comerciais agora
              </label>
            </legend>
            {comCondicao ? <FormCondicao f={cond} set={setCond} /> : <p className="text-xs text-nett-text-muted">Sem condição comercial não são geradas mensalidades nem comissões. Você pode cadastrar depois.</p>}
          </fieldset>
        ) : null}
        <MensagemErro erro={erro} />
        <div className="flex gap-2">
          <button type="submit" className={botaoPrimario} disabled={salvando}>{salvando ? 'Salvando…' : 'Cadastrar cliente'}</button>
          <button type="button" className={botaoSecundario} onClick={onFechar}>Cancelar</button>
        </div>
      </form>
    </Painel>
  );
}
