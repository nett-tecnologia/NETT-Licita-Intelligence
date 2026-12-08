import { getDb } from '@/server/db';
import { requireSession, withApi } from '@/server/auth';
import { requestContext } from '@/server/http/request';
import { body, json } from '@/server/consultancy/http';
import { parseQuery, uuidParam } from '@/server/sources/read/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
import { z } from 'zod';
import { createCompanyUser, listCompanyUsers } from '@/server/consultancy/users';

type Ctx = { params: Promise<{ companyId: string }> };
const create = z.object({ email: z.email().max(200), name: z.string().trim().min(1).max(200), password: z.string().min(12).max(200), role: z.enum(['viewer', 'company_admin']) }).strict();
/** Usuários da empresa: consultoria (permissão users) ou administrador do próprio cliente. */
export const GET = withApi(async (_r: Request, { params }: Ctx) => json(await listCompanyUsers(getDb(), await requireSession(), (await params).companyId)));
export const POST = withApi(async (request: Request, { params }: Ctx) => {
  const s = await requireSession();
  return json(await createCompanyUser(getDb(), s, (await params).companyId, await body(create, request), requestContext(request)), 201);
});
