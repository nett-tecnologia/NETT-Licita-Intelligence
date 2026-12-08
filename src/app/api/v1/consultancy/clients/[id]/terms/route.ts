import { getDb } from '@/server/db';
import { requireSession, withApi } from '@/server/auth';
import { requestContext } from '@/server/http/request';
import { body, json } from '@/server/consultancy/http';
import { parseQuery, uuidParam } from '@/server/sources/read/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
import { termsInput } from '@/server/consultancy/dto';
import { addTerms, listTerms } from '@/server/consultancy/clients';

type Ctx = { params: Promise<{ id: string }> };
/** Condições comerciais com vigência. Exige permissão financeira. */
export const GET = withApi(async (_r: Request, { params }: Ctx) => json(await listTerms(getDb(), await requireSession(), uuidParam((await params).id))));
export const POST = withApi(async (request: Request, { params }: Ctx) => {
  const s = await requireSession();
  return json(await addTerms(getDb(), s, uuidParam((await params).id), await body(termsInput, request), requestContext(request)), 201);
});
