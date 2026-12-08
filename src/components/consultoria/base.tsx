'use client';

/** Blocos compartilhados das telas da consultoria e dos indicadores do cliente. */
import { useCallback, useEffect, useState } from 'react';
import { brl } from '@/lib/plataforma/formato';
import { ErroCarregamento, LinhasEsqueleto } from '@/components/plataforma/ui';

export class ApiErro extends Error {
  constructor(public status: number, message: string, public detalhes?: Array<{ path: string; message: string }>) {
    super(message);
  }
}

export async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const r = await fetch(url, { cache: 'no-store', ...init, headers: { ...(init?.body ? { 'content-type': 'application/json' } : {}), ...init?.headers } });
  if (r.status === 204) return undefined as T;
  const corpo = await r.json().catch(() => null);
  if (!r.ok) {
    const msg = r.status === 403 ? 'Você não tem permissão para esta ação.' : corpo?.error?.message ?? 'Falha de comunicação com o servidor.';
    throw new ApiErro(r.status, msg, corpo?.error?.details);
  }
  return corpo as T;
}

export const enviar = <T,>(url: string, method: 'POST' | 'PATCH' | 'DELETE', body?: unknown) =>
  api<T>(url, { method, body: body === undefined ? undefined : JSON.stringify(body) });

/** Carrega um recurso; `url` null = não carregar. */
export function useApi<T>(url: string | null) {
  const [dados, setDados] = useState<T | null>(null);
  const [erro, setErro] = useState<ApiErro | null>(null);
  const [carregando, setCarregando] = useState(Boolean(url));
  const [versao, setVersao] = useState(0);
  useEffect(() => {
    if (!url) return;
    let vivo = true;
    setCarregando(true);
    api<T>(url)
      .then((d) => vivo && (setDados(d), setErro(null)))
      .catch((e) => vivo && setErro(e instanceof ApiErro ? e : new ApiErro(0, 'Falha de comunicação com o servidor.')))
      .finally(() => vivo && setCarregando(false));
    return () => {
      vivo = false;
    };
  }, [url, versao]);
  const recarregar = useCallback(() => setVersao((v) => v + 1), []);
  return { dados, erro, carregando, recarregar };
}

/** Estados padrão: carregando, erro (inclui sem permissão) e conteúdo. */
export function Estado<T>({ r, children, linhas = 4 }: { r: { dados: T | null; erro: ApiErro | null; carregando: boolean; recarregar: () => void }; children: (d: T) => React.ReactNode; linhas?: number }) {
  if (r.erro) {
    return r.erro.status === 403 ? (
      <ErroCarregamento mensagem="Sem permissão para ver estas informações." dica="Peça acesso a um administrador da consultoria." />
    ) : (
      <ErroCarregamento mensagem={r.erro.message} onTentar={r.recarregar} />
    );
  }
  if (!r.dados) return <LinhasEsqueleto linhas={linhas} />;
  return <>{children(r.dados)}</>;
}

