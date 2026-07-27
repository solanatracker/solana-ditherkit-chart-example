'use client';

import {
  useState,
  useMemo,
  useCallback,
  useSyncExternalStore,
  useEffect,
} from 'react';
import { useQuery } from '@tanstack/react-query';
import { AreaChart, LineChart } from '@/components/dither-kit/area-chart';
import { Area, Line } from '@/components/dither-kit/area';
import { XAxis } from '@/components/dither-kit/x-axis';
import { YAxis } from '@/components/dither-kit/y-axis';
import { Grid } from '@/components/dither-kit/grid';
import { Tooltip } from '@/components/dither-kit/tooltip';
import { ReferenceLine } from '@/components/dither-kit/reference-line';
import { DitherButton } from '@/components/dither-kit/button';
import { Sparkline } from '@/components/dither-kit/sparkline';
import type { DitherColor } from '@/components/dither-kit/palette';
import { SeriesStroke } from '@/components/series-stroke';
import { useToken, useTokenInfo } from '@/providers/token-provider';
import { getClient } from '@/services/api';
import { getDatastream } from '@/services/datastream';

interface WindowConfig {
  label: string;
  secs: number;
  interval: number;
  resolution: string;
  fetchSpan: number;
}

const WINDOWS: WindowConfig[] = [
  { label: '1s', secs: 600, interval: 1, resolution: '1s', fetchSpan: 900 },
  { label: '1m', secs: 3600, interval: 60, resolution: '1m', fetchSpan: 7200 },
  { label: '5m', secs: 18000, interval: 60, resolution: '1m', fetchSpan: 36000 },
  { label: '15m', secs: 54000, interval: 60, resolution: '1m', fetchSpan: 108000 },
  { label: '1h', secs: 216000, interval: 300, resolution: '5m', fetchSpan: 432000 },
  { label: '4h', secs: 864000, interval: 900, resolution: '15m', fetchSpan: 1728000 },
  { label: '1d', secs: 5184000, interval: 3600, resolution: '1h', fetchSpan: 10368000 },
];

/** Cap series length so dither resample + SVG stroke stay cheap. */
const MAX_CHART_POINTS = 240;

type ChartMode = 'area' | 'line';

interface PricePoint {
  time: number;
  value: number;
}

interface ChartPoint {
  time: number;
  label: string;
  price: number;
}

function getWindowConfig(secs: number): WindowConfig {
  return WINDOWS.find((w) => w.secs === secs) ?? WINDOWS[1];
}

function snapToCandle(timestamp: number, interval: number): number {
  if (interval <= 1) return timestamp;
  return Math.floor(timestamp / interval) * interval;
}

function formatChartValue(v: number): string {
  if (v === 0) return '$0';
  if (!v || isNaN(v)) return '$0';
  const abs = Math.abs(v);
  if (abs < 0.000001) return '$' + v.toExponential(2);
  if (abs < 0.01) return '$' + v.toFixed(8);
  if (abs < 1) return '$' + v.toFixed(6);
  if (abs < 100) return '$' + v.toFixed(4);
  if (abs >= 1e9) return '$' + (v / 1e9).toFixed(2) + 'B';
  if (abs >= 1e6) return '$' + (v / 1e6).toFixed(2) + 'M';
  if (abs >= 1e3) return '$' + (v / 1e3).toFixed(2) + 'K';
  return '$' + v.toFixed(2);
}

function formatChartTime(t: number, interval: number): string {
  const d = new Date(t * 1000);
  const hh = d.getHours().toString().padStart(2, '0');
  const mm = d.getMinutes().toString().padStart(2, '0');
  const ss = d.getSeconds().toString().padStart(2, '0');
  const mon = (d.getMonth() + 1).toString().padStart(2, '0');
  const day = d.getDate().toString().padStart(2, '0');
  const now = new Date();
  const sameDay =
    d.getDate() === now.getDate() &&
    d.getMonth() === now.getMonth() &&
    d.getFullYear() === now.getFullYear();

  if (interval >= 86400) return `${mon}/${day}`;
  if (interval >= 3600) return sameDay ? `${hh}:00` : `${mon}/${day} ${hh}:00`;
  if (interval >= 60) return sameDay ? `${hh}:${mm}` : `${mon}/${day} ${hh}:${mm}`;
  return sameDay ? `${hh}:${mm}:${ss}` : `${mon}/${day} ${hh}:${mm}`;
}

