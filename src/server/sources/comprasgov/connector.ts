/**
 * Conector Compras.gov.br (T-205, ADR-020) — dados abertos, módulo `1_consultarContratacoes_PNCP_14133`.
 * Cada registro traz `numeroControlePNCP` (942/942 na amostra da ADR): grava no MESMO `canonicalKey`
 * `pncp:<cnpj>-<ano>-<seq>`, sem correspondência aproximada. O PNCP continua a fonte primária: quando a
 * oportunidade já existe pelo PNCP, este registro só marca que foi visto (normalize-record).
 * Sem enriquecimento: itens e arquivos vêm do PNCP. Registro sem número de controle é ignorado (skip).
 *
 * Paginação: por modalidade × dia de publicação, como o feed de atualização do PNCP. ≥ 1 s entre requisições.
 */
import { z } from 'zod';
import { AppError } from '@/lib/errors';
import type { FetchPageResult, NormalizeResult, SyncableConnector } from '../connector';
import { diaBrasilia } from '../pncp/connector';
import { normalizePncp } from '../pncp/normalize';

export const COMPRASGOV_SOURCE_KEY = 'comprasgov';
const BASE = 'https://dadosabertos.compras.gov.br/modulo-contratacoes/1_consultarContratacoes_PNCP_14133';
const PAGE_SIZE = 50;
const MIN_INTERVAL_MS = Number(process.env.COMPRASGOV_MIN_INTERVAL_MS ?? 1100);

const dia = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
export const comprasGovCursor = z.object({
  v: z.literal(1),
  day: dia,
  until: dia,
  modalities: z.array(z.number().int().positive()).min(1),
  modalityIndex: z.number().int().nonnegative(),
  page: z.number().int().positive(),
});
export type ComprasGovCursor = z.infer<typeof comprasGovCursor>;
const proximoDia = (d: string) => new Date(Date.parse(`${d}T12:00:00Z`) + 86_400_000).toISOString().slice(0, 10);

/** Registro da API (campos usados; o resto é preservado no SourceRecord). */
const registro = z.looseObject({
  numeroControlePNCP: z.string().nullish(),
  anoCompraPncp: z.number().int().nullish(),
  sequencialCompraPncp: z.number().int().nullish(),
  orgaoEntidadeCnpj: z.string().nullish(),
  orgaoEntidadeRazaoSocial: z.string().nullish(),
  orgaoEntidadeEsferaId: z.string().nullish(),
  unidadeOrgaoNomeUnidade: z.string().nullish(),
  unidadeOrgaoUfSigla: z.string().nullish(),
  unidadeOrgaoMunicipioNome: z.string().nullish(),
  numeroCompra: z.string().nullish(),
  processo: z.string().nullish(),
  modalidadeIdPncp: z.number().int().nullish(),
  modalidadeNome: z.string().nullish(),
  modoDisputaIdPncp: z.number().int().nullish(),
  modoDisputaNomePncp: z.string().nullish(),
  srp: z.boolean().nullish(),
  amparoLegalNome: z.string().nullish(),
  amparoLegalDescricao: z.string().nullish(),
  informacaoComplementar: z.string().nullish(),
  objetoCompra: z.string().nullish(),
  existeResultado: z.boolean().nullish(),
  orcamentoSigilosoCodigo: z.number().int().nullish(),
  situacaoCompraIdPncp: z.number().int().nullish(),
  situacaoCompraNomePncp: z.string().nullish(),
  tipoInstrumentoConvocatorioNome: z.string().nullish(),
  valorTotalEstimado: z.number().nullish(),
  valorTotalHomologado: z.number().nullish(),
  dataPublicacaoPncp: z.string().nullish(),
  dataAberturaPropostaPncp: z.string().nullish(),
  dataEncerramentoPropostaPncp: z.string().nullish(),
  contratacaoExcluida: z.boolean().nullish(),
});
export type ComprasGovRegistro = z.infer<typeof registro>;

/** Converte para o formato `compra` do PNCP: a normalização é a mesma (uma regra só para as duas fontes). */
export function comoCompraPncp(r: ComprasGovRegistro) {
  return {
    numeroControlePNCP: r.numeroControlePNCP,
    anoCompra: r.anoCompraPncp,
    sequencialCompra: r.sequencialCompraPncp,
    numeroCompra: r.numeroCompra,
    processo: r.processo,
    orgaoEntidade: { cnpj: r.orgaoEntidadeCnpj, razaoSocial: r.orgaoEntidadeRazaoSocial, esferaId: r.orgaoEntidadeEsferaId },
    unidadeOrgao: { nomeUnidade: r.unidadeOrgaoNomeUnidade, ufSigla: r.unidadeOrgaoUfSigla, municipioNome: r.unidadeOrgaoMunicipioNome },
    modalidadeId: r.modalidadeIdPncp,
    modalidadeNome: r.modalidadeNome,
    modoDisputaId: r.modoDisputaIdPncp,
    modoDisputaNome: r.modoDisputaNomePncp,
    srp: r.srp,
    amparoLegal: { nome: r.amparoLegalNome, descricao: r.amparoLegalDescricao },
    informacaoComplementar: r.informacaoComplementar,
    objetoCompra: r.objetoCompra,
    existeResultado: r.existeResultado,
    orcamentoSigilosoCodigo: r.orcamentoSigilosoCodigo,
    situacaoCompraId: r.situacaoCompraIdPncp,
    situacaoCompraNome: r.situacaoCompraNomePncp,
    tipoInstrumentoConvocatorioNome: r.tipoInstrumentoConvocatorioNome,
    valorTotalEstimado: r.valorTotalEstimado,
    valorTotalHomologado: r.valorTotalHomologado,
    dataPublicacaoPncp: r.dataPublicacaoPncp,
    dataAberturaProposta: r.dataAberturaPropostaPncp,
    dataEncerramentoProposta: r.dataEncerramentoPropostaPncp,
  };
}

