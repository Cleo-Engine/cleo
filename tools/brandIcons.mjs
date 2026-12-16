// Builds every copy of the Cleo logo from the masters in applications/app-kit/src/assets/logo, Cleo.png and the
// Cleo.svg it was drawn from (clear glass), with glass-palette.json (the blue glass, see "The glass" below):
// the loading-screen logo and its pixelated copy, and the favicons, which each app serves from its public/brand/
// (Studio the blue glass, the Creator the clear logo and its vector); Studio's Creator-button icon; the desktop
// shell's and the Companion's window, tray and installer icons; and Cleo-glass.png, the blue master the website
// makes its copies from. It also copies the brand typeface, Outfit (assets/fonts/outfit), beside each app's logo.
// The outputs are committed, so no build depends on this; run it again (`npm run brand:icons`) when a master changes.
//
// Plain Node, no image library: the PNGs are decoded and encoded here with zlib, and resampled with an
// area average in premultiplied linear light (straight sRGB averaging darkens the soft glassy edges).
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { deflateSync, inflateSync, crc32 } from 'node:zlib';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(fileURLToPath(new URL('.', import.meta.url)), '..');
const masters = path.join(root, 'applications', 'app-kit', 'src', 'assets', 'logo');

// ---------------------------------------------------------------------------------------------- PNG I/O

/** Decodes an 8-bit RGBA, non-interlaced PNG (what the masters are) to `{ width, height, data }`. */
function decodePng(file) {
    const buf = readFileSync(file);
    let width = 0, height = 0;
    const idat = [];
    for (let p = 8; p < buf.length;) {
        const len = buf.readUInt32BE(p);
        const type = buf.toString('ascii', p + 4, p + 8);
        if (type === 'IHDR') {
            width = buf.readUInt32BE(p + 8);
            height = buf.readUInt32BE(p + 12);
            const [depth, colorType, , , interlace] = buf.subarray(p + 16, p + 21);
            if (depth !== 8 || colorType !== 6 || interlace !== 0) throw new Error(`${file}: expected 8-bit RGBA, non-interlaced`);
        }
        if (type === 'IDAT') idat.push(buf.subarray(p + 8, p + 8 + len));
        p += 12 + len;
    }
    const raw = inflateSync(Buffer.concat(idat));
    const stride = width * 4;
    const data = new Uint8Array(width * height * 4);
    for (let y = 0; y < height; y++) {
        const filter = raw[y * (stride + 1)];
        const line = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
        const row = y * stride;
        for (let x = 0; x < stride; x++) {
            const a = x >= 4 ? data[row + x - 4] : 0;
            const b = y > 0 ? data[row - stride + x] : 0;
            const c = x >= 4 && y > 0 ? data[row - stride + x - 4] : 0;
            let v = line[x];
            if (filter === 1) v += a;
            else if (filter === 2) v += b;
            else if (filter === 3) v += (a + b) >> 1;
            else if (filter === 4) v += paeth(a, b, c);
            data[row + x] = v & 255;
        }
    }
    return { width, height, data };
}

function paeth(a, b, c) {
    const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
    return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
}

/** Encodes RGBA pixels as a PNG, choosing each row's filter by the usual minimum-sum heuristic. */
function encodePng({ width, height, data }) {
    const stride = width * 4;
    const raw = Buffer.alloc(height * (stride + 1));
    const candidate = Buffer.alloc(stride);
    for (let y = 0; y < height; y++) {
        const row = y * stride;
        let best = Infinity;
        for (let filter = 0; filter < 5; filter++) {
            let sum = 0;
            for (let x = 0; x < stride; x++) {
                const a = x >= 4 ? data[row + x - 4] : 0;
                const b = y > 0 ? data[row - stride + x] : 0;
                const c = x >= 4 && y > 0 ? data[row - stride + x - 4] : 0;
                const predictor = filter === 0 ? 0 : filter === 1 ? a : filter === 2 ? b : filter === 3 ? (a + b) >> 1 : paeth(a, b, c);
                const v = (data[row + x] - predictor) & 255;
                candidate[x] = v;
                sum += v < 128 ? v : 256 - v;
            }
            if (sum < best) {
                best = sum;
                raw[y * (stride + 1)] = filter;
                candidate.copy(raw, y * (stride + 1) + 1);
            }
        }
    }
    const ihdr = Buffer.alloc(13);
    ihdr.writeUInt32BE(width, 0);
    ihdr.writeUInt32BE(height, 4);
    ihdr.set([8, 6, 0, 0, 0], 8);
    return Buffer.concat([
        Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
        chunk('IHDR', ihdr),
        chunk('IDAT', deflateSync(raw, { level: 9 })),
        chunk('IEND', Buffer.alloc(0)),
    ]);
}

