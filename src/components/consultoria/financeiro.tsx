'use client';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useState } from 'react';
import type { listClients } from '@/server/consultancy/clients';
import type { commissionsDashboard, performanceDashboard } from '@/server/consultancy/dashboards';
import type { listFees } from '@/server/consultancy/fees';
import { IconAlertTriangle, IconClock, IconCurrency, IconDownload, IconTrending, IconTrophy } from '@/components/icons';
import { botaoPrimario, botaoSecundario, Kpi, PageHeader, Painel } from '@/components/plataforma/ui';
import { ApiErro, baixarCsv, Barras, campoClasse, campoFiltro, dataBr, dinheiro, enviar, Estado, mesBr, percentual, Periodo, periodoPadrao, rotuloClasse, Selo, SERIE, Tabela, td, useApi } from './base';
import { MensagemErro } from './clientes';

type Fees = Awaited<ReturnType<typeof listFees>>;
type Fee = Fees['items'][number];
type Clientes = Awaited<ReturnType<typeof listClients>>;
type Comissoes = Awaited<ReturnType<typeof commissionsDashboard>>;
type Desempenho = Awaited<ReturnType<typeof performanceDashboard>>;

const hoje = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' });
const decimal = (v: string) => v.trim().replace(/\./g, '').replace(',', '.');
const mesAtual = () => hoje().slice(0, 7);

function SeletorCliente({ valor, onChange }: { valor: string; onChange: (v: string) => void }) {
  const r = useApi<Clientes>('/api/v1/consultancy/clients');
  return (
    <select value={valor} onChange={(e) => onChange(e.target.value)} className={`${campoFiltro} w-64`} aria-label="Cliente">
      <option value="">Todos os clientes</option>
      {(r.dados?.items ?? []).map((c) => <option key={c.id} value={c.id}>{c.tradeName || c.legalName}</option>)}
    </select>
  );
}

export function MensalidadesView() {
  const params = useSearchParams();
  const [cliente, setCliente] = useState(params.get('cliente') ?? '');
  const [status, setStatus] = useState('');
  const [de, setDe] = useState('');
  const [ate, setAte] = useState('');
  const qs = new URLSearchParams({ ...(cliente ? { companyId: cliente } : {}), ...(status ? { status } : {}), ...(de ? { competenceFrom: de } : {}), ...(ate ? { competenceTo: ate } : {}) });
  const r = useApi<Fees>(`/api/v1/consultancy/fees?${qs}`);
  const [gerar, setGerar] = useState(false);
  const [acao, setAcao] = useState<{ fee: Fee; tipo: 'pagar' | 'ajustar' } | null>(null);
  return (
    <>
      <PageHeader eyebrow="Consultoria" titulo="Mensalidades" descricao="Geradas a partir da condição comercial vigente em cada competência. Atrasada = vencida e não paga; pendente = vence em até 7 dias."
        acoes={<>
          <button type="button" className={botaoSecundario} onClick={() => r.dados && baixarCsv('mensalidades', r.dados.items.map((f) => ({ cliente: f.companyName, competencia: f.competence.slice(0, 7), vencimento: f.dueDate, valor: f.amount, desconto: f.discount, acrescimo: f.surcharge, devido: f.amountDue, pago: f.paidAmount, pago_em: f.paidAt, situacao: f.effectiveStatus })))}><IconDownload size={16} /> CSV</button>
          <button type="button" className={botaoPrimario} onClick={() => setGerar((v) => !v)}>Gerar mensalidades</button>
        </>} />
      {gerar ? <Gerar onFeito={() => { setGerar(false); r.recarregar(); }} /> : null}
      {acao ? <AcaoMensalidade {...acao} onFechar={() => setAcao(null)} onFeito={() => { setAcao(null); r.recarregar(); }} /> : null}
      <Painel semPadding>
        <div className="flex flex-wrap items-end gap-3 border-b border-nett-text-muted/10 px-5 py-3">
          <SeletorCliente valor={cliente} onChange={setCliente} />
          <select value={status} onChange={(e) => setStatus(e.target.value)} className={`${campoFiltro} w-44`} aria-label="Situação">
            <option value="">Todas as situações</option><option value="upcoming">A vencer</option><option value="pending">Pendentes</option><option value="overdue">Atrasadas</option><option value="paid">Pagas</option><option value="cancelled">Canceladas</option>
          </select>
          <label className="text-xs text-nett-text-muted">De <input type="month" value={de} onChange={(e) => setDe(e.target.value)} className={`${campoFiltro} w-40`} /></label>
          <label className="text-xs text-nett-text-muted">Até <input type="month" value={ate} onChange={(e) => setAte(e.target.value)} className={`${campoFiltro} w-40`} /></label>
        </div>
        <Estado r={r}>
          {(d) => (
            <Tabela cabecalho={['Cliente', 'Competência', 'Vencimento', 'Valor devido', 'Pagamento', 'Situação', '']} temLinhas={d.items.length > 0} vazio="Nenhuma mensalidade com estes filtros. Use “Gerar mensalidades” para criar as competências.">
              {d.items.map((f) => (
                <tr key={f.id}>
                  <td className={td}><Link href={`/consultoria/clientes/${f.companyId}`} className="font-medium text-nett-text hover:text-nett-gold">{f.companyName}</Link></td>
                  <td className={td}>{mesBr(f.competence.slice(0, 7))}</td>
                  <td className={td}>{dataBr(f.dueDate)}</td>
                  <td className={`${td} font-mono`}>{dinheiro(f.amountDue)}</td>
                  <td className={`${td} font-mono`}>{f.paidAmount ? `${dinheiro(f.paidAmount)} · ${dataBr(f.paidAt)}` : '—'}</td>
                  <td className={td}><Selo s={f.effectiveStatus} /></td>
                  <td className={`${td} whitespace-nowrap text-right`}>
                    {f.effectiveStatus !== 'paid' && f.effectiveStatus !== 'cancelled' ? (
                      <>
                        <button type="button" className="text-xs font-semibold text-nett-gold hover:underline" onClick={() => setAcao({ fee: f, tipo: 'pagar' })}>Registrar pagamento</button>
                        <button type="button" className="ml-3 text-xs text-nett-text-muted hover:underline" onClick={() => setAcao({ fee: f, tipo: 'ajustar' })}>Ajustar</button>
                      </>
                    ) : null}
                  </td>
                </tr>
              ))}
            </Tabela>
          )}
        </Estado>
      </Painel>
    </>
  );
}

