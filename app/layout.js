import { Alexandria, IBM_Plex_Sans_Arabic } from 'next/font/google';
import './globals.css';

const display = Alexandria({ subsets: ['arabic', 'latin'], weight: ['500', '700'], variable: '--font-display' });
const body = IBM_Plex_Sans_Arabic({ subsets: ['arabic', 'latin'], weight: ['400', '500', '600', '700'], variable: '--font-body' });

export const metadata = {
  title: 'بيتي كاش د. الماحي',
  description: 'دفتر بيتي كاش لتسجيل المستلم والمدفوع ومتابعة الرصيد',
};

export const viewport = { width: 'device-width', initialScale: 1, themeColor: '#f6f7f2' };

export default function RootLayout({ children }) {
  return (
    <html lang="ar" dir="rtl" className={`${display.variable} ${body.variable}`}>
      <body>{children}</body>
    </html>
  );
}
