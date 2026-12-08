import type { Metadata } from 'next';
import { ClientesView } from '@/components/consultoria/clientes';
import { exigir } from '../../acesso-servidor';

export const metadata: Metadata = { title: 'Clientes' };

export default async function Page() {
  await exigir((a) => a.interno);
  return <ClientesView />;
}
