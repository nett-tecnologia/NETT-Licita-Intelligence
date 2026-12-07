/**
 * Importação do cadastro de habilitação de uma empresa (ADR-026): empresa, cofre de certidões
 * (Document kind=company_certificate) e capacidade financeira (índices do balanço).
 * Idempotente: empresa por CNPJ, documento por (empresa, sha256), capacidade por (empresa, kind, nome).
 * Os PDFs vão para o ObjectStorage (chave privada da empresa); sem storage, grava só hash e tamanho.
 */
import { randomUUID } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import { certificateCategory, cnpj, financialIndicators, isoDate } from '../../contracts';
import type { Db } from '../db';
import { companies, companyCapabilities, documents } from '../db/schema';
import { companyKey, sha256Hex, type ObjectStorage } from '../storage';

export const importManifest = z.object({
  company: z.object({ legalName: z.string().min(1), tradeName: z.string().nullable(), cnpj, size: z.enum(['ME', 'EPP', 'DEMAIS']) }),
  documents: z.array(z.object({
    /** Nome do arquivo dentro da pasta informada ao importador. */
    file: z.string().min(1).refine((f) => !f.includes('/') && !f.includes('\\') && f !== '..', 'só nome de arquivo'),
    title: z.string().min(1),
    category: certificateCategory,
    issuer: z.string().min(1),
    issuedAt: isoDate.nullable(),
    validUntil: isoDate.nullable(),
    defaultValidityDays: z.number().int().positive().nullable().default(null),
    issueUrl: z.url().nullable().default(null),
    /** Rótulo local para ligar a capacidade ao documento de prova. */
    ref: z.string().optional(),
  })),
  financial: z.object({ name: z.string().min(1), indicators: financialIndicators, evidenceRef: z.string().optional() }).nullable(),
});
export type ImportManifest = z.infer<typeof importManifest>;

export type ImportDeps = { db: Db; readFile: (name: string) => Promise<Uint8Array>; storage?: ObjectStorage };

export async function importCompanyQualification({ db, readFile, storage }: ImportDeps, raw: unknown) {
  const m = importManifest.parse(raw);
  const files = await Promise.all(m.documents.map(async (d) => ({ d, body: await readFile(d.file) })));
  for (const { d, body } of files) {
    if (Buffer.from(body.subarray(0, 5)).toString('latin1') !== '%PDF-') throw new Error(`${d.file}: não é PDF`);
  }

  return db.transaction(async (tx) => {
    const [company] = await tx.insert(companies).values(m.company)
      .onConflictDoUpdate({ target: companies.cnpj, set: { legalName: m.company.legalName, tradeName: m.company.tradeName, size: m.company.size, updatedAt: new Date() } })
      .returning({ id: companies.id });
    const companyId = company.id;
    const refs = new Map<string, string>();
    let created = 0;

    for (const { d, body } of files) {
      const sha256 = sha256Hex(body);
      const certificate = { category: d.category, issuer: d.issuer, issuedAt: d.issuedAt, validUntil: d.validUntil, defaultValidityDays: d.defaultValidityDays, issueUrl: d.issueUrl };
      const [existing] = await tx.select({ id: documents.id, storageKey: documents.storageKey }).from(documents)
        .where(and(eq(documents.companyId, companyId), eq(documents.sha256, sha256))).limit(1);
      let storageKey = existing?.storageKey ?? null;
      if (!storageKey && storage) {
        storageKey = companyKey(companyId, randomUUID(), 'pdf');
        await storage.put(storageKey, body, 'application/pdf');
      }
      const values = { title: d.title, certificate, storageKey, updatedAt: new Date() };
      let id = existing?.id;
      if (id) await tx.update(documents).set(values).where(eq(documents.id, id));
      else {
        [{ id }] = await tx.insert(documents).values({
          ...values, companyId, kind: 'company_certificate', origin: 'upload', mimeType: 'application/pdf',
          sizeBytes: body.byteLength, sha256, textStatus: 'pending',
        }).returning({ id: documents.id });
        created++;
      }
      if (d.ref) refs.set(d.ref, id!);
    }

    if (m.financial) {
      const f = m.financial;
      const evidenceDocumentId = f.evidenceRef ? refs.get(f.evidenceRef) ?? null : null;
      if (f.evidenceRef && !evidenceDocumentId) throw new Error(`evidenceRef "${f.evidenceRef}" não corresponde a nenhum documento`);
      const values = { name: f.name, financialIndicators: f.indicators, evidenceDocumentId, active: true, updatedAt: new Date(), description: `Índices do exercício encerrado em ${f.indicators.referenceDate}` };
      const [cap] = await tx.select({ id: companyCapabilities.id }).from(companyCapabilities)
        .where(and(eq(companyCapabilities.companyId, companyId), eq(companyCapabilities.kind, 'financial_capacity'), eq(companyCapabilities.name, f.name))).limit(1);
      if (cap) await tx.update(companyCapabilities).set(values).where(eq(companyCapabilities.id, cap.id));
      else await tx.insert(companyCapabilities).values({ ...values, companyId, kind: 'financial_capacity' });
    }
    return { companyId, documents: files.length, created };
  });
}
