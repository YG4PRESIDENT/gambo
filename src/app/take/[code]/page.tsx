import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { GamboApp } from '@/components/gambo-app';
import { decodeTake } from '@/lib/takes';

type Props = { params: Promise<{ code: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { code } = await params;
  const take = decodeTake(code);
  return {
    title: take ? `${take.text.slice(0, 100)} — Gambo` : 'Take not found — Gambo',
    description: 'A friend has a take. Open to see the exact picks and refreshed market data. This is an opinion, not a placed bet.',
    robots: { index: false, follow: false },
    referrer: 'no-referrer',
  };
}

export default async function SharedTakePage({ params }: Props) {
  const { code } = await params;
  const take = decodeTake(code);
  if (!take) notFound();
  return <GamboApp shared={take} />;
}
