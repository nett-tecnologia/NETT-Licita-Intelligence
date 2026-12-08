'use client';

/** Blocos por empresa usados tanto pela consultoria (detalhe do cliente) quanto pelo ambiente do cliente. */
import { useState } from 'react';
import type { companyActivity } from '@/server/consultancy/activity';
import type { companyIndicators } from '@/server/consultancy/dashboards';
import { IconCurrency, IconKanban, IconTrending, IconTrophy, IconX } from '@/components/icons';
import { botaoSecundario, Kpi, Painel } from '@/components/plataforma/ui';
import { api, Barras, dinheiro, Estado, mesBr, percentual, Periodo, periodoPadrao, SERIE, useApi } from './base';

type Indicadores = Awaited<ReturnType<typeof companyIndicators>>;
type Atividade = Awaited<ReturnType<typeof companyActivity>>;

const ETAPA: Record<string, string> = { triage: 'Triagem', analysis: 'Análise', documentation: 'Documentação', proposal: 'Proposta', dispute: 'Disputa', result: 'Resultado' };

export function IndicadoresEmpresa({ companyId }: { companyId: string }) {
  const [p, setP] = useState(periodoPadrao);
  const r = useApi<Indicadores>(`/api/v1/companies/${companyId}/indicators?from=${p.de}&to=${p.ate}`);
  return (
    <>
      <div className="mb-4 flex justify-end"><Periodo de={p.de} ate={p.ate} onChange={(de, ate) => setP({ de, ate })} /></div>
      <Estado r={r}>
        {(d) => (
          <>
            <div className="mb-5 grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
              <Kpi rotulo="Acompanhadas" valor={d.tracked} detalhe={`${d.inProgress} em andamento`} icone={<IconKanban size={18} />} />
              <Kpi rotulo="Ganhas no período" valor={d.won} icone={<IconTrophy size={18} />} tom="ok" />
              <Kpi rotulo="Perdidas no período" valor={d.lost} icone={<IconX size={18} />} />
              <Kpi rotulo="Taxa de sucesso" valor={percentual(d.successRate)} detalhe="ganhas ÷ (ganhas + perdidas)" icone={<IconTrending size={18} />} tom="accent" />
              <Kpi rotulo="Valor ganho" valor={dinheiro(d.wonValue, false)} icone={<IconCurrency size={18} />} />
            </div>
            <div className="grid gap-5 xl:grid-cols-2">
              <Painel titulo="Resultados por mês">
                <Barras dados={d.byMonth.map((m) => ({ rotulo: mesBr(m.month), valores: [m.won, m.lost] }))} series={[{ nome: 'Ganhas', classe: SERIE.forte }, { nome: 'Perdidas', classe: SERIE.fraca }]} />
              </Painel>
              <Painel titulo="Pipeline por etapa">
                <Barras dados={d.byStage.map((s) => ({ rotulo: ETAPA[s.stage] ?? s.stage, valores: [s.n] }))} series={[{ nome: 'Licitações', classe: SERIE.forte }]} />
              </Painel>
            </div>
          </>
        )}
      </Estado>
    </>
  );
}

const ACAO: Record<string, string> = {
  'tracking.created': 'Licitação adicionada ao pipeline', 'tracking.updated': 'Acompanhamento atualizado', 'tracking.moved': 'Mudança de etapa', 'tracking.outcome_changed': 'Resultado registrado', 'tracking.discarded': 'Licitação descartada', 'tracking.restored': 'Licitação restaurada', 'tracking.removed': 'Licitação removida do pipeline',
  'client.created': 'Cliente cadastrado', 'client.updated': 'Cadastro atualizado', 'client.activated': 'Cliente ativado', 'client.deactivated': 'Cliente inativado',
  'commercial_terms.created': 'Nova condição comercial', 'monthly_fee.created': 'Mensalidade gerada', 'monthly_fee.paid': 'Mensalidade paga', 'monthly_fee.updated': 'Mensalidade alterada', 'monthly_fee.cancelled': 'Mensalidade cancelada',
  'commission.created': 'Comissão calculada', 'commission.recalculated': 'Comissão recalculada', 'commission.reversed': 'Comissão revertida', 'commission.restored': 'Comissão restaurada',
  'commission.received': 'Comissão recebida', 'commission.not_applicable': 'Vitória sem condição de comissão', 'user.created': 'Usuário criado', 'user.updated': 'Usuário alterado', 'user.activated': 'Usuário ativado', 'user.deactivated': 'Usuário desativado', 'user.permissions_changed': 'Permissões alteradas',
  'membership.granted': 'Acesso concedido', 'membership.revoked': 'Acesso removido', 'certificate.downloaded': 'Documento baixado', 'certificate.uploaded': 'Documento enviado', 'certificate.deleted': 'Documento removido', 'authz.denied': 'Acesso negado',
};

export function HistoricoEmpresa({ companyId }: { companyId: string }) {
  const r = useApi<Atividade>(`/api/v1/companies/${companyId}/activity?limit=50`);
  const [mais, setMais] = useState<Atividade['items']>([]);
  const [cursor, setCursor] = useState<string | null | undefined>(undefined);
  return (
    <Painel semPadding>
      <Estado r={r}>
        {(d) => {
          const itens = [...d.items, ...mais];
          const prox = cursor === undefined ? d.nextBefore : cursor;
          return itens.length === 0 ? (
            <p className="p-5 text-sm text-nett-text-muted">Nenhuma atividade registrada ainda.</p>
          ) : (
            <>
              <ol className="divide-y divide-nett-text-muted/10">
                {itens.map((e) => (
                  <li key={e.id} className="flex flex-wrap items-baseline gap-x-3 gap-y-1 px-5 py-3 text-sm">
                    <time className="w-36 shrink-0 font-mono text-xs text-nett-text-muted">{new Date(e.occurredAt).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', dateStyle: 'short', timeStyle: 'short' })}</time>
                    <span className="font-medium text-nett-text">{ACAO[e.action] ?? e.action}</span>
                    <span className="text-nett-text-muted">{e.actor?.name ? `por ${e.actor.name}` : 'pelo sistema'}</span>
                    {e.metadata && Object.keys(e.metadata as object).length ? (
                      <details className="w-full pl-36 text-xs text-nett-text-muted">
                        <summary className="cursor-pointer">detalhes</summary>
                        <pre className="mt-1 overflow-x-auto whitespace-pre-wrap rounded bg-nett-black p-2">{JSON.stringify(e.metadata, null, 2)}</pre>
                      </details>
                    ) : null}
                  </li>
                ))}
              </ol>
              {prox ? (
                <div className="border-t border-nett-text-muted/10 p-3 text-center">
                  <button type="button" className={botaoSecundario} onClick={async () => {
                    const p = await api<Atividade>(`/api/v1/companies/${companyId}/activity?limit=50&before=${encodeURIComponent(prox)}`);
                    setMais((m) => [...m, ...p.items]);
                    setCursor(p.nextBefore);
                  }}>Carregar mais</button>
                </div>
              ) : null}
            </>
          );
        }}
      </Estado>
    </Painel>
  );
}