function chunk(type, body) {
    const head = Buffer.alloc(8);
    head.writeUInt32BE(body.length, 0);
    head.write(type, 4, 'ascii');
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), body])) >>> 0, 0);
    return Buffer.concat([head, body, crc]);
}

/** A PNG-in-ICO container: Windows Vista and later (and electron-builder) read PNG entries at any size. */
function encodeIco(pngs) {
    const header = Buffer.alloc(6 + 16 * pngs.length);
    header.writeUInt16LE(0, 0);
    header.writeUInt16LE(1, 2);
    header.writeUInt16LE(pngs.length, 4);
    let offset = header.length;
    pngs.forEach(({ size, png }, i) => {
        const e = 6 + 16 * i;
        header[e] = size >= 256 ? 0 : size;
        header[e + 1] = size >= 256 ? 0 : size;
        header.writeUInt16LE(1, e + 4);
        header.writeUInt16LE(32, e + 6);
        header.writeUInt32LE(png.length, e + 8);
        header.writeUInt32LE(offset, e + 12);
        offset += png.length;
    });
    return Buffer.concat([header, ...pngs.map(p => p.png)]);
}

// ------------------------------------------------------------------------------------------ Resampling

const toLinear = new Float32Array(256).map((_, i) => {
    const c = i / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
});
const toSrgb = (l) => {
    const c = l <= 0.0031308 ? l * 12.92 : 1.055 * l ** (1 / 2.4) - 0.055;
    return Math.max(0, Math.min(255, Math.round(c * 255)));
};

/** The box around every pixel whose alpha is above `threshold`. */
function alphaBounds({ width, height, data }, threshold = 8) {
    let x0 = width, y0 = height, x1 = -1, y1 = -1;
    for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
            if (data[(y * width + x) * 4 + 3] <= threshold) continue;
            if (x < x0) x0 = x;
            if (x > x1) x1 = x;
            if (y < y0) y0 = y;
            if (y > y1) y1 = y;
        }
    }
    return { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
}

/** Premultiplied linear-light RGBA as floats, for averaging. */
function toFloat({ width, height, data }) {
    const f = new Float32Array(width * height * 4);
    for (let i = 0; i < width * height; i++) {
        const a = data[i * 4 + 3] / 255;
        f[i * 4] = toLinear[data[i * 4]] * a;
        f[i * 4 + 1] = toLinear[data[i * 4 + 1]] * a;
        f[i * 4 + 2] = toLinear[data[i * 4 + 2]] * a;
        f[i * 4 + 3] = a;
    }
    return { width, height, data: f };
}

function fromFloat({ width, height, data }) {
    const out = new Uint8Array(width * height * 4);
    for (let i = 0; i < width * height; i++) {
        const a = data[i * 4 + 3];
        if (a <= 1e-6) continue;
        out[i * 4] = toSrgb(data[i * 4] / a);
        out[i * 4 + 1] = toSrgb(data[i * 4 + 1] / a);
        out[i * 4 + 2] = toSrgb(data[i * 4 + 2] / a);
        out[i * 4 + 3] = Math.max(0, Math.min(255, Math.round(a * 255)));
    }
    return { width, height, data: out };
}

/**
 * For each destination column (or row) of a 1-D resize: which source pixels it covers and by how much.
 * The source span [srcStart, srcStart + srcLen) maps onto [dstStart, dstStart + dstLen) of `dstSize`
 * pixels; destination pixels outside it, or source pixels outside the image, contribute nothing.
 */
function areaWeights(srcSize, srcStart, srcLen, dstSize, dstStart, dstLen) {
    const scale = srcLen / dstLen;
    const taps = [];
    for (let d = 0; d < dstSize; d++) {
        const s0 = srcStart + (d - dstStart) * scale, s1 = s0 + scale;
        const list = [];
        for (let s = Math.floor(s0); s < Math.ceil(s1); s++) {
            if (s < 0 || s >= srcSize) continue;
            const w = Math.min(s + 1, s1) - Math.max(s, s0);
            if (w > 0) list.push([s, w / scale]);
        }
        taps.push(list);
    }
    return taps;
}

/**
 * Draws the source's `rect` into a transparent `width`×`height` image, scaled to `fit`×`fit` at most
 * (keeping its aspect) and centred.
 */
