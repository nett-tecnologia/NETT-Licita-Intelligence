import type { Metadata } from 'next';
import { TrocarSenhaView } from '@/components/sessao/trocar-senha-view';

export const metadata: Metadata = { title: 'Trocar senha' };

export default function TrocarSenhaPage() {
  return <TrocarSenhaView />;
}
