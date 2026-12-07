/**
 * T-302 — `document.extract`: texto por página de um PDF já baixado (T-203), sem IA.
 * Páginas em `<chave sem extensão>.text/<n>.txt` (mesma partição pública/privada do arquivo).
 * `textStorageKey` guarda esse prefixo. Idempotente: documento já extraído não é refeito.
 */
import { eq } from 'drizzle-orm';
import { extractDocument } from '../../lib/pdf/extract';
import { AppError } from '../../lib/errors';
import type { Db } from '../db';
import { documents } from '../db/schema';
import type { ObjectStorage } from '../storage';

/** Abaixo disso o PDF é tratado como digitalizado (sem camada de texto). */
export const MIN_TEXT_CHARS = 200;

export const textPrefix = (storageKey: string) => `${storageKey.replace(/\.[a-z0-9]{1,10}$/, '')}.text`;
const pageKey = (prefix: string, page: number) => `${prefix}/${page}.txt`;

export type ExtractDeps = { db: Db; storage: ObjectStorage; onExtracted?: (doc: { id: string; opportunityId: string | null }) => Promise<unknown> };

export type ExtractOutcome = 'extracted' | 'no_text_layer' | 'error' | 'already' | 'missing';

export async function extractDocumentText(deps: ExtractDeps, documentId: string): Promise<ExtractOutcome> {
  const [doc] = await deps.db.select().from(documents).where(eq(documents.id, documentId)).limit(1);
  if (!doc || !doc.storageKey) return 'missing';
  if (doc.textStatus === 'extracted' || doc.textStatus === 'no_text_layer') return 'already';
  if (doc.mimeType !== 'application/pdf') return 'missing';

  const body = await deps.storage.get(doc.storageKey);
  let pages;
  try {
    pages = (await extractDocument(Buffer.from(body))).pages;
  } catch (e) {
    if (!(e instanceof AppError)) throw e; // falha transitória: retentativa da fila
    await deps.db.update(documents).set({ textStatus: 'error', updatedAt: new Date() }).where(eq(documents.id, doc.id));
    console.warn(`[document.extract] ${doc.id}: ${e.code}`);
    return 'error';
  }
  const total = pages.reduce((n, p) => n + p.chars, 0);
  const prefix = textPrefix(doc.storageKey);
  if (total >= MIN_TEXT_CHARS) {
    for (const p of pages) await deps.storage.put(pageKey(prefix, p.page), new TextEncoder().encode(p.text), 'text/plain; charset=utf-8');
  }
  const status = total >= MIN_TEXT_CHARS ? 'extracted' : 'no_text_layer';
  await deps.db.update(documents).set({
    textStatus: status, pageCount: pages.length, textStorageKey: status === 'extracted' ? prefix : null, updatedAt: new Date(),
  }).where(eq(documents.id, doc.id));
  if (status === 'extracted') await deps.onExtracted?.({ id: doc.id, opportunityId: doc.opportunityId });
  return status;
}

/** Lê o texto paginado de um documento extraído (entrada do motor de habilitação). */
export async function readPages(storage: ObjectStorage, doc: { textStorageKey: string | null; pageCount: number | null }) {
  if (!doc.textStorageKey || !doc.pageCount) return [];
  const pages: { page: number; text: string }[] = [];
  for (let n = 1; n <= doc.pageCount; n++) {
    pages.push({ page: n, text: new TextDecoder().decode(await storage.get(pageKey(doc.textStorageKey, n))) });
  }
  return pages;
}
