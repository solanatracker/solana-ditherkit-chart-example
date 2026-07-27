'use client';

import { useState, type ReactNode } from 'react';
import { DitherChart } from './dither-chart';
import { DitherAvatar } from '@/components/dither-kit/avatar';
import { DitherGradient } from '@/components/dither-kit/gradient';
import { useTokenInfo } from '@/providers/token-provider';
import { Moon, Sun, Code2, BookOpen, Package } from 'lucide-react';

const ICON_SIZE = 15;

interface LinkItem {
  href: string;
  label: string;
  icon: ReactNode;
}

const links: LinkItem[] = [
  { href: 'https://docs.solanatracker.io', label: 'Docs', icon: <BookOpen size={ICON_SIZE} /> },
  { href: 'https://github.com/solanatracker/data-api-sdk', label: 'SDK', icon: <Code2 size={ICON_SIZE} /> },
  { href: 'https://www.tripwire.sh/dither-kit', label: 'dither-kit', icon: <Package size={ICON_SIZE} /> },
];

export default function ChartPage() {
  const [isDarkMode, setIsDarkMode] = useState(true);
  const { token } = useTokenInfo();

  const linkClass = isDarkMode
    ? 'text-neutral-400 hover:text-white'
    : 'text-neutral-500 hover:text-black';

  return (
    <div
      className={`relative min-h-screen flex flex-col transition-colors duration-300 overflow-hidden ${
        isDarkMode ? 'dark bg-neutral-950 text-white' : 'bg-neutral-50 text-neutral-900'
      }`}
    >
      <div className="pointer-events-none absolute inset-x-0 bottom-0 h-56 opacity-40">
        <DitherGradient from="blue" direction="up" />
      </div>

      <main className="relative flex-1 flex flex-col items-center justify-center p-4 sm:p-8">
        <div className="w-full max-w-5xl h-[70vh] min-h-[500px] flex flex-col">
          <div className="mb-4 flex items-end justify-between gap-4">
            <div className="flex items-center gap-3 min-w-0">
              <DitherAvatar name={token?.symbol || 'SOL'} size={48} className="shrink-0 rounded-lg" />
              <div className="min-w-0">
                <h2 className="text-2xl font-bold tracking-tight truncate">
                  {token?.name || 'Solana'} ({token?.symbol || 'SOL'})
                </h2>
                <p className={`text-sm mt-1 ${isDarkMode ? 'text-neutral-400' : 'text-neutral-500'}`}>
                  Real-time price chart powered by Solana Tracker Data API and dither-kit
                </p>
              </div>
            </div>
            <button
              onClick={() => setIsDarkMode((prev) => !prev)}
              className={`p-2 rounded-full transition-colors cursor-pointer shrink-0 ${
                isDarkMode
                  ? 'bg-white/10 hover:bg-white/20 text-white'
                  : 'bg-black/5 hover:bg-black/10 text-black'
              }`}
              aria-label="Toggle theme"
            >
              {isDarkMode ? <Sun size={18} /> : <Moon size={18} />}
            </button>
          </div>

          <div className="flex-1 w-full min-h-0 relative">
            <DitherChart isDarkMode={isDarkMode} />
          </div>

          <div className="flex items-center justify-center gap-5 mt-4 text-sm font-medium">
            {links.map((link) => (
              <a
                key={link.label}
                href={link.href}
                target="_blank"
                rel="noreferrer"
                className={`flex items-center gap-1.5 transition-colors ${linkClass}`}
              >
                {link.icon}
                <span>{link.label}</span>
              </a>
            ))}
          </div>
        </div>
      </main>
    </div>
  );
}