function Gerar({ onFeito }: { onFeito: () => void }) {
  const [f, setF] = useState({ from: mesAtual(), to: mesAtual(), companyId: '' });
  const [erro, setErro] = useState<ApiErro | null>(null);
  const [res, setRes] = useState<{ created: number; skipped: number } | null>(null);
  return (
    <Painel titulo="Gerar mensalidades" className="mb-5" descricao="Só clientes ativos com condição de cobrança mensal vigente na competência. Competências já geradas são ignoradas (sem duplicar).">
      <form className="flex flex-wrap items-end gap-3" onSubmit={async (e) => {
        e.preventDefault(); setErro(null);
        try { setRes(await enviar('/api/v1/consultancy/fees/generate', 'POST', { from: f.from, to: f.to, ...(f.companyId ? { companyId: f.companyId } : {}) })); } catch (err) { setErro(err as ApiErro); }
      }}>
        <label className={rotuloClasse}>De<input type="month" required value={f.from} onChange={(e) => setF({ ...f, from: e.target.value })} className={campoClasse} /></label>
        <label className={rotuloClasse}>Até<input type="month" required value={f.to} onChange={(e) => setF({ ...f, to: e.target.value })} className={campoClasse} /></label>
        <label className={rotuloClasse}>Cliente<SeletorCliente valor={f.companyId} onChange={(v) => setF({ ...f, companyId: v })} /></label>
        <button type="submit" className={botaoPrimario}>Gerar</button>
        {res ? <p role="status" className="w-full text-sm text-nett-text">{res.created} mensalidade(s) criada(s), {res.skipped} já existente(s). <button type="button" className="underline" onClick={onFeito}>Fechar</button></p> : null}
        <div className="w-full"><MensagemErro erro={erro} /></div>
      </form>
    </Painel>
  );
}

