'use client';

import { useState } from 'react';

const MIN = 12;
const campo =
  'h-10 w-full rounded-lg border border-nett-text-muted/15 bg-nett-raised px-3 text-sm text-nett-text focus:border-nett-gold focus:outline-none';

/** Troca de senha do usuário logado (ADR-026). As outras sessões abertas são encerradas. */
export function TrocarSenhaView() {
  const [estado, setEstado] = useState<{ tipo: 'ok' | 'erro'; msg: string } | null>(null);
  const [enviando, setEnviando] = useState(false);

  async function enviar(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const dados = new FormData(form);
    const atual = String(dados.get('atual') ?? '');
    const nova = String(dados.get('nova') ?? '');
    if (nova.length < MIN) return setEstado({ tipo: 'erro', msg: `A nova senha deve ter pelo menos ${MIN} caracteres.` });
    if (nova !== dados.get('confirmacao')) return setEstado({ tipo: 'erro', msg: 'A confirmação não confere com a nova senha.' });
    setEnviando(true);
    setEstado(null);
    try {
      const r = await fetch('/api/auth/password', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ currentPassword: atual, newPassword: nova }),
      });
      if (r.status === 204) {
        form.reset();
        setEstado({ tipo: 'ok', msg: 'Senha alterada. As outras sessões abertas foram encerradas.' });
      } else {
        const j = await r.json().catch(() => null);
        setEstado({ tipo: 'erro', msg: j?.error?.message ?? 'Não foi possível alterar a senha.' });
      }
    } catch {
      setEstado({ tipo: 'erro', msg: 'Falha de conexão. Tente novamente.' });
    } finally {
      setEnviando(false);
    }
  }

  return (
    <div className="mx-auto max-w-md space-y-6">
      <header>
        <h1 className="text-2xl font-semibold text-nett-text">Trocar senha</h1>
        <p className="mt-1 text-sm text-nett-text-muted">Use ao menos {MIN} caracteres. Uma frase longa é mais segura e fácil de lembrar.</p>
      </header>
      <form onSubmit={enviar} className="space-y-4 rounded-2xl border border-nett-text/10 bg-nett-surface p-5" noValidate>
        <div className="space-y-1.5">
          <label htmlFor="atual" className="block text-sm text-nett-text">Senha atual</label>
          <input id="atual" name="atual" type="password" autoComplete="current-password" required className={campo} />
        </div>
        <div className="space-y-1.5">
          <label htmlFor="nova" className="block text-sm text-nett-text">Nova senha</label>
          <input id="nova" name="nova" type="password" autoComplete="new-password" minLength={MIN} maxLength={256} required className={campo} />
        </div>
        <div className="space-y-1.5">
          <label htmlFor="confirmacao" className="block text-sm text-nett-text">Confirmar nova senha</label>
          <input id="confirmacao" name="confirmacao" type="password" autoComplete="new-password" minLength={MIN} maxLength={256} required className={campo} />
        </div>
        {estado ? (
          <p role={estado.tipo === 'erro' ? 'alert' : 'status'} className={`rounded-xl border px-3 py-2 text-sm ${estado.tipo === 'erro' ? 'border-nett-gold-dark text-nett-gold-light' : 'border-nett-text/15 text-nett-text'}`}>
            {estado.msg}
          </p>
        ) : null}
        <button
          type="submit"
          disabled={enviando}
          className="h-10 w-full rounded-lg bg-nett-gold text-sm font-semibold text-nett-black transition hover:bg-nett-gold-light disabled:opacity-60"
        >
          {enviando ? 'Salvando…' : 'Salvar nova senha'}
        </button>
      </form>
    </div>
  );
}
