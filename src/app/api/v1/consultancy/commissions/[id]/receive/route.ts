import { getDb } from '@/server/db';
import { requireSession, withApi } from '@/server/auth';
import { requestContext } from '@/server/http/request';
import { body, json } from '@/server/consultancy/http';
import { parseQuery, uuidParam } from '@/server/sources/read/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
import { forbidden } from '@/server/auth/errors';
import { hasPermission } from '@/server/auth/guard';
import { commissionReceive } from '@/server/consultancy/dto';
import { receiveCommission } from '@/server/consultancy/commissions';
import { commissions } from '@/server/db/schema';
import { conflict, notFound } from '@/server/http/errors';
import { eq } from 'drizzle-orm';

type Ctx = { params: Promise<{ id: string }> };
/** POST — registra o recebimento da comissão. Exige permissão financeira. */
export const POST = withApi(async (request: Request, { params }: Ctx) => {
  const s = await requireSession();
  if (!hasPermission(s, 'finance')) throw forbidden();
  const id = uuidParam((await params).id);
  const input = await body(commissionReceive, request);
  const db = getDb();
  const [c] = await db.select({ companyId: commissions.companyId }).from(commissions).where(eq(commissions.id, id)).limit(1);
  if (!c) throw notFound('Comissão não encontrada.');
  try {
    await db.transaction((tx) => receiveCommission(tx, { companyId: c.companyId, commissionId: id, actorUserId: s.user.id, ...input }));
  } catch (e) {
    if (e instanceof Error && e.message === 'REVERSED') throw conflict('Comissão revertida não pode ser recebida.');
    throw e;
  }
  return json({ id, status: 'received' });
});