function AcaoMensalidade({ fee, tipo, onFechar, onFeito }: { fee: Fee; tipo: 'pagar' | 'ajustar'; onFechar: () => void; onFeito: () => void }) {
  const [p, setP] = useState({ paidAt: hoje(), paidAmount: fee.amountDue.replace('.', ','), notes: '' });
  const [a, setA] = useState({ discount: (fee.discount ?? '0').replace('.', ','), surcharge: (fee.surcharge ?? '0').replace('.', ','), dueDate: fee.dueDate, notes: fee.notes ?? '' });
  const [erro, setErro] = useState<ApiErro | null>(null);
  const exec = async (fn: () => Promise<unknown>) => { setErro(null); try { await fn(); onFeito(); } catch (e) { setErro(e as ApiErro); } };
  return (
    <Painel titulo={`${tipo === 'pagar' ? 'Registrar pagamento' : 'Ajustar mensalidade'} — ${fee.companyName} · ${mesBr(fee.competence.slice(0, 7))}`} className="mb-5">
      {tipo === 'pagar' ? (
        <form className="flex flex-wrap items-end gap-3" onSubmit={(e) => { e.preventDefault(); void exec(() => enviar(`/api/v1/consultancy/fees/${fee.id}/pay`, 'POST', { paidAt: p.paidAt, paidAmount: decimal(p.paidAmount), ...(p.notes ? { notes: p.notes } : {}) })); }}>
          <label className={rotuloClasse}>Data do pagamento<input type="date" required value={p.paidAt} onChange={(e) => setP({ ...p, paidAt: e.target.value })} className={campoClasse} /></label>
          <label className={rotuloClasse}>Valor pago (R$)<input required inputMode="decimal" value={p.paidAmount} onChange={(e) => setP({ ...p, paidAmount: e.target.value })} className={campoClasse} /></label>
          <label className={`${rotuloClasse} min-w-60 flex-1`}>Observação<input value={p.notes} onChange={(e) => setP({ ...p, notes: e.target.value })} className={campoClasse} /></label>
          <button type="submit" className={botaoPrimario}>Confirmar</button>
          <button type="button" className={botaoSecundario} onClick={onFechar}>Cancelar</button>
        </form>
      ) : (
        <form className="flex flex-wrap items-end gap-3" onSubmit={(e) => { e.preventDefault(); void exec(() => enviar(`/api/v1/consultancy/fees/${fee.id}`, 'PATCH', { discount: decimal(a.discount), surcharge: decimal(a.surcharge), dueDate: a.dueDate, notes: a.notes })); }}>
          <label className={rotuloClasse}>Desconto (R$)<input inputMode="decimal" value={a.discount} onChange={(e) => setA({ ...a, discount: e.target.value })} className={campoClasse} /></label>
          <label className={rotuloClasse}>Acréscimo (R$)<input inputMode="decimal" value={a.surcharge} onChange={(e) => setA({ ...a, surcharge: e.target.value })} className={campoClasse} /></label>
          <label className={rotuloClasse}>Vencimento<input type="date" value={a.dueDate} onChange={(e) => setA({ ...a, dueDate: e.target.value })} className={campoClasse} /></label>
          <label className={`${rotuloClasse} min-w-60 flex-1`}>Observação<input value={a.notes} onChange={(e) => setA({ ...a, notes: e.target.value })} className={campoClasse} /></label>
          <button type="submit" className={botaoPrimario}>Salvar</button>
          <button type="button" className={botaoSecundario} onClick={() => confirm('Cancelar esta mensalidade? Ela deixa de contar como prevista.') && void exec(() => enviar(`/api/v1/consultancy/fees/${fee.id}`, 'PATCH', { status: 'cancelled' }))}>Cancelar mensalidade</button>
          <button type="button" className={botaoSecundario} onClick={onFechar}>Fechar</button>
        </form>
      )}
      <div className="mt-3"><MensagemErro erro={erro} /></div>
    </Painel>
  );
}

