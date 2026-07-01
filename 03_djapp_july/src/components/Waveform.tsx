// Waveform — canvas waveform with playhead, click-to-seek, scroll-to-zoom,
// cue marker, and loop markers.
//
// Performance matters here: the playhead moves ~20x/sec, so redrawing the full
// thousands-of-segments waveform every tick would jank the main thread. We render
// the peaks ONCE to an offscreen bitmap, then each frame blits the visible slice
// and draws lightweight overlays: playhead, cue, loop in/out, and loop region.

import { useCallback, useEffect, useRef, useState } from 'react';
import type { TrackPeaks } from '../track';

interface Props {
  peaks: TrackPeaks | null;
  position: number; // normalized 0..1
  onSeek: (norm: number) => void;

  // Phase 4 markers
  cueNorm?: number | null;
  loopIn?: number;
  loopOut?: number;
  loopActive?: boolean;
}

const CACHE_HEIGHT = 256;
const MIN_WINDOW = 0.02;

function clamp01(value: number): number {
  return Math.max(0, Math.min(1, value));
}

export default function Waveform({
  peaks,
  position,
  onSeek,
  cueNorm = null,
  loopIn = 0,
  loopOut = 1,
  loopActive = false,
}: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const cacheRef = useRef<HTMLCanvasElement | null>(null);
  const [windowFrac, setWindowFrac] = useState(1);

  useEffect(() => {
    setWindowFrac(1);
  }, [peaks]);

  useEffect(() => {
    if (!peaks) {
      cacheRef.current = null;
      return;
    }

    const w = peaks.buckets;
    let off = cacheRef.current;

    if (!off) {
      off = document.createElement('canvas');
      cacheRef.current = off;
    }

    off.width = w;
    off.height = CACHE_HEIGHT;

    const c = off.getContext('2d');
    if (!c) return;

    let peak = 0;
    for (let i = 0; i < w; i++) {
      const m = Math.max(Math.abs(peaks.min[i]), Math.abs(peaks.max[i]));
      if (m > peak) peak = m;
    }

    const norm = peak > 0 ? 1 / peak : 1;
    const mid = CACHE_HEIGHT / 2;

    c.clearRect(0, 0, w, CACHE_HEIGHT);
    c.strokeStyle = '#4cc2ff';
    c.beginPath();

    for (let x = 0; x < w; x++) {
      c.moveTo(x + 0.5, mid - peaks.min[x] * norm * mid);
      c.lineTo(x + 0.5, mid - peaks.max[x] * norm * mid);
    }

    c.stroke();
  }, [peaks]);

  const windowFor = useCallback(
    (totalBuckets: number) => {
      const win = Math.max(1, Math.round(totalBuckets * windowFrac));
      const center = position * totalBuckets;
      const start = Math.max(0, Math.min(totalBuckets - win, center - win / 2));
      return { start, win };
    },
    [position, windowFrac],
  );

  const normToX = useCallback(
    (norm: number, total: number, start: number, win: number, cssW: number) => {
      return ((clamp01(norm) * total - start) / win) * cssW;
    },
    [],
  );

  const drawVerticalMarker = useCallback(
    (
      ctx: CanvasRenderingContext2D,
      x: number,
      cssW: number,
      cssH: number,
      color: string,
      width = 2,
    ) => {
      if (x < 0 || x > cssW) return;

      ctx.strokeStyle = color;
      ctx.lineWidth = width;
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, cssH);
      ctx.stroke();
    },
    [],
  );

  const draw = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = window.devicePixelRatio || 1;
    const cssW = canvas.clientWidth;
    const cssH = canvas.clientHeight;

    if (cssW === 0 || cssH === 0) return;

    const bw = Math.round(cssW * dpr);
    const bh = Math.round(cssH * dpr);

    if (canvas.width !== bw || canvas.height !== bh) {
      canvas.width = bw;
      canvas.height = bh;
    }

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, cssW, cssH);

    const cache = cacheRef.current;

    if (!cache) {
      ctx.strokeStyle = '#2b303d';
      ctx.beginPath();
      ctx.moveTo(0, cssH / 2);
      ctx.lineTo(cssW, cssH / 2);
      ctx.stroke();
      return;
    }

    const total = cache.width;
    const { start, win } = windowFor(total);

    // Base waveform
    ctx.drawImage(cache, start, 0, win, cache.height, 0, 0, cssW, cssH);

    // Loop shaded region + loop in/out markers.
    // Do not draw default full-track loop markers before the user sets a real loop.
    const safeLoopIn = clamp01(loopIn);
    const safeLoopOut = clamp01(loopOut);
    const hasValidLoop = safeLoopOut > safeLoopIn;
    const hasUserLoop = hasValidLoop && (loopActive || safeLoopIn > 0 || safeLoopOut < 1);

    if (hasUserLoop) {
      const inX = normToX(safeLoopIn, total, start, win, cssW);
      const outX = normToX(safeLoopOut, total, start, win, cssW);

      const visibleLeft = Math.max(0, Math.min(cssW, inX));
      const visibleRight = Math.max(0, Math.min(cssW, outX));

      if (visibleRight > 0 && visibleLeft < cssW && visibleRight > visibleLeft) {
        ctx.fillStyle = loopActive ? 'rgba(74, 222, 128, 0.18)' : 'rgba(250, 204, 21, 0.12)';
        ctx.fillRect(visibleLeft, 0, visibleRight - visibleLeft, cssH);
      }

      drawVerticalMarker(ctx, inX, cssW, cssH, '#facc15', 2);
      drawVerticalMarker(ctx, outX, cssW, cssH, '#fb923c', 2);
    }

    // Cue marker
    if (cueNorm !== null) {
      const cueX = normToX(cueNorm, total, start, win, cssW);
      drawVerticalMarker(ctx, cueX, cssW, cssH, '#22c55e', 2);
    }

    // Playhead marker should stay visually strongest
    const playX = normToX(position, total, start, win, cssW);
    drawVerticalMarker(ctx, playX, cssW, cssH, '#ff6b6b', 2);
  }, [
    position,
    cueNorm,
    loopIn,
    loopOut,
    loopActive,
    windowFor,
    normToX,
    drawVerticalMarker,
  ]);

  useEffect(() => {
    draw();
  }, [draw]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const ro = new ResizeObserver(() => draw());
    ro.observe(canvas);

    return () => ro.disconnect();
  }, [draw]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const factor = e.deltaY > 0 ? 1.2 : 1 / 1.2;
      setWindowFrac((f) => Math.max(MIN_WINDOW, Math.min(1, f * factor)));
    };

    canvas.addEventListener('wheel', onWheel, { passive: false });

    return () => canvas.removeEventListener('wheel', onWheel);
  }, []);

  const handleClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const cache = cacheRef.current;
    if (!cache) return;

    const rect = e.currentTarget.getBoundingClientRect();
    const frac = (e.clientX - rect.left) / rect.width;
    const total = cache.width;
    const { start, win } = windowFor(total);

    onSeek(clamp01((start + frac * win) / total));
  };

  return <canvas ref={canvasRef} className="waveform" onClick={handleClick} />;
}
