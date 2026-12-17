// 2D pressure heatmap on a canvas: one rounded cell per sensor, row-major,
// coloured with the Desktop's pressure scale. With a sensor-layout profile
// (areas/profiles) it draws the profile's background image and one dot per
// enabled sensor at its profile position instead (the Desktop's dot map).

import { useEffect, useRef } from 'react';

import { cssColorForValue, type PressureRange } from '../lib/pressureColor';
import { clamp, fitProfileRect, profilePoints, type Profile } from '../areas/profiles/model';

const FONT = 'system-ui, -apple-system, BlinkMacSystemFont, sans-serif';
const CELL_TEXT = '#101317';
const CELL_LABEL = 'rgba(16, 19, 23, 0.62)';

const imageCache = new Map<string, HTMLImageElement>();
function cachedImage(src: string, onLoad: () => void): HTMLImageElement | null {
  let img = imageCache.get(src);
  if (!img) {
    if (imageCache.size > 8) imageCache.clear();
    img = new Image();
    img.src = src;
    imageCache.set(src, img);
  }
  if (img.complete && img.naturalWidth > 0) return img;
  img.addEventListener('load', onLoad, { once: true });
  return null;
}

export function Heatmap({
  values,
  rows,
  cols,
  range,
  label,
  maxHeight,
  profile,
  pinLabels,
  showValues = false,
  indices,
}: {
  values: readonly number[] | null;
  rows: number;
  cols: number;
  range: PressureRange;
  label: string;
  /** Cap on the drawn height in CSS px (the width follows the matrix aspect). */
  maxHeight?: number;
  /** A sensor-layout profile: draw its sensors over its background instead of the grid. */
  profile?: Pick<Profile, 'sensors' | 'background' | 'display'> | null;
  /** The pin each drawn row (A..) and column (D..) is scanned on, shown in a gutter. */
  pinLabels?: { rows: readonly string[]; cols: readonly string[] } | null;
  /** Write each value in its cell / dot, and the sensor's P number, where they fit (the Desktop's Live 2D). */
  showValues?: boolean;
  /** The stream index each drawn cell shows (row-major, after mirror / transpose), for its P number. */
  indices?: readonly number[] | null;
}) {
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const sizeRef = useRef({ width: 0, height: 0 });
  const usesProfile = Boolean(profile && profilePoints(profile, null, values?.length ?? Infinity).length);
  const pins = pinLabels && pinLabels.rows.length === rows && pinLabels.cols.length === cols ? pinLabels : null;
  const latest = useRef({ values, rows, cols, range, profile: usesProfile ? profile! : null, pins, showValues, indices });
  latest.current = { values, rows, cols, range, profile: usesProfile ? profile! : null, pins, showValues, indices };

  const draw = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const { width, height } = sizeRef.current;
    if (width <= 0 || height <= 0) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const { values: v, rows: r, cols: c, range: rg, profile: pf, pins: pl, showValues: sv, indices: ix } = latest.current;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    if (canvas.width !== Math.round(width * dpr) || canvas.height !== Math.round(height * dpr)) {
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);
    if (pf) {
      const fit = fitProfileRect(width, height, pf.background.aspectRatio);
      const img = pf.background.imageData ? cachedImage(pf.background.imageData, draw) : null;
      if (img) ctx.drawImage(img, fit.offsetX, fit.offsetY, fit.drawWidth, fit.drawHeight);
      const dot = clamp(Math.min(fit.drawWidth, fit.drawHeight) * 0.028 * (pf.display?.dotSize ?? 1), 5, 22);
      for (const p of profilePoints(pf, v, v ? v.length : Infinity)) {
        ctx.globalAlpha = v ? 0.92 : 0.35;
        ctx.fillStyle = cssColorForValue(v ? p.value : rg.min, rg);
        const x = fit.offsetX + p.xRatio * fit.drawWidth;
        const y = fit.offsetY + p.yRatio * fit.drawHeight;
        ctx.beginPath();
        ctx.arc(x, y, dot, 0, Math.PI * 2);
        ctx.fill();
        // The Desktop's dot map: the sensor's label above its value, inside the dot.
        if (sv && v && dot >= 9) {
          ctx.globalAlpha = 1;
          ctx.fillStyle = CELL_TEXT;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          const big = dot >= 14;
          ctx.font = `600 ${Math.max(8, Math.min(12, dot * 0.55))}px ${FONT}`;
          ctx.fillText(p.value.toFixed(0), x, big ? y + dot * 0.22 : y);
          if (big) {
            ctx.font = `600 ${Math.max(7, Math.min(10, dot * 0.4))}px ${FONT}`;
            ctx.fillStyle = CELL_LABEL;
            ctx.fillText(p.label, x, y - dot * 0.36);
          }
        }
      }
      ctx.globalAlpha = 1;
      return;
    }
    const gutterLeft = pl ? 30 : 0;
    const gutterTop = pl ? 16 : 0;
    const cell = Math.min((width - gutterLeft) / c, (height - gutterTop) / r);
    const gap = Math.max(1, Math.min(3, cell * 0.08));
    const offX = gutterLeft + (width - gutterLeft - cell * c) / 2;
    const offY = gutterTop + (height - gutterTop - cell * r) / 2;
    if (pl) {
      ctx.save();
      ctx.font = `600 ${Math.max(8, Math.min(11, cell * 0.4))}px system-ui, -apple-system, BlinkMacSystemFont, sans-serif`;
      ctx.fillStyle = getComputedStyle(canvas).color || 'rgba(128, 128, 128, 0.9)';
      ctx.textBaseline = 'middle';
      ctx.textAlign = 'center';
      pl.cols.forEach((name, col) => ctx.fillText(name, offX + col * cell + cell / 2, offY - gutterTop / 2));
      ctx.textAlign = 'right';
      pl.rows.forEach((name, row) => ctx.fillText(name, offX - 4, offY + row * cell + cell / 2));
      ctx.restore();
    }
    const radius = Math.min(4, cell * 0.18);
    const side = cell - gap;
    // As the Desktop: too small to read means not drawn (dense grids stay plain).
    const showText = Boolean(sv && v) && side >= 30;
    const showLabels = Boolean(sv && v) && side >= 24;
    for (let row = 0; row < r; row++) {
      for (let col = 0; col < c; col++) {
        const value = v ? (v[row * c + col] ?? 0) : rg.min;
        ctx.fillStyle = cssColorForValue(value, rg);
        ctx.globalAlpha = v ? 1 : 0.35;
        const x = offX + col * cell + gap / 2;
        const y = offY + row * cell + gap / 2;
        const s = cell - gap;
        ctx.beginPath();
        if (typeof ctx.roundRect === 'function') ctx.roundRect(x, y, s, s, radius);
        else ctx.rect(x, y, s, s);
        ctx.fill();
        if (showLabels) {
          // The sensor's P number (the CSV column), in the corner.
          const index = ix ? ix[row * c + col] : row * c + col;
          if (index !== undefined) {
            ctx.textAlign = 'left';
            ctx.textBaseline = 'top';
            ctx.font = `600 ${Math.max(8, Math.min(10, s * 0.2))}px ${FONT}`;
            ctx.fillStyle = CELL_LABEL;
            ctx.fillText(`P${index + 1}`, x + 3, y + 2);
          }
        }
        if (showText) {
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.font = `${Math.max(9, Math.min(13, s * 0.26))}px ${FONT}`;
          ctx.fillStyle = CELL_TEXT;
          ctx.fillText(value.toFixed(s >= 46 ? 1 : 0), x + s / 2, y + s / 2 + (showLabels ? s * 0.08 : 0));
        }
      }
    }
    ctx.globalAlpha = 1;
  };

  useEffect(() => {
    const wrap = wrapRef.current;
    if (!wrap) return undefined;
    const measure = () => {
      const width = wrap.clientWidth;
      const { rows: r, cols: c, profile: pf } = latest.current;
      const { pins: pl } = latest.current;
      let height = pf
        ? width / Math.max(0.01, pf.background.aspectRatio)
        : pl
          ? 16 + ((width - 30) * r) / Math.max(1, c)
          : (width * r) / Math.max(1, c);
      if (maxHeight && height > maxHeight) height = maxHeight;
      sizeRef.current = { width, height };
      if (canvasRef.current) {
        canvasRef.current.style.width = `${width}px`;
        canvasRef.current.style.height = `${height}px`;
      }
      draw();
    };
    measure();
    const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null;
    observer?.observe(wrap);
    return () => observer?.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, cols, maxHeight, usesProfile, profile?.background.aspectRatio, pins !== null]);

  useEffect(draw);

  return (
    <div ref={wrapRef} className="heatmap">
      <canvas ref={canvasRef} role="img" aria-label={label} />
    </div>
  );
}
