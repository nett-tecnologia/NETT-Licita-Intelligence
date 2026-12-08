import type { Metadata } from 'next';
import { DashboardGeral } from '@/components/consultoria/dashboard-geral';
import { exigir } from '../acesso-servidor';

export const metadata: Metadata = { title: 'Dashboard geral' };

export default async function Page() {
  await exigir((a) => a.carteira);
  return <DashboardGeral />;
}
