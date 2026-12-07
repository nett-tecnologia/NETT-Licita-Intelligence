/**
 * T-203 — `document.fetch`: baixa um documento público da fonte e guarda no ObjectStorage.
 *
 * Segurança (anti-SSRF): só HTTPS de hosts do PNCP (`urlDocumentoPermitida`), redirecionamentos
 * seguidos manualmente e reverificados a cada salto (máx. 3), limite de tamanho lido em fluxo,
 * tempo máximo por download. Idempotente: documento com storageKey/sha256 não é baixado de novo.
 * Em seguida enfileira `document.extract` (só PDF; outros formatos ficam guardados, sem texto).
 */
import { eq } from 'drizzle-orm';
import type { Db } from '../../db';
import { documents } from '../../db/schema';
import { publicKey, sha256Hex, type ObjectStorage } from '../../storage';
import { urlDocumentoPermitida } from '../pncp/normalize';

export const FETCH_LIMITS = { maxBytes: 50 * 1024 * 1024, timeoutMs: 60_000, maxRedirects: 3 };

export class FetchRejected extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'FetchRejected';
  }
}

type Fetcher = (url: string, init: RequestInit) => Promise<Response>;

export type FetchDeps = {
  db: Db;
  storage: ObjectStorage;
  enqueueExtract: (documentId: string) => Promise<unknown>;
  fetcher?: Fetcher;
  limits?: Partial<typeof FETCH_LIMITS>;
  isAllowed?: (url: string) => boolean;
};

const EXT_BY_MIME: Record<string, string> = {
  'application/pdf': 'pdf',
  'application/zip': 'zip',
  'application/x-zip-compressed': 'zip',
  'application/msword': 'doc',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
};

/** MIME pelo conteúdo (assinatura), não pelo cabeçalho do servidor. */
export function sniffMime(body: Uint8Array, declared: string | null): string {
  const head = Buffer.from(body.subarray(0, 8)).toString('latin1');
  if (head.startsWith('%PDF-')) return 'application/pdf';
  if (head.startsWith('PK\u0003\u0004')) {
    return declared?.includes('wordprocessingml') ? 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' : 'application/zip';
  }
  if (head.startsWith('\u00d0\u00cf\u0011\u00e0')) return 'application/msword';
  return 'application/octet-stream';
}

/** Baixa com limites. Exportado para teste. */
export async function download(url: string, deps: Pick<FetchDeps, 'fetcher' | 'limits' | 'isAllowed'>) {
  const lim = { ...FETCH_LIMITS, ...deps.limits };
  const allowed = deps.isAllowed ?? urlDocumentoPermitida;
  const fetcher = deps.fetcher ?? ((u, i) => fetch(u, i));
  const signal = AbortSignal.timeout(lim.timeoutMs);
  let current = url;
  for (let hop = 0; ; hop++) {
    if (!allowed(current)) throw new FetchRejected(`URL fora da lista permitida: ${new URL(current).host}`);
    const res = await fetcher(current, { redirect: 'manual', signal, headers: { accept: '*/*' } });
    if (res.status >= 300 && res.status < 400) {
      const loc = res.headers.get('location');
      if (!loc || hop >= lim.maxRedirects) throw new FetchRejected('Redirecionamentos demais ou sem destino');
      current = new URL(loc, current).toString();
      continue;
    }
    if (!res.ok || !res.body) throw new Error(`HTTP ${res.status} ao baixar documento`);
    const declaredLen = Number(res.headers.get('content-length') ?? '0');
    if (declaredLen > lim.maxBytes) throw new FetchRejected(`Documento maior que o limite (${declaredLen} bytes)`);
    const chunks: Uint8Array[] = [];
    let total = 0;
    const reader = res.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > lim.maxBytes) {
        await reader.cancel();
        throw new FetchRejected('Documento maior que o limite');
      }
      chunks.push(value);
    }
    const body = new Uint8Array(total);
    let off = 0;
    for (const c of chunks) {
      body.set(c, off);
      off += c.byteLength;
    }
    return { body, declaredMime: res.headers.get('content-type') };
  }
}

export type FetchOutcome = 'fetched' | 'already' | 'rejected' | 'duplicate' | 'missing';

export async function fetchDocument(deps: FetchDeps, documentId: string): Promise<FetchOutcome> {
  const [doc] = await deps.db.select().from(documents).where(eq(documents.id, documentId)).limit(1);
  if (!doc || doc.companyId !== null || !doc.opportunityId || !doc.sourceUrl) return 'missing';
  if (doc.storageKey || doc.sha256) return 'already';

  let got;
  try {
    got = await download(doc.sourceUrl, deps);
  } catch (e) {
    if (e instanceof FetchRejected) {
      // Recusa definitiva (sem retentativa): fica registrada no documento.
      await deps.db.update(documents).set({ textStatus: 'error', fetchedAt: new Date(), updatedAt: new Date() }).where(eq(documents.id, doc.id));
      console.warn(`[document.fetch] ${doc.id} recusado: ${e.message}`);
      return 'rejected';
    }
    throw e;
  }
  const mimeType = sniffMime(got.body, got.declaredMime);
  const sha256 = sha256Hex(got.body);
  const key = publicKey(doc.opportunityId, sha256, EXT_BY_MIME[mimeType] ?? 'bin');

  // Mesmo arquivo publicado duas vezes na mesma oportunidade: a chave já pertence a outro documento.
  const [owner] = await deps.db.select({ id: documents.id }).from(documents).where(eq(documents.storageKey, key)).limit(1);
  if (owner && owner.id !== doc.id) {
    await deps.db.update(documents).set({ sha256, sizeBytes: got.body.byteLength, mimeType, textStatus: 'error', fetchedAt: new Date(), updatedAt: new Date() }).where(eq(documents.id, doc.id));
    return 'duplicate';
  }
  await deps.storage.put(key, got.body, mimeType);
  await deps.db.update(documents).set({
    storageKey: key, sha256, sizeBytes: got.body.byteLength, mimeType,
    textStatus: mimeType === 'application/pdf' ? 'pending' : 'no_text_layer',
    fetchedAt: new Date(), updatedAt: new Date(),
  }).where(eq(documents.id, doc.id));
  if (mimeType === 'application/pdf') await deps.enqueueExtract(doc.id);
  return 'fetched';
}

