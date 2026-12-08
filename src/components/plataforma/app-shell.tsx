'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useState } from 'react';
import {
  IconBuilding,
  IconCalendar,
  IconChart,
  IconClock,
  IconCurrency,
  IconGavel,
  IconList,
  IconLock,
  IconShield,
  IconTarget,
  IconTrending,
  IconTrophy,
  IconFolder,
  IconHome,
  IconKanban,
  IconMenu,
  IconRadar,
  IconUser,
  IconX,
} from '@/components/icons';
import { ETAPAS_ATIVAS, situacaoDocumento } from '@/lib/plataforma/workspace';
import { CartaoSessao } from '@/components/sessao/cartao-sessao';
import { useAcesso, useSessao, type Acesso } from '@/components/sessao/sessao-provider';
import { useWorkspace } from './workspace-provider';

type ItemNav = {
  href: string;
  label: string;
  icon: (props: { size?: number }) => React.ReactElement;
  badge?: 'pipeline' | 'documentos';
};

type Grupo = { titulo: string; itens: ItemNav[] };

/** Menus por contexto e perfil (a autorização real está no servidor). */
export function gruposPara(acesso: Acesso, empresa: string | null): Grupo[] {
  const grupos: Grupo[] = [];
  if (acesso.interno) {
    grupos.push({
      titulo: 'Consultoria',
      itens: [
        ...(acesso.carteira ? [{ href: '/consultoria', label: 'Dashboard geral', icon: IconTrending }] : []),
        { href: '/consultoria/clientes', label: 'Clientes', icon: IconBuilding },
        { href: '/consultoria/licitacoes', label: 'Licitações e resultados', icon: IconGavel },
        { href: '/radar', label: 'Radar de licitações', icon: IconRadar },
        ...(acesso.financeiro
          ? [
              { href: '/consultoria/mensalidades', label: 'Mensalidades', icon: IconCurrency },
              { href: '/consultoria/financeiro', label: 'Financeiro e comissões', icon: IconTrophy },
            ]
          : []),
        ...(acesso.gestaoUsuarios ? [{ href: '/consultoria/usuarios', label: 'Usuários e permissões', icon: IconShield }] : []),
        { href: '/consultoria/relatorios', label: 'Relatórios', icon: IconList },
      ],
    });
  }
  grupos.push({
    titulo: acesso.interno ? (empresa ? `Cliente · ${empresa}` : 'Cliente') : 'Minha empresa',
    itens: [
      { href: '/', label: 'Painel', icon: IconHome },
      ...(acesso.usaRadar && !acesso.interno ? [{ href: '/radar', label: 'Radar de editais', icon: IconRadar }] : []),
      { href: '/pipeline', label: 'Pipeline', icon: IconKanban, badge: 'pipeline' as const },
      { href: '/agenda', label: 'Agenda', icon: IconCalendar },
      { href: '/documentos', label: 'Documentos', icon: IconFolder, badge: 'documentos' as const },
      { href: '/indicadores', label: 'Indicadores', icon: IconChart },
      { href: '/historico', label: 'Histórico', icon: IconClock },
      ...(acesso.usaRadar ? [{ href: '/perfil', label: 'Perfil e filtros', icon: IconUser }] : []),
      { href: '/precos', label: 'Preços vencedores', icon: IconTarget },
      ...(acesso.adminCliente ? [{ href: '/usuarios', label: 'Usuários', icon: IconShield }] : []),
    ],
  });
  grupos.push({ titulo: 'Conta', itens: [{ href: '/conta', label: 'Configurações', icon: IconLock }] });
  return grupos;
}

function ativo(pathname: string, href: string): boolean {
  if (href === '/' || href === '/consultoria') return pathname === href;
  return pathname === href || pathname.startsWith(`${href}/`);
}

export function Marca({ compacta = false }: { compacta?: boolean }) {
  return (
    <Link href="/" className="flex items-center gap-2.5">
      <span className="relative flex size-9 items-center justify-center rounded-xl border border-nett-gold-dark bg-nett-black text-nett-gold">
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <path d="M6 18V6l12 12V6" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </span>
      {compacta ? null : (
        <span className="leading-tight">
          <span className="block text-[15px] font-semibold tracking-[0.08em] text-nett-gold">NETT</span>
          <span className="block text-[11px] uppercase tracking-[0.16em] text-nett-text-muted">Licita Intelligence</span>
        </span>
      )}
    </Link>
  );
}