function downsampleExtrema(points: PricePoint[], maxPoints: number): PricePoint[] {
  if (points.length <= maxPoints) return points;

  const out: PricePoint[] = [];
  const bucketSize = points.length / (maxPoints / 2);

  for (let i = 0; i < maxPoints / 2; i++) {
    const start = Math.floor(i * bucketSize);
    const end = Math.min(points.length, Math.floor((i + 1) * bucketSize));
    if (start >= points.length) break;
    const slice = points.slice(start, Math.max(end, start + 1));

    let min = slice[0];
    let max = slice[0];
    for (const p of slice) {
      if (p.value < min.value) min = p;
      if (p.value > max.value) max = p;
    }

    if (min.time === max.time) {
      out.push(min);
    } else if (min.time < max.time) {
      out.push(min, max);
    } else {
      out.push(max, min);
    }
  }

  const last = points[points.length - 1];
  if (out.length === 0 || out[out.length - 1].time !== last.time) out.push(last);

  return out.filter((p, i) => i === 0 || p.time !== out[i - 1].time);
}

function processChartBars(
  bars: { time: number; open: number; high: number; low: number; close: number }[],
): PricePoint[] {
  const linePoints: PricePoint[] = [];
  for (const bar of bars) {
    if (bar.time == null || bar.close == null || isNaN(bar.close)) continue;
    linePoints.push({ time: bar.time, value: bar.close });
  }
  linePoints.sort((a, b) => a.time - b.time);
  return linePoints;
}

function computeBaseline(values: number[]): number {
  if (values.length === 0) return 0;
  let min = values[0];
  let max = values[0];
  for (const v of values) {
    if (v < min) min = v;
    if (v > max) max = v;
  }
  const span = max - min;
  const pad = Math.max(span * 0.15, max * 0.004, 0.01);
  return Math.max(0, min - pad);
}

function mergeLivePoints(history: PricePoint[], live: PricePoint[]): PricePoint[] {
  if (live.length === 0) return history;
  if (history.length === 0) return live;

  const merged = history.slice();
  for (const pt of live) {
    const last = merged[merged.length - 1];
    if (!last || pt.time > last.time) {
      merged.push(pt);
    } else if (pt.time === last.time) {
      if (pt.value !== last.value) merged[merged.length - 1] = pt;
    } else {
      for (let i = merged.length - 1; i >= 0; i--) {
        if (merged[i].time === pt.time) {
          if (merged[i].value !== pt.value) merged[i] = pt;
          break;
        }
        if (merged[i].time < pt.time) break;
      }
    }
  }
  return merged;
}

interface PriceStreamState {
  livePrice: number;
  points: PricePoint[];
}

const EMPTY_PRICE_STATE: PriceStreamState = {
  livePrice: 0,
  points: [],
};

class PriceStreamStore {
  state: PriceStreamState = { ...EMPTY_PRICE_STATE };
  listeners = new Set<() => void>();
  candleInterval = 60;
  windowSecs = 60;

  private sub: { unsubscribe: () => void } | null = null;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private tickTimer: ReturnType<typeof setInterval> | null = null;
  private emitRaf = 0;

  configure(interval: number, windowSecs: number): void {
    this.candleInterval = interval;
    this.windowSecs = windowSecs;
  }

  getSnapshot = (): PriceStreamState => this.state;

  reset(): void {
    this.state = { ...EMPTY_PRICE_STATE };
  }

