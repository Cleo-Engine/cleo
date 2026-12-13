import { MARGIN_X, MARGIN_Y, buildCells, builtFraction, createBuildState, easeOut, stepBuild, type BuildState } from './pixelBuild';

// Draws the pixel build (pixelBuild.ts) on a canvas, for LogoLoader's `build` mode. The canvas covers the logo's
// box and the margins round it (where the scattered cloud floats), and is sized and placed here so the margins in
// pixelBuild.ts stay the only copy. Each frame: the cells, each a square of its own colour, at its place in the
// flight; then the sharp logo, cut to the columns that have landed by a gradient with a stop per column. The halo
// behind the logo (.cleo-logo-glow, logoLoader.css) follows the sharp part through `--cleo-progress` on `host`.

export interface PixelBuild {
  /** The load's progress, 0..1, or undefined to loop. */
  setProgress(progress: number | undefined): void;
  dispose(): void;
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`Could not load ${src}`));
    img.src = src;
  });
}

/** The pixel logo's colours, at most 48 columns across (so a full-size logo given in its place still works). */
function readPixels(img: HTMLImageElement): { rgba: Uint8ClampedArray; cols: number; rows: number } {
  const cols = Math.max(1, Math.min(img.naturalWidth, 48));
  const rows = Math.max(1, Math.round(cols * img.naturalHeight / img.naturalWidth));
  const c = document.createElement('canvas');
  c.width = cols; c.height = rows;
  const ctx = c.getContext('2d', { willReadFrequently: true })!;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, 0, 0, cols, rows);
  return { rgba: ctx.getImageData(0, 0, cols, rows).data, cols, rows };
}

export function createPixelBuild(canvas: HTMLCanvasElement, { logo, pixels, host }: {
  /** The sharp logo the pixels blend into. */
  logo: string;
  /** The pixel logo (brand/logo-pixel.png): one cell per pixel. */
  pixels: string;
  /** Gets `--cleo-progress` (how much is sharp), and `data-build-failed` if an image does not load. */
  host?: HTMLElement | null;
}): PixelBuild {
  Object.assign(canvas.style, {
    position: 'absolute', pointerEvents: 'none',
    left: `${-MARGIN_X * 100}%`, top: `${-MARGIN_Y * 100}%`,
    width: `${(1 + 2 * MARGIN_X) * 100}%`, height: `${(1 + 2 * MARGIN_Y) * 100}%`,
  });
  let target: number | undefined;
  let state: BuildState | null = null;
  let fills: string[] = [];
  let sharp: HTMLImageElement | null = null;
  // The sharp logo at the box's size in device pixels, and a scratch copy of it cut to the landed columns.
  const raster = document.createElement('canvas');
  const scratch = document.createElement('canvas');
  let shown = '';
  let raf = 0;
  let disposed = false;

  Promise.all([loadImage(pixels), loadImage(logo)]).then(([px, hd]) => {
    if (disposed) return;
    const { rgba, cols, rows } = readPixels(px);
    state = createBuildState(buildCells(rgba, cols, rows), cols, rows);
    fills = state.cells.map(c => `rgb(${c.r},${c.g},${c.b})`);
    sharp = hd;
  }, () => { host?.setAttribute('data-build-failed', ''); });

  function draw(s: BuildState, img: HTMLImageElement, now: number) {
    const dpr = window.devicePixelRatio || 1;
    const W = Math.round(canvas.clientWidth * dpr), H = Math.round(canvas.clientHeight * dpr);
    if (!W || !H) return;
    if (canvas.width !== W || canvas.height !== H) { canvas.width = W; canvas.height = H; }
    const ctx = canvas.getContext('2d')!;
    ctx.clearRect(0, 0, W, H);
    const bw = W / (1 + 2 * MARGIN_X), bh = H / (1 + 2 * MARGIN_Y);
    const ox = bw * MARGIN_X, oy = bh * MARGIN_Y;
    const { cells, p, hd, cols, rows } = s;
    const cw = bw / cols, ch = bh / rows;

    for (let i = 0; i < cells.length; i++) {
      const c = cells[i];
      const fade = 1 - hd[c.col];
      if (fade <= 0) continue;
      const e = easeOut(p[i]);
      let x0: number, y0: number, x1: number, y1: number;
      if (e >= 1) {
        // In place: edges on whole device pixels, shared with the neighbours, so the landed cells tile.
        x0 = Math.round(ox + c.col * cw); x1 = Math.round(ox + (c.col + 1) * cw);
        y0 = Math.round(oy + c.row * ch); y1 = Math.round(oy + (c.row + 1) * ch);
      } else {
        const sway = (1 - e) * 0.35, t = now * 2 * Math.PI / c.period + c.phase;
        const x = ox + bw * (c.sx + ((c.col + 0.5) / cols - c.sx) * e) + Math.sin(t) * sway * cw;
        const y = oy + bh * (c.sy + ((c.row + 0.5) / rows - c.sy) * e) + Math.cos(t * 0.77) * sway * ch;
        const size = c.size0 + (1 - c.size0) * e;
        x0 = Math.round(x - size * cw / 2); x1 = Math.max(x0 + 1, Math.round(x + size * cw / 2));
        y0 = Math.round(y - size * ch / 2); y1 = Math.max(y0 + 1, Math.round(y + size * ch / 2));
      }
      ctx.globalAlpha = (c.alpha0 + (1 - c.alpha0) * e) * c.a * fade;
      ctx.fillStyle = fills[i];
      ctx.fillRect(x0, y0, x1 - x0, y1 - y0);
    }
    ctx.globalAlpha = 1;

    let any = false, all = true;
    for (const v of hd) { if (v > 0) any = true; if (v < 1) all = false; }
    if (any) {
      const rw = Math.round(bw), rh = Math.round(bh), dx = Math.round(ox), dy = Math.round(oy);
      if (raster.width !== rw || raster.height !== rh) {
        raster.width = rw; raster.height = rh;
        const r = raster.getContext('2d')!;
        r.imageSmoothingQuality = 'high';
        r.drawImage(img, 0, 0, rw, rh);
      }
      if (all) ctx.drawImage(raster, dx, dy);
      else {
        if (scratch.width !== rw || scratch.height !== rh) { scratch.width = rw; scratch.height = rh; }
        const sc = scratch.getContext('2d')!;
        sc.globalCompositeOperation = 'copy';
        sc.drawImage(raster, 0, 0);
        sc.globalCompositeOperation = 'destination-in';
        const g = sc.createLinearGradient(0, 0, rw, 0);
        g.addColorStop(0, `rgba(0,0,0,${hd[0]})`);
        for (let col = 0; col < cols; col++) g.addColorStop((col + 0.5) / cols, `rgba(0,0,0,${hd[col]})`);
        g.addColorStop(1, `rgba(0,0,0,${hd[cols - 1]})`);
        sc.fillStyle = g;
        sc.fillRect(0, 0, rw, rh);
        sc.globalCompositeOperation = 'source-over';
        ctx.drawImage(scratch, dx, dy);
      }
    }

    const built = `${(builtFraction(s) * 100).toFixed(1)}%`;
    if (host && built !== shown) { host.style.setProperty('--cleo-progress', built); shown = built; }
  }

  const frame = (ms: number) => {
    if (disposed || !canvas.isConnected) return;
    raf = requestAnimationFrame(frame);
    if (!state || !sharp) return;
    stepBuild(state, ms / 1000, target);
    draw(state, sharp, ms / 1000);
  };
  raf = requestAnimationFrame(frame);

  return {
    setProgress(progress) { target = progress; },
    dispose() { disposed = true; cancelAnimationFrame(raf); },
  };
}
