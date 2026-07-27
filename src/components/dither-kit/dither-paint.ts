import type { AreaVariant } from "./chart-context"
import { rgb, type Seed } from "./palette"

export const clamp01 = (t: number) => (t < 0 ? 0 : t > 1 ? 1 : t)

// 4×4 ordered (Bayer) matrix, normalized to 0–1 thresholds — the exact matrix
// the legacy chart dithers with.
export const BAYER = [
  [0, 8, 2, 10],
  [12, 4, 14, 6],
  [3, 11, 1, 9],
  [15, 7, 13, 5],
].map((row) => row.map((v) => (v + 0.5) / 16))

export const CELL = 2
export const MAX_COLS = 420
export const MAX_ROWS = 220
export const BORDER_ALPHA = 0.92
export const OFF_TIER = 0.4

export type PaintOpts = {
  variant: AreaVariant
  intensity: number
  dim: number
  stacked: boolean
  sparse?: number
}

function writePixel(
  data: Uint8ClampedArray,
  cols: number,
  x: number,
  y: number,
  rows: number,
  r: number,
  g: number,
  b: number,
  a: number
) {
  if (x < 0 || y < 0 || x >= cols || y >= rows) return
  const i = (y * cols + x) * 4
  const srcA = clamp01(a)
  if (srcA <= 0) return
  const dstA = data[i + 3] / 255
  const outA = srcA + dstA * (1 - srcA)
  if (outA <= 0) return
  const inv = 1 / outA
  data[i] = Math.round((r * srcA + data[i] * dstA * (1 - srcA)) * inv)
  data[i + 1] = Math.round((g * srcA + data[i + 1] * dstA * (1 - srcA)) * inv)
  data[i + 2] = Math.round((b * srcA + data[i + 2] * dstA * (1 - srcA)) * inv)
  data[i + 3] = Math.round(outA * 255)
}

/**
 * Ordered-dither fill for one column into an ImageData buffer (fast path).
 */
export function paintColumnData(
  data: Uint8ClampedArray,
  cols: number,
  rows: number,
  x: number,
  top: number,
  floor: number,
  seed: Seed,
  { variant, intensity, dim, stacked, sparse = 0 }: PaintOpts
) {
  const t = Math.round(top)
  const f = Math.round(floor)
  const depth = f - t
  const [fr, fg, fb] = seed.fill
  const [lr, lg, lb] = seed.line

  if (depth <= 0) {
    writePixel(data, cols, x, t, rows, lr, lg, lb, BORDER_ALPHA * dim)
    return
  }

  const bias = (variant === "dotted" ? 0.12 : 0) + (stacked ? 0.2 : 0) - sparse
  for (let y = t; y < f; y++) {
    let density = (y - t) / depth
    if (stacked) density = 0.5 + 0.5 * density
    if (variant === "hatched" && ((x + y) & 3) >= 2) continue
    const lit =
      variant === "solid" ||
      density > BAYER[y & 3][x & 3] - 0.1 * intensity - bias
    if (variant === "dotted" && !lit) continue
    const k = (0.3 + density * 0.7) * (1 + 0.22 * intensity)
    const alpha = clamp01((lit ? k : k * OFF_TIER) * dim)
    writePixel(data, cols, x, y, rows, fr, fg, fb, alpha)
  }

  writePixel(data, cols, x, t, rows, lr, lg, lb, BORDER_ALPHA * dim)
  if (depth > 1) {
    writePixel(data, cols, x, t + 1, rows, lr, lg, lb, BORDER_ALPHA * 0.55 * dim)
  }
  if (depth > 2) {
    writePixel(data, cols, x, t + 2, rows, fr, fg, fb, BORDER_ALPHA * 0.35 * dim)
  }
}

