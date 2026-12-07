'use client';

/**
 * Cofre de certidões (T-406, parte; ADR-026): lê e grava no servidor (/api/v1/companies/{cid}/certificates e
 * /capabilities). O PDF vai para o armazenamento privado da empresa; nada fica no navegador.
 * Estes dados alimentam a habilitação por regras (certidões com validade e índices contábeis).
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { IconAlert, IconCheckCircle, IconClock, IconDownload, IconExternal, IconFolder, IconPlus, IconTrash, IconTrending, IconX } from '@/components/icons';
import { useSessao } from '@/components/sessao/sessao-provider';
import { botaoPrimario, botaoSecundario, ErroCarregamento, Kpi, LinhasEsqueleto, PageHeader, Painel, Vazio } from './ui';

type Categoria = 'fiscal' | 'trabalhista' | 'juridica' | 'economica' | 'tecnica';
const CATEGORIAS: Record<Categoria, string> = {
  fiscal: 'Regularidade fiscal',
  trabalhista: 'Regularidade trabalhista',
  juridica: 'Habilitação jurídica',
  economica: 'Qualificação econômico-financeira',
  tecnica: 'Qualificação técnica',
};

type Certidao = {
  id: string;
  title: string;
  category: Categoria;
  issuer: string;
  issuedAt: string | null;
  validUntil: string | null;
  defaultValidityDays: number | null;
  issueUrl: string | null;
  sizeBytes: number | null;
  hasFile: boolean;
};

type Indicadores = { referenceDate: string; currentLiquidity: string | null; generalLiquidity: string | null; generalSolvency: string | null; netWorth: string | null };
type Capacidade = { id: string; kind: string; name: string; active: boolean; evidenceDocumentId: string | null; financialIndicators: Indicadores | null };

const JANELA_ALERTA_DIAS = 30;
type Situacao = 'vencido' | 'a-vencer' | 'valido' | 'permanente';

const ESTILO: Record<Situacao, string> = {
  vencido: 'bg-nett-text/10 text-nett-text',
  'a-vencer': 'bg-nett-gold-dark/30 text-nett-gold-light',
  valido: 'bg-nett-gold/20 text-nett-gold-light',
  permanente: 'bg-nett-raised text-nett-text',
};

function hojeIso() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function situacao(validUntil: string | null, hoje = hojeIso()): { situacao: Situacao; dias: number | null } {
  if (!validUntil) return { situacao: 'permanente', dias: null };
  const dias = Math.round((Date.parse(`${validUntil}T00:00:00Z`) - Date.parse(`${hoje}T00:00:00Z`)) / 86_400_000);
  return { situacao: dias < 0 ? 'vencido' : dias <= JANELA_ALERTA_DIAS ? 'a-vencer' : 'valido', dias };
}

function rotulo(s: Situacao, dias: number | null) {
  if (s === 'permanente' || dias === null) return 'Sem validade';
  if (s === 'vencido') return dias === -1 ? 'Venceu ontem' : `Vencida há ${Math.abs(dias)} dias`;
  if (dias === 0) return 'Vence hoje';
  if (dias === 1) return 'Vence amanhã';
  return s === 'a-vencer' ? `Vence em ${dias} dias` : `Válida por ${dias} dias`;
}

const dataBr = (iso: string | null) => (iso ? iso.split('-').reverse().join('/') : '');

async function erroDe(r: Response) {
  const j = (await r.json().catch(() => null)) as { error?: { message?: string } } | null;
  return j?.error?.message ?? `Erro ${r.status}`;
}

export function DocumentosView() {
  const { empresaAtual } = useSessao();
  const cid = empresaAtual?.id ?? null;
  const podeEditar = empresaAtual?.role === 'company_admin' || empresaAtual?.role === 'consultant';
  const [certidoes, setCertidoes] = useState<Certidao[] | null>(null);
  const [financeiro, setFinanceiro] = useState<Capacidade | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);
  const [editandoIndices, setEditandoIndices] = useState(false);

  const carregar = useCallback(async () => {
    if (!cid) return;
    setErro(null);
    try {
      const [rc, rf] = await Promise.all([
        fetch(`/api/v1/companies/${cid}/certificates`, { cache: 'no-store' }),
        fetch(`/api/v1/companies/${cid}/capabilities?limit=100`, { cache: 'no-store' }),
      ]);
      if (!rc.ok) throw new Error(await erroDe(rc));
      if (!rf.ok) throw new Error(await erroDe(rf));
      setCertidoes(((await rc.json()) as { data: Certidao[] }).data);
      const caps = ((await rf.json()) as { items: Capacidade[] }).items;
      const fin = caps.filter((c) => c.kind === 'financial_capacity' && c.active && c.financialIndicators)
        .sort((a, b) => b.financialIndicators!.referenceDate.localeCompare(a.financialIndicators!.referenceDate))[0];
      setFinanceiro(fin ?? null);
    } catch (e) {
      setErro(e instanceof Error ? e.message : 'Falha ao carregar o cofre');
    }
  }, [cid]);

  useEffect(() => {
    void carregar();
  }, [carregar]);

  const itens = useMemo(
    () => (certidoes ?? []).map((c) => ({ c, ...situacao(c.validUntil) })).sort((a, b) => (a.dias ?? 99_999) - (b.dias ?? 99_999)),
    [certidoes],
  );
  const contagem = {
    vencido: itens.filter((i) => i.situacao === 'vencido').length,
    aVencer: itens.filter((i) => i.situacao === 'a-vencer').length,
    emDia: itens.filter((i) => i.situacao === 'valido' || i.situacao === 'permanente').length,
  };

  async function remover(c: Certidao) {
    if (!cid || !window.confirm(`Remover "${c.title}" do cofre?`)) return;
    const r = await fetch(`/api/v1/companies/${cid}/certificates/${c.id}`, { method: 'DELETE' });
    if (!r.ok) return setErro(await erroDe(r));
    void carregar();
  }

  if (!cid) {
    return (
      <>
        <PageHeader eyebrow="Habilitação" titulo="Cofre de certidões" descricao="Nenhuma empresa selecionada." />
        <Vazio icone={<IconFolder size={22} />} titulo="Sem empresa vinculada">
          Peça ao administrador para vincular seu usuário a uma empresa (npm run company:setup).
        </Vazio>
      </>
    );
  }

  return (
    <>
      <PageHeader
        eyebrow="Habilitação"
        titulo="Cofre de certidões"
        descricao={`Certidões e documentos de habilitação de ${empresaAtual!.legalName}. São usados na checagem automática de habilitação dos editais; o que vence em até ${JANELA_ALERTA_DIAS} dias fica em alerta.`}
        acoes={
          podeEditar ? (
            <button type="button" onClick={() => setEnviando(true)} className={botaoPrimario}>
              <IconPlus size={16} /> Enviar certidão
            </button>
          ) : undefined
        }
      />

      {erro ? <div className="mb-5"><ErroCarregamento mensagem={erro} onTentar={() => void carregar()} /></div> : null}

      {certidoes === null && !erro ? (
        <LinhasEsqueleto linhas={4} altura="h-16" />
      ) : certidoes !== null ? (
        <>
          <div className="mb-6 grid gap-3 sm:grid-cols-3">
            <Kpi rotulo="Vencidas" valor={contagem.vencido} detalhe="precisam ser reemitidas" icone={<IconAlert size={18} />} tom="danger" />
            <Kpi rotulo="A vencer" valor={contagem.aVencer} detalhe={`nos próximos ${JANELA_ALERTA_DIAS} dias`} icone={<IconClock size={18} />} tom="warn" />
            <Kpi rotulo="Em dia" valor={contagem.emDia} detalhe="válidas ou sem prazo" icone={<IconCheckCircle size={18} />} tom="ok" />
          </div>

          <div className="space-y-5">
            <Painel titulo="Índices contábeis">
              {financeiro?.financialIndicators ? (
                <dl className="grid gap-4 text-sm sm:grid-cols-5">
                  {[
                    ['Exercício', dataBr(financeiro.financialIndicators.referenceDate)],
                    ['Liquidez geral', financeiro.financialIndicators.generalLiquidity?.replace('.', ',')],
                    ['Liquidez corrente', financeiro.financialIndicators.currentLiquidity?.replace('.', ',')],
                    ['Solvência geral', financeiro.financialIndicators.generalSolvency?.replace('.', ',')],
                    ['Patrimônio líquido', financeiro.financialIndicators.netWorth ? Number(financeiro.financialIndicators.netWorth).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }) : null],
                  ].map(([k, v]) => (
                    <div key={k}>
                      <dt className="text-xs text-nett-text-muted">{k}</dt>
                      <dd className="mt-0.5 font-semibold text-nett-text">{v ?? '—'}</dd>
                    </div>
                  ))}
                </dl>
              ) : (
                <p className="text-sm text-nett-text-muted">Nenhum índice cadastrado. Sem eles, exigências de liquidez e solvência ficam como “não verificadas”.</p>
              )}
              {podeEditar ? (
                <button type="button" onClick={() => setEditandoIndices(true)} className={`${botaoSecundario} mt-4`}>
                  <IconTrending size={16} /> {financeiro ? 'Atualizar índices' : 'Cadastrar índices'}
                </button>
              ) : null}
            </Painel>

            {itens.length === 0 ? (
              <Vazio icone={<IconFolder size={22} />} titulo="Cofre vazio">Envie as certidões (PDF) para a checagem de habilitação usá-las.</Vazio>
            ) : (
              (Object.keys(CATEGORIAS) as Categoria[]).map((cat) => {
                const doGrupo = itens.filter((i) => i.c.category === cat);
                if (!doGrupo.length) return null;
                return (
                  <Painel key={cat} titulo={CATEGORIAS[cat]} semPadding>
                    <ul className="divide-y divide-nett-text-muted/10">
                      {doGrupo.map(({ c, situacao: s, dias }) => (
                        <li key={c.id} className="flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-center">
                          <div className="min-w-0 flex-1">
                            <p className="text-sm font-medium text-nett-text">{c.title}</p>
                            <p className="mt-0.5 text-xs text-nett-text-muted">
                              {c.issuer}
                              {c.issuedAt ? ` · emitida em ${dataBr(c.issuedAt)}` : ''}
                              {c.validUntil ? ` · válida até ${dataBr(c.validUntil)}` : ''}
                            </p>
                          </div>
                          <div className="flex flex-wrap items-center gap-2">
                            <span className={`whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-semibold ${ESTILO[s]}`}>{rotulo(s, dias)}</span>
                            {c.issueUrl && (s === 'vencido' || s === 'a-vencer') ? (
                              <a href={c.issueUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-medium text-nett-gold-light hover:bg-nett-gold/10">
                                <IconExternal size={13} /> Emitir
                              </a>
                            ) : null}
                            {c.hasFile ? (
                              <a href={`/api/v1/companies/${cid}/certificates/${c.id}/download`} className="rounded-lg p-1.5 text-nett-text-muted hover:bg-nett-text/5 hover:text-nett-text" aria-label={`Baixar ${c.title}`}>
                                <IconDownload size={15} />
                              </a>
                            ) : null}
                            {podeEditar ? (
                              <button type="button" onClick={() => void remover(c)} className="rounded-lg p-1.5 text-nett-text-muted hover:bg-nett-text/5 hover:text-nett-text" aria-label={`Remover ${c.title}`}>
                                <IconTrash size={15} />
                              </button>
                            ) : null}
                          </div>
                        </li>
                      ))}
                    </ul>
                  </Painel>
                );
              })
            )}
          </div>
        </>
      ) : null}

      {enviando ? <FormularioEnvio cid={cid} certidoes={certidoes ?? []} onFechar={() => setEnviando(false)} onSalvo={() => { setEnviando(false); void carregar(); }} /> : null}
      {editandoIndices ? <FormularioIndices cid={cid} atual={financeiro} certidoes={certidoes ?? []} onFechar={() => setEditandoIndices(false)} onSalvo={() => { setEditandoIndices(false); void carregar(); }} /> : null}
    </>
  );
}

const campo = 'mt-1 w-full rounded-xl border border-nett-text-muted/15 bg-nett-black px-3 py-2.5 text-sm text-nett-text';

function Modal({ titulo, onFechar, onEnviar, ocupado, erro, children }: { titulo: string; onFechar: () => void; onEnviar: (f: HTMLFormElement) => void; ocupado: boolean; erro: string | null; children: React.ReactNode }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onFechar();
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onFechar]);
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center p-0 sm:items-center sm:p-4" role="dialog" aria-modal="true" aria-labelledby="modal-titulo">
      <button type="button" className="absolute inset-0 bg-nett-black/40" aria-label="Fechar" onClick={onFechar} />
      <form
        onSubmit={(e) => { e.preventDefault(); onEnviar(e.currentTarget); }}
        className="relative max-h-[92dvh] w-full max-w-lg overflow-y-auto rounded-t-3xl bg-nett-surface p-6 shadow-lift sm:rounded-3xl"
      >
        <div className="mb-5 flex items-center justify-between">
          <h2 id="modal-titulo" className="text-lg font-semibold text-nett-text">{titulo}</h2>
          <button type="button" onClick={onFechar} className="rounded-lg p-1.5 text-nett-text-muted hover:bg-nett-raised" aria-label="Fechar"><IconX size={20} /></button>
        </div>
        {erro ? <p role="alert" className="mb-4 rounded-xl border border-nett-gold px-3 py-2 text-sm text-nett-text">{erro}</p> : null}
        <div className="grid gap-4 sm:grid-cols-2">{children}</div>
        <div className="mt-6 flex justify-end gap-2">
          <button type="button" onClick={onFechar} className={botaoSecundario}>Cancelar</button>
          <button type="submit" disabled={ocupado} className={botaoPrimario}>{ocupado ? 'Salvando…' : 'Salvar'}</button>
        </div>
      </form>
    </div>
  );
}

function FormularioEnvio({ cid, onFechar, onSalvo }: { cid: string; certidoes: Certidao[]; onFechar: () => void; onSalvo: () => void }) {
  const [ocupado, setOcupado] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  return (
    <Modal
      titulo="Enviar certidão"
      onFechar={onFechar}
      ocupado={ocupado}
      erro={erro}
      onEnviar={async (f) => {
        setOcupado(true);
        setErro(null);
        const r = await fetch(`/api/v1/companies/${cid}/certificates`, { method: 'POST', body: new FormData(f) });
        setOcupado(false);
        if (r.ok) onSalvo();
        else setErro(await erroDe(r));
      }}
    >
      <label className="block sm:col-span-2">
        <span className="text-xs font-medium text-nett-text">Arquivo PDF *</span>
        <input name="file" type="file" accept="application/pdf,.pdf" required className={campo} />
      </label>
      <label className="block sm:col-span-2">
        <span className="text-xs font-medium text-nett-text">Nome *</span>
        <input name="title" required maxLength={200} className={campo} placeholder="Ex.: CNDT — Certidão Negativa de Débitos Trabalhistas" />
      </label>
      <label className="block">
        <span className="text-xs font-medium text-nett-text">Categoria *</span>
        <select name="category" defaultValue="fiscal" className={campo}>
          {(Object.entries(CATEGORIAS) as Array<[Categoria, string]>).map(([v, r]) => <option key={v} value={v}>{r}</option>)}
        </select>
      </label>
      <label className="block">
        <span className="text-xs font-medium text-nett-text">Órgão emissor *</span>
        <input name="issuer" required maxLength={200} className={campo} placeholder="Ex.: Receita Federal / PGFN" />
      </label>
      <label className="block">
        <span className="text-xs font-medium text-nett-text">Emitida em</span>
        <input name="issuedAt" type="date" className={campo} />
      </label>
      <label className="block">
        <span className="text-xs font-medium text-nett-text">Válida até (vazio = sem validade)</span>
        <input name="validUntil" type="date" className={campo} />
      </label>
      <label className="block">
        <span className="text-xs font-medium text-nett-text">Validade usual (dias)</span>
        <input name="defaultValidityDays" inputMode="numeric" pattern="\d*" className={campo} placeholder="Ex.: 180" />
      </label>
      <label className="block">
        <span className="text-xs font-medium text-nett-text">Link para emissão</span>
        <input name="issueUrl" type="url" className={campo} placeholder="https://" />
      </label>
      <p className="text-xs text-nett-text-muted sm:col-span-2">
        Para a checagem automática reconhecer a certidão: no emissor, use “Receita Federal” (federal), “Caixa”/“FGTS” (FGTS), “Estadual”/“Sefaz” (estadual), “Prefeitura”/“Municipal” (municipal) e “Tribunal de Justiça” com categoria Habilitação jurídica (falência).
      </p>
    </Modal>
  );
}

function FormularioIndices({ cid, atual, certidoes, onFechar, onSalvo }: { cid: string; atual: Capacidade | null; certidoes: Certidao[]; onFechar: () => void; onSalvo: () => void }) {
  const [ocupado, setOcupado] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const i = atual?.financialIndicators;
  const num = (v: FormDataEntryValue | null) => {
    const s = String(v ?? '').trim().replace(/\./g, '').replace(',', '.');
    return s === '' ? null : s;
  };
  const br = (v: string | null | undefined) => (v ? v.replace('.', ',') : '');
  return (
    <Modal
      titulo="Índices contábeis"
      onFechar={onFechar}
      ocupado={ocupado}
      erro={erro}
      onEnviar={async (f) => {
        const d = new FormData(f);
        const ref = String(d.get('referenceDate') ?? '');
        const indicadores = { referenceDate: ref, generalLiquidity: num(d.get('lg')), currentLiquidity: num(d.get('lc')), generalSolvency: num(d.get('sg')), netWorth: num(d.get('pl')) };
        const evidencia = String(d.get('evidence') ?? '') || null;
        const corpo = { name: `Índices contábeis ${ref.slice(0, 4)}`, financialIndicators: indicadores, evidenceDocumentId: evidencia, description: `Índices do exercício encerrado em ${ref}` };
        setOcupado(true);
        setErro(null);
        const r = atual
          ? await fetch(`/api/v1/companies/${cid}/capabilities/${atual.id}`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify(corpo) })
          : await fetch(`/api/v1/companies/${cid}/capabilities`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ kind: 'financial_capacity', ...corpo }) });
        setOcupado(false);
        if (r.ok) onSalvo();
        else setErro(await erroDe(r));
      }}
    >
      <label className="block sm:col-span-2">
        <span className="text-xs font-medium text-nett-text">Fim do exercício *</span>
        <input name="referenceDate" type="date" required defaultValue={i?.referenceDate ?? ''} className={campo} />
      </label>
      <label className="block"><span className="text-xs font-medium text-nett-text">Liquidez geral</span><input name="lg" inputMode="decimal" defaultValue={br(i?.generalLiquidity)} className={campo} placeholder="Ex.: 6,49" /></label>
      <label className="block"><span className="text-xs font-medium text-nett-text">Liquidez corrente</span><input name="lc" inputMode="decimal" defaultValue={br(i?.currentLiquidity)} className={campo} /></label>
      <label className="block"><span className="text-xs font-medium text-nett-text">Solvência geral</span><input name="sg" inputMode="decimal" defaultValue={br(i?.generalSolvency)} className={campo} /></label>
      <label className="block"><span className="text-xs font-medium text-nett-text">Patrimônio líquido (R$)</span><input name="pl" inputMode="decimal" defaultValue={br(i?.netWorth)} className={campo} placeholder="Ex.: 34721,81" /></label>
      <label className="block sm:col-span-2">
        <span className="text-xs font-medium text-nett-text">Documento que comprova (balanço)</span>
        <select name="evidence" defaultValue={atual?.evidenceDocumentId ?? ''} className={campo}>
          <option value="">— nenhum —</option>
          {certidoes.filter((c) => c.category === 'economica').map((c) => <option key={c.id} value={c.id}>{c.title}</option>)}
        </select>
      </label>
    </Modal>
  );
}