  connect(tokenAddress: string): void {
    this.disconnect();

    const attempt = (): void => {
      const ds = getDatastream();
      if (!ds) {
        this.retryTimer = setTimeout(attempt, 500);
        return;
      }

      this.sub = ds.subscribe.price.aggregated(tokenAddress).on((priceData) => {
        const p = priceData.aggregated?.average || priceData.price;
        if (typeof p !== 'number' || !Number.isFinite(p)) return;
        this.applyPrice(p, Math.floor(Date.now() / 1000));
      });
    };

    attempt();
    if (this.candleInterval <= 1) {
      this.tickTimer = setInterval(() => {
        if (!this.state.livePrice) return;
        this.applyPrice(this.state.livePrice, Math.floor(Date.now() / 1000));
      }, 1000);
    }
  }

  disconnect(): void {
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.retryTimer = null;
    if (this.tickTimer) clearInterval(this.tickTimer);
    this.tickTimer = null;
    if (this.emitRaf) cancelAnimationFrame(this.emitRaf);
    this.emitRaf = 0;
    this.sub?.unsubscribe();
    this.sub = null;
  }

  private applyPrice(p: number, nowSec: number): void {
    const interval = Math.max(1, this.candleInterval);
    const barTime = snapToCandle(nowSec, interval);
    let points = this.state.points;
    const last = points.length > 0 ? points[points.length - 1] : null;

    if (last && barTime < last.time) return;

    if (last && last.time === barTime) {
      if (last.value === p && this.state.livePrice === p) return;
      if (last.value !== p) {
        points = points.slice();
        points[points.length - 1] = { time: barTime, value: p };
      }
    } else {
      if (last && interval === 1 && barTime > last.time + 1) {
        const filled = points.slice();
        for (let t = last.time + 1; t < barTime; t++) {
          filled.push({ time: t, value: last.value });
        }
        points = filled;
      }
      points = [...points, { time: barTime, value: p }];
      const cutoff = barTime - Math.max(this.windowSecs * 2, 120);
      if (points.length > MAX_CHART_POINTS * 2) {
        points = points.filter((pt) => pt.time >= cutoff);
      }
    }

    this.state = {
      livePrice: p,
      points,
    };
    this.scheduleEmit();
  }

  private scheduleEmit(): void {
    if (this.emitRaf) return;
    this.emitRaf = requestAnimationFrame(() => {
      this.emitRaf = 0;
      for (const l of this.listeners) l();
    });
  }
}

const getServerPriceState = (): PriceStreamState => EMPTY_PRICE_STATE;

const priceStore = new PriceStreamStore();

interface DitherChartProps {
  isDarkMode?: boolean;
}

