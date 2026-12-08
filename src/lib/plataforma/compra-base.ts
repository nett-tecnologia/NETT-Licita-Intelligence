/**
 * Carrega a página da oportunidade a partir da base (T-404): /api/v1/opportunities + itens + documentos e,
 * quando há, a nota de aderência calculada no servidor (/radar da empresa). Sem consulta ao PNCP pelo app.
 */
import type { OpportunityItem } from '@/contracts';
import type { OpportunityView, PublicDocumentView, RadarItem } from '@/contracts/api';
import type { CompraCompleta } from '@/lib/pncp/compra';
import type { ItemCompra } from '@/lib/pncp/types';
import type { Aderencia } from './aderencia';
import { aderenciaDe, oportunidadeDe } from './api-map';

const BENEFICIO: Record<OpportunityItem['meEppBenefit'], string | null> = { none: null, partial: 'Cota reservada ME/EPP', total: 'Participação exclusiva ME/EPP', unknown: null };
const num = (v: string | null) => (v === null ? null : Number(v));

export class NaoEncontrada extends Error {}

async function json<T>(url: string, signal: AbortSignal): Promise<T> {
  const r = await fetch(url, { signal, cache: 'no-store' });
  const corpo = await r.json().catch(() => null);
  if (!r.ok) throw new Error(corpo?.error?.message ?? 'Não foi possível carregar a contratação.');
  return corpo as T;
}

export async function carregarDaBase(canonicalKey: string, companyId: string | null, signal: AbortSignal): Promise<{ dados: CompraCompleta; aderencia: Aderencia | null }> {
  const k = encodeURIComponent(canonicalKey);
  const [lista, radar] = await Promise.all([
    json<{ items: OpportunityView[] }>(`/api/v1/opportunities?canonicalKey=${k}&limit=1`, signal),
    companyId ? json<{ items: RadarItem[] }>(`/api/v1/companies/${companyId}/radar?canonicalKey=${k}&includeDiscarded=true&limit=1`, signal).catch(() => ({ items: [] })) : Promise.resolve({ items: [] as RadarItem[] }),
  ]);
  const o = lista.items[0];
  if (!o) throw new NaoEncontrada('Contratação ainda não coletada.');
  const [itens, docs] = await Promise.all([
    json<{ items: OpportunityItem[] }>(`/api/v1/opportunities/${o.id}/items?limit=200`, signal).catch(() => null),
    json<{ items: PublicDocumentView[] }>(`/api/v1/opportunities/${o.id}/documents`, signal).catch(() => null),
  ]);
  const op = oportunidadeDe(o);
  return {
    aderencia: radar.items[0] ? aderenciaDe(radar.items[0].match) : null,
    dados: {
      oportunidade: op,
      detalhe: {
        valorEstimado: op.valorEstimado,
        valorHomologado: num(o.awardedValue),
        processo: o.processNumber,
        numeroCompra: null,
        amparoLegal: o.legalBasis,
        modoDisputa: o.disputeMode,
        srp: o.priceRegistration,
        informacaoComplementar: null,
        linkSistemaOrigem: null,
        aberturaPropostas: o.proposalsOpenAt,
        encerramentoPropostas: o.proposalsCloseAt,
        situacao: op.situacao,
        orcamentoSigiloso: o.confidentialBudget,
      },
      itens: itens
        ? itens.items.map(
            (i): ItemCompra => ({
              numero: i.number,
              descricao: i.description,
              tipo: i.kind === 'service' ? 'Serviço' : 'Material',
              quantidade: Number(i.quantity),
              unidade: i.unit,
              valorUnitarioEstimado: num(i.estimatedUnitValue),
              valorTotalEstimado: num(i.estimatedTotalValue),
              criterioJulgamento: i.judgingCriterion,
              beneficio: BENEFICIO[i.meEppBenefit],
              situacao: null,
              temResultado: i.awardedUnitValue !== null,
            }),
          )
        : null,
      arquivos: docs
        ? docs.items
            .filter((d) => d.sourceUrl)
            .map((d, n) => ({ sequencial: n + 1, titulo: d.title, tipo: d.kind, url: d.sourceUrl!, publicadoEm: d.fetchedAt, ativo: true }))
        : null,
      avisos: [],
    },
  };
}
