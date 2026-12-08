import { requireCompanyAccess, requireSession } from '../auth';
import { getDb } from '../db';
import { trackingsHandlers } from './trackings';

export const trackings = trackingsHandlers({ db: getDb, requireSession, authorize: requireCompanyAccess });
