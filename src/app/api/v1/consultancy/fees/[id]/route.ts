import { getDb } from '@/server/db';
import { requireSession, withApi } from '@/server/auth';
import { requestContext } from '@/server/http/request';
import { body, json } from '@/server/consultancy/http';
import { parseQuery, uuidParam } from '@/server/sources/read/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
import { feePatch } from '@/server/consultancy/dto';
import { updateFee } from '@/server/consultancy/fees';

type Ctx = { params: Promise<{ id: string }> };
export const PATCH = withApi(async (request: Request, { params }: Ctx) => {
  const s = await requireSession();
  return json(await updateFee(getDb(), s, uuidParam((await params).id), await body(feePatch, request), requestContext(request)));
});
