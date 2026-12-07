/**
 * Importa o cadastro de habilitação de uma empresa (certidões + índices). Usa DATABASE_URL e, se houver
 * S3_ENDPOINT/S3_BUCKET, envia os PDFs ao ObjectStorage.
 *
 *   npm run company:import -- --manifest ./nett.json --dir ./pasta-com-os-pdfs
 *
 * O manifesto e os PDFs NUNCA vão para o Git (AGENTS.md). Modelo: scripts/company/manifest.example.json
 */
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { closeDb, getDb } from '../../src/server/db';
import { getStorage } from '../../src/server/storage';
import { importCompanyQualification } from '../../src/server/profiles/company-import';

async function main() {
  const { values: a } = parseArgs({ options: { manifest: { type: 'string' }, dir: { type: 'string' }, 'no-upload': { type: 'boolean', default: false } } });
  if (!a.manifest || !a.dir) throw new Error('--manifest e --dir obrigatórios');
  const dir = a.dir;
  const storage = !a['no-upload'] && process.env.S3_BUCKET ? getStorage() : undefined;
  if (!storage) console.warn('[company:import] sem envio ao storage: grava só hash e tamanho dos PDFs');
  const r = await importCompanyQualification(
    { db: getDb(), storage, readFile: async (f) => new Uint8Array(await readFile(join(dir, f))) },
    JSON.parse(await readFile(a.manifest, 'utf8')),
  );
  console.log(`[company:import] empresa ${r.companyId}: ${r.documents} documentos (${r.created} novos)`);
}

main()
  .catch((e) => { console.error('[company:import]', e instanceof Error ? e.message : e); process.exitCode = 1; })
  .finally(() => closeDb());
