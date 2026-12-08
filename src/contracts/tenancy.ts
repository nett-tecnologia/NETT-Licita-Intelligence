/**
 * Entidades de suporte: empresa cliente (tenant), usuário e vínculo.
 * Premissa P-03: consultores Nett atendem várias empresas clientes.
 * Dono: agente 01.
 */
import { z } from 'zod';
import { cnpj, isoDate, timestamps, uuid } from './common';

export const serviceModel = z.enum(['consulting', 'self_service']);
export const companySize = z.enum(['ME', 'EPP', 'DEMAIS']);

export const company = z.object({
  id: uuid,
  legalName: z.string().min(1),
  tradeName: z.string().nullable(),
  cnpj,
  size: companySize,
  status: z.enum(['active', 'suspended', 'archived']),
  /**
   * Modelo de atendimento (1.8.0): `consulting` = cliente da consultoria (usuários do cliente só leem; Radar é
   * interno); `self_service` = empresa que contratou só a plataforma (seus usuários usam tudo, inclusive o
   * Radar, sempre restritos à própria empresa). Empresas anteriores à 1.8.0 ficam `self_service`.
   */
  serviceModel: serviceModel,
  /** Cadastro do cliente pela consultoria (1.8.0). Todos opcionais: registros antigos não têm. */
  stateRegistration: z.string().nullable(),
  address: z.string().nullable(),
  segment: z.string().nullable(),
  contactName: z.string().nullable(),
  contactEmail: z.email().nullable(),
  contactPhone: z.string().nullable(),
  /** Responsável interno da consultoria pela conta. */
  accountManagerId: uuid.nullable(),
  contractStartDate: isoDate.nullable(),
  /** Observações internas: nunca expostas ao cliente. */
  internalNotes: z.string(),
  ...timestamps,
});
export type Company = z.infer<typeof company>;

/** Papéis globais (antes realm roles do Keycloak; desde 1.6.0 guardados em `UserAccount.globalRole`, ADR-026). */
/**
 * 1.8.0 (multi-tenant): `nett_admin` (administrador da consultoria), `nett_manager` (gestor),
 * `nett_consultant` (analista de licitações, escopo = empresas atribuídas via Membership) e
 * `client` (usuário de empresa cliente: só as próprias empresas, sem Radar).
 */
export const realmRole = z.enum(['nett_admin', 'nett_manager', 'nett_consultant', 'client']);
export const internalRoles = ['nett_admin', 'nett_manager', 'nett_consultant'] as const;
/** Permissões extras do gestor (o administrador tem todas implicitamente). */
export const userPermission = z.enum(['finance', 'users']);
/** Papéis por empresa, guardados no banco (Membership). */
export const companyRole = z.enum(['company_admin', 'consultant', 'viewer']);

export const userAccount = z.object({
  id: uuid,
  /** Legado do Keycloak: `sub` do token. Único quando presente; contas novas (ADR-026) não têm. */
  keycloakSub: z.string().min(1).nullable(),
  email: z.email(),
  name: z.string(),
  active: z.boolean(),
  globalRole: realmRole,
  permissions: z.array(userPermission),
  ...timestamps,
});
export type UserAccount = z.infer<typeof userAccount>;

export const membership = z.object({
  userId: uuid,
  companyId: uuid,
  role: companyRole,
  ...timestamps,
});
export type Membership = z.infer<typeof membership>;
