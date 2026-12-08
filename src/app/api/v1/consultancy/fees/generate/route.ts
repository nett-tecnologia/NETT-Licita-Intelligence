import { getDb } from '@/server/db';
import { requireSession, withApi } from '@/server/auth';
import { requestContext } from '@/server/http/request';
import { body, json } from '@/server/consultancy/http';
import { parseQuery, uuidParam } from '@/server/sources/read/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
import { feeGenerate } from '@/server/consultancy/dto';
import { generateFees } from '@/server/consultancy/fees';

/** POST — gera mensalidades por competência pela condição vigente; não duplica nem altera existentes. */
export const POST = withApi(async (request: Request) => {
  const s = await requireSession();
  return json(await generateFees(getDb(), s, await body(feeGenerate, request), requestContext(request)));
});
