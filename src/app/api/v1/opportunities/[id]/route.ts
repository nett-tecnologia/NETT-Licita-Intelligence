import { NextResponse } from 'next/server';
import { notFound, requireSession, withApi, opportunityScopeFor } from '@/server/auth';
import { getDb } from '@/server/db';
import { uuidParam } from '@/server/sources/read/http';
import { getOpportunity } from '@/server/sources/read/opportunities';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Ctx = { params: Promise<{ id: string }> };

/** GET /api/v1/opportunities/{id} */
export const GET = withApi(async (_request: Request, { params }: Ctx) => {
  const session = await requireSession();
  const id = uuidParam((await params).id);
  const db = getDb();
  const view = await getOpportunity(db, id, new Date(), await opportunityScopeFor(db, session));
  if (!view) throw notFound('Oportunidade não encontrada.');
  return NextResponse.json(view);
});
