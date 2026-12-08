import { getDb } from '@/server/db';
import { requireSession, withApi } from '@/server/auth';
import { requestContext } from '@/server/http/request';
import { body, json } from '@/server/consultancy/http';
import { parseQuery, uuidParam } from '@/server/sources/read/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
import { z } from 'zod';
import { clientCreate } from '@/server/consultancy/dto';
import { createClient, listClients } from '@/server/consultancy/clients';

const q = z.object({ q: z.string().max(100).optional(), status: z.enum(['active', 'suspended', 'archived']).optional(), serviceModel: z.enum(['consulting', 'self_service']).optional() });

/** GET /api/v1/consultancy/clients — carteira (administrador/gestor: todas; analista: atribuídas). */
export const GET = withApi(async (request: Request) => json(await listClients(getDb(), await requireSession(), parseQuery(q, new URL(request.url).searchParams))));

/** POST — cadastra o cliente e cria seu ambiente (tenant). Administrador/gestor. */
export const POST = withApi(async (request: Request) => {
  const s = await requireSession();
  return json(await createClient(getDb(), s, await body(clientCreate, request), requestContext(request)), 201);
});