function render(src, rect, width, height, fit) {
    const scale = Math.min(fit / rect.w, fit / rect.h);
    const dw = rect.w * scale, dh = rect.h * scale;
    const dx = (width - dw) / 2, dy = (height - dh) / 2;
    const xs = areaWeights(src.width, rect.x, rect.w, width, dx, dw);
    const ys = areaWeights(src.height, rect.y, rect.h, height, dy, dh);
    return resample(src, xs, ys, width, height);
}

/** Separable area average by the given column and row taps (areaWeights): rows first, then columns. */
function resample(src, xs, ys, width, height) {
    const mid = new Float32Array(width * src.height * 4);
    for (let y = 0; y < src.height; y++) {
        for (let x = 0; x < width; x++) {
            const o = (y * width + x) * 4;
            for (const [s, w] of xs[x]) {
                const i = (y * src.width + s) * 4;
                mid[o] += src.data[i] * w;
                mid[o + 1] += src.data[i + 1] * w;
                mid[o + 2] += src.data[i + 2] * w;
                mid[o + 3] += src.data[i + 3] * w;
            }
        }
    }
    const out = new Float32Array(width * height * 4);
    for (let y = 0; y < height; y++) {
        for (const [s, w] of ys[y]) {
            for (let x = 0; x < width; x++) {
                const o = (y * width + x) * 4, i = (s * width + x) * 4;
                out[o] += mid[i] * w;
                out[o + 1] += mid[i + 1] * w;
                out[o + 2] += mid[i + 2] * w;
                out[o + 3] += mid[i + 3] * w;
            }
        }
    }
    return fromFloat({ width, height, data: out });
}

// --------------------------------------------------------------------------------------------- Outputs

function write(rel, bytes) {
    const file = path.join(root, rel);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, bytes);
    console.log(`cleo: ${rel} (${(bytes.length / 1024).toFixed(1)} KB)`);
}

/** The loading-screen logo's canvas: the artwork at long side `long` plus a hairline of transparent margin. */
function logoCanvas(rect, long) {
    const scale = long / Math.max(rect.w, rect.h);
    const margin = 2;
    return { scale, w: Math.round(rect.w * scale) + margin * 2, h: Math.round(rect.h * scale) + margin * 2 };
}

/** The loading-screen logo: trimmed to the artwork, long side `long`, with a hairline of transparent margin. */
function logo(src, rect, long) {
    const { w, h } = logoCanvas(rect, long);
    return encodePng(render(src, rect, w, h, long));
}

/**
 * The loading screen's pixelated logo (app-kit feedback/LogoLoader.tsx): the same canvas as `logo()`,
 * margin included, area-averaged down to `cols` columns. Shown stretched over logo.png's box with
 * `image-rendering: pixelated`, so it covers exactly what logo.png covers and the two line up.
 */
function logoPixels(src, rect, long, cols) {
    const { scale, w, h } = logoCanvas(rect, long);
    const rows = Math.round(cols * h / w);
    // logo.png's canvas in source pixels: render() centres the artwork, so the margin is split evenly.
    const sx = rect.x - (w - rect.w * scale) / 2 / scale, sy = rect.y - (h - rect.h * scale) / 2 / scale;
    const xs = areaWeights(src.width, sx, w / scale, cols, 0, cols);
    const ys = areaWeights(src.height, sy, h / scale, rows, 0, rows);
    return encodePng(resample(src, xs, ys, cols, rows));
}

/** The pixelated logo's columns: the loader is 180 CSS px wide, so 6 px blocks at 1x. */
const PIXEL_COLS = 30;

/** A square icon: the artwork centred with a little padding, which is what launchers and tabs expect. */
const icon = (src, rect, size) => encodePng(render(src, rect, size, size, size * 0.9));

// ------------------------------------------------------------------------------------------ The glass

// The masters are colourless glass: Cleo.png, and Cleo.svg it was drawn from. Studio's logo is the same glass in
// the blue and violet the logo had before, kept in glass-palette.json: for the old colour logo, the colour of each
// band of lightness (256 bands, averaged in linear light) and how much of the logo was at each lightness (its
// cumulative histogram). That file was made once from the old logo (`node tools/brandIcons.mjs --palette <old
// master.png>`), so the old artwork itself is no longer needed.
//
// A pixel of the new logo becomes glass in three steps:
//   1. Its lightness is matched to the old logo's distribution (the share of the new logo at or below it is the
//      old logo's share at or below the match), eased a little toward its own, and takes the old colour there.
//   2. The colour is turned toward the old logo's body blue and saturated, since averaging the old logo's cyan
//      and violet at each lightness leaves a greyer periwinkle than either.
//   3. Its rim lights up: a soft band inside the silhouette, sky blue at the top right fading to violet at the
//      bottom left, as light catches the edge of the old glass.

