import { withApi } from '@/server/auth';
import { trackings } from '@/server/pipeline/wiring';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** PATCH e DELETE /api/v1/companies/{cid}/trackings/{id} (consultant). */
export const PATCH = withApi(trackings.update);
export const DELETE = withApi(trackings.remove);
