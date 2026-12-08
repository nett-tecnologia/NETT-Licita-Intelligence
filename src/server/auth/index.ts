export { AuthError, forbidden, unauthenticated } from './errors';
export { HttpError, badRequest, conflict, notFound, unprocessable } from '../http/errors';
export { authorizeCompany, hasPermission, isClient, isConsultancyWide, isInternal, opportunityScopeFor, readableCompanyIds, requireInternal, requirePermission, requireRealmRole, ROLE_RANK, type AccessOptions, type CompanyRole } from './guard';
export { getSession, requireSession, requireCompanyAccess, requireInternalCompanyAccess, withApi, assertSameOrigin, enforceRateLimit } from './next';
export type { Session, RealmRole } from './session';
