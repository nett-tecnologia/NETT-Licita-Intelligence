import type { Metadata } from 'next';
import { Suspense } from 'react';
import { FinanceiroView } from '@/components/consultoria/financeiro';
import { exigir } from '../../acesso-servidor';

export const metadata: Metadata = { title: 'Financeiro' };

export default async function Page() {
  await exigir((x) => x.financeiro);
  return <Suspense><FinanceiroView /></Suspense>;
}