export type ComprasGovOptions = {
  /** Códigos de modalidade do Compras.gov (≠ PNCP): 3 concorrência eletr. (PNCP 4), 5 pregão eletr. (6), 6 dispensa (8). */
  modalities?: number[];
  since?: Date;
  until?: Date;
  now?: () => Date;
  fetchJson?: (url: string) => Promise<unknown>;
};

let ultimaRequisicao = 0;
async function getJson(url: string): Promise<unknown> {
  const espera = ultimaRequisicao + MIN_INTERVAL_MS - Date.now();
  if (espera > 0) await new Promise((r) => setTimeout(r, espera));
  ultimaRequisicao = Date.now();
  const res = await fetch(url, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(60_000) });
  // 429 nunca é retentado (política Nett): a execução para e retoma do cursor na próxima.
  if (!res.ok) throw new AppError(res.status === 404 ? 'NOT_FOUND' : 'INTERNAL', `Compras.gov.br HTTP ${res.status}`, { status: 503 });
  return res.json();
}

export class ComprasGovConnector implements SyncableConnector {
  readonly key = COMPRASGOV_SOURCE_KEY;
  private readonly modalities: number[];
  private readonly now: () => Date;
  private readonly fetchJson: (url: string) => Promise<unknown>;

  constructor(private readonly options: ComprasGovOptions = {}) {
    this.modalities = options.modalities?.length ? options.modalities : [3, 5, 6];
    this.now = options.now ?? (() => new Date());
    this.fetchJson = options.fetchJson ?? getJson;
  }

  get definition() {
    return {
      name: 'Compras.gov.br — dados abertos (Lei 14.133)',
      kind: 'api' as const,
      baseUrl: 'https://dadosabertos.compras.gov.br',
      rateLimit: { requestsPerMinute: 50, maxConcurrency: 1 },
      config: { modalities: this.modalities, pageSize: PAGE_SIZE },
    };
  }

  cursorFrom(since: Date | null): ComprasGovCursor {
    const hoje = diaBrasilia(this.now());
    return {
      v: 1,
      day: since ? diaBrasilia(since) : this.options.since ? diaBrasilia(this.options.since) : hoje,
      until: this.options.until ? diaBrasilia(this.options.until) : hoje,
      modalities: this.modalities,
      modalityIndex: 0,
      page: 1,
    };
  }

  resumeCursor(saved: unknown): ComprasGovCursor | null {
    const p = comprasGovCursor.safeParse(saved);
    if (!p.success) return null;
    const hoje = diaBrasilia(this.now());
    if (JSON.stringify(p.data.modalities) !== JSON.stringify(this.modalities)) return { ...p.data, modalities: this.modalities, modalityIndex: 0, page: 1, until: hoje };
    return { ...p.data, until: p.data.until < hoje ? hoje : p.data.until };
  }

  advance(c: ComprasGovCursor, totalPages: number): ComprasGovCursor | null {
    if (c.page < totalPages) return { ...c, page: c.page + 1 };
    if (c.modalityIndex + 1 < c.modalities.length) return { ...c, modalityIndex: c.modalityIndex + 1, page: 1 };
    if (c.day < c.until) return { ...c, day: proximoDia(c.day), modalityIndex: 0, page: 1 };
    return null;
  }

  async fetchPage(cursor: unknown | null): Promise<FetchPageResult & { nextCursor: ComprasGovCursor | null }> {
    const c = cursor === null ? this.cursorFrom(null) : comprasGovCursor.parse(cursor);
    const params = new URLSearchParams({
      pagina: String(c.page),
      tamanhoPagina: String(PAGE_SIZE),
      dataPublicacaoPncpInicial: c.day,
      dataPublicacaoPncpFinal: c.day,
      codigoModalidade: String(c.modalities[c.modalityIndex]!),
    });
    const corpo = (await this.fetchJson(`${BASE}?${params}`)) as { resultado?: unknown[]; totalPaginas?: number };
    const records = (corpo.resultado ?? [])
      .map((r) => registro.safeParse(r))
      .filter((r) => r.success && r.data.numeroControlePNCP && !r.data.contratacaoExcluida)
      .map((r) => ({ externalId: r.data!.numeroControlePNCP!, payload: { contratacao: r.data } }));
    return { records, nextCursor: this.advance(c, corpo.totalPaginas ?? 0) };
  }

  listingOf(payload: unknown): unknown {
    return (payload as { contratacao?: unknown } | null)?.contratacao ?? null;
  }

  normalize(payload: unknown): NormalizeResult {
    const p = registro.safeParse((payload as { contratacao?: unknown } | null)?.contratacao);
    if (!p.success) return { skip: 'payload do Compras.gov.br inválido' };
    if (!p.data.numeroControlePNCP) return { skip: 'sem numeroControlePNCP (ADR-020: sem fusão aproximada)' };
    return normalizePncp({ compra: comoCompraPncp(p.data) });
  }
}
