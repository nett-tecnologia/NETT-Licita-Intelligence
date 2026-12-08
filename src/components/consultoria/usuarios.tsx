'use client';

import { useState } from 'react';
import type { listUsers } from '@/server/consultancy/users';
import type { listClients } from '@/server/consultancy/clients';
import { IconPlus } from '@/components/icons';
import { useAcesso } from '@/components/sessao/sessao-provider';
import { botaoPrimario, botaoSecundario, PageHeader, Painel } from '@/components/plataforma/ui';
import { ApiErro, campoClasse, enviar, Estado, rotuloClasse, Selo, Tabela, td, useApi } from './base';
import { MensagemErro } from './clientes';

type Usuarios = Awaited<ReturnType<typeof listUsers>>;
type Usuario = Usuarios['items'][number];
type Clientes = Awaited<ReturnType<typeof listClients>>;

export const PAPEL_GLOBAL: Record<string, string> = { nett_admin: 'Administrador', nett_manager: 'Gestor', nett_consultant: 'Analista', client: 'Usuário de cliente' };
const PAPEL_EMPRESA: Record<string, string> = { company_admin: 'Administrador do cliente', consultant: 'Analista', viewer: 'Usuário' };
const PERMISSAO: Record<string, string> = { finance: 'Financeiro', users: 'Gestão de usuários' };

/** Cadastro de usuário dentro de um cliente (consultoria com permissão de usuários ou admin do próprio cliente). */
export function NovoUsuarioEmpresa({ companyId, onCriado }: { companyId: string; onCriado: () => void }) {
  const [f, setF] = useState({ name: '', email: '', password: '', role: 'viewer' as 'viewer' | 'company_admin' });
  const [erro, setErro] = useState<ApiErro | null>(null);
  const [ok, setOk] = useState(false);
  return (
    <Painel titulo="Novo usuário do cliente">
      <form className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4" onSubmit={async (e) => {
        e.preventDefault(); setErro(null); setOk(false);
        try { await enviar(`/api/v1/companies/${companyId}/users`, 'POST', f); setF({ name: '', email: '', password: '', role: 'viewer' }); setOk(true); onCriado(); } catch (err) { setErro(err as ApiErro); }
      }}>
        <label className={rotuloClasse}>Nome *<input required value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} className={campoClasse} /></label>
        <label className={rotuloClasse}>E-mail *<input required type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} className={campoClasse} /></label>
        <label className={rotuloClasse}>Senha inicial (mín. 12) *<input required minLength={12} type="password" autoComplete="new-password" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} className={campoClasse} /></label>
        <label className={rotuloClasse}>Perfil
          <select value={f.role} onChange={(e) => setF({ ...f, role: e.target.value as typeof f.role })} className={campoClasse}>
            <option value="viewer">Usuário (consulta)</option><option value="company_admin">Administrador do cliente</option>
          </select>
        </label>
        <div className="sm:col-span-2 lg:col-span-4 space-y-3">
          <MensagemErro erro={erro} />
          {ok ? <p role="status" className="text-sm text-nett-gold">Usuário criado. Passe a senha inicial por um canal seguro; ele pode trocá-la em Conta.</p> : null}
          <button type="submit" className={botaoPrimario}>Criar usuário</button>
        </div>
      </form>
    </Painel>
  );
}

export function UsuariosConsultoria() {
  const r = useApi<Usuarios>('/api/v1/consultancy/users');
  const clientes = useApi<Clientes>('/api/v1/consultancy/clients');
  const [novo, setNovo] = useState(false);
  const [aberto, setAberto] = useState<string | null>(null);
  const empresas = clientes.dados?.items ?? [];
  return (
    <>
      <PageHeader eyebrow="Consultoria" titulo="Usuários" descricao="Equipe da consultoria e usuários dos clientes. Analistas só enxergam os clientes aos quais estão vinculados."
        acoes={<button type="button" className={botaoPrimario} onClick={() => setNovo((v) => !v)}><IconPlus size={16} /> Novo usuário</button>} />
      {novo ? <NovoUsuario empresas={empresas} onCriado={() => { setNovo(false); r.recarregar(); }} /> : null}
      <Painel semPadding>
        <Estado r={r}>
          {(d) => (
            <Tabela cabecalho={['Nome', 'E-mail', 'Papel', 'Permissões', 'Clientes', 'Situação', '']} temLinhas={d.items.length > 0} vazio="Nenhum usuário.">
              {d.items.map((u) => (
                <FragmentoUsuario key={u.id} u={u} empresas={empresas} aberto={aberto === u.id} alternar={() => setAberto(aberto === u.id ? null : u.id)} onSalvo={r.recarregar} />
              ))}
            </Tabela>
          )}
        </Estado>
      </Painel>
    </>
  );
}

