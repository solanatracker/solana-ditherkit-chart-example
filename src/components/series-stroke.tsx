'use client';

import { useChartPart } from '@/components/dither-kit/chart-context';
import { rgb } from '@/components/dither-kit/palette';

export function SeriesStroke({ dataKey }: { dataKey: string }) {
  const ctx = useChartPart('SeriesStroke');
  if (!ctx.ready) return null;

  const band = ctx.bands[dataKey];
  if (!band?.length) return null;

  const seed = ctx.seedOf(dataKey);
  const d = band
    .map((b, i) => {
      const x = ctx.xCenter(i);
      const y = ctx.y(b[1]);
      if (x == null || !Number.isFinite(y)) return null;
      return `${i === 0 ? 'M' : 'L'}${x.toFixed(2)},${y.toFixed(2)}`;
    })
    .filter(Boolean)
    .join(' ');

  if (!d) return null;

  return (
    <g className="pointer-events-none">
      <path
        d={d}
        fill="none"
        stroke={rgb(seed.line, 1, 0.35)}
        strokeWidth={4}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d={d}
        fill="none"
        stroke={rgb(seed.line, 1, 0.95)}
        strokeWidth={1.75}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </g>
  );
}
