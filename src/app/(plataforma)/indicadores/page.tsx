import type { Metadata } from 'next';
import { IndicadoresCliente } from '@/components/cliente/paginas';
import { exigir } from '../acesso-servidor';

export const metadata: Metadata = { title: 'Indicadores' };

export default async function Page() {
  await exigir((a) => true);
  return <IndicadoresCliente />;
}
