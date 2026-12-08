'use client';

import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';
import { IconChart, IconExternal, IconKanban, IconRadar, IconSparkles, IconTrash, IconX } from '@/components/icons';
import { brl, brlCompacto, dataHora, tituloProprio } from '@/lib/plataforma/formato';
import { palavrasChave } from '@/lib/plataforma/texto';
import { ETAPAS, ETAPAS_ATIVAS, valorEmDisputa, type CardPipeline, type EtapaId } from '@/lib/plataforma/workspace';
import { rotaOportunidade } from './cartao-oportunidade';
import { useWorkspace } from './workspace-provider';
import { useAcesso } from '@/components/sessao/sessao-provider';
import { botaoPrimario, botaoSecundario, ChipPrazo, Kpi, LinhasEsqueleto, PageHeader, Vazio } from './ui';

export function PipelineView() {
  const { ws, pronto, moverCard } = useWorkspace();
  const { edita, usaRadar } = useAcesso();
  const [arrastando, setArrastando] = useState<string | null>(null);
  const [sobre, setSobre] = useState<EtapaId | null>(null);
  const [aberto, setAberto] = useState<string | null>(null);

  const porEtapa = useMemo(() => {
    const mapa = new Map<EtapaId, CardPipeline[]>(ETAPAS.map((etapa) => [etapa.id, []]));
    for (const card of ws.pipeline) mapa.get(card.etapa)?.push(card);
    for (const lista of mapa.values()) {
      lista.sort((a, b) => (a.oportunidade.encerramentoPropostas ?? '9').localeCompare(b.oportunidade.encerramentoPropostas ?? '9'));
    }
    return mapa;
  }, [ws.pipeline]);

  const ganhas = ws.pipeline.filter((card) => card.resultado === 'ganha');
  const perdidas = ws.pipeline.filter((card) => card.resultado === 'perdida');
  const ativas = ws.pipeline.filter((card) => ETAPAS_ATIVAS.includes(card.etapa));
  const cardAberto = ws.pipeline.find((card) => card.id === aberto) ?? null;

  return (
    <>
      <PageHeader
        eyebrow="Operação"
        titulo="Pipeline de licitações"
        descricao={edita ? 'Da triagem ao resultado: arraste os cards entre as etapas ou abra um card para registrar proposta, notas e resultado.' : 'Licitações que a consultoria está acompanhando para a sua empresa, da triagem ao resultado.'}
        acoes={
          usaRadar ? (
            <Link href="/radar" className={botaoPrimario}>
              <IconRadar size={16} /> Buscar no radar
            </Link>
          ) : null
        }
      />

      {!pronto ? (
        <LinhasEsqueleto linhas={2} altura="h-40" />
      ) : (
        <>
          <div className="mb-6 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <Kpi rotulo="Em andamento" valor={ativas.length} detalhe="licitações nas etapas ativas" icone={<IconKanban size={18} />} />
            <Kpi rotulo="Valor em disputa" valor={brlCompacto(valorEmDisputa(ws.pipeline))} detalhe="proposta ou valor estimado" icone={<IconChart size={18} />} tom="accent" />
            <Kpi
              rotulo="Taxa de vitória"
              valor={ganhas.length + perdidas.length ? `${Math.round((ganhas.length / (ganhas.length + perdidas.length)) * 100)}%` : '—'}
              detalhe={`${ganhas.length} ganha(s) · ${perdidas.length} perdida(s)`}
              icone={<IconSparkles size={18} />}
              tom="ok"
            />
            <Kpi
              rotulo="Valor conquistado"
              valor={brlCompacto(ganhas.reduce((total, card) => total + (card.valorProposta ?? card.oportunidade.valorEstimado ?? 0), 0))}
              detalhe="soma das licitações ganhas"
              icone={<IconChart size={18} />}
              tom="warn"
            />
          </div>


          {ws.pipeline.length === 0 ? (
            <Vazio
              icone={<IconKanban size={24} />}
              titulo="Seu pipeline está vazio"
              acao={
                <Link href="/radar" className={botaoPrimario}>
                  <IconRadar size={16} /> Encontrar oportunidades
                </Link>
              }
            >
              Adicione editais pelo Radar para acompanhar cada disputa da triagem ao resultado.
            </Vazio>
          ) : (
            <div className="scrollbar-slim -mx-4 overflow-x-auto px-4 pb-4 sm:-mx-6 sm:px-6 lg:-mx-8 lg:px-8">
              <div className="grid min-w-[1320px] grid-cols-6 gap-3">
                {ETAPAS.map((etapa) => {
                  const cards = porEtapa.get(etapa.id) ?? [];
                  const destacada = sobre === etapa.id && arrastando !== null;
                  return (
                    <section
                      key={etapa.id}
                      aria-label={etapa.label}
                      onDragOver={(event) => {
                        event.preventDefault();
                        setSobre(etapa.id);
                      }}
                      onDragLeave={(event) => {
                        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setSobre(null);
                      }}
                      onDrop={(event) => {
                        event.preventDefault();
                        const id = event.dataTransfer.getData('text/plain');
                        if (id && edita) moverCard(id, etapa.id);
                        setSobre(null);
                        setArrastando(null);
                      }}
                      className={`flex min-h-[420px] flex-col rounded-2xl border p-2.5 transition ${
                        destacada ? 'border-nett-gold bg-nett-gold/7' : 'border-nett-text-muted/15 bg-nett-raised/50'
                      }`}
                    >
                      <header className="mb-2.5 px-1.5 pt-1">
                        <div className="flex items-center gap-2">
                          <span className={`size-2 rounded-full ${etapa.cor}`} />
                          <h2 className="text-sm font-semibold text-nett-text">{etapa.label}</h2>
                          <span className="ml-auto rounded-full bg-nett-surface px-2 py-0.5 font-mono text-[11px] text-nett-text-muted shadow-ring">
                            {cards.length}
                          </span>
                        </div>
                        <p className="mt-0.5 text-[11px] text-nett-text-muted">{etapa.descricao}</p>
                      </header>

                      <div className="flex flex-1 flex-col gap-2">
                        {cards.map((card) => (
                          <CardKanban
                            key={card.id}
                            card={card}
                            podeArrastar={edita}
                            arrastando={arrastando === card.id}
                            onDragStart={() => setArrastando(card.id)}
                            onDragEnd={() => {
                              setArrastando(null);
                              setSobre(null);
                            }}
                            onAbrir={() => setAberto(card.id)}
                          />
                        ))}
                        {cards.length === 0 ? (
                          <p className="rounded-xl border border-dashed border-nett-text-muted/21 px-3 py-6 text-center text-xs text-nett-text-muted">
                            Arraste um card para cá
                          </p>
                        ) : null}
                      </div>
                    </section>
                  );
                })}
              </div>
            </div>
          )}
        </>
      )}

      {cardAberto ? <DetalheCard card={cardAberto} onFechar={() => setAberto(null)} /> : null}
    </>
  );
}