export function FinanceiroView() {
  const [p, setP] = useState(periodoPadrao);
  const [cliente, setCliente] = useState('');
  const r = useApi<Comissoes>(`/api/v1/consultancy/finance?from=${p.de}&to=${p.ate}${cliente ? `&companyId=${cliente}` : ''}`);
  const [receber, setReceber] = useState<Comissoes['items'][number] | null>(null);
  return (
    <>
      <PageHeader eyebrow="Consultoria" titulo="Financeiro e comissões" descricao="Comissões calculadas pela condição comercial vigente na data da vitória. Sem condição de comissão, nada é calculado."
        acoes={<Periodo de={p.de} ate={p.ate} onChange={(de, ate) => setP({ de, ate })}><SeletorCliente valor={cliente} onChange={setCliente} /></Periodo>} />
      {receber ? <Receber item={receber} onFechar={() => setReceber(null)} onFeito={() => { setReceber(null); r.recarregar(); }} /> : null}
      <Estado r={r}>
        {(d) => (
          <>
            <div className="mb-6 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
              <Kpi rotulo="Licitações ganhas" valor={d.wonCount} detalhe={`${dinheiro(d.wonValue, false)} ganhos · ticket médio ${dinheiro(d.averageTicket, false)}`} icone={<IconTrophy size={18} />} tom="ok" />
              <Kpi rotulo="Comissão estimada" valor={dinheiro(d.commissionEstimated, false)} detalhe={`${d.awaitingValue} aguardando valor · ${d.withoutTerms} sem condição`} icone={<IconCurrency size={18} />} tom="accent" />
              <Kpi rotulo="Recebida" valor={dinheiro(d.commissionReceived, false)} icone={<IconTrending size={18} />} tom="ok" />
              <Kpi rotulo="A receber" valor={dinheiro(d.commissionToReceive, false)} detalhe={`em atraso: ${dinheiro(d.commissionOverdue, false)}`} icone={d.commissionOverdue !== '0.0000' ? <IconAlertTriangle size={18} /> : <IconClock size={18} />} tom={d.commissionOverdue !== '0.0000' ? 'danger' : undefined} />
            </div>
            <div className="mb-6 grid gap-5 xl:grid-cols-2">
              <Painel titulo="Comissões por mês">
                <Barras dados={d.byMonth.map((m) => ({ rotulo: mesBr(m.month), valores: [Number(m.commissionReceived), Number(m.commissionToReceive)] }))} series={[{ nome: 'Recebida', classe: SERIE.forte }, { nome: 'A receber', classe: SERIE.media }]} formatar={(v) => dinheiro(String(v), false)} />
              </Painel>
              <Painel titulo="Por cliente" semPadding>
                <Tabela cabecalho={['Cliente', 'Ganhas', 'Valor ganho', 'Comissão', 'Recebida']} temLinhas={d.byClient.length > 0} vazio="Sem vitórias no período.">
                  {d.byClient.map((c) => (
                    <tr key={c.companyId}>
                      <td className={td}><Link href={`/consultoria/clientes/${c.companyId}`} className="text-nett-text hover:text-nett-gold">{c.companyName}</Link></td>
                      <td className={td}>{c.wonCount}</td>
                      <td className={`${td} font-mono`}>{dinheiro(c.wonValue, false)}</td>
                      <td className={`${td} font-mono`}>{dinheiro(c.commissionEstimated, false)}</td>
                      <td className={`${td} font-mono`}>{dinheiro(c.commissionReceived, false)}</td>
                    </tr>
                  ))}
                </Tabela>
              </Painel>
            </div>
            <Painel titulo="Licitações ganhas e comissões" semPadding acao={<button type="button" className={botaoSecundario} onClick={() => baixarCsv('comissoes', d.items.map((i) => ({ cliente: i.companyName, licitacao: i.title, ganha_em: i.wonAt.slice(0, 10), valor_ganho: i.wonValue, base: i.base, valor_base: i.baseValue, percentual: i.percent, comissao: i.amount, vencimento: i.dueDate, recebido: i.receivedAmount, situacao: i.overdue ? 'atrasada' : i.status })))}><IconDownload size={16} /> CSV</button>}>
              <Tabela cabecalho={['Cliente', 'Licitação', 'Ganha em', 'Valor ganho', 'Comissão', 'Vencimento', 'Situação', '']} temLinhas={d.items.length > 0} vazio="Nenhuma licitação ganha no período.">
                {d.items.map((i) => (
                  <tr key={i.trackingId}>
                    <td className={td}>{i.companyName}</td>
                    <td className={td}><span className="line-clamp-2 text-nett-text">{i.title}</span></td>
                    <td className={td}>{dataBr(i.wonAt)}</td>
                    <td className={`${td} font-mono`}>{dinheiro(i.wonValue)}</td>
                    <td className={`${td} font-mono`}>{dinheiro(i.amount)}{i.percent ? <span className="block text-xs text-nett-text-muted">{Number(i.percent).toLocaleString('pt-BR')}% de {dinheiro(i.baseValue)}</span> : null}</td>
                    <td className={td}>{dataBr(i.dueDate)}</td>
                    <td className={td}><Selo s={i.overdue ? 'overdue' : i.status} /></td>
                    <td className={`${td} text-right`}>{i.status === 'receivable' && i.commissionId ? <button type="button" className="text-xs font-semibold text-nett-gold hover:underline" onClick={() => setReceber(i)}>Registrar recebimento</button> : null}</td>
                  </tr>
                ))}
              </Tabela>
            </Painel>
          </>
        )}
      </Estado>
    </>
  );
}

