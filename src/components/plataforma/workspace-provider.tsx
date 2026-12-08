'use client';

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import type { SearchProfile } from '@/contracts';
import type { TrackingView } from '@/contracts/api';
import { useAcesso, useSessao } from '@/components/sessao/sessao-provider';
import { cardDe, chaveDoId, documentoDe, perfilDe, STAGE_DE, type CertificadoApi } from '@/lib/plataforma/api-map';
import type { Oportunidade } from '@/lib/pncp/types';
import type { CardPipeline, Documento, EtapaId, Perfil, Workspace } from '@/lib/plataforma/workspace';

type Acoes = {
  salvarPerfil: (perfil: Perfil) => Promise<void>;
  adicionarAoPipeline: (op: Oportunidade, etapa?: EtapaId) => Promise<void>;
  removerDoPipeline: (id: string) => Promise<void>;
  moverCard: (id: string, etapa: EtapaId) => Promise<void>;
  atualizarCard: (id: string, patch: Partial<Pick<CardPipeline, 'notas' | 'valorProposta' | 'resultado'>>) => Promise<void>;
  descartar: (id: string) => Promise<void>;
  recarregar: () => void;
};

type Contexto = {
  ws: Workspace;
  pronto: boolean;
  /** Mensagem do último erro de gravação (para exibir na tela), ou null. */
  erro: string | null;
  /** Perfil de busca ativo usado no radar, ou null se a empresa não tem perfil. */
  perfilId: string | null;
  companyId: string | null;
} & Acoes;

const WorkspaceContext = createContext<Contexto | null>(null);

const VAZIO: Workspace = {
  versao: 1,
  perfil: { empresa: '', cnpj: '', porte: 'ME', termos: [], termosExcluir: [], ufs: [], modalidades: [], valorMin: null, valorMax: null },
  pipeline: [],
  documentos: [],
  descartadas: [],
  criadoEm: new Date(0).toISOString(),
  inicio: 'zero',
};

async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const r = await fetch(url, { cache: 'no-store', ...init, headers: { ...(init?.body ? { 'content-type': 'application/json' } : {}), ...init?.headers } });
  if (r.status === 204) return undefined as T;
  const corpo = await r.json().catch(() => null);
  if (!r.ok) throw new Error(corpo?.error?.message ?? `Falha (${r.status}).`);
  return corpo as T;
}

const decimal = (n: number | null) => (n === null ? null : n.toFixed(2));

/**
 * Estado da plataforma vindo do banco (T-404/T-406): perfil de busca, pipeline e cofre da empresa atual.
 * Substitui o workspace do localStorage do LicitaFlow, mantendo a mesma forma para as telas.
 */
