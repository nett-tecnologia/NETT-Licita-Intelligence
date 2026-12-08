import { getDb } from '@/server/db';
import { requireSession, withApi } from '@/server/auth';
import { requestContext } from '@/server/http/request';
import { body, json } from '@/server/consultancy/http';
import { parseQuery, uuidParam } from '@/server/sources/read/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
import { z } from 'zod';
import { companyActivity } from '@/server/consultancy/activity';

type Ctx = { params: Promise<{ companyId: string }> };
const q = z.object({ before: z.iso.datetime({ offset: true }).optional(), limit: z.coerce.number().int().min(1).max(200).optional() });
/** GET — histórico de atividades da empresa (cliente vê só o operacional). */
export const GET = withApi(async (request: Request, { params }: Ctx) =>
  json(await companyActivity(getDb(), await requireSession(), (await params).companyId, parseQuery(q, new URL(request.url).searchParams))));
