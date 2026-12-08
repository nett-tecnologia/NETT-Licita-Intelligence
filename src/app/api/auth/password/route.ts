/** POST /api/auth/password — troca a senha do usuário logado (ADR-026). JSON { currentPassword, newPassword }. */
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { recordAuditSafe } from '@/server/audit';
import { PASSWORD_MAX } from '@/server/auth/password';
import { requireSession, withApi } from '@/server/auth/next';
import { changeOwnPassword, PasswordChangeError } from '@/server/auth/users';
import { getDb } from '@/server/db';
import { HttpError } from '@/server/http/errors';
import { consumeRateLimit, RULES } from '@/server/http/rate-limit';
import { requestContext } from '@/server/http/request';
import { hashIdentifier } from '@/server/http/client-ip';

const body = z.object({ currentPassword: z.string().min(1).max(PASSWORD_MAX), newPassword: z.string().min(1).max(PASSWORD_MAX) }).strict();

export const POST = withApi(async (request: Request) => {
  const session = await requireSession();
  const db = getDb();
  const limit = await consumeRateLimit(db, RULES.authAccount, `pw:${hashIdentifier(session.user.id)}`);
  if (!limit.allowed) throw new HttpError('RATE_LIMITED', 429, 'Muitas tentativas. Aguarde alguns minutos.');
  const parsed = body.safeParse(await request.json().catch(() => null));
  if (!parsed.success) throw new HttpError('VALIDATION_FAILED', 422, 'Informe a senha atual e a nova senha.');
  const ctx = requestContext(request);
  try {
    await changeOwnPassword(db, { userId: session.user.id, keepSessionId: session.id, ...parsed.data });
  } catch (e) {
    if (!(e instanceof PasswordChangeError)) throw e;
    await recordAuditSafe(db, { action: 'auth.password_changed', outcome: 'failure', actorUserId: session.user.id, entityType: 'user', entityId: session.user.id, ...ctx, metadata: { code: e.code } });
    throw new HttpError(e.code, e.code === 'INVALID_CREDENTIALS' ? 400 : 422, e.message);
  }
  await recordAuditSafe(db, { action: 'auth.password_changed', outcome: 'success', actorUserId: session.user.id, entityType: 'user', entityId: session.user.id, ...ctx });
  return new NextResponse(null, { status: 204 });
});
