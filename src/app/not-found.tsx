import Link from 'next/link';

export default function NotFound() {
  return <main style={{ maxWidth: 600, margin: '15vh auto', padding: 24 }}><span className="wordmark">gambo<span>✳</span></span><h1 style={{ fontFamily: 'var(--font-display)', fontSize: 65, marginTop: 50 }}>That take went out of bounds.</h1><p style={{ color: 'var(--muted)', margin: '20px 0 30px', lineHeight: 1.8 }}>This link is incomplete or invalid. No bets or account details are stored in a take link.</p><Link className="button button-lime" href="/">Back to the board ↗</Link></main>;
}
