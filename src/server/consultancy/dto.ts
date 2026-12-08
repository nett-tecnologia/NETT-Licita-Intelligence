/** Entradas validadas das APIs da consultoria (1.8.0). Datas YYYY-MM-DD; dinheiro em decimal string. */
import { z } from 'zod';
import { billingModel, commissionBase, commissionModel, decimal, isoDate, serviceModel, uuid } from '../../contracts';

const money = decimal.refine((v) => !v.startsWith('-'), 'valor não pode ser negativo');
const text = (max: number) => z.string().trim().max(max);
const optText = (max: number) => text(max).transform((v) => v || null).nullable();
const digits = (n: number) => z.string().transform((v) => v.replace(/\D/g, '')).pipe(z.string().length(n, `${n} dígitos`));

export const termsInput = z
  .object({
    validFrom: isoDate,
    billingModel,
    monthlyFee: money.nullable().default(null),
    dueDay: z.number().int().min(1).max(28).nullable().default(null),
    commissionModel,
    commissionPercent: decimal.refine((v) => Number(v) >= 0 && Number(v) <= 100, 'percentual entre 0 e 100').nullable().default(null),
    commissionBase: commissionBase.nullable().default(null),
    commissionFixed: money.nullable().default(null),
    commissionDueDays: z.number().int().min(0).max(3650).nullable().default(null),
    billingRules: text(5000).default(''),
    notes: text(5000).default(''),
  })
  .strict()
  .superRefine((t, ctx) => {
    if (t.billingModel === 'monthly' && (t.monthlyFee === null || t.dueDay === null)) ctx.addIssue({ code: 'custom', path: ['monthlyFee'], message: 'mensalidade e dia de vencimento são obrigatórios na cobrança mensal' });
    const needPct = t.commissionModel === 'percent' || t.commissionModel === 'percent_plus_fixed';
    if (needPct && (t.commissionPercent === null || t.commissionBase === null)) ctx.addIssue({ code: 'custom', path: ['commissionPercent'], message: 'percentual e base de cálculo são obrigatórios' });
    if ((t.commissionModel === 'fixed' || t.commissionModel === 'percent_plus_fixed') && t.commissionFixed === null) ctx.addIssue({ code: 'custom', path: ['commissionFixed'], message: 'valor fixo obrigatório' });
  });
export type TermsInput = z.output<typeof termsInput>;

const clientFields = {
  legalName: text(200).min(1),
  tradeName: optText(200),
  cnpj: digits(14),
  size: z.enum(['ME', 'EPP', 'DEMAIS']),
  serviceModel,
  stateRegistration: optText(30),
  address: optText(500),
  segment: optText(200),
  contactName: optText(200),
  contactEmail: z.email().nullable(),
  contactPhone: optText(40),
  accountManagerId: uuid.nullable(),
  contractStartDate: isoDate.nullable(),
  internalNotes: text(10_000),
};

export const clientCreate = z
  .object({
    ...clientFields,
    tradeName: clientFields.tradeName.default(null),
    size: clientFields.size.default('ME'),
    serviceModel: clientFields.serviceModel.default('consulting'),
    stateRegistration: clientFields.stateRegistration.default(null),
    address: clientFields.address.default(null),
    segment: clientFields.segment.default(null),
    contactName: clientFields.contactName.default(null),
    contactEmail: clientFields.contactEmail.default(null),
    contactPhone: clientFields.contactPhone.default(null),
    accountManagerId: clientFields.accountManagerId.default(null),
    contractStartDate: clientFields.contractStartDate.default(null),
    internalNotes: clientFields.internalNotes.default(''),
    /** Condição comercial inicial (opcional; sem ela não há mensalidade nem comissão). */
    terms: termsInput.optional(),
  })
  .strict();
export type ClientCreate = z.output<typeof clientCreate>;

export const clientPatch = z
  .object({ ...Object.fromEntries(Object.entries(clientFields).map(([k, v]) => [k, v.optional()])), status: z.enum(['active', 'suspended']).optional() } as {
    [K in keyof typeof clientFields]: z.ZodOptional<(typeof clientFields)[K]>;
  } & { status: z.ZodOptional<z.ZodEnum<{ active: 'active'; suspended: 'suspended' }>> })
  .strict()
  .refine((p) => Object.values(p).some((v) => v !== undefined), 'informe ao menos um campo');
export type ClientPatch = z.output<typeof clientPatch>;

export const globalRoleInput = z.enum(['nett_admin', 'nett_manager', 'nett_consultant', 'client']);
export const companyRoleInput = z.enum(['company_admin', 'consultant', 'viewer']);

export const userCreate = z
  .object({
    email: z.email().max(200),
    name: text(200).min(1),
    globalRole: globalRoleInput,
    permissions: z.array(z.enum(['finance', 'users'])).max(2).default([]),
    /** Senha inicial (mín. 12). O usuário troca na tela "Trocar senha". */
    password: z.string().min(12).max(200),
    /** Vínculos iniciais (empresa + papel). Cliente precisa de ao menos um. */
    memberships: z.array(z.object({ companyId: uuid, role: companyRoleInput }).strict()).max(200).default([]),
  })
  .strict()
  .refine((u) => u.globalRole !== 'client' || u.memberships.length > 0, { message: 'usuário de cliente precisa de uma empresa', path: ['memberships'] });
export type UserCreate = z.output<typeof userCreate>;

export const userPatch = z
  .object({
    name: text(200).min(1).optional(),
    globalRole: globalRoleInput.optional(),
    permissions: z.array(z.enum(['finance', 'users'])).max(2).optional(),
    active: z.boolean().optional(),
  })
  .strict()
  .refine((p) => Object.values(p).some((v) => v !== undefined), 'informe ao menos um campo');

export const membershipInput = z.object({ companyId: uuid, role: companyRoleInput }).strict();

export const feeGenerate = z
  .object({
    /** Competência inicial e final (YYYY-MM). */
    from: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/),
    to: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/),
    companyId: uuid.optional(),
  })
  .strict()
  .refine((g) => g.from <= g.to, { message: 'from deve ser <= to', path: ['from'] });

export const feePay = z.object({ paidAt: isoDate, paidAmount: money, notes: text(2000).optional() }).strict();
export const feePatch = z
  .object({ discount: money.optional(), surcharge: money.optional(), dueDate: isoDate.optional(), notes: text(2000).optional(), status: z.enum(['open', 'cancelled']).optional() })
  .strict()
  .refine((p) => Object.values(p).some((v) => v !== undefined), 'informe ao menos um campo');

export const feeQuery = z.object({
  companyId: uuid.optional(),
  competenceFrom: z.string().regex(/^\d{4}-\d{2}$/).optional(),
  competenceTo: z.string().regex(/^\d{4}-\d{2}$/).optional(),
  status: z.enum(['upcoming', 'pending', 'overdue', 'paid', 'cancelled']).optional(),
});

export const commissionReceive = z.object({ receivedAt: isoDate, receivedAmount: money }).strict();

export const periodQuery = z.object({
  from: isoDate.optional(),
  to: isoDate.optional(),
  companyId: uuid.optional(),
});
export type PeriodQuery = z.output<typeof periodQuery>;
