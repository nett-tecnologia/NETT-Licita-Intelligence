/** Ligação real (sessão, autorização, banco, fila) usada pelas `route.ts` de /search-profiles e /capabilities. */
import { requireCompanyAccess, requireInternalCompanyAccess, requireSession } from '../auth';
import { getDb } from '../db';
import { enqueue } from '../jobs/enqueue';
import { profilesHandlers } from './handlers';
import { certificatesHandlers } from './certificates';
import { getStorage } from '../storage';

export const handlers = profilesHandlers({
  db: getDb,
  requireSession,
  // Perfis de busca e capacidades são parâmetros internos do Radar: cliente da consultoria não acessa.
  authorize: requireInternalCompanyAccess,
  enqueueProfile: (searchProfileId) => enqueue('match.profile', { searchProfileId }),
});

export const certificates = certificatesHandlers({ db: getDb, storage: getStorage, requireSession, authorize: requireCompanyAccess });
