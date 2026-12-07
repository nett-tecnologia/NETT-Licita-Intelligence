import { withApi } from '@/server/auth';
import { certificates } from '@/server/profiles/wiring';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** DELETE /api/v1/companies/{companyId}/certificates/{id} (consultant). */
export const DELETE = withApi(certificates.remove);
