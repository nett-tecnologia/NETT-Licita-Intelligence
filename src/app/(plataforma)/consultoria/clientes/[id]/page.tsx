import type { Metadata } from 'next';
import { ClienteDetalhe } from '@/components/consultoria/cliente-detalhe';
import { exigir } from '../../../acesso-servidor';

export const metadata: Metadata = { title: 'Cliente' };

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  await exigir((a) => a.interno);
  return <ClienteDetalhe id={(await params).id} />;
}
