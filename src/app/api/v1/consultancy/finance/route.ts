import { getDb } from '@/server/db';
import { requireSession, withApi } from '@/server/auth';
import { requestContext } from '@/server/http/request';
import { body, json } from '@/server/consultancy/http';
import { parseQuery, uuidParam } from '@/server/sources/read/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
import { periodQuery } from '@/server/consultancy/dto';
import { commissionsDashboard } from '@/server/consultancy/dashboards';

export const GET = withApi(async (request: Request) => json(await commissionsDashboard(getDb(), await requireSession(), parseQuery(periodQuery, new URL(request.url).searchParams))));
