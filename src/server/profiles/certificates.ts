/**
 * Cofre de certidões (T-406, parte; ADR-026 opção b): Document(kind=company_certificate) por empresa,
 * com o PDF no ObjectStorage privado (`companies/<cid>/<uuid>.pdf`). Usado pela habilitação por regras.
 * Handlers com dependências injetadas (como /search-profiles); rotas em /api/v1/companies/{cid}/certificates.
 * Papéis: GET e download = viewer; POST e DELETE = consultant. Toda escrita é auditada.
 */
import { randomUUID } from 'node:crypto';
import { and, desc, eq } from 'drizzle-orm';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { certificateCategory, isoDate } from '../../contracts';
import { recordAudit } from '../audit';
import type { CompanyRole } from '../auth/guard';
import type { Session } from '../auth/session';
import type { Db } from '../db';
import { companyCapabilities, documents } from '../db/schema';
import { conflict, HttpError, notFound, unprocessable } from '../http/errors';
import { requestContext } from '../http/request';
import { companyKey, sha256Hex, type ObjectStorage } from '../storage';

export const MAX_CERTIFICATE_BYTES = 15 * 1024 * 1024;

export const certificateMeta = z.object({
  title: z.string().trim().min(1).max(200),
  category: certificateCategory,
  issuer: z.string().trim().min(1).max(200),
  issuedAt: isoDate.nullable(),
  validUntil: isoDate.nullable(),
  defaultValidityDays: z.coerce.number().int().positive().max(3650).nullable(),
  issueUrl: z.url().refine((u) => u.startsWith('https://') || u.startsWith('http://'), 'URL http(s)').nullable(),
}).refine((m) => !m.issuedAt || !m.validUntil || m.issuedAt <= m.validUntil, { message: 'validade anterior à emissão', path: ['validUntil'] });

export type CertificateView = {
  id: string;
  title: string;
  category: z.infer<typeof certificateCategory>;
  issuer: string;
  issuedAt: string | null;
  validUntil: string | null;
  defaultValidityDays: number | null;
  issueUrl: string | null;
  sizeBytes: number | null;
  hasFile: boolean;
  createdAt: string;
};

type Row = typeof documents.$inferSelect;
const view = (d: Row): CertificateView => ({
  id: d.id, title: d.title, category: d.certificate!.category, issuer: d.certificate!.issuer,
  issuedAt: d.certificate!.issuedAt, validUntil: d.certificate!.validUntil, defaultValidityDays: d.certificate!.defaultValidityDays,
  issueUrl: d.certificate!.issueUrl, sizeBytes: d.sizeBytes, hasFile: d.storageKey !== null, createdAt: d.createdAt.toISOString(),
});

export type CertificatesDeps = {
  db: () => Db;
  storage: () => ObjectStorage;
  requireSession: () => Promise<Session>;
  authorize: (session: Session, companyId: string, minRole: CompanyRole) => Promise<unknown>;
};
type CollectionCtx = { params: Promise<{ companyId: string }> };
type ItemCtx = { params: Promise<{ companyId: string; id: string }> };

const blank = (v: FormDataEntryValue | null) => (typeof v === 'string' && v.trim() !== '' ? v.trim() : null);

