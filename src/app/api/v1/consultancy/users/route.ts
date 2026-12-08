import { getDb } from '@/server/db';
import { requireSession, withApi } from '@/server/auth';
import { requestContext } from '@/server/http/request';
import { body, json } from '@/server/consultancy/http';
import { parseQuery, uuidParam } from '@/server/sources/read/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
import { userCreate } from '@/server/consultancy/dto';
import { createUser, listUsers } from '@/server/consultancy/users';

export const GET = withApi(async () => json(await listUsers(getDb(), await requireSession())));
export const POST = withApi(async (request: Request) => {
  const s = await requireSession();
  return json(await createUser(getDb(), s, await body(userCreate, request), requestContext(request)), 201);
});
