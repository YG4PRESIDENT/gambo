import { ImageResponse } from 'next/og';
import { decodeTake } from '@/lib/takes';

export const runtime = 'nodejs';
export const alt = 'A take on Gambo. An opinion, not a placed bet.';
export const size = { width: 1200, height: 630 };
export const contentType = 'image/png';

export default async function Image({ params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  const take = decodeTake(code);
  return new ImageResponse(<div style={{ display: 'flex', flexDirection: 'column', justifyContent: 'space-between', width: '100%', height: '100%', background: '#17200f', padding: '58px 68px', color: '#f0f0e5', fontFamily: 'sans-serif' }}>
    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}><span style={{ fontSize: 52, fontWeight: 700, letterSpacing: '-3px' }}>gambo<span style={{ color: '#d1f56c' }}>✳</span></span><span style={{ fontSize: 17, letterSpacing: '3px', color: '#d1f56c' }}>UNBACKED TAKE</span></div>
    <div style={{ display: 'flex', fontSize: take && take.text.length > 140 ? 42 : 57, lineHeight: 1.2, letterSpacing: '-1.5px', overflow: 'hidden', maxHeight: 310 }}>{take ? `“${take.text}”` : 'Good takes. Great company.'}</div>
    <div style={{ display: 'flex', justifyContent: 'space-between', borderTop: '1px solid #4a5936', paddingTop: 24, color: '#b9c6a5', fontSize: 18 }}><span>{take ? `${take.picks.length} ${take.picks.length === 1 ? 'pick' : 'picks'} · Open for current market data` : 'Make it a take.'}</span><span>An opinion. Not a placed bet.</span></div>
  </div>, size);
}
