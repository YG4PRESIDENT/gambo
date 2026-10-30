'use client';
import { useEffect } from 'react';
export function RoomJump({ id }: { id: string }) {
  const url = `http://localhost:8081/squad/${encodeURIComponent(id)}`;
  useEffect(() => { window.location.replace(url); }, [url]);
  return <a href={url} style={{ display: 'inline-block', background: '#b8f18c', color: '#173c2e', padding: 18, borderRadius: 15 }}>Enter Squad Room →</a>;
}
