import { withApi } from '@/server/auth';
import { certificates } from '@/server/profiles/wiring';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** /api/v1/companies/{companyId}/certificates — GET lista (viewer); POST envia PDF + metadados (consultant). */
export const GET = withApi(certificates.list);
export const POST = withApi(certificates.create);
