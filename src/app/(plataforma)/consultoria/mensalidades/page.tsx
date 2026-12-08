import type { Metadata } from 'next';
import { Suspense } from 'react';
import { MensalidadesView } from '@/components/consultoria/financeiro';
import { exigir } from '../../acesso-servidor';

export const metadata: Metadata = { title: 'Mensalidades' };

export default async function Page() {
  await exigir((x) => x.financeiro);
  return <Suspense><MensalidadesView /></Suspense>;
}