function Receber({ item, onFechar, onFeito }: { item: Comissoes['items'][number]; onFechar: () => void; onFeito: () => void }) {
  const [f, setF] = useState({ receivedAt: hoje(), receivedAmount: (item.amount ?? '').replace('.', ',') });
  const [erro, setErro] = useState<ApiErro | null>(null);
  return (
    <Painel titulo={`Registrar recebimento — ${item.companyName}`} className="mb-5">
      <form className="flex flex-wrap items-end gap-3" onSubmit={async (e) => {
        e.preventDefault(); setErro(null);
        try { await enviar(`/api/v1/consultancy/commissions/${item.commissionId}/receive`, 'POST', { receivedAt: f.receivedAt, receivedAmount: decimal(f.receivedAmount) }); onFeito(); } catch (err) { setErro(err as ApiErro); }
      }}>
        <label className={rotuloClasse}>Data<input type="date" required value={f.receivedAt} onChange={(e) => setF({ ...f, receivedAt: e.target.value })} className={campoClasse} /></label>
        <label className={rotuloClasse}>Valor recebido (R$)<input required inputMode="decimal" value={f.receivedAmount} onChange={(e) => setF({ ...f, receivedAmount: e.target.value })} className={campoClasse} /></label>
        <button type="submit" className={botaoPrimario}>Confirmar</button>
        <button type="button" className={botaoSecundario} onClick={onFechar}>Cancelar</button>
        <div className="w-full"><MensagemErro erro={erro} /></div>
      </form>
    </Painel>
  );
}

export function LicitacoesView() {
  const [p, setP] = useState(periodoPadrao);
  const r = useApi<Desempenho>(`/api/v1/consultancy/performance?from=${p.de}&to=${p.ate}`);
  return (
    <>
      <PageHeader eyebrow="Consultoria" titulo="Licitações" descricao="Desempenho da carteira: acompanhadas, ganhas, perdidas e taxa de sucesso por cliente."
        acoes={<Periodo de={p.de} ate={p.ate} onChange={(de, ate) => setP({ de, ate })} />} />
      <Estado r={r}>
        {(d) => (
          <>
            <div className="mb-6 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
              <Kpi rotulo="Acompanhadas" valor={d.tracked} detalhe={`${d.inProgress} em andamento`} icone={<IconClock size={18} />} />
              <Kpi rotulo="Ganhas" valor={d.won} detalhe={dinheiro(d.wonValue, false)} icone={<IconTrophy size={18} />} tom="ok" />
              <Kpi rotulo="Perdidas" valor={d.lost} icone={<IconAlertTriangle size={18} />} />
              <Kpi rotulo="Taxa de sucesso" valor={percentual(d.successRate)} detalhe="ganhas ÷ (ganhas + perdidas)" icone={<IconTrending size={18} />} tom="accent" />
            </div>
            <div className="mb-6 grid gap-5 xl:grid-cols-2">
              <Painel titulo="Ganhas × perdidas por mês">
                <Barras dados={d.byMonth.map((m) => ({ rotulo: mesBr(m.month), valores: [m.won, m.lost] }))} series={[{ nome: 'Ganhas', classe: SERIE.forte }, { nome: 'Perdidas', classe: SERIE.fraca }]} />
              </Painel>
              <Painel titulo="Taxa de sucesso por cliente" semPadding>
                <Tabela cabecalho={['Cliente', 'Acompanhadas', 'Ganhas', 'Perdidas', 'Taxa', 'Valor ganho']} temLinhas={d.byClient.length > 0} vazio="Nenhuma licitação acompanhada.">
                  {d.byClient.map((c) => (
                    <tr key={c.companyId}>
                      <td className={td}><Link href={`/consultoria/clientes/${c.companyId}`} className="text-nett-text hover:text-nett-gold">{c.companyName}</Link></td>
                      <td className={td}>{c.tracked}</td><td className={td}>{c.won}</td><td className={td}>{c.lost}</td>
                      <td className={`${td} font-mono`}>{percentual(c.successRate)}</td>
                      <td className={`${td} font-mono`}>{dinheiro(c.wonValue, false)}</td>
                    </tr>
                  ))}
                </Tabela>
              </Painel>
            </div>
            <p className="text-xs text-nett-text-muted">Definição: {d.definition}.</p>
          </>
        )}
      </Estado>
    </>
  );
}

