import type { Metadata } from 'next';
import { UsuariosConsultoria } from '@/components/consultoria/usuarios';
import { exigir } from '../../acesso-servidor';

export const metadata: Metadata = { title: 'Usuários' };

export default async function Page() {
  await exigir((a) => a.gestaoUsuarios);
  return <UsuariosConsultoria />;
}