export function WorkspaceProvider({ children }: { children: React.ReactNode }) {
  const { empresaAtual } = useSessao();
  // Cliente da consultoria não acessa perfis de busca (parâmetros internos do Radar).
  const { usaRadar } = useAcesso();
  const companyId = empresaAtual?.id ?? null;
  const [ws, setWs] = useState<Workspace>(VAZIO);
  const [pronto, setPronto] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [perfilId, setPerfilId] = useState<string | null>(null);
  const [versao, setVersao] = useState(0);
  const trackingIds = useRef(new Map<string, string>());
  const base = companyId ? `/api/v1/companies/${companyId}` : null;

  useEffect(() => {
    if (!base || !empresaAtual) {
      setWs(VAZIO);
      setPronto(true);
      return;
    }
    let vivo = true;
    (async () => {
      try {
        const [perfis, trackings, certs] = await Promise.all([
          usaRadar ? api<{ items: SearchProfile[] }>(`${base}/search-profiles?active=true&limit=50`) : Promise.resolve({ items: [] as SearchProfile[] }),
          api<{ items: TrackingView[] }>(`${base}/trackings`),
          api<{ data: CertificadoApi[] }>(`${base}/certificates`),
        ]);
        if (!vivo) return;
        const perfil = perfis.items[0] ?? null;
        const cards = trackings.items.map(cardDe);
        trackingIds.current = new Map(cards.map((c) => [c.id, c.trackingId]));
        setPerfilId(perfil?.id ?? null);
        setWs({
          ...VAZIO,
          perfil: perfil ? perfilDe(perfil, empresaAtual) : { ...VAZIO.perfil, empresa: empresaAtual.legalName },
          pipeline: cards,
          documentos: certs.data.map(documentoDe) as Documento[],
        });
        setErro(null);
      } catch (e) {
        if (vivo) setErro(e instanceof Error ? e.message : 'Falha ao carregar os dados.');
      } finally {
        if (vivo) setPronto(true);
      }
    })();
    return () => {
      vivo = false;
    };
  }, [base, empresaAtual, versao, usaRadar]);

  const recarregar = useCallback(() => setVersao((v) => v + 1), []);

  /** Executa a gravação; em erro guarda a mensagem e recarrega o estado do servidor. */
  const gravar = useCallback(
    async (fn: () => Promise<void>) => {
      if (!base) return;
      try {
        await fn();
        setErro(null);
      } catch (e) {
        setErro(e instanceof Error ? e.message : 'Não foi possível salvar.');
      }
      recarregar();
    },
    [base, recarregar],
  );

  const acoes = useMemo<Acoes>(() => {
    const trackingDe = (id: string) => {
      const t = trackingIds.current.get(id);
      if (!t) throw new Error('Card não encontrado. Recarregue a página.');
      return t;
    };
    const patch = (id: string, body: unknown) => api(`${base}/trackings/${trackingDe(id)}`, { method: 'PATCH', body: JSON.stringify(body) });
    return {
      salvarPerfil: (perfil) =>
        gravar(async () => {
          const body = {
            includeTerms: perfil.termos,
            excludeTerms: perfil.termosExcluir,
            ufs: perfil.ufs,
            modalityCodes: perfil.modalidades,
            minValue: decimal(perfil.valorMin),
            maxValue: decimal(perfil.valorMax),
          };
          if (perfilId) await api(`${base}/search-profiles/${perfilId}`, { method: 'PATCH', body: JSON.stringify(body) });
          else await api(`${base}/search-profiles`, { method: 'POST', body: JSON.stringify({ name: 'Perfil principal', minScore: 50, alertChannel: 'in_app', ...body }) });
        }),
      adicionarAoPipeline: (op, etapa = 'triagem') =>
        gravar(async () => {
          const stage = STAGE_DE[etapa];
          const t = await api<TrackingView>(`${base}/trackings`, {
            method: 'POST',
            // Rastreabilidade: inclusão a partir do Radar registra o perfil de busca usado (o servidor grava nota e parâmetros).
            body: JSON.stringify({
              canonicalKey: chaveDoId(op.id),
              stage: ['triage', 'analysis', 'documentation'].includes(stage) ? stage : 'triage',
              ...(perfilId ? { origin: 'radar', searchProfileId: perfilId } : { origin: 'manual' }),
            }),
          });
          trackingIds.current.set(op.id, t.id);
        }),
      removerDoPipeline: (id) => gravar(async () => void (await api(`${base}/trackings/${trackingDe(id)}`, { method: 'DELETE' }))),
      moverCard: (id, etapa) =>
        gravar(async () => {
          const stage = STAGE_DE[etapa];
          const tardia = stage === 'proposal' || stage === 'dispute' || stage === 'result';
          if (tardia && !window.confirm('Avançar registra a decisão de disputar esta licitação em seu nome. Continuar?')) return;
          await patch(id, { stage, ...(tardia ? { decideToBid: true } : {}) });
        }),
      atualizarCard: (id, p) =>
        gravar(async () => {
          await patch(id, {
            ...(p.notas !== undefined ? { notes: p.notas } : {}),
            ...(p.valorProposta !== undefined ? { proposalValue: decimal(p.valorProposta) } : {}),
            ...(p.resultado !== undefined ? { outcome: p.resultado === 'ganha' ? 'won' : p.resultado === 'perdida' ? 'lost' : null } : {}),
          });
        }),
      descartar: (id) =>
        gravar(async () => void (await api(`${base}/trackings`, { method: 'POST', body: JSON.stringify({ canonicalKey: chaveDoId(id), discarded: true }) }))),
      recarregar,
    };
  }, [base, gravar, perfilId, recarregar]);

  const valor = useMemo<Contexto>(() => ({ ws, pronto, erro, perfilId, companyId, ...acoes }), [ws, pronto, erro, perfilId, companyId, acoes]);
  return <WorkspaceContext.Provider value={valor}>{children}</WorkspaceContext.Provider>;
}

export function useWorkspace(): Contexto {
  const contexto = useContext(WorkspaceContext);
  if (!contexto) throw new Error('useWorkspace precisa estar dentro de <WorkspaceProvider>.');
  return contexto;
}
