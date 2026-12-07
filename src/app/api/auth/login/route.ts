import { NextResponse } from 'next/server';
import { z } from 'zod';
import { getDb } from '@/server/db';
import { readAuthConfig, SESSION_MAX_AGE_S, sessionCookieName } from '@/server/auth/config';
import { AuthError } from '@/server/auth/errors';
import { assertSameOrigin, enforceRateLimit } from '@/server/auth/next';
import { PASSWORD_MAX } from '@/server/auth/password';
import { safeReturnTo } from '@/server/auth/return-to';
import { authenticateWithPassword, createSession, normalizeEmail } from '@/server/auth/session';
import { recordAuditSafe } from '@/server/audit';
import { consumeRateLimit, RULES } from '@/server/http/rate-limit';
import { hashIdentifier } from '@/server/http/client-ip';
import { requestContext } from '@/server/http/request';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const form = z.object({
  email: z.string().trim().min(3).max(320),
  password: z.string().min(1).max(PASSWORD_MAX),
  returnTo: z.string().max(2048).optional(),
});

const loginPage = (cfg: { appUrl: URL }, returnTo: string, erro?: string) => {
  const url = new URL('/login', cfg.appUrl);
  if (returnTo !== '/') url.searchParams.set('returnTo', returnTo);
  if (erro) url.searchParams.set('erro', erro);
  return url;
};

/** GET /api/auth/login?returnTo=/caminho — compatibilidade: leva à tela de login. */
export async function GET(request: Request) {
  const cfg = readAuthConfig();
  return NextResponse.redirect(loginPage(cfg, safeReturnTo(new URL(request.url).searchParams.get('returnTo'))), 302);
}

/** POST /api/auth/login (formulário) — e-mail e senha (ADR-026). Sucesso: cookie de sessão e 303 para returnTo. */
export async function POST(request: Request) {
  const cfg = readAuthConfig();
  try {
    assertSameOrigin(request);
  } catch (e) {
    const err = e as AuthError;
    return NextResponse.json({ error: { code: err.code, message: err.message } }, { status: err.status });
  }
  const limited = await enforceRateLimit(request, RULES.auth, 'ip');
  if (limited) return NextResponse.redirect(loginPage(cfg, '/', 'limite'), 303);

  const raw = await request.formData().catch(() => null);
  const parsed = form.safeParse({ email: raw?.get('email'), password: raw?.get('password'), returnTo: raw?.get('returnTo') ?? undefined });
  const returnTo = safeReturnTo(parsed.success ? parsed.data.returnTo ?? '/' : '/');
  if (!parsed.success) return NextResponse.redirect(loginPage(cfg, returnTo, 'credenciais'), 303);

  const db = getDb();
  const ctx = requestContext(request);
  // Limite adicional por conta: dificulta tentativa distribuída contra um e-mail.
  const perAccount = await consumeRateLimit(db, RULES.authAccount, `e:${hashIdentifier(normalizeEmail(parsed.data.email))}`);
  if (!perAccount.allowed) return NextResponse.redirect(loginPage(cfg, returnTo, 'limite'), 303);
  try {
    const user = await authenticateWithPassword(db, parsed.data.email, parsed.data.password);
    const { token } = await createSession(db, user.id, user.realmRoles);
    await recordAuditSafe(db, { action: 'auth.login', outcome: 'success', actorUserId: user.id, entityType: 'user', entityId: user.id, ...ctx, metadata: { realmRoles: user.realmRoles } });
    const res = NextResponse.redirect(new URL(returnTo, cfg.appUrl), 303);
    res.cookies.set(sessionCookieName(cfg), token, { httpOnly: true, secure: cfg.secureCookies, sameSite: 'lax', path: '/', maxAge: SESSION_MAX_AGE_S });
    return res;
  } catch (e) {
    const err = e instanceof AuthError ? e : new AuthError('LOGIN_FAILED', 400, 'Não foi possível concluir o login.');
    if (!(e instanceof AuthError)) console.error('[auth] login:', e instanceof Error ? e.message : e);
    await recordAuditSafe(db, { action: 'auth.login', outcome: err.code === 'USER_INACTIVE' ? 'denied' : 'failure', ...ctx, metadata: { code: err.code } });
    return NextResponse.redirect(loginPage(cfg, returnTo, err.code === 'USER_INACTIVE' ? 'inativo' : 'credenciais'), 303);
  }
}
