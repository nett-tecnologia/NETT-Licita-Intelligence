import { getDb } from '@/server/db';
import { requireSession, withApi } from '@/server/auth';
import { requestContext } from '@/server/http/request';
import { body, json } from '@/server/consultancy/http';
import { parseQuery, uuidParam } from '@/server/sources/read/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
import { NextResponse } from 'next/server';
import { removeMembership } from '@/server/consultancy/users';

type Ctx = { params: Promise<{ id: string; companyId: string }> };
export const DELETE = withApi(async (request: Request, { params }: Ctx) => {
  const s = await requireSession();
  const p = await params;
  await removeMembership(getDb(), s, uuidParam(p.id), uuidParam(p.companyId), requestContext(request));
  return new NextResponse(null, { status: 204 });
});
