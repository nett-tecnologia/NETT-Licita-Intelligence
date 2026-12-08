'use client';

import { usePathname } from 'next/navigation';
import { selecionarEmpresa } from '@/app/(plataforma)/acoes-sessao';
import { ordenarEmpresas } from './empresa-atual';
import { useAcesso, useSessao } from './sessao-provider';

/**
 * Seleção explícita do cliente em contexto (Radar, perfis de busca): o analista trabalha sempre para UMA
 * empresa, e os parâmetros e resultados são os dela. Só aparece para a consultoria.
 */
export function SeletorCliente({ rotulo = 'Cliente' }: { rotulo?: string }) {
  const { empresas, empresaAtual } = useSessao();
  const { interno } = useAcesso();
  const pathname = usePathname();
  if (!interno || empresas.length === 0) return null;
  return (
    <form action={selecionarEmpresa} className="flex items-center gap-2 rounded-xl border border-nett-gold/30 bg-nett-gold/5 px-3 py-2">
      <input type="hidden" name="voltarPara" value={pathname} />
      <label htmlFor="seletor-cliente" className="text-xs font-semibold uppercase tracking-[0.12em] text-nett-gold">
        {rotulo}
      </label>
      <select
        id="seletor-cliente"
        name="companyId"
        defaultValue={empresaAtual?.id}
        key={empresaAtual?.id}
        onChange={(e) => e.currentTarget.form?.requestSubmit()}
        className="h-9 min-w-0 max-w-72 rounded-lg border border-nett-text-muted/20 bg-nett-black px-2 text-sm font-medium text-nett-text focus:border-nett-gold focus:outline-none"
      >
        {ordenarEmpresas(empresas).map((e) => (
          <option key={e.id} value={e.id}>
            {e.legalName}
          </option>
        ))}
      </select>
      <noscript>
        <button type="submit" className="text-xs">Trocar</button>
      </noscript>
    </form>
  );
}
