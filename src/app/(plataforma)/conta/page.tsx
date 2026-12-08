import type { Metadata } from 'next';
import { ContaView } from '@/components/cliente/paginas';
import { exigir } from '../acesso-servidor';

export const metadata: Metadata = { title: 'Conta' };

export default async function Page() {
  await exigir((a) => true);
  return <ContaView />;
}
