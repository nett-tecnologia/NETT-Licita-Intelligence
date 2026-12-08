'use client';

import { campoClasse, rotuloClasse } from './base';

/** Condição comercial: cobrança e comissão. Nada é preenchido por padrão (não assumir valores). */
export type CondicaoForm = {
  validFrom: string; billingModel: 'monthly' | 'none' | 'custom'; monthlyFee: string; dueDay: string;
  commissionModel: 'percent' | 'fixed' | 'percent_plus_fixed' | 'none'; commissionPercent: string; commissionBase: '' | 'won_value' | 'estimated_value';
  commissionFixed: string; commissionDueDays: string; billingRules: string; notes: string;
};

export const condicaoVazia = (): CondicaoForm => ({
  validFrom: new Date().toISOString().slice(0, 10), billingModel: 'monthly', monthlyFee: '', dueDay: '', commissionModel: 'percent', commissionPercent: '',
  commissionBase: '', commissionFixed: '', commissionDueDays: '', billingRules: '', notes: '',
});

const dec = (v: string) => (v.trim() ? v.trim().replace(/\./g, '').replace(',', '.') : null);
const int = (v: string) => (v.trim() ? Number(v) : null);

export const condicaoParaApi = (c: CondicaoForm) => ({
  validFrom: c.validFrom, billingModel: c.billingModel, monthlyFee: c.billingModel === 'monthly' ? dec(c.monthlyFee) : null, dueDay: c.billingModel === 'monthly' ? int(c.dueDay) : null,
  commissionModel: c.commissionModel,
  commissionPercent: c.commissionModel === 'percent' || c.commissionModel === 'percent_plus_fixed' ? dec(c.commissionPercent) : null,
  commissionBase: c.commissionModel === 'percent' || c.commissionModel === 'percent_plus_fixed' ? c.commissionBase || null : null,
  commissionFixed: c.commissionModel === 'fixed' || c.commissionModel === 'percent_plus_fixed' ? dec(c.commissionFixed) : null,
  commissionDueDays: c.commissionModel === 'none' ? null : int(c.commissionDueDays), billingRules: c.billingRules, notes: c.notes,
});

export function FormCondicao({ f, set }: { f: CondicaoForm; set: (f: CondicaoForm) => void }) {
  const pct = f.commissionModel === 'percent' || f.commissionModel === 'percent_plus_fixed';
  const fixo = f.commissionModel === 'fixed' || f.commissionModel === 'percent_plus_fixed';
  const campo = (k: keyof CondicaoForm, rot: string, extra: React.InputHTMLAttributes<HTMLInputElement> = {}) => (
    <label className={rotuloClasse}>
      {rot}
      <input value={f[k]} onChange={(e) => set({ ...f, [k]: e.target.value })} className={campoClasse} {...extra} />
    </label>
  );
  return (
    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
      {campo('validFrom', 'Vigência a partir de *', { type: 'date', required: true })}
      <label className={rotuloClasse}>
        Modelo de cobrança
        <select value={f.billingModel} onChange={(e) => set({ ...f, billingModel: e.target.value as CondicaoForm['billingModel'] })} className={campoClasse}>
          <option value="monthly">Mensalidade</option><option value="custom">Personalizado (sem mensalidade automática)</option><option value="none">Sem cobrança recorrente</option>
        </select>
      </label>
      {f.billingModel === 'monthly' ? (
        <>
          {campo('monthlyFee', 'Valor da mensalidade (R$) *', { inputMode: 'decimal', required: true, placeholder: '0,00' })}
          {campo('dueDay', 'Dia de vencimento (1–28) *', { type: 'number', min: 1, max: 28, required: true })}
        </>
      ) : null}
      <label className={rotuloClasse}>
        Modelo de comissão
        <select value={f.commissionModel} onChange={(e) => set({ ...f, commissionModel: e.target.value as CondicaoForm['commissionModel'] })} className={campoClasse}>
          <option value="percent">Percentual</option><option value="fixed">Valor fixo por licitação ganha</option><option value="percent_plus_fixed">Percentual + valor fixo</option><option value="none">Sem comissão</option>
        </select>
      </label>
      {pct ? (
        <>
          {campo('commissionPercent', 'Percentual acordado (%) *', { inputMode: 'decimal', required: true, placeholder: '0,00' })}
          <label className={rotuloClasse}>
            Base de cálculo *
            <select value={f.commissionBase} required onChange={(e) => set({ ...f, commissionBase: e.target.value as CondicaoForm['commissionBase'] })} className={campoClasse}>
              <option value="">— escolha —</option><option value="won_value">Valor ganho (informado no pipeline)</option><option value="estimated_value">Valor estimado do edital</option>
            </select>
          </label>
        </>
      ) : null}
      {fixo ? campo('commissionFixed', 'Valor fixo (R$) *', { inputMode: 'decimal', required: true, placeholder: '0,00' }) : null}
      {f.commissionModel !== 'none' ? campo('commissionDueDays', 'Prazo p/ receber a comissão (dias)', { type: 'number', min: 0 }) : null}
      <label className={`${rotuloClasse} sm:col-span-2`}>
        Regras específicas de cobrança
        <textarea value={f.billingRules} onChange={(e) => set({ ...f, billingRules: e.target.value })} rows={2} className={`${campoClasse} h-auto py-2`} />
      </label>
      <label className={`${rotuloClasse} sm:col-span-2`}>
        Observações contratuais
        <textarea value={f.notes} onChange={(e) => set({ ...f, notes: e.target.value })} rows={2} className={`${campoClasse} h-auto py-2`} />
      </label>
    </div>
  );
}
