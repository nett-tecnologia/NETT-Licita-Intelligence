import { getDb } from '@/server/db';
import { requireSession, withApi } from '@/server/auth';
import { requestContext } from '@/server/http/request';
import { body, json } from '@/server/consultancy/http';
import { parseQuery, uuidParam } from '@/server/sources/read/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
import { periodQuery } from '@/server/consultancy/dto';
import { companyIndicators } from '@/server/consultancy/dashboards';

type Ctx = { params: Promise<{ companyId: string }> };
/** GET — indicadores da própria empresa (ambiente do cliente). */
export const GET = withApi(async (request: Request, { params }: Ctx) =>
  json(await companyIndicators(getDb(), await requireSession(), (await params).companyId, parseQuery(periodQuery.omit({ companyId: true }), new URL(request.url).searchParams))));
