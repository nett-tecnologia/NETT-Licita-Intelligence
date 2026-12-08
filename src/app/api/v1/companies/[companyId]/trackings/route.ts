import { withApi } from '@/server/auth';
import { trackings } from '@/server/pipeline/wiring';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** GET (viewer) e POST (consultant) /api/v1/companies/{cid}/trackings — pipeline persistido (T-406). */
export const GET = withApi(trackings.list);
export const POST = withApi(trackings.create);