function FragmentoUsuario({ u, empresas, aberto, alternar, onSalvo }: { u: Usuario; empresas: Clientes['items']; aberto: boolean; alternar: () => void; onSalvo: () => void }) {
  return (
    <>
      <tr>
        <td className={`${td} font-medium text-nett-text`}>{u.name}</td>
        <td className={td}>{u.email}</td>
        <td className={td}>{PAPEL_GLOBAL[u.globalRole] ?? u.globalRole}</td>
        <td className={td}>{u.permissions.map((p) => PERMISSAO[p] ?? p).join(', ') || '—'}</td>
        <td className={td}>{u.globalRole === 'nett_admin' || u.globalRole === 'nett_manager' ? 'Todos' : u.memberships.map((m) => m.legalName).join(', ') || '—'}</td>
        <td className={td}><Selo s={u.active ? 'active' : 'suspended'} /></td>
        <td className={td}><button type="button" className={botaoSecundario} onClick={alternar}>{aberto ? 'Fechar' : 'Editar'}</button></td>
      </tr>
      {aberto ? (
        <tr><td colSpan={7} className="bg-nett-black px-5 py-4"><EditarUsuario u={u} empresas={empresas} onSalvo={onSalvo} /></td></tr>
      ) : null}
    </>
  );
}

function EditarUsuario({ u, empresas, onSalvo }: { u: Usuario; empresas: Clientes['items']; onSalvo: () => void }) {
  const { gestaoUsuarios } = useAcesso();
  const [f, setF] = useState({ name: u.name, globalRole: u.globalRole, permissions: u.permissions as string[] });
  const [vinc, setVinc] = useState({ companyId: '', role: u.globalRole === 'client' ? 'viewer' : 'consultant' });
  const [erro, setErro] = useState<ApiErro | null>(null);
  const exec = async (fn: () => Promise<unknown>) => { setErro(null); try { await fn(); onSalvo(); } catch (e) { setErro(e as ApiErro); } };
  const interno = f.globalRole !== 'client';
  return (
    <div className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-3">
        <label className={rotuloClasse}>Nome<input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} className={campoClasse} disabled={!gestaoUsuarios} /></label>
        <label className={rotuloClasse}>Papel
          <select value={f.globalRole} onChange={(e) => setF({ ...f, globalRole: e.target.value as Usuario['globalRole'] })} className={campoClasse} disabled={!gestaoUsuarios}>
            {Object.entries(PAPEL_GLOBAL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
        </label>
        {f.globalRole === 'nett_manager' ? (
          <fieldset className={rotuloClasse}>Permissões
            <div className="mt-2 flex gap-4 text-sm text-nett-text">
              {Object.entries(PERMISSAO).map(([k, v]) => (
                <label key={k} className="inline-flex items-center gap-1.5">
                  <input type="checkbox" checked={f.permissions.includes(k)} disabled={!gestaoUsuarios} onChange={(e) => setF({ ...f, permissions: e.target.checked ? [...f.permissions, k] : f.permissions.filter((p) => p !== k) })} /> {v}
                </label>
              ))}
            </div>
          </fieldset>
        ) : null}
      </div>
      {gestaoUsuarios ? (
        <div className="flex flex-wrap gap-2">
          <button type="button" className={botaoPrimario} onClick={() => exec(() => enviar(`/api/v1/consultancy/users/${u.id}`, 'PATCH', { name: f.name, globalRole: f.globalRole, permissions: f.globalRole === 'nett_manager' ? f.permissions : [] }))}>Salvar</button>
          <button type="button" className={botaoSecundario} onClick={() => exec(() => enviar(`/api/v1/consultancy/users/${u.id}`, 'PATCH', { active: !u.active }))}>{u.active ? 'Desativar acesso' : 'Reativar acesso'}</button>
        </div>
      ) : null}

      {u.globalRole !== 'nett_admin' && u.globalRole !== 'nett_manager' ? (
        <div>
          <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-nett-text-muted">Clientes vinculados</h3>
          <ul className="mb-3 space-y-1 text-sm">
            {u.memberships.length === 0 ? <li className="text-nett-text-muted">Nenhum.</li> : null}
            {u.memberships.map((m) => (
              <li key={m.companyId} className="flex items-center gap-3">
                <span className="text-nett-text">{m.legalName}</span><span className="text-nett-text-muted">{PAPEL_EMPRESA[m.role] ?? m.role}</span>
                <button type="button" className="text-xs underline text-nett-text-muted hover:text-nett-text" onClick={() => exec(() => enviar(`/api/v1/consultancy/users/${u.id}/memberships/${m.companyId}`, 'DELETE'))}>remover</button>
              </li>
            ))}
          </ul>
          <div className="flex flex-wrap items-end gap-2">
            <label className={`${rotuloClasse} min-w-60`}>Vincular a cliente
              <select value={vinc.companyId} onChange={(e) => setVinc({ ...vinc, companyId: e.target.value })} className={campoClasse}>
                <option value="">— escolha —</option>
                {empresas.filter((c) => !u.memberships.some((m) => m.companyId === c.id)).map((c) => <option key={c.id} value={c.id}>{c.tradeName || c.legalName}</option>)}
              </select>
            </label>
            <label className={rotuloClasse}>Papel
              <select value={vinc.role} onChange={(e) => setVinc({ ...vinc, role: e.target.value })} className={campoClasse}>
                {(interno ? ['consultant'] : ['viewer', 'company_admin']).map((k) => <option key={k} value={k}>{PAPEL_EMPRESA[k]}</option>)}
              </select>
            </label>
            <button type="button" className={botaoSecundario} disabled={!vinc.companyId} onClick={() => exec(() => enviar(`/api/v1/consultancy/users/${u.id}/memberships`, 'POST', vinc))}>Vincular</button>
          </div>
        </div>
      ) : null}
      <MensagemErro erro={erro} />
    </div>
  );
}

function NovoUsuario({ empresas, onCriado }: { empresas: Clientes['items']; onCriado: () => void }) {
  const [f, setF] = useState({ name: '', email: '', password: '', globalRole: 'nett_consultant', permissions: [] as string[], companyId: '', role: 'consultant' });
  const [erro, setErro] = useState<ApiErro | null>(null);
  const cliente = f.globalRole === 'client';
  return (
    <Painel titulo="Novo usuário" className="mb-5">
      <form className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3" onSubmit={async (e) => {
        e.preventDefault(); setErro(null);
        try {
          await enviar('/api/v1/consultancy/users', 'POST', {
            name: f.name, email: f.email, password: f.password, globalRole: f.globalRole,
            permissions: f.globalRole === 'nett_manager' ? f.permissions : [],
            memberships: f.companyId ? [{ companyId: f.companyId, role: cliente ? f.role : 'consultant' }] : [],
          });
          onCriado();
        } catch (err) { setErro(err as ApiErro); }
      }}>
        <label className={rotuloClasse}>Nome *<input required value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} className={campoClasse} /></label>
        <label className={rotuloClasse}>E-mail *<input required type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} className={campoClasse} /></label>
        <label className={rotuloClasse}>Senha inicial (mín. 12) *<input required minLength={12} type="password" autoComplete="new-password" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} className={campoClasse} /></label>
        <label className={rotuloClasse}>Papel
          <select value={f.globalRole} onChange={(e) => setF({ ...f, globalRole: e.target.value, role: e.target.value === 'client' ? 'viewer' : 'consultant' })} className={campoClasse}>
            {Object.entries(PAPEL_GLOBAL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
        </label>
        {f.globalRole === 'nett_manager' ? (
          <fieldset className={rotuloClasse}>Permissões
            <div className="mt-2 flex gap-4 text-sm text-nett-text">
              {Object.entries(PERMISSAO).map(([k, v]) => (
                <label key={k} className="inline-flex items-center gap-1.5">
                  <input type="checkbox" checked={f.permissions.includes(k)} onChange={(e) => setF({ ...f, permissions: e.target.checked ? [...f.permissions, k] : f.permissions.filter((p) => p !== k) })} /> {v}
                </label>
              ))}
            </div>
          </fieldset>
        ) : null}
        {f.globalRole === 'nett_consultant' || cliente ? (
          <label className={rotuloClasse}>{cliente ? 'Cliente *' : 'Vincular a cliente'}
            <select required={cliente} value={f.companyId} onChange={(e) => setF({ ...f, companyId: e.target.value })} className={campoClasse}>
              <option value="">— escolha —</option>
              {empresas.map((c) => <option key={c.id} value={c.id}>{c.tradeName || c.legalName}</option>)}
            </select>
          </label>
        ) : null}
        {cliente ? (
          <label className={rotuloClasse}>Perfil no cliente
            <select value={f.role} onChange={(e) => setF({ ...f, role: e.target.value })} className={campoClasse}>
              <option value="viewer">Usuário (consulta)</option><option value="company_admin">Administrador do cliente</option>
            </select>
          </label>
        ) : null}
        <div className="space-y-3 sm:col-span-2 lg:col-span-3">
          <MensagemErro erro={erro} />
          <button type="submit" className={botaoPrimario}>Criar usuário</button>
        </div>
      </form>
    </Painel>
  );
}
