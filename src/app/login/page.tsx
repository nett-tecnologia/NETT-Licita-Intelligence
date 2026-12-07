import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { getSession } from '@/server/auth';
import { safeReturnTo } from '@/server/auth/return-to';

export const metadata: Metadata = { title: 'Entrar' };
export const dynamic = 'force-dynamic';

const MENSAGENS: Record<string, string> = {
  credenciais: 'E-mail ou senha inválidos.',
  inativo: 'Usuário desativado. Fale com o administrador.',
  limite: 'Muitas tentativas. Aguarde alguns minutos e tente novamente.',
};

/** Tela de login por e-mail e senha (ADR-026). Uso interno: sem cadastro público nem recuperação automática. */
export default async function LoginPage({ searchParams }: { searchParams: Promise<{ returnTo?: string; erro?: string }> }) {
  const { returnTo: raw, erro } = await searchParams;
  const returnTo = safeReturnTo(raw ?? '/');
  if (await getSession()) redirect(returnTo);
  const mensagem = erro ? MENSAGENS[erro] ?? MENSAGENS.credenciais : null;

  return (
    <main className="flex min-h-dvh items-center justify-center bg-nett-black px-4 text-nett-text">
      <form
        method="post"
        action="/api/auth/login"
        className="w-full max-w-sm space-y-5 rounded-2xl border border-nett-raised bg-nett-surface p-8 shadow-soft"
      >
        <div className="space-y-1">
          <p className="text-sm font-semibold tracking-wide text-nett-gold">NETT</p>
          <h1 className="text-2xl font-semibold">Entrar</h1>
          <p className="text-sm text-nett-text-muted">Acesso interno da equipe.</p>
        </div>

        {mensagem && (
          <p role="alert" className="rounded-xl border border-nett-gold bg-nett-raised px-3 py-2 text-sm text-nett-text">
            {mensagem}
          </p>
        )}

        <input type="hidden" name="returnTo" value={returnTo} />
        <label className="block space-y-1.5">
          <span className="text-sm text-nett-text-muted">E-mail</span>
          <input
            name="email"
            type="email"
            required
            autoComplete="username"
            autoFocus
            className="w-full rounded-xl border border-nett-raised bg-nett-black px-3 py-2 text-nett-text outline-none focus:border-nett-gold"
          />
        </label>
        <label className="block space-y-1.5">
          <span className="text-sm text-nett-text-muted">Senha</span>
          <input
            name="password"
            type="password"
            required
            autoComplete="current-password"
            maxLength={256}
            className="w-full rounded-xl border border-nett-raised bg-nett-black px-3 py-2 text-nett-text outline-none focus:border-nett-gold"
          />
        </label>
        <button
          type="submit"
          className="w-full rounded-xl bg-nett-gold px-4 py-2.5 font-semibold text-nett-black hover:bg-nett-gold-light focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-nett-gold-light"
        >
          Entrar
        </button>
      </form>
    </main>
  );
}