function CardKanban({
  card,
  arrastando,
  onDragStart,
  onDragEnd,
  onAbrir,
  podeArrastar = true,
}: {
  card: CardPipeline;
  arrastando: boolean;
  onDragStart: () => void;
  onDragEnd: () => void;
  onAbrir: () => void;
  podeArrastar?: boolean;
}) {
  const op = card.oportunidade;
  const valor = card.valorProposta ?? op.valorEstimado;
  return (
    <button
      type="button"
      draggable={podeArrastar}
      onDragStart={(event) => {
        event.dataTransfer.setData('text/plain', card.id);
        event.dataTransfer.effectAllowed = 'move';
        onDragStart();
      }}
      onDragEnd={onDragEnd}
      onClick={onAbrir}
      className={`w-full cursor-grab rounded-xl border border-nett-text-muted/15 bg-nett-surface p-3 text-left shadow-soft transition hover:border-nett-gold/40 hover:shadow-lift active:cursor-grabbing ${
        arrastando ? 'rotate-1 opacity-50' : ''
      }`}
    >
      <div className="flex items-center gap-1.5">
        <p className="min-w-0 flex-1 truncate text-[11px] font-medium text-nett-text-muted">
          {tituloProprio(op.orgao)} · {op.uf}
        </p>
        {card.exemplo ? <span className="rounded bg-nett-raised px-1.5 py-px text-[10px] font-semibold uppercase text-nett-text-muted">exemplo</span> : null}
      </div>
      <p className="mt-1 line-clamp-3 text-[13px] font-medium leading-snug text-nett-text">{op.objeto}</p>
      <div className="mt-2.5 flex flex-wrap items-center justify-between gap-1.5">
        <span className="font-mono text-xs font-semibold text-nett-text">{brlCompacto(valor)}</span>
        {card.etapa === 'resultado' ? (
          card.resultado ? (
            <span
              className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                card.resultado === 'ganha' ? 'bg-nett-gold/20 text-nett-gold-light' : 'bg-nett-text/10 text-nett-text'
              }`}
            >
              {card.resultado === 'ganha' ? 'Ganha' : 'Perdida'}
            </span>
          ) : (
            <span className="text-[11px] text-nett-text-muted">sem resultado</span>
          )
        ) : (
          <ChipPrazo iso={op.encerramentoPropostas} />
        )}
      </div>
    </button>
  );
}

function DetalheCard({ card, onFechar }: { card: CardPipeline; onFechar: () => void }) {
  const { moverCard, atualizarCard, removerDoPipeline } = useWorkspace();
  const { edita, usaRadar } = useAcesso();
  const op = card.oportunidade;
  const [notas, setNotas] = useState(card.notas);
  const [proposta, setProposta] = useState(card.valorProposta?.toString() ?? '');

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => event.key === 'Escape' && onFechar();
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onFechar]);

  const salvarProposta = () => {
    const numero = Number(proposta.replace(/\./g, '').replace(',', '.'));
    atualizarCard(card.id, { valorProposta: proposta.trim() && Number.isFinite(numero) && numero > 0 ? numero : null });
  };

  const termo = palavrasChave(op.objeto).slice(0, 2).join(' ');

  return (
    <div className="fixed inset-0 z-50" role="dialog" aria-modal="true" aria-labelledby="detalhe-card-titulo">
      <button type="button" className="absolute inset-0 bg-nett-black/40" aria-label="Fechar" onClick={onFechar} />
      <div className="absolute inset-y-0 right-0 flex w-full max-w-lg animate-[fade-in_0.2s_ease-out_both] flex-col bg-nett-surface shadow-lift">
        <div className="flex items-start gap-3 border-b border-nett-text-muted/10 p-5">
          <div className="min-w-0 flex-1">
            <p className="text-xs text-nett-text-muted">
              {tituloProprio(op.orgao)} · {op.municipio ? `${tituloProprio(op.municipio)}/` : ''}
              {op.uf}
            </p>
            <h2 id="detalhe-card-titulo" className="mt-1 text-base font-semibold leading-snug text-nett-text">
              {op.objeto}
            </h2>
          </div>
          <button type="button" onClick={onFechar} className="rounded-lg p-1.5 text-nett-text-muted hover:bg-nett-raised hover:text-nett-text" aria-label="Fechar">
            <IconX size={20} />
          </button>
        </div>

        <fieldset disabled={!edita} className="flex-1 space-y-5 overflow-y-auto p-5 disabled:[&_input]:opacity-70 disabled:[&_select]:opacity-70 disabled:[&_textarea]:opacity-70">
          <dl className="grid grid-cols-2 gap-4 text-sm">
            <div>
              <dt className="text-xs text-nett-text-muted">Valor estimado</dt>
              <dd className="mt-0.5 font-mono font-semibold">{brl(op.valorEstimado)}</dd>
            </div>
            <div>
              <dt className="text-xs text-nett-text-muted">Propostas até</dt>
              <dd className="mt-0.5 flex flex-wrap items-center gap-1.5">
                {dataHora(op.encerramentoPropostas)}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-nett-text-muted">Modalidade</dt>
              <dd className="mt-0.5">{op.modalidade}</dd>
            </div>
            <div>
              <dt className="text-xs text-nett-text-muted">Prazo</dt>
              <dd className="mt-0.5">
                <ChipPrazo iso={op.encerramentoPropostas} />
              </dd>
            </div>
          </dl>

          <label className="block">
            <span className="text-xs font-medium text-nett-text">Etapa</span>
            <select
              value={card.etapa}
              onChange={(event) => moverCard(card.id, event.target.value as EtapaId)}
              className="mt-1 w-full rounded-xl border border-nett-text-muted/15 bg-nett-surface px-3 py-2.5 text-sm"
            >
              {ETAPAS.map((etapa) => (
                <option key={etapa.id} value={etapa.id}>
                  {etapa.label}
                </option>
              ))}
            </select>
          </label>

          {card.etapa === 'resultado' ? (
            <div>
              <span className="text-xs font-medium text-nett-text">Resultado</span>
              <div className="mt-1 grid grid-cols-2 gap-2">
                {(['ganha', 'perdida'] as const).map((resultado) => (
                  <button
                    key={resultado}
                    type="button"
                    aria-pressed={card.resultado === resultado}
                    onClick={() => atualizarCard(card.id, { resultado: card.resultado === resultado ? null : resultado })}
                    className={`rounded-xl border px-3 py-2.5 text-sm font-medium transition ${
                      card.resultado === resultado
                        ? resultado === 'ganha'
                          ? 'border-nett-gold bg-nett-gold/20 text-nett-gold-light'
                          : 'border-nett-text/60 bg-nett-text/10 text-nett-text'
                        : 'border-nett-text-muted/15 text-nett-text hover:bg-nett-black'
                    }`}
                  >
                    {resultado === 'ganha' ? 'Ganhamos' : 'Perdemos'}
                  </button>
                ))}
              </div>
            </div>
          ) : null}

          <label className="block">
            <span className="text-xs font-medium text-nett-text">Valor da nossa proposta (R$)</span>
            <input
              inputMode="decimal"
              value={proposta}
              onChange={(event) => setProposta(event.target.value)}
              onBlur={salvarProposta}
              placeholder="Ex.: 185000"
              className="mt-1 w-full rounded-xl border border-nett-text-muted/15 px-3 py-2.5 font-mono text-sm"
            />
            {op.valorEstimado && card.valorProposta ? (
              <span className="mt-1 block text-xs text-nett-text-muted">
                {(((op.valorEstimado - card.valorProposta) / op.valorEstimado) * 100).toFixed(1).replace('.', ',')}% abaixo do estimado
              </span>
            ) : null}
          </label>

          <label className="block">
            <span className="text-xs font-medium text-nett-text">Notas da equipe</span>
            <textarea
              value={notas}
              onChange={(event) => setNotas(event.target.value)}
              onBlur={() => atualizarCard(card.id, { notas })}
              rows={5}
              placeholder="Exigências críticas, dúvidas para esclarecimento, responsáveis…"
              className="mt-1 w-full resize-y rounded-xl border border-nett-text-muted/15 px-3 py-2.5 text-sm"
            />
          </label>

          <div className="grid gap-2 sm:grid-cols-2">
            <Link href={rotaOportunidade(op)} className={botaoPrimario}>
              <IconSparkles size={16} /> Ver oportunidade
            </Link>
            <Link href={`/precos?q=${encodeURIComponent(termo)}`} className={botaoSecundario}>
              <IconChart size={16} /> Preços similares
            </Link>
            <a href={op.linkPncp} target="_blank" rel="noreferrer" className={botaoSecundario}>
              <IconExternal size={15} /> Abrir no PNCP
            </a>
          </div>
        </fieldset>

        <div className="flex items-center justify-between border-t border-nett-text-muted/10 p-4">
          <p className="text-xs text-nett-text-muted">Atualizado em {dataHora(card.atualizadoEm)}</p>
          {edita ? <button
            type="button"
            onClick={() => {
              removerDoPipeline(card.id);
              onFechar();
            }}
            className="inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-sm text-nett-text hover:bg-nett-text/5"
          >
            <IconTrash size={15} /> Remover
          </button> : null}
        </div>
      </div>
    </div>
  );
}