const GLASS = {
    /** How far the matched lightness eases toward the new logo's own (0: fully matched). */
    soften: 0.12,
    /** Lightness bands added after matching (negative: deeper glass). */
    lift: -12,
    /** The body's hue in degrees, how far toward it each colour turns, and the saturation gain. */
    hue: 226, hueMix: 0.6, saturation: 1.2,
    /** The rim: its strength, its width as a share of the artwork's width, and its two colours. */
    rim: 0.72, rimWidth: 0.015, rimSky: [135, 202, 255], rimViolet: [228, 182, 250],
};

/** A colour's lightness band, 0..255: luminance in linear light, back in sRGB steps. */
const band = (r, g, b) => toSrgb(0.2126 * toLinear[r] + 0.7152 * toLinear[g] + 0.0722 * toLinear[b]);

/** The cumulative share of the artwork's (mostly opaque) pixels at or below each lightness band. */
function lightnessCdf({ data }) {
    const counts = new Float64Array(256);
    let total = 0;
    for (let i = 0; i < data.length; i += 4) {
        if (data[i + 3] < 128) continue;
        counts[band(data[i], data[i + 1], data[i + 2])]++;
        total++;
    }
    const cdf = new Float64Array(256);
    let run = 0;
    for (let i = 0; i < 256; i++) { run += counts[i]; cdf[i] = run / Math.max(1, total); }
    return cdf;
}

/** glass-palette.json from the old colour master: each band's mean colour (gaps filled in) and the histogram. */
function derivePalette(file) {
    const img = decodePng(file);
    const sums = Array.from({ length: 256 }, () => [0, 0, 0, 0]);
    for (let i = 0; i < img.data.length; i += 4) {
        if (img.data[i + 3] < 128) continue;
        const s = sums[band(img.data[i], img.data[i + 1], img.data[i + 2])];
        s[0] += toLinear[img.data[i]]; s[1] += toLinear[img.data[i + 1]]; s[2] += toLinear[img.data[i + 2]]; s[3]++;
    }
    const known = sums.map(s => (s[3] ? [s[0] / s[3], s[1] / s[3], s[2] / s[3]] : null));
    const colors = known.map((c, i) => {
        if (c) return c;
        let lo = i - 1, hi = i + 1;
        while (lo >= 0 && !known[lo]) lo--;
        while (hi < 256 && !known[hi]) hi++;
        if (lo < 0) return known[hi];
        if (hi > 255) return known[lo];
        const t = (i - lo) / (hi - lo);
        return known[lo].map((v, k) => v + (known[hi][k] - v) * t);
    });
    const hex = c => '#' + c.map(v => toSrgb(v).toString(16).padStart(2, '0')).join('');
    return {
        about: 'Cleo\'s blue glass: the old colour logo\'s colour at each lightness band (sRGB, 0..255) and its cumulative histogram. Made by tools/brandIcons.mjs --palette; read by the same tool.',
        colors: colors.map(hex),
        cdf: [...lightnessCdf(img)].map(v => Math.round(v * 1e5) / 1e5),
    };
}

/** `rgb` (sRGB bytes) turned `mix` of the way toward `hue` degrees, its saturation times `gain`. */
function towardHue(rgb, hue, mix, gain) {
    const [r, g, b] = rgb.map(v => v / 255);
    const max = Math.max(r, g, b), min = Math.min(r, g, b), l = (max + min) / 2, d = max - min;
    if (!d) return rgb;
    const s = Math.min(1, (d / (1 - Math.abs(2 * l - 1))) * gain);
    let h = (max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4) * 60;
    h = (h + ((((hue - h + 540) % 360) - 180) * mix) + 360) % 360;
    const c = (1 - Math.abs(2 * l - 1)) * s, x = c * (1 - Math.abs((h / 60) % 2 - 1)), m = l - c / 2;
    const [rr, gg, bb] = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x];
    return [rr + m, gg + m, bb + m].map(v => Math.round(Math.max(0, Math.min(1, v)) * 255));
}