function Navegacao({ onNavigate }: { onNavigate?: () => void }) {
  const pathname = usePathname();
  const { ws, pronto } = useWorkspace();
  const acesso = useAcesso();
  const { empresaAtual } = useSessao();
  const grupos = gruposPara(acesso, empresaAtual?.legalName ?? null);

  const contagem = {
    pipeline: ws.pipeline.filter((card) => ETAPAS_ATIVAS.includes(card.etapa)).length,
    documentos: ws.documentos.filter((doc) => situacaoDocumento(doc).situacao === 'vencido' || situacaoDocumento(doc).situacao === 'a-vencer').length,
  };

  return (
    <nav aria-label="Navegação principal" className="flex flex-col gap-6">
      {grupos.map((grupo) => (
        <div key={grupo.titulo}>
          <p className="truncate px-3 text-[11px] font-semibold uppercase tracking-[0.12em] text-nett-text-muted" title={grupo.titulo}>{grupo.titulo}</p>
          <ul className="mt-2 space-y-0.5">
            {grupo.itens.map((item) => {
              const selecionado = ativo(pathname, item.href);
              const badge = item.badge && pronto ? contagem[item.badge] : 0;
              const Icone = item.icon;
              return (
                <li key={item.href}>
                  <Link
                    href={item.href}
                    onClick={onNavigate}
                    aria-current={selecionado ? 'page' : undefined}
                    className={`group flex items-center gap-3 rounded-xl px-3 py-2 text-sm transition ${
                      selecionado ? 'bg-nett-text/10 font-medium text-nett-text' : 'text-nett-text-muted hover:bg-nett-text/5 hover:text-nett-text'
                    }`}
                  >
                    <span className={selecionado ? 'text-nett-gold-light' : 'text-nett-text-muted group-hover:text-nett-text'}>
                      <Icone size={18} />
                    </span>
                    <span className="flex-1">{item.label}</span>
                    {badge ? (
                      <span
                        className={`min-w-5 rounded-full px-1.5 py-0.5 text-center text-[11px] font-semibold ${
                          item.badge === 'documentos' ? 'bg-nett-text text-nett-black' : 'bg-nett-text/10 text-nett-text'
                        }`}
                      >
                        {badge}
                      </span>
                    ) : null}
                  </Link>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </nav>
  );
}

export function AppShell({ children }: { children: React.ReactNode }) {
  const [menuAberto, setMenuAberto] = useState(false);
  const pathname = usePathname();

  useEffect(() => setMenuAberto(false), [pathname]);

  useEffect(() => {
    if (!menuAberto) return;
    const onKey = (event: KeyboardEvent) => event.key === 'Escape' && setMenuAberto(false);
    document.addEventListener('keydown', onKey);
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = '';
    };
  }, [menuAberto]);

  return (
    <div className="min-h-dvh bg-nett-black">
      <a href="#conteudo" className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-[60] focus:rounded-xl focus:bg-nett-surface focus:px-4 focus:py-2 focus:shadow-lift">
        Pular para o conteúdo
      </a>

      {/* Barra lateral — desktop */}
      <aside className="fixed inset-y-0 left-0 z-40 hidden w-64 flex-col gap-4 border-r border-nett-text-muted/10 bg-nett-black px-4 py-5 lg:flex">
        <div className="scrollbar-slim min-h-0 flex-1 space-y-8 overflow-y-auto pr-1">
          <div className="px-1">
            <Marca />
          </div>
          <Navegacao />
        </div>
        <CartaoSessao />
      </aside>

      {/* Barra superior — mobile */}
      <header className="sticky top-0 z-40 flex h-14 items-center justify-between bg-nett-black px-4 lg:hidden">
        <Marca />
        <button
          type="button"
          onClick={() => setMenuAberto(true)}
          className="flex size-10 items-center justify-center rounded-xl text-nett-text hover:bg-nett-text/10"
          aria-label="Abrir menu"
          aria-expanded={menuAberto}
        >
          <IconMenu size={22} />
        </button>
      </header>

      {menuAberto ? (
        <div className="fixed inset-0 z-50 lg:hidden" role="dialog" aria-modal="true" aria-label="Menu">
          <button type="button" className="absolute inset-0 bg-nett-black/60" aria-label="Fechar menu" onClick={() => setMenuAberto(false)} />
          <div className="absolute inset-y-0 left-0 flex w-72 max-w-[85vw] animate-[fade-in_0.2s_ease-out_both] flex-col justify-between overflow-y-auto bg-nett-black px-4 py-5">
            <div className="space-y-8">
              <div className="flex items-center justify-between px-1">
                <Marca />
                <button
                  type="button"
                  onClick={() => setMenuAberto(false)}
                  className="flex size-9 items-center justify-center rounded-xl text-nett-text-muted hover:bg-nett-text/10"
                  aria-label="Fechar menu"
                >
                  <IconX size={20} />
                </button>
              </div>
              <Navegacao onNavigate={() => setMenuAberto(false)} />
            </div>
            <div className="pt-6">
              <CartaoSessao />
            </div>
          </div>
        </div>
      ) : null}

      <main id="conteudo" className="lg:pl-64">
        <div className="mx-auto max-w-7xl px-4 py-6 sm:px-6 lg:px-8 lg:py-8">{children}</div>
      </main>
    </div>
  );
}