export function certificatesHandlers(deps: CertificatesDeps) {
  const guard = async (ctx: { params: Promise<{ companyId: string }> }, minRole: CompanyRole) => {
    const session = await deps.requireSession();
    const { companyId } = await ctx.params;
    await deps.authorize(session, companyId, minRole);
    return { session, companyId };
  };
  const find = async (companyId: string, id: string) => {
    if (!z.uuid().safeParse(id).success) throw notFound();
    const [d] = await deps.db().select().from(documents)
      .where(and(eq(documents.id, id), eq(documents.companyId, companyId), eq(documents.kind, 'company_certificate'))).limit(1);
    if (!d) throw notFound();
    return d;
  };

  return {
    list: async (_request: Request, ctx: CollectionCtx): Promise<Response> => {
      const { companyId } = await guard(ctx, 'viewer');
      const rows = await deps.db().select().from(documents)
        .where(and(eq(documents.companyId, companyId), eq(documents.kind, 'company_certificate')))
        .orderBy(desc(documents.createdAt)).limit(500);
      return NextResponse.json({ data: rows.map(view) });
    },

    /** multipart/form-data: file (PDF) + title, category, issuer, issuedAt, validUntil, defaultValidityDays, issueUrl. */
    create: async (request: Request, ctx: CollectionCtx): Promise<Response> => {
      const { session, companyId } = await guard(ctx, 'consultant');
      if (Number(request.headers.get('content-length') ?? 0) > MAX_CERTIFICATE_BYTES + 64 * 1024) throw new HttpError('PAYLOAD_TOO_LARGE', 413, 'Arquivo maior que 15 MB.');
      const form = await request.formData().catch(() => null);
      if (!form) throw unprocessable('Envie o formulário com o arquivo.');
      const meta = certificateMeta.safeParse({
        title: form.get('title'), category: form.get('category'), issuer: form.get('issuer'),
        issuedAt: blank(form.get('issuedAt')), validUntil: blank(form.get('validUntil')),
        defaultValidityDays: blank(form.get('defaultValidityDays')), issueUrl: blank(form.get('issueUrl')),
      });
      if (!meta.success) throw unprocessable('Dados inválidos.', meta.error.issues.slice(0, 10).map((i) => ({ path: i.path.join('.'), message: i.message })));
      const file = form.get('file');
      if (!(file instanceof File) || file.size === 0) throw unprocessable('Anexe o PDF da certidão.');
      if (file.size > MAX_CERTIFICATE_BYTES) throw new HttpError('PAYLOAD_TOO_LARGE', 413, 'Arquivo maior que 15 MB.');
      const body = new Uint8Array(await file.arrayBuffer());
      if (Buffer.from(body.subarray(0, 5)).toString('latin1') !== '%PDF-') throw unprocessable('O arquivo não é um PDF.');

      const db = deps.db();
      const sha256 = sha256Hex(body);
      const [dup] = await db.select({ id: documents.id }).from(documents).where(and(eq(documents.companyId, companyId), eq(documents.sha256, sha256))).limit(1);
      if (dup) throw conflict('Este arquivo já está no cofre.', { id: dup.id });

      const storageKey = companyKey(companyId, randomUUID(), 'pdf');
      await deps.storage().put(storageKey, body, 'application/pdf');
      const m = meta.data;
      const row = await db.transaction(async (tx) => {
        const [d] = await tx.insert(documents).values({
          companyId, kind: 'company_certificate', origin: 'upload', title: m.title, storageKey, mimeType: 'application/pdf',
          sizeBytes: body.byteLength, sha256, textStatus: 'pending', uploadedByUserId: session.user.id,
          certificate: { category: m.category, issuer: m.issuer, issuedAt: m.issuedAt, validUntil: m.validUntil, defaultValidityDays: m.defaultValidityDays, issueUrl: m.issueUrl },
        }).returning();
        await recordAudit(tx, { action: 'certificate.uploaded', outcome: 'success', actorUserId: session.user.id, companyId, entityType: 'document', entityId: d!.id, ...requestContext(request), metadata: { category: m.category, validUntil: m.validUntil } });
        return d!;
      });
      return NextResponse.json(view(row), { status: 201 });
    },

    remove: async (request: Request, ctx: ItemCtx): Promise<Response> => {
      const { session, companyId } = await guard(ctx, 'consultant');
      const d = await find(companyId, (await ctx.params).id);
      await deps.db().transaction(async (tx) => {
        // Capacidade que usava a certidão como prova perde o vínculo (fica "declarada").
        await tx.update(companyCapabilities).set({ evidenceDocumentId: null, updatedAt: new Date() })
          .where(and(eq(companyCapabilities.companyId, companyId), eq(companyCapabilities.evidenceDocumentId, d.id)));
        await tx.delete(documents).where(eq(documents.id, d.id));
        await recordAudit(tx, { action: 'certificate.deleted', outcome: 'success', actorUserId: session.user.id, companyId, entityType: 'document', entityId: d.id, ...requestContext(request), metadata: { title: d.title } });
      });
      return new NextResponse(null, { status: 204 });
    },

    /** Redireciona para URL assinada (5 min), emitida só depois da authz. */
    download: async (request: Request, ctx: ItemCtx): Promise<Response> => {
      const { session, companyId } = await guard(ctx, 'viewer');
      const d = await find(companyId, (await ctx.params).id);
      if (!d.storageKey) throw notFound('Certidão sem arquivo.');
      const url = await deps.storage().signedUrl(d.storageKey, 300);
      await recordAudit(deps.db(), { action: 'certificate.downloaded', outcome: 'success', actorUserId: session.user.id, companyId, entityType: 'document', entityId: d.id, ...requestContext(request) });
      return NextResponse.redirect(url, 302);
    },
  };
}
