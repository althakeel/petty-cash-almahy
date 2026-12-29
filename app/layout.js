import { Alexandria, IBM_Plex_Sans_Arabic } from 'next/font/google';
import './globals.css';
import { cookies } from 'next/headers';
import { LanguageProvider } from '@/components/Language';

const display = Alexandria({ subsets: ['arabic', 'latin'], weight: ['500', '700'], variable: '--font-display' });
const body = IBM_Plex_Sans_Arabic({ subsets: ['arabic', 'latin'], weight: ['400', '500', '600', '700'], variable: '--font-body' });

export const metadata = {
  title: 'بيتي كاش د. الماحي',
  description: 'دفتر بيتي كاش لتسجيل المستلم والمدفوع ومتابعة الرصيد',
};

export const viewport = { width: 'device-width', initialScale: 1, themeColor: '#f6f7f2' };

export default async function RootLayout({ children }) {
  const language = (await cookies()).get('almahy-lang')?.value === 'en' ? 'en' : 'ar';
  return (
    <html lang={language} dir={language === 'en' ? 'ltr' : 'rtl'} className={`${display.variable} ${body.variable}`}>
      <body><LanguageProvider initial={language}>{children}</LanguageProvider></body>
    </html>
  );
}