/** For each lightness band of `src`, its glass colour (steps 1 and 2) as sRGB bytes. */
function glassTable(src, palette) {
    const cdfNew = lightnessCdf(src);
    let lo = 0, hi = 255;
    while (lo < 255 && cdfNew[lo] < 0.02) lo++;
    while (hi > 0 && cdfNew[hi] > 0.98) hi--;
    const colors = palette.colors.map(h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16)));
    return Array.from({ length: 256 }, (_, b) => {
        // The middle of this band's share, so a band that holds many pixels lands in the middle of its match.
        const share = ((b > 0 ? cdfNew[b - 1] : 0) + cdfNew[b]) / 2;
        let o = 0;
        while (o < 255 && palette.cdf[o] < share) o++;
        const own = 40 + ((b - lo) / Math.max(1, hi - lo)) * 215;
        const matched = Math.round(Math.max(0, Math.min(255, o * (1 - GLASS.soften) + own * GLASS.soften + GLASS.lift)));
        return towardHue(colors[matched], GLASS.hue, GLASS.hueMix, GLASS.saturation);
    });
}

/** A box blur of one channel, `passes` times (three is close to a gaussian). */
function blurChannel(channel, width, height, radius, passes = 3) {
    let a = Float32Array.from(channel);
    const b = new Float32Array(channel.length);
    const clamp = (v, n) => Math.min(n - 1, Math.max(0, v));
    for (let p = 0; p < passes; p++) {
        for (let y = 0; y < height; y++) {
            const row = y * width;
            let s = 0;
            for (let x = -radius; x <= radius; x++) s += a[row + clamp(x, width)];
            for (let x = 0; x < width; x++) {
                b[row + x] = s / (2 * radius + 1);
                s += a[row + clamp(x + radius + 1, width)] - a[row + clamp(x - radius, width)];
            }
        }
        for (let x = 0; x < width; x++) {
            let s = 0;
            for (let y = -radius; y <= radius; y++) s += b[clamp(y, height) * width + x];
            for (let y = 0; y < height; y++) {
                a[y * width + x] = s / (2 * radius + 1);
                s += b[clamp(y + radius + 1, height) * width + x] - b[clamp(y - radius, height) * width + x];
            }
        }
    }
    return a;
}

/** The clear master as Studio's blue glass (steps 1 to 3), its alpha kept. */
function glassRaster(img, rect, palette) {
    const table = glassTable(img, palette);
    const { width, height } = img;
    const alpha = new Float32Array(width * height);
    for (let i = 0; i < alpha.length; i++) alpha[i] = img.data[i * 4 + 3] / 255;
    const near = blurChannel(alpha, width, height, Math.max(1, Math.round(rect.w * GLASS.rimWidth)));
    const sky = GLASS.rimSky.map(v => toLinear[v]), violet = GLASS.rimViolet.map(v => toLinear[v]);
    const data = new Uint8Array(img.data);
    for (let i = 0; i < alpha.length; i++) {
        if (!data[i * 4 + 3]) continue;
        const color = table[band(data[i * 4], data[i * 4 + 1], data[i * 4 + 2])].map(v => toLinear[v]);
        // How close to the silhouette's edge (1 at it, 0 well inside), and where along the diagonal the pixel is.
        const edge = Math.max(0, Math.min(1, (1 - near[i]) * 2.2)) * alpha[i] * GLASS.rim;
        const x = i % width, y = (i - x) / width;
        const t = Math.max(0, Math.min(1, ((rect.x + rect.w - x) / rect.w + (y - rect.y) / rect.h) / 2));
        for (let k = 0; k < 3; k++) {
            const rim = sky[k] + (violet[k] - sky[k]) * t;
            data[i * 4 + k] = toSrgb(color[k] + (rim - color[k]) * edge);
        }
    }
    return { width, height, data };
}

/**
 * The vector for a brand folder, cropped to exactly what `logo(…)`'s PNG covers (so the sharp and the pixel layers
 * line up), its editor metadata dropped. Only the clear logo has one: the glass's rim is the raster's.
 */