/** Relatórios: exportações CSV de dados reais (clientes, desempenho, mensalidades, comissões). */
export function RelatoriosView({ financeiro }: { financeiro: boolean }) {
  const [p, setP] = useState(periodoPadrao);
  const [erro, setErro] = useState<string | null>(null);
  const baixar = async (nome: string, url: string, mapear: (d: never) => Array<Record<string, unknown>>) => {
    setErro(null);
    try { const r = await fetch(url, { cache: 'no-store' }); if (!r.ok) throw new Error(); baixarCsv(nome, mapear((await r.json()) as never)); } catch { setErro('Não foi possível gerar o relatório.'); }
  };
  const qs = `from=${p.de}&to=${p.ate}`;
  const itens: Array<[string, string, () => void, boolean]> = [
    ['Carteira de clientes', 'Cadastro, situação, modelo de atendimento, usuários e pipeline.', () => baixar('clientes', '/api/v1/consultancy/clients', (d: Clientes) => d.items.map((c) => ({ razao_social: c.legalName, nome_fantasia: c.tradeName, cnpj: c.cnpj, atendimento: c.serviceModel, situacao: c.status, usuarios: c.userCount, pipeline: c.pipelineCount }))), true],
    ['Desempenho por cliente', 'Acompanhadas, ganhas, perdidas e taxa de sucesso no período.', () => baixar('desempenho', `/api/v1/consultancy/performance?${qs}`, (d: Desempenho) => d.byClient.map((c) => ({ cliente: c.companyName, acompanhadas: c.tracked, ganhas: c.won, perdidas: c.lost, taxa_sucesso: c.successRate, valor_ganho: c.wonValue }))), true],
    ['Mensalidades', 'Todas as mensalidades com vencimento, valor devido e pagamento.', () => baixar('mensalidades', '/api/v1/consultancy/fees', (d: Fees) => d.items.map((f) => ({ cliente: f.companyName, competencia: f.competence.slice(0, 7), vencimento: f.dueDate, devido: f.amountDue, pago: f.paidAmount, pago_em: f.paidAt, situacao: f.effectiveStatus }))), financeiro],
    ['Comissões', 'Licitações ganhas no período, base de cálculo e situação da comissão.', () => baixar('comissoes', `/api/v1/consultancy/finance?${qs}`, (d: Comissoes) => d.items.map((i) => ({ cliente: i.companyName, licitacao: i.title, ganha_em: i.wonAt.slice(0, 10), valor_ganho: i.wonValue, comissao: i.amount, vencimento: i.dueDate, recebido: i.receivedAmount, situacao: i.status }))), financeiro],
  ];
  return (
    <>
      <PageHeader eyebrow="Consultoria" titulo="Relatórios" descricao="Exportações em CSV (separador ;) dos dados reais da plataforma." acoes={<Periodo de={p.de} ate={p.ate} onChange={(de, ate) => setP({ de, ate })} />} />
      {erro ? <p role="alert" className="mb-4 text-sm text-nett-text">{erro}</p> : null}
      <div className="grid gap-4 sm:grid-cols-2">
        {itens.filter(([, , , ok]) => ok).map(([t, desc, fn]) => (
          <Painel key={t} titulo={t} acao={<button type="button" className={botaoSecundario} onClick={fn}><IconDownload size={16} /> CSV</button>}>
            <p className="text-sm text-nett-text-muted">{desc}</p>
          </Painel>
        ))}
      </div>
    </>
  );
}
