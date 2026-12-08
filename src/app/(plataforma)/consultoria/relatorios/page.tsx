import type { Metadata } from 'next';
import { Suspense } from 'react';
import { RelatoriosView } from '@/components/consultoria/financeiro';
import { exigir } from '../../acesso-servidor';

export const metadata: Metadata = { title: 'Relatórios' };

export default async function Page() {
  const a = await exigir((x) => x.interno);
  return <Suspense><RelatoriosView financeiro={a.financeiro} /></Suspense>;
}