function logoSvg(text, raster, rect, long) {
    const view = /viewBox="([\d.\s-]+)"/.exec(text);
    if (!view) throw new Error('Cleo.svg has no viewBox');
    const [vx, vy, vw, vh] = view[1].trim().split(/\s+/).map(Number);
    const kx = vw / raster.width, ky = vh / raster.height;
    const { scale, w, h } = logoCanvas(rect, long);
    // The PNG's canvas in master pixels: render() centres the artwork, so the margin is split evenly.
    const sx = rect.x - (w - rect.w * scale) / 2 / scale, sy = rect.y - (h - rect.h * scale) / 2 / scale;
    const box = [vx + sx * kx, vy + sy * ky, (w / scale) * kx, (h / scale) * ky].map(v => +v.toFixed(3)).join(' ');
    const out = text
        .replace(/<\?xpacket[\s\S]*?\?>/g, '')
        .replace(/<metadata>[\s\S]*?<\/metadata>/, '')
        .replace(/<svg\b([^>]*)>/, (_, attrs) => `<svg${attrs.replace(/\s(id|data-name|viewBox|width|height)="[^"]*"/g, '')} viewBox="${box}" width="${w}" height="${h}">`)
        .replace(/\n\s*\n/g, '\n');
    return Buffer.from(out, 'utf8');
}

// --------------------------------------------------------------------------------------------- Run

const paletteArg = process.argv.indexOf('--palette');
if (paletteArg >= 0) {
    const file = process.argv[paletteArg + 1];
    if (!file) throw new Error('--palette needs the old colour master: node tools/brandIcons.mjs --palette <file.png>');
    write('applications/app-kit/src/assets/logo/glass-palette.json', Buffer.from(JSON.stringify(derivePalette(file), null, 1) + '\n'));
    process.exit(0);
}

/** The brand logos' long side: twice the loader's largest drawn size, so they stay sharp on a HiDPI screen. */
const LOGO_LONG = 800;

const palette = JSON.parse(readFileSync(path.join(masters, 'glass-palette.json'), 'utf8'));
const clearImg = decodePng(path.join(masters, 'Cleo.png'));
const svgText = readFileSync(path.join(masters, 'Cleo.svg'), 'utf8');
const rect = alphaBounds(clearImg);
const glassImg = glassRaster(clearImg, rect, palette);
const clear = toFloat(clearImg);
const glass = toFloat(glassImg);

// The blue master at full size, trimmed to the artwork: what the website's brand script (Page/scripts/brand.py)
// makes its copies from.
write('applications/app-kit/src/assets/logo/Cleo-glass.png', encodePng(render(glass, rect, rect.w + 8, rect.h + 8, Math.max(rect.w, rect.h))));

// Studio's are the blue glass, the Creator's the clear logo as drawn (and its vector).
for (const [app, src] of [['studio', glass], ['creator', clear]]) {
    const dir = `applications/${app}/public/brand`;
    if (src === clear) write(`${dir}/logo.svg`, logoSvg(svgText, clearImg, rect, LOGO_LONG));
    write(`${dir}/logo.png`, logo(src, rect, LOGO_LONG));
    write(`${dir}/logo-pixel.png`, logoPixels(src, rect, LOGO_LONG, PIXEL_COLS));
    write(`${dir}/favicon-32.png`, icon(src, rect, 32));
    write(`${dir}/icon-192.png`, icon(src, rect, 192));
}
// Studio's "Creator" button (features/assets/CreatorButton.tsx) shows the Creator's logo from
// Studio's own public/: the Creator's copy is behind a dev proxy that is empty while it is not running.
write('applications/studio/public/brand/creator-32.png', icon(clear, rect, 32));

// The desktop shell's window, executable and installer icons, and the Companion's (its tray and its installer).
const ico = src => encodeIco([16, 24, 32, 48, 64, 128, 256].map(size => ({ size, png: icon(src, rect, size) })));
for (const dir of ['applications/app-kit/desktop/icons', 'applications/companion/icons']) {
    write(`${dir}/icon.png`, icon(glass, rect, 512));
    write(`${dir}/icon.ico`, ico(glass));
}
write('applications/app-kit/desktop/icons/icon-creator.png', icon(clear, rect, 256));

// The brand typeface, Outfit (the wordmarks: CLEO ENGINE and the app's name under it), beside each app's logo with its
// licence: the pre-bundle splash and app-kit's theme.css load it from brand/outfit.ttf, and Publish ships the same file
// with an application (cleo/outfit.ttf). The variable font: every weight in one file.
const fonts = path.join(root, 'applications', 'app-kit', 'src', 'assets', 'fonts', 'outfit');
for (const app of ['studio', 'creator']) {
    write(`applications/${app}/public/brand/outfit.ttf`, readFileSync(path.join(fonts, 'Outfit-VariableFont_wght.ttf')));
    write(`applications/${app}/public/brand/outfit-OFL.txt`, readFileSync(path.join(fonts, 'OFL.txt')));
}
