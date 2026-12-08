import { getDb } from '@/server/db';
import { requireSession, withApi } from '@/server/auth';
import { requestContext } from '@/server/http/request';
import { body, json } from '@/server/consultancy/http';
import { parseQuery, uuidParam } from '@/server/sources/read/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
import { feeQuery } from '@/server/consultancy/dto';
import { listFees } from '@/server/consultancy/fees';

/** GET — mensalidades com filtro por cliente, competência e situação. Exige permissão financeira. */
export const GET = withApi(async (request: Request) => json(await listFees(getDb(), await requireSession(), parseQuery(feeQuery, new URL(request.url).searchParams))));
