import { getDb } from '@/server/db';
import { requireSession, withApi } from '@/server/auth';
import { requestContext } from '@/server/http/request';
import { body, json } from '@/server/consultancy/http';
import { parseQuery, uuidParam } from '@/server/sources/read/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
import { membershipInput } from '@/server/consultancy/dto';
import { setMembership } from '@/server/consultancy/users';

type Ctx = { params: Promise<{ id: string }> };
export const POST = withApi(async (request: Request, { params }: Ctx) => {
  const s = await requireSession();
  return json(await setMembership(getDb(), s, uuidParam((await params).id), await body(membershipInput, request), requestContext(request)), 201);
});
