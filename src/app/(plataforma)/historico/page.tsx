import type { Metadata } from 'next';
import { HistoricoCliente } from '@/components/cliente/paginas';
import { exigir } from '../acesso-servidor';

export const metadata: Metadata = { title: 'Histórico' };

export default async function Page() {
  await exigir((a) => true);
  return <HistoricoCliente />;
}
