/** T-205 — unidade (sem rede). Amostras REAIS da API de dados abertos (12/2026) em __fixtures__. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import reais from './__fixtures__/contratacoes-reais.json';
import { ComprasGovConnector } from './connector';

const c = new ComprasGovConnector({ modalities: [3, 5], now: () => new Date('2026-12-02T15:00:00Z'), since: new Date('2026-12-01T15:00:00Z') });

test('normaliza na MESMA chave canônica do PNCP (ADR-020) e no formato do contrato', () => {
  for (const r of reais) {
    const n = c.normalize({ contratacao: r });
    if ('skip' in n) throw new Error(n.skip);
    const [cnpj, , resto] = r.numeroControlePNCP.split('-');
    const [seq, ano] = resto!.split('/');
    assert.equal(n.opportunity.canonicalKey, `pncp:${cnpj}-${ano}-${Number(seq)}`);
    assert.equal(n.opportunity.agencyCnpj, r.orgaoEntidadeCnpj);
    assert.equal(n.opportunity.modalityCode, r.modalidadeIdPncp, 'modalidade no código do PNCP');
    assert.equal(n.items.length, 0, 'sem itens: vêm do PNCP');
  }
});

test('sem número de controle ou payload inválido → skip', () => {
  const { numeroControlePNCP: _, ...sem } = reais[0]!;
  assert.ok('skip' in c.normalize({ contratacao: sem }));
  assert.ok('skip' in c.normalize({ outra: 1 }));
});

test('fetchPage: filtra excluídas e sem controle; cursor página → modalidade → dia', async () => {
  const urls: string[] = [];
  const f = new ComprasGovConnector({
    modalities: [3, 5], now: () => new Date('2026-12-02T15:00:00Z'), since: new Date('2026-12-01T15:00:00Z'),
    fetchJson: async (u) => (urls.push(u), { totalPaginas: 2, resultado: [reais[0], { ...reais[1], contratacaoExcluida: true }, { ...reais[2], numeroControlePNCP: null }] }),
  });
  const p = await f.fetchPage(null);
  assert.equal(p.records.length, 1);
  assert.equal(p.records[0]!.externalId, reais[0]!.numeroControlePNCP);
  assert.match(urls[0]!, /codigoModalidade=3/);
  assert.match(urls[0]!, /dataPublicacaoPncpInicial=2026-12-01/);
  assert.deepEqual(p.nextCursor, { v: 1, day: '2026-12-01', until: '2026-12-02', modalities: [3, 5], modalityIndex: 0, page: 2 });
  const ult = f.advance({ ...p.nextCursor!, page: 2, modalityIndex: 1, day: '2026-12-02' }, 2);
  assert.equal(ult, null);
  assert.deepEqual(f.advance({ ...p.nextCursor!, page: 2, modalityIndex: 1 }, 2), { ...p.nextCursor!, day: '2026-12-02', modalityIndex: 0, page: 1 });
});