/** @deprecated Prefer paintColumnData + putImageData for hot paths. */
export function paintColumn(
  octx: CanvasRenderingContext2D,
  x: number,
  top: number,
  floor: number,
  seed: Seed,
  opts: PaintOpts
) {
  const t = Math.round(top)
  const f = Math.round(floor)
  const depth = f - t
  if (depth <= 0) {
    octx.fillStyle = rgb(seed.line, 1, BORDER_ALPHA * opts.dim)
    octx.fillRect(x, t, 1, 1)
    return
  }
  const bias =
    (opts.variant === "dotted" ? 0.12 : 0) +
    (opts.stacked ? 0.2 : 0) -
    (opts.sparse ?? 0)
  for (let y = t; y < f; y++) {
    let density = (y - t) / depth
    if (opts.stacked) density = 0.5 + 0.5 * density
    if (opts.variant === "hatched" && ((x + y) & 3) >= 2) continue
    const lit =
      opts.variant === "solid" ||
      density > BAYER[y & 3][x & 3] - 0.1 * opts.intensity - bias
    if (opts.variant === "dotted" && !lit) continue
    const k = (0.3 + density * 0.7) * (1 + 0.22 * opts.intensity)
    const alpha = clamp01((lit ? k : k * OFF_TIER) * opts.dim)
    octx.fillStyle = rgb(seed.fill, 1, alpha)
    octx.fillRect(x, y, 1, 1)
  }
  octx.fillStyle = rgb(seed.line, 1, BORDER_ALPHA * opts.dim)
  octx.fillRect(x, t, 1, 1)
  if (depth > 1) {
    octx.fillStyle = rgb(seed.line, 1, BORDER_ALPHA * 0.55 * opts.dim)
    octx.fillRect(x, t + 1, 1, 1)
  }
  if (depth > 2) {
    octx.fillStyle = rgb(seed.fill, 1, BORDER_ALPHA * 0.35 * opts.dim)
    octx.fillRect(x, t + 2, 1, 1)
  }
}

/** Linear-resample a per-index fraction array to `cols` columns. */
export function resample(src: number[], cols: number): number[] {
  const out = new Array<number>(cols)
  const last = Math.max(src.length - 1, 1)
  for (let c = 0; c < cols; c++) {
    const t = (c / Math.max(cols - 1, 1)) * last
    const i = Math.floor(t)
    const f = t - i
    const a = src[i] ?? 0
    const b = src[Math.min(i + 1, src.length - 1)] ?? a
    const s = f * f * (3 - 2 * f)
    out[c] = a + (b - a) * s
  }
  return out
}

/** Backing-canvas resolution for a plot rect — low-res, scaled up `pixelated`. */
export function backingSize(width: number, height: number) {
  return {
    cols: Math.min(MAX_COLS, Math.max(8, Math.round(width / CELL))),
    rows: Math.min(MAX_ROWS, Math.max(8, Math.round(height / CELL))),
  }
}

// Bloom — a real "shader" glow that comes from the colours themselves: a blurred
// copy of the rendered canvas, composited additively (`plus-lighter`) so each
// hue blooms in its own colour instead of a grey wash. Lives on a second canvas
// layered over the crisp one (which stays sharp/pixelated).
export type BloomLevel = "off" | "low" | "high" | "aura"
export type BloomBlend = "plus-lighter" | "screen" | "lighten"
export type BloomConfig = {
  blur: number // px
  brightness: number // 1 = none
  opacity: number // 0–1
  /** Saturation of the glow — >1 keeps it vividly in the dither's colour
   * instead of washing toward white. */
  saturate?: number
  blend?: BloomBlend // additive by default
}
/** A preset name, a full config, or "off". */
export type BloomInput = BloomLevel | BloomConfig

const PRESET: Record<Exclude<BloomLevel, "off">, BloomConfig> = {
  low: { blur: 3, brightness: 1.35, opacity: 0.7, saturate: 1.4 },
  high: { blur: 5, brightness: 1.5, opacity: 0.78, saturate: 1.5 },
  aura: { blur: 15, brightness: 2.9, opacity: 0.1, saturate: 3 },
}

export type BloomStyle = {
  filter: string
  opacity: number
  mixBlendMode: BloomBlend
  imageRendering: "auto"
}

/** Style for the bloom *layer* canvas (a blurred, additive copy). null when off. */
export function bloomLayerStyle(
  input: BloomInput,
  active: boolean
): BloomStyle | null {
  if (!active || input === "off") return null
  const cfg = typeof input === "string" ? PRESET[input] : input
  return {
    filter: `blur(${cfg.blur}px) brightness(${cfg.brightness}) saturate(${cfg.saturate ?? 1})`,
    opacity: cfg.opacity,
    mixBlendMode: cfg.blend ?? "plus-lighter",
    imageRendering: "auto",
  }
}

export const easeInOutCubic = (t: number) =>
  t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2
export const easeOutCubic = (t: number) => 1 - (1 - t) ** 3

/** Whether the OS asks for reduced motion (snap + steady stars). */
export function prefersReducedMotion() {
  return (
    window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches ?? false
  )
}
