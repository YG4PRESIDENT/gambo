import type { Metadata, Viewport } from 'next';
import localFont from 'next/font/local';
import './globals.css';

const body = localFont({ src: './fonts/body.ttf', variable: '--font-body', display: 'swap', weight: '100 1000' });
const display = localFont({ src: './fonts/display.ttf', variable: '--font-display', display: 'swap', weight: '700' });

export const metadata: Metadata = {
  title: 'Gambo — Good takes. Great company.',
  description: 'Pick your side. Say why. Send it to the group chat. Live sports markets and shareable opinions. Real-money trading is not connected.',
  robots: { index: false, follow: false },
};
export const viewport: Viewport = { width: 'device-width', initialScale: 1, themeColor: '#11150e', viewportFit: 'cover' };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return <html lang="en"><body className={`${body.variable} ${display.variable}`}>{children}</body></html>;
}
