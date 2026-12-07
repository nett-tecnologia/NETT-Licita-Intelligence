import { withApi } from '@/server/auth';
import { certificates } from '@/server/profiles/wiring';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** GET /api/v1/companies/{companyId}/certificates/{id}/download — URL assinada de 5 min (viewer). */
export const GET = withApi(certificates.download);
