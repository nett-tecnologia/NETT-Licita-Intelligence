'use client';

import Link from 'next/link';
import { useState } from 'react';
import type { performanceDashboard, portfolioDashboard } from '@/server/consultancy/dashboards';
import { IconAlertTriangle, IconBuilding, IconClock, IconCurrency, IconTrending, IconTrophy } from '@/components/icons';
import { Kpi, PageHeader, Painel } from '@/components/plataforma/ui';
import { Barras, dataBr, dinheiro, Estado, mesBr, percentual, Periodo, periodoPadrao, Selo, SERIE, Tabela, td, useApi } from './base';

type Portfolio = Awaited<ReturnType<typeof portfolioDashboard>>;
type Performance = Awaited<ReturnType<typeof performanceDashboard>>;

export function DashboardGeral() {
  const [p, setP] = useState(periodoPadrao);
  const qs = `from=${p.de}&to=${p.ate}`;
  const carteira = useApi<Portfolio>(`/api/v1/consultancy/dashboard?${qs}`);
  const desempenho = useApi<Performance>(`/api/v1/consultancy/performance?${qs}`);

  return (
    <>
      <PageHeader eyebrow="Consultoria" titulo="Dashboard geral" descricao="Visão executiva da carteira: clientes, mensalidades e resultados das licitações, com dados reais da plataforma." acoes={<Periodo de={p.de} ate={p.ate} onChange={(de, ate) => setP({ de, ate })} />} />

      <Estado r={carteira} linhas={3}>
        {(d) => (
          <>
            <h2 className="mb-3 text-sm font-semibold text-nett-text">Carteira de clientes</h2>
            <div className="mb-6 grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
              <Kpi rotulo="Clientes cadastrados" valor={d.clients.total} detalhe={`${d.clients.consulting} consultoria · ${d.clients.selfService} plataforma direta`} icone={<IconBuilding size={18} />} href="/consultoria/clientes" />
              <Kpi rotulo="Ativos" valor={d.clients.active} detalhe={`${d.clients.inactive} inativo(s)`} icone={<IconBuilding size={18} />} tom="ok" />
              <Kpi rotulo="Novos no período" valor={d.clients.newInPeriod} icone={<IconTrending size={18} />} tom="accent" />
              <Kpi rotulo="Com contrato vigente" valor={d.clients.withCurrentContract} detalhe="condição comercial vigente hoje" icone={<IconTrophy size={18} />} />
              {d.finance ? <Kpi rotulo="Receita recorrente contratada" valor={dinheiro(d.finance.monthlyRecurringRevenue, false)} detalhe="mensalidades vigentes" icone={<IconCurrency size={18} />} tom="accent" /> : null}
            </div>

            {d.finance ? (
              <>
                <h2 className="mb-3 text-sm font-semibold text-nett-text">Mensalidades do período</h2>
                <div className="mb-6 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                  <Kpi rotulo="Previsto" valor={dinheiro(d.finance.expected, false)} detalhe={`${d.finance.paidCount + d.finance.pendingCount + d.finance.overdueCount} mensalidade(s)`} icone={<IconCurrency size={18} />} href="/consultoria/mensalidades" />
                  <Kpi rotulo="Recebido" valor={dinheiro(d.finance.received, false)} detalhe={`${d.finance.paidCount} paga(s)`} icone={<IconCurrency size={18} />} tom="ok" />
                  <Kpi rotulo="Em aberto" valor={dinheiro(d.finance.open, false)} detalhe={`${d.finance.pendingCount} pendente(s)`} icone={<IconClock size={18} />} tom="accent" />
                  <Kpi rotulo="Em atraso" valor={dinheiro(d.finance.overdue, false)} detalhe={`${d.finance.overdueCount} atrasada(s) · inadimplência ${percentual(d.finance.delinquencyPercent)}`} icone={<IconAlertTriangle size={18} />} tom="danger" />
                </div>
                <div className="mb-6 grid gap-5 xl:grid-cols-2">
                  <Painel titulo="Mensalidades pagas × pendentes × atrasadas">
                    <Barras
                      dados={d.finance.byMonth.map((m) => ({ rotulo: mesBr(m.month), valores: [m.paid, m.pending, m.overdue] }))}
                      series={[{ nome: 'Pagas', classe: SERIE.forte }, { nome: 'Pendentes', classe: SERIE.media }, { nome: 'Atrasadas', classe: SERIE.escura }]}
                    />
                  </Painel>
                  <Painel titulo="Evolução mensal da receita">
                    <Barras
                      dados={d.finance.byMonth.map((m) => ({ rotulo: mesBr(m.month), valores: [Number(m.received), Math.max(0, Number(m.expected) - Number(m.received))] }))}
                      series={[{ nome: 'Recebido', classe: SERIE.forte }, { nome: 'Previsto não recebido', classe: SERIE.fraca }]}
                      formatar={(v) => dinheiro(String(v), false)}
                    />
                  </Painel>
                </div>
                <div className="mb-6 grid gap-5 xl:grid-cols-3">
                  <Painel titulo="Próximas do vencimento (7 dias)" semPadding>
                    <ListaMensalidades itens={d.finance.dueSoon} vazio="Nenhuma mensalidade vencendo nos próximos 7 dias." />
                  </Painel>
                  <Painel titulo={`Vencidas (${d.finance.overdueList.length})`} semPadding>
                    <ListaMensalidades itens={d.finance.overdueList} vazio="Nenhuma mensalidade vencida." />
                  </Painel>
                  <Painel titulo="Ranking por mensalidade" semPadding>
                    <Tabela cabecalho={['Cliente', 'Mensalidade']} temLinhas={d.finance.ranking.length > 0} vazio="Nenhuma condição comercial vigente com mensalidade.">
                      {d.finance.ranking.slice(0, 8).map((r) => (
                        <tr key={r.companyId}>
                          <td className={td}><Link href={`/consultoria/clientes/${r.companyId}`} className="hover:text-nett-gold">{r.companyName}</Link></td>
                          <td className={`${td} font-mono`}>{dinheiro(r.monthlyFee)}</td>
                        </tr>
                      ))}
                    </Tabela>
                  </Painel>
                </div>
              </>
            ) : (
              <p className="mb-6 rounded-xl border border-nett-text-muted/15 bg-nett-surface px-4 py-3 text-sm text-nett-text-muted">Os indicadores financeiros exigem a permissão financeira.</p>
            )}

            <Painel titulo="Evolução da quantidade de clientes" className="mb-6">
              <Barras dados={d.clientGrowth.map((m) => ({ rotulo: mesBr(m.month), valores: [m.clients] }))} series={[{ nome: 'Clientes cadastrados', classe: SERIE.media }]} altura={140} />
            </Painel>
          </>
        )}
      </Estado>

      <Estado r={desempenho} linhas={2}>
        {(d) => (
          <>
            <h2 className="mb-3 text-sm font-semibold text-nett-text">Desempenho da consultoria</h2>
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
              <Kpi rotulo="Taxa de sucesso" valor={percentual(d.successRate)} detalhe="ganhas ÷ (ganhas + perdidas)" icone={<IconTrophy size={18} />} tom="accent" href="/consultoria/licitacoes" />
              <Kpi rotulo="Licitações acompanhadas" valor={d.tracked} detalhe={`${d.inProgress} em andamento`} icone={<IconTrending size={18} />} />
              <Kpi rotulo="Ganhas · perdidas" valor={`${d.won} · ${d.lost}`} icone={<IconTrophy size={18} />} tom="ok" />
              <Kpi rotulo="Valor ganho" valor={dinheiro(d.wonValue, false)} icone={<IconCurrency size={18} />} />
            </div>
          </>
        )}
      </Estado>
    </>
  );
}

function ListaMensalidades({ itens, vazio }: { itens: Array<{ id: string; companyId: string; companyName: string; competence: string; dueDate: string; amountDue: string; effectiveStatus: string }>; vazio: string }) {
  if (!itens.length) return <p className="px-5 py-8 text-center text-sm text-nett-text-muted">{vazio}</p>;
  return (
    <ul className="divide-y divide-nett-text-muted/10">
      {itens.slice(0, 8).map((f) => (
        <li key={f.id} className="flex items-center justify-between gap-3 px-5 py-3 text-sm">
          <span className="min-w-0">
            <Link href={`/consultoria/clientes/${f.companyId}`} className="block truncate font-medium text-nett-text hover:text-nett-gold">{f.companyName}</Link>
            <span className="text-xs text-nett-text-muted">Competência {mesBr(f.competence.slice(0, 7))} · vence {dataBr(f.dueDate)}</span>
          </span>
          <span className="flex shrink-0 flex-col items-end gap-1">
            <span className="font-mono">{dinheiro(f.amountDue)}</span>
            <Selo s={f.effectiveStatus} />
          </span>
        </li>
      ))}
    </ul>
  );
}
