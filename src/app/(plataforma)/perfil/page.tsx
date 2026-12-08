import type { Metadata } from 'next';
import { exigir } from '../acesso-servidor';
import { PerfilView } from '@/components/plataforma/perfil-view';

export const metadata: Metadata = { title: 'Perfil e filtros' };

export default async function PerfilPage() {
  await exigir((a) => a.usaRadar);
  return <PerfilView />;
}
