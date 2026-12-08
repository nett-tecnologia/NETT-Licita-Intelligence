import { getDb } from '@/server/db';
import { requireSession, withApi } from '@/server/auth';
import { requestContext } from '@/server/http/request';
import { body, json } from '@/server/consultancy/http';
import { parseQuery, uuidParam } from '@/server/sources/read/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
import { clientPatch } from '@/server/consultancy/dto';
import { getClient, updateClient } from '@/server/consultancy/clients';

type Ctx = { params: Promise<{ id: string }> };
export const GET = withApi(async (_r: Request, { params }: Ctx) => json(await getClient(getDb(), await requireSession(), uuidParam((await params).id))));
export const PATCH = withApi(async (request: Request, { params }: Ctx) => {
  const s = await requireSession();
  return json(await updateClient(getDb(), s, uuidParam((await params).id), await body(clientPatch, request), requestContext(request)));
});
