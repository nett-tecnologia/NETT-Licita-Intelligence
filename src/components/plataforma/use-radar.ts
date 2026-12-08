'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import type { RadarItem } from '@/contracts/api';
import { aderenciaDe, oportunidadeDe } from '@/lib/plataforma/api-map';
import type { Aderencia } from '@/lib/plataforma/aderencia';
import type { OportunidadeRadar } from '@/lib/pncp/radar';
import { useWorkspace } from './workspace-provider';
import { useAcesso } from '@/components/sessao/sessao-provider';

export type ItemRadar = OportunidadeRadar & {
  aderencia: Aderencia;
  valorStatus: 'ok' | 'carregando' | 'indisponivel';
  /** Etapa no pipeline, se já acompanhada. */
  etapaPipeline: RadarItem['trackingStage'];
};

type RespostaRadar = { fonte: 'base'; oportunidades: OportunidadeRadar[]; avisos: string[] };

type EstadoRadar =
  | { fase: 'carregando' }
  | { fase: 'pronto'; resposta: RespostaRadar; buscadoEm: number }
  | { fase: 'erro'; mensagem: string; dica?: string };

const MAX_PAGINAS = 4;

/**
 * Radar da empresa (T-404): lê /api/v1/companies/{cid}/radar — oportunidades já coletadas do PNCP e pontuadas
 * pelo perfil de busca no servidor (worker). Sem consulta ao PNCP a partir do navegador.
 */
export function useRadar() {
  const { pronto, companyId, perfilId } = useWorkspace();
  const [estado, setEstado] = useState<EstadoRadar>({ fase: 'carregando' });
  const [itensApi, setItensApi] = useState<RadarItem[]>([]);
  const [recarga, setRecarga] = useState(0);

  const { usaRadar } = useAcesso();

  useEffect(() => {
    if (!pronto) return;
    if (!usaRadar) {
      // Cliente da consultoria: o Radar é interno; nada a buscar.
      setItensApi([]);
      setEstado({ fase: 'pronto', resposta: { fonte: 'base', oportunidades: [], avisos: [] }, buscadoEm: Date.now() });
      return;
    }
    if (!companyId) {
      setEstado({ fase: 'erro', mensagem: 'Nenhuma empresa selecionada.', dica: 'Peça acesso a um administrador Nett.' });
      return;
    }
    if (!perfilId) {
      setEstado({ fase: 'erro', mensagem: 'A empresa ainda não tem perfil de busca.', dica: 'Cadastre em Perfil os produtos ou serviços que a empresa fornece.' });
      return;
    }
    const controle = new AbortController();
    setEstado({ fase: 'carregando' });
    (async () => {
      try {
        const todos: RadarItem[] = [];
        let cursor: string | null = null;
        for (let pagina = 0; pagina < MAX_PAGINAS; pagina++) {
          const params = new URLSearchParams({ limit: '100', status: 'published,receiving_proposals' });
          if (cursor) params.set('cursor', cursor);
          const res = await fetch(`/api/v1/companies/${companyId}/radar?${params}`, { signal: controle.signal, cache: 'no-store' });
          const corpo = await res.json();
          if (!res.ok) throw new Error(corpo?.error?.message ?? 'Não foi possível carregar o radar.');
          todos.push(...(corpo.items as RadarItem[]));
          cursor = corpo.nextCursor;
          if (!cursor) break;
        }
        setItensApi(todos);
        const avisos = todos.length === 0 ? ['Nenhuma oportunidade pontuada ainda. A coleta do PNCP e a pontuação rodam no servidor a cada hora.'] : [];
        setEstado({ fase: 'pronto', resposta: { fonte: 'base', oportunidades: [], avisos }, buscadoEm: Date.now() });
      } catch (erro) {
        if ((erro as Error).name === 'AbortError') return;
        setEstado({ fase: 'erro', mensagem: (erro as Error).message || 'Falha de comunicação com o servidor.', dica: 'Verifique a conexão e tente novamente.' });
      }
    })();
    return () => controle.abort();
  }, [pronto, companyId, perfilId, recarga, usaRadar]);

  const itens = useMemo<ItemRadar[]>(
    () =>
      estado.fase !== 'pronto'
        ? []
        : itensApi.map((i) => {
            const op = oportunidadeDe(i.opportunity);
            return {
              ...op,
              termos: [],
              aderencia: aderenciaDe(i.match),
              valorStatus: op.valorEstimado !== null ? 'ok' : 'indisponivel',
              etapaPipeline: i.trackingStage,
            };
          }),
    [estado, itensApi],
  );

  const recarregar = useCallback(() => setRecarga((v) => v + 1), []);

  return { estado, itens, recarregar, carregandoValores: false };
}
