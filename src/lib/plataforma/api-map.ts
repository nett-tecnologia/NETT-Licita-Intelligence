/**
 * Conversão entre os DTOs de /api/v1 e os tipos das telas (que vieram do LicitaFlow).
 * Mantém as telas estáveis enquanto o estado passa do localStorage para o banco (T-404/T-406).
 */
import type { MatchScore, OpportunityTracking, SearchProfile } from '@/contracts';
import type { OpportunityView, RadarItem, TrackingView } from '@/contracts/api';
import type { Oportunidade } from '@/lib/pncp/types';
import type { Aderencia, FatorAderencia } from './aderencia';
import type { CardPipeline, CategoriaDocumento, Documento, EtapaId, Perfil } from './workspace';

export const ETAPA_DE: Record<OpportunityTracking['stage'], EtapaId> = {
  triage: 'triagem', analysis: 'analise', documentation: 'documentacao', proposal: 'proposta', dispute: 'disputa', result: 'resultado',
};
export const STAGE_DE = Object.fromEntries(Object.entries(ETAPA_DE).map(([k, v]) => [v, k])) as Record<EtapaId, OpportunityTracking['stage']>;

const PNCP = /^pncp:(\d{14})-(\d{4})-(\d+)$/;
const SITUACAO: Record<OpportunityView['effectiveStatus'], string> = {
  published: 'Divulgada', receiving_proposals: 'Recebendo propostas', closed: 'Encerrada', awarded: 'Homologada',
  cancelled: 'Cancelada', suspended: 'Suspensa', unknown: 'Não informada',
};

/** Id estável usado pelas telas: `${cnpj}-${ano}-${seq}` para o PNCP; a chave canônica nas demais fontes. */
export const idDaChave = (canonicalKey: string) => {
  const m = PNCP.exec(canonicalKey);
  return m ? `${m[1]}-${m[2]}-${m[3]}` : canonicalKey;
};
/** Inverso de `idDaChave`. */
export const chaveDoId = (id: string) => (/^\d{14}-\d{4}-\d+$/.test(id) ? `pncp:${id}` : id);

export function oportunidadeDe(o: OpportunityView): Oportunidade & { uuid: string } {
  const m = PNCP.exec(o.canonicalKey);
  return {
    id: idDaChave(o.canonicalKey),
    uuid: o.id,
    cnpj: m?.[1] ?? o.agencyCnpj ?? '',
    ano: m?.[2] ?? '',
    sequencial: m?.[3] ?? '',
    numeroControle: o.canonicalKey,
    titulo: o.title,
    objeto: o.objectDescription,
    orgao: o.agencyName,
    unidade: o.agencyUnit ?? '',
    municipio: o.municipality ?? '',
    uf: o.uf ?? '',
    esfera: o.sphere ?? '',
    modalidadeId: o.modalityCode ?? 0,
    modalidade: o.modalityName ?? '',
    situacao: SITUACAO[o.effectiveStatus],
    publicadaEm: o.publishedAt,
    aberturaPropostas: o.proposalsOpenAt,
    encerramentoPropostas: o.proposalsCloseAt,
    valorEstimado: o.estimatedValue === null || o.confidentialBudget ? null : Number(o.estimatedValue),
    temResultado: o.effectiveStatus === 'awarded',
    cancelado: o.effectiveStatus === 'cancelled',
    linkPncp: o.url,
  };
}

const FATOR: Record<MatchScore['factors'][number]['key'], FatorAderencia['id']> = {
  object: 'objeto', region: 'regiao', value: 'valor', deadline: 'prazo', modality: 'modalidade', capability: 'capacidade', certificates: 'certidoes',
};
const TRAVA: Record<string, string> = {
  excluded_term: 'Contém termo excluído do perfil',
  cancelled: 'Licitação cancelada',
  no_term_match: 'Nenhum termo do perfil no objeto',
  closed: 'Prazo de propostas encerrado',
};

export function aderenciaDe(m: RadarItem['match']): Aderencia {
  const objeto = m.factors.find((f) => f.key === 'object');
  return {
    nota: m.score,
    faixa: m.score >= 70 ? 'alta' : m.score >= 45 ? 'media' : 'baixa',
    fatores: m.factors.map((f) => ({ id: FATOR[f.key], label: f.label, pontos: f.points, max: f.max, detalhe: f.detail })),
    termosEncontrados: objeto && objeto.points > 0 ? [objeto.detail] : [],
    bloqueio: m.caps.length ? m.caps.map((c) => TRAVA[c] ?? c).join(' · ') : null,
  };
}

export function cardDe(t: TrackingView): CardPipeline & { trackingId: string } {
  return {
    id: idDaChave(t.opportunity.canonicalKey),
    trackingId: t.id,
    oportunidade: oportunidadeDe(t.opportunity),
    etapa: ETAPA_DE[t.stage],
    criadoEm: t.createdAt,
    atualizadoEm: t.updatedAt,
    notas: t.notes,
    valorProposta: t.proposalValue === null ? null : Number(t.proposalValue),
    resultado: t.outcome === 'won' ? 'ganha' : t.outcome === 'lost' ? 'perdida' : null,
    analiseId: null,
  };
}

export function perfilDe(p: SearchProfile, empresa: { legalName: string }): Perfil {
  return {
    empresa: empresa.legalName,
    cnpj: '',
    porte: 'ME',
    termos: p.includeTerms,
    termosExcluir: p.excludeTerms,
    ufs: p.ufs,
    modalidades: p.modalityCodes,
    valorMin: p.minValue === null ? null : Number(p.minValue),
    valorMax: p.maxValue === null ? null : Number(p.maxValue),
  };
}

export type CertificadoApi = {
  id: string; title: string; category: CategoriaDocumento; issuer: string; issuedAt: string | null; validUntil: string | null;
  defaultValidityDays: number | null; issueUrl: string | null;
};
export const documentoDe = (c: CertificadoApi): Documento => ({
  id: c.id, nome: c.title, categoria: c.category, emissor: c.issuer, emissao: c.issuedAt, validade: c.validUntil,
  validadePadraoDias: c.defaultValidityDays, linkEmissao: c.issueUrl, observacao: '',
});