export function DitherChart({ isDarkMode = true }: DitherChartProps) {
  const { tokenAddress } = useToken();
  const { price: initialPrice, token } = useTokenInfo();

  const [windowSecs, setWindowSecs] = useState<number>(WINDOWS[1].secs);
  const [chartMode, setChartMode] = useState<ChartMode>('area');
  const [replayToken, setReplayToken] = useState(0);

  const wc = getWindowConfig(windowSecs);

  const { data: ath } = useQuery({
    queryKey: ['ath', tokenAddress],
    queryFn: async () => {
      const data = await getClient().getAthPrice(tokenAddress);
      return data.highest_price > 0 ? data.highest_price : null;
    },
    enabled: !!tokenAddress,
    staleTime: 60_000,
  });

  const { data: historical, isLoading } = useQuery({
    queryKey: ['chart', tokenAddress, windowSecs, wc.resolution, wc.fetchSpan],
    queryFn: async () => {
      const now = Math.floor(Date.now() / 1000);
      const from = now - wc.fetchSpan;
      const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
      const response = await getClient().getChartData({
        tokenAddress,
        type: wc.resolution,
        timeFrom: from,
        timeTo: now,
        removeOutliers: wc.interval > 1,
        timezone: tz,
      });
      return processChartBars(response?.oclhv ?? []);
    },
    enabled: !!tokenAddress,
    staleTime: wc.interval <= 1 ? 5_000 : 30_000,
    refetchInterval: wc.interval <= 1 ? 10_000 : Math.max(wc.interval * 1000, 15_000),
  });

  useEffect(() => {
    priceStore.configure(wc.interval, windowSecs);
  }, [wc.interval, windowSecs]);

  const priceSubscribe = useCallback(
    (onStoreChange: () => void) => {
      priceStore.listeners.add(onStoreChange);
      priceStore.configure(wc.interval, windowSecs);
      priceStore.reset();
      priceStore.connect(tokenAddress);
      return () => {
        priceStore.listeners.delete(onStoreChange);
        priceStore.disconnect();
      };
    },
    [tokenAddress, wc.interval, windowSecs],
  );

  const priceStream = useSyncExternalStore(priceSubscribe, priceStore.getSnapshot, getServerPriceState);

  const historicalSeries = useMemo(() => {
    const hist = historical ?? [];
    if (hist.length === 0) return hist;
    const latest = hist[hist.length - 1]?.time ?? 0;
    const cutoff = latest - windowSecs;
    const windowed = hist.filter((p) => p.time >= cutoff);
    const source = windowed.length >= 2 ? windowed : hist;
    return downsampleExtrema(source, MAX_CHART_POINTS);
  }, [historical, windowSecs]);

  const seriesPoints = useMemo(() => {
    const merged = mergeLivePoints(historicalSeries, priceStream.points);
    if (merged.length === 0) return merged;
    const cutoff = merged[merged.length - 1].time - windowSecs;
    const windowed = merged.filter((p) => p.time >= cutoff);
    const series = windowed.length >= 2 ? windowed : merged;
    return downsampleExtrema(series, MAX_CHART_POINTS);
  }, [historicalSeries, priceStream.points, windowSecs]);

  const baseline = useMemo(() => {
    const values = historicalSeries.map((p) => p.value);
    if (values.length === 0 && priceStream.livePrice) {
      return computeBaseline([priceStream.livePrice]);
    }
    return computeBaseline(values);
  }, [historicalSeries, priceStream.livePrice]);

  const chartData = useMemo<ChartPoint[]>(
    () =>
      seriesPoints.map((p) => ({
        time: p.time,
        label: formatChartTime(p.time, wc.interval),
        price: Math.max(0, p.value - baseline),
      })),
    [seriesPoints, baseline, wc.interval],
  );

  const currentValue =
    priceStream.livePrice ||
    initialPrice ||
    (seriesPoints.length ? seriesPoints[seriesPoints.length - 1].value : 0);

  const isPositive =
    seriesPoints.length >= 2
      ? seriesPoints[seriesPoints.length - 1].value >= seriesPoints[0].value
      : true;
  const accentColor: DitherColor = isPositive ? 'green' : 'red';

  const config = useMemo(
    () => ({
      price: { label: token?.symbol || 'SOL', color: accentColor },
    }),
    [accentColor, token?.symbol],
  );

  const sparkData = useMemo(() => {
    if (seriesPoints.length < 2) return [];
    const step = Math.max(1, Math.floor(seriesPoints.length / 48));
    const out: number[] = [];
    for (let i = 0; i < seriesPoints.length; i += step) {
      out.push(Math.max(0, seriesPoints[i].value - baseline));
    }
    const last = seriesPoints[seriesPoints.length - 1];
    if (out.length === 0 || out[out.length - 1] !== Math.max(0, last.value - baseline)) {
      out.push(Math.max(0, last.value - baseline));
    }
    return out;
  }, [seriesPoints, baseline]);

  const changePct = useMemo(() => {
    if (seriesPoints.length < 2) return 0;
    const first = seriesPoints[0].value;
    const last = seriesPoints[seriesPoints.length - 1].value;
    if (!first) return 0;
    return ((last - first) / first) * 100;
  }, [seriesPoints]);

  const formatAxisValue = useCallback(
    (v: number) => formatChartValue(v + baseline),
    [baseline],
  );

  const maxPrice = seriesPoints.reduce((m, p) => Math.max(m, p.value), 0);
  const showAth =
    !!ath && ath > baseline && ath <= maxPrice * 1.08 && ath - baseline > 0;

  const Chart = chartMode === 'area' ? AreaChart : LineChart;
  const Series = chartMode === 'area' ? Area : Line;

  return (
    <div
      className={`h-full w-full rounded-2xl border shadow-2xl overflow-hidden relative flex flex-col transition-colors duration-300 ${
        isDarkMode ? 'bg-neutral-900/40 border-white/5' : 'bg-white/80 border-black/5'
      }`}
    >
      <div className="flex items-start justify-between gap-4 px-4 pt-4 pb-2">
        <div className="min-w-0">
          <div className="flex items-baseline gap-3 flex-wrap">
            <span className="text-3xl font-bold tracking-tight tabular-nums">
              {formatChartValue(currentValue)}
            </span>
            <span
              className={`font-mono text-sm tabular-nums ${
                changePct >= 0 ? 'text-emerald-400' : 'text-rose-400'
              }`}
            >
              {changePct >= 0 ? '+' : ''}
              {changePct.toFixed(2)}%
            </span>
          </div>
          <p className={`text-xs mt-1 ${isDarkMode ? 'text-neutral-400' : 'text-neutral-500'}`}>
            {isLoading
              ? 'Loading chart…'
              : `${wc.label} window · ${wc.resolution} candles · dither-kit ${chartMode}`}
          </p>
        </div>
        <div className="w-28 h-10 shrink-0 opacity-90">
          {sparkData.length >= 2 && (
            <Sparkline data={sparkData} color={accentColor} bloom="off" variant="gradient" />
          )}
        </div>
      </div>

      <div className="flex items-center gap-2 px-4 pb-3 flex-wrap">
        <div className="flex items-center gap-1.5 flex-wrap">
          {WINDOWS.map((w) => (
            <DitherButton
              key={w.label}
              color={windowSecs === w.secs ? accentColor : 'grey'}
              variant={windowSecs === w.secs ? 'gradient' : 'solid'}
              bloom={windowSecs === w.secs ? 'low' : 'off'}
              className="h-7 px-2.5 text-[11px] font-mono"
              onClick={() => {
                setWindowSecs(w.secs);
                setReplayToken((t) => t + 1);
              }}
            >
              {w.label}
            </DitherButton>
          ))}
        </div>
        <div className="ml-auto flex items-center gap-1.5">
          <DitherButton
            color={chartMode === 'area' ? 'blue' : 'grey'}
            variant={chartMode === 'area' ? 'hatched' : 'solid'}
            className="h-7 px-2.5 text-[11px] font-mono"
            onClick={() => {
              setChartMode('area');
              setReplayToken((t) => t + 1);
            }}
          >
            area
          </DitherButton>
          <DitherButton
            color={chartMode === 'line' ? 'blue' : 'grey'}
            variant={chartMode === 'line' ? 'hatched' : 'solid'}
            className="h-7 px-2.5 text-[11px] font-mono"
            onClick={() => {
              setChartMode('line');
              setReplayToken((t) => t + 1);
            }}
          >
            line
          </DitherButton>
        </div>
      </div>

      <div className="flex-1 min-h-0 px-2 pb-2">
        {chartData.length >= 2 ? (
          <Chart
            data={chartData}
            config={config}
            bloom="low"
            bloomOnHover
            animate={false}
            replayToken={replayToken}
            className="h-full w-full"
            margins={{ top: 16, right: 16, bottom: 28, left: 56 }}
          >
            <Grid />
            <XAxis dataKey="label" maxTicks={6} />
            <YAxis tickFormatter={formatAxisValue} tickCount={5} />
            <Tooltip
              labelKey="label"
              valueFormatter={(value) => formatAxisValue(value)}
              variant="frosted-glass"
            />
            {showAth ? (
              <ReferenceLine y={ath! - baseline} label={`ATH ${formatChartValue(ath!)}`} />
            ) : null}
            <Series dataKey="price" variant="gradient" />
            <SeriesStroke dataKey="price" />
          </Chart>
        ) : (
          <div
            className={`h-full w-full flex items-center justify-center text-sm ${
              isDarkMode ? 'text-neutral-500' : 'text-neutral-400'
            }`}
          >
            {isLoading ? 'Fetching price history…' : 'No chart data'}
          </div>
        )}
      </div>
    </div>
  );
}
