import { ImageResponse } from 'next/og';
import { squadPreview } from '@/lib/server/sandbox/preview';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const alt = 'Gambo Squad Room — exact picks, reference multiplier and member count';
export const size = { width: 1200, height: 630 };
export const contentType = 'image/png';
export default async function Image({ params }: { params: Promise<{ roomId: string }> }) {
  const room = await squadPreview((await params).roomId);
  const odds = room.draft.referenceMultiplierPpm ? `${(Number(room.draft.referenceMultiplierPpm) / 1000000).toFixed(2)}×` : '—';
  return new ImageResponse(<div style={{ display: 'flex', flexDirection: 'column', width: '100%', height: '100%', background: '#173c2e', color: '#edffdc', padding: '52px', justifyContent: 'space-between' }}>
    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 26, letterSpacing: 3 }}><div>GAMBO / SQUADS</div><div style={{ display: 'flex' }}>{room.members} MEMBERS</div></div>
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}><div style={{ fontSize: 54, fontWeight: 800 }}>{room.title}</div>{room.draft.picks.slice(0, 4).map((pick) => <div key={`${pick.leg.marketId}:${pick.leg.outcomeIndex}`} style={{ fontSize: 27, color: '#c4ddaf' }}>{pick.label}</div>)}</div>
    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}><div style={{ fontSize: 72, color: '#bdf394', fontWeight: 900 }}>{odds}</div><div style={{ fontSize: 24 }}>Reference multiplier · Sandbox virtual funds</div></div>
  </div>, { ...size, headers: { 'Cache-Control': 'no-store' } });
}
