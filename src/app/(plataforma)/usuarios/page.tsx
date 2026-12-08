import type { Metadata } from 'next';
import { UsuariosEmpresa } from '@/components/cliente/paginas';
import { exigir } from '../acesso-servidor';

export const metadata: Metadata = { title: 'Usuários' };

export default async function Page() {
  await exigir((a) => a.adminCliente);
  return <UsuariosEmpresa />;
}
