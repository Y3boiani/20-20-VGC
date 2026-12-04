import type { Metadata } from 'next';
import { Archivo } from 'next/font/google';
import { NavLinks } from '@/components/NavLinks';
import { THEME_SCRIPT } from '@/lib/theme';
import './globals.css';

const archivo = Archivo({ subsets: ['latin'], axes: ['wdth'], variable: '--font-archivo', display: 'swap' });

export const metadata: Metadata = {
  title: '20/20 VGC Analyser',
  description: 'Hindsight is 20/20. Turn-by-turn game reviews without it, plus team ideas and a team builder for Pokémon VGC: Champions and every format back to Gen 5.',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" data-theme="light" className={archivo.variable} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} />
      </head>
      <body className="min-h-screen antialiased">
        <header className="border-b-2 border-ink bg-panel">
          <NavLinks />
        </header>
        <main className="mx-auto max-w-6xl px-4 py-8">{children}</main>
      </body>
    </html>
  );
}
