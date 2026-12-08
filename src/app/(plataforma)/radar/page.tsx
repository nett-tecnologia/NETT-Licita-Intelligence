import type { Metadata } from 'next';
import { exigir } from '../acesso-servidor';
import { RadarView } from '@/components/plataforma/radar-view';

export const metadata: Metadata = { title: 'Radar de editais' };

export default async function RadarPage() {
  await exigir((a) => a.usaRadar);
  return <RadarView />;
}