export const dinheiro = (v: string | null | undefined, centavos = true) => (v === null || v === undefined ? '—' : brl(Number(v), { centavos }));
export const percentual = (v: number | null | undefined) => (v === null || v === undefined ? '—' : `${v.toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%`);
export const dataBr = (d: string | null | undefined) => (d ? new Date(d.length === 10 ? `${d}T12:00:00Z` : d).toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' }) : '—');
export const mesBr = (m: string) => {
  const [y, mm] = m.split('-');
  return `${['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'][Number(mm) - 1]}/${y!.slice(2)}`;
};

const SITUACAO: Record<string, { rotulo: string; classe: string }> = {
  upcoming: { rotulo: 'A vencer', classe: 'bg-nett-raised text-nett-text-muted' },
  pending: { rotulo: 'Pendente', classe: 'bg-nett-gold/10 text-nett-gold-light ring-1 ring-nett-gold/30' },
  overdue: { rotulo: 'Atrasado', classe: 'bg-nett-text text-nett-black' },
  paid: { rotulo: 'Pago', classe: 'bg-nett-gold/15 text-nett-gold-light' },
  cancelled: { rotulo: 'Cancelado', classe: 'bg-nett-raised text-nett-text-muted line-through' },
  estimated: { rotulo: 'Aguardando valor', classe: 'bg-nett-raised text-nett-text-muted' },
  receivable: { rotulo: 'A receber', classe: 'bg-nett-gold/10 text-nett-gold-light ring-1 ring-nett-gold/30' },
  received: { rotulo: 'Recebida', classe: 'bg-nett-gold/15 text-nett-gold-light' },
  reversed: { rotulo: 'Revertida', classe: 'bg-nett-raised text-nett-text-muted line-through' },
  not_applicable: { rotulo: 'Sem condição', classe: 'bg-nett-raised text-nett-text-muted' },
  active: { rotulo: 'Ativo', classe: 'bg-nett-gold/15 text-nett-gold-light' },
  suspended: { rotulo: 'Inativo', classe: 'bg-nett-raised text-nett-text-muted' },
  archived: { rotulo: 'Arquivado', classe: 'bg-nett-raised text-nett-text-muted' },
  consulting: { rotulo: 'Consultoria', classe: 'bg-nett-raised text-nett-text' },
  self_service: { rotulo: 'Plataforma direta', classe: 'bg-nett-raised text-nett-text' },
};

/** Situação sempre com texto (cor não é o único sinal — ADR-009). */
export function Selo({ s }: { s: string }) {
  const v = SITUACAO[s] ?? { rotulo: s, classe: 'bg-nett-raised text-nett-text-muted' };
  return <span className={`inline-flex whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-semibold ${v.classe}`}>{v.rotulo}</span>;
}

export function Tabela({ cabecalho, children, vazio, temLinhas }: { cabecalho: React.ReactNode[]; children: React.ReactNode; vazio: string; temLinhas: boolean }) {
  if (!temLinhas) return <p className="px-5 py-8 text-center text-sm text-nett-text-muted">{vazio}</p>;
  return (
    <div className="scrollbar-slim overflow-x-auto">
      <table className="w-full min-w-[640px] text-left text-sm">
        <thead>
          <tr className="border-b border-nett-text-muted/10 text-[11px] uppercase tracking-[0.08em] text-nett-text-muted">
            {cabecalho.map((c, i) => (
              <th key={i} scope="col" className="px-4 py-2.5 font-semibold first:pl-5 last:pr-5">
                {c}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-nett-text-muted/10">{children}</tbody>
      </table>
    </div>
  );
}
export const td = 'px-4 py-3 align-middle first:pl-5 last:pr-5';

/** Barras empilhadas/agrupadas em SVG, com rótulos diretos (sem depender de cor). */
export function Barras({
  dados,
  series,
  formatar = (v: number) => v.toLocaleString('pt-BR'),
  altura = 180,
}: {
  dados: Array<{ rotulo: string; valores: number[] }>;
  series: Array<{ nome: string; classe: string }>;
  formatar?: (v: number) => string;
  altura?: number;
}) {
  if (!dados.length) return <p className="py-8 text-center text-sm text-nett-text-muted">Sem dados no período.</p>;
  const max = Math.max(1, ...dados.map((d) => d.valores.reduce((a, b) => a + b, 0)));
  return (
    <figure>
      <div className="flex items-end gap-1.5" style={{ height: altura }} role="img" aria-label={`Gráfico: ${series.map((s) => s.nome).join(', ')}`}>
        {dados.map((d) => {
          const total = d.valores.reduce((a, b) => a + b, 0);
          return (
            <div key={d.rotulo} className="group flex h-full min-w-0 flex-1 flex-col items-center justify-end" title={`${d.rotulo}: ${series.map((s, i) => `${s.nome} ${formatar(d.valores[i] ?? 0)}`).join(' · ')}`}>
              <span className="mb-1 hidden text-[10px] text-nett-text-muted group-hover:block">{formatar(total)}</span>
              <div className="flex w-full max-w-10 flex-col-reverse overflow-hidden rounded-md">
                {d.valores.map((v, i) => (
                  <div key={i} className={series[i]!.classe} style={{ height: `${(v / max) * (altura - 28)}px` }} />
                ))}
              </div>
              <span className="mt-1 w-full truncate text-center text-[10px] text-nett-text-muted">{d.rotulo}</span>
            </div>
          );
        })}
      </div>
      <figcaption className="mt-3 flex flex-wrap gap-4 text-xs text-nett-text-muted">
        {series.map((s) => (
          <span key={s.nome} className="inline-flex items-center gap-1.5">
            <span className={`inline-block size-2.5 rounded-sm ${s.classe}`} /> {s.nome}
          </span>
        ))}
      </figcaption>
    </figure>
  );
}

export const SERIE = {
  forte: 'bg-nett-gold',
  media: 'bg-nett-gold-dark',
  fraca: 'bg-nett-text-muted/40',
  escura: 'bg-nett-text',
};

export function Periodo({ de, ate, onChange, children }: { de: string; ate: string; onChange: (de: string, ate: string) => void; children?: React.ReactNode }) {
  const campo = 'h-9 rounded-lg border border-nett-text-muted/20 bg-nett-black px-2 text-sm text-nett-text focus:border-nett-gold focus:outline-none';
  return (
    <div className="flex flex-wrap items-end gap-2">
      <label className="text-xs text-nett-text-muted">
        De
        <input type="date" value={de} onChange={(e) => onChange(e.target.value, ate)} className={`mt-1 block ${campo}`} />
      </label>
      <label className="text-xs text-nett-text-muted">
        Até
        <input type="date" value={ate} onChange={(e) => onChange(de, e.target.value)} className={`mt-1 block ${campo}`} />
      </label>
      {children}
    </div>
  );
}

export function periodoPadrao(): { de: string; ate: string } {
  const hoje = new Date();
  const ate = hoje.toISOString().slice(0, 10);
  const inicio = new Date(Date.UTC(hoje.getUTCFullYear(), hoje.getUTCMonth() - 11, 1));
  return { de: inicio.toISOString().slice(0, 10), ate };
}

export const campoClasse = 'mt-1 block h-10 w-full rounded-lg border border-nett-text-muted/20 bg-nett-black px-3 text-sm text-nett-text focus:border-nett-gold focus:outline-none disabled:opacity-60';
export const rotuloClasse = 'block text-xs font-medium text-nett-text-muted';

/** Baixa linhas como CSV (separador ;, compatível com Excel em pt-BR). */
export function baixarCsv(nome: string, linhas: Array<Record<string, unknown>>) {
  if (!linhas.length) return;
  const cols = Object.keys(linhas[0]!);
  const esc = (v: unknown) => {
    const t = v === null || v === undefined ? '' : String(v);
    return /[;"\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
  };
  const csv = [cols.join(';'), ...linhas.map((l) => cols.map((c) => esc(l[c])).join(';'))].join('\n');
  const url = URL.createObjectURL(new Blob([`﻿${csv}`], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = nome;
  a.click();
  URL.revokeObjectURL(url);
}

/** Campo de barra de filtros (largura definida por quem usa). */
export const campoFiltro = 'h-10 rounded-lg border border-nett-text-muted/20 bg-nett-black px-3 text-sm text-nett-text focus:border-nett-gold focus:outline-none';
