import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { squadPreview } from '@/lib/server/sandbox/preview';
import { RoomJump } from './room-jump';
export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
type Props = { params: Promise<{ roomId: string }> };
export async function generateMetadata({ params }: Props): Promise<Metadata> {
  try {
    const { roomId } = await params, room = await squadPreview(roomId);
    const description = `${room.draft.picks.map((p) => p.label).join(' · ')} | ${room.members} members · virtual Sandbox round`;
    return { title: `${room.title} · Gambo`, description, robots: { index: false, follow: false },
      metadataBase: new URL('http://127.0.0.1:3010'), openGraph: { title: `${room.title} · ${room.members} members`, description, type: 'website' } };
  } catch { return { title: 'Squad room unavailable', robots: { index: false, follow: false } }; }
}
export default async function Page({ params }: Props) {
  const { roomId } = await params;
  let room; try { room = await squadPreview(roomId); } catch { notFound(); }
  return <main style={{ minHeight: '100vh', background: '#153c2b', color: '#edffde', padding: 40, fontFamily: 'sans-serif' }}>
    <h1>{room.title}</h1><p>{room.members} members · revision {room.revision} · Sandbox / virtual funds</p>
    {room.draft.picks.map((pick) => <p key={`${pick.leg.marketId}:${pick.leg.outcomeIndex}`}>{pick.label}</p>)}
    <RoomJump id={roomId} />
  </main>;
}
