import { NextResponse } from 'next/server';
import { radarQuery } from '@/contracts/api';
import { requireInternalCompanyAccess, requireSession, withApi } from '@/server/auth';
import { getDb } from '@/server/db';
import { listRadar } from '@/server/matching/radar';
import { parseQuery } from '@/server/sources/read/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Ctx = { params: Promise<{ companyId: string }> };

/** GET /api/v1/companies/{cid}/radar — oportunidades com a nota de aderência da empresa (T-217). Papel mínimo: viewer. */
export const GET = withApi(async (request: Request, { params }: Ctx) => {
  const { companyId } = await params;
  const session = await requireSession();
  await requireInternalCompanyAccess(session, companyId, 'viewer');
  const q = parseQuery(radarQuery, new URL(request.url).searchParams);
  return NextResponse.json(await listRadar(getDb(), companyId, q));
});
