import type { Metadata } from 'next';
import { Suspense } from 'react';
import { LicitacoesView } from '@/components/consultoria/financeiro';
import { exigir } from '../../acesso-servidor';

export const metadata: Metadata = { title: 'Licitações' };

export default async function Page() {
  await exigir((x) => x.interno);
  return <Suspense><LicitacoesView /></Suspense>;
}
