// @ts-check
// asset_import's bytes. Studio runs in a browser (or the desktop app's) and cannot read the user's disk or fetch
// any URL, so the MCP server reads what the agent names (a file or a folder on this machine, a URL, or base64 it
// was handed) and sends the bytes over the bridge with the call (applications/studio/src/features/agentBridge/
// imports.ts ingests them as a drop on the Assets explorer would). Only asset files go: images, audio, videos (and the
// captions files beside them), models and
// what a model brings with it; at most MAX_IMPORT_BYTES in all, under the bridge's 64 MB message.

import fs from 'node:fs';
import path from 'node:path';

export const IMAGE_EXTS = ['.png', '.jpg', '.jpeg', '.bmp', '.tga', '.webp', '.tiff', '.gif'];
export const AUDIO_EXTS = ['.wav', '.mp3', '.ogg', '.m4a', '.flac', '.aac', '.opus', '.webm'];
export const MODEL_EXTS = ['.gltf', '.glb', '.obj', '.fbx', '.bin', '.mtl'];
/** Videos, and their captions (Studio: utils/videoAssets.ts VIDEO_EXTS, CAPTION_EXTS). A .webm is audio or video. */
export const VIDEO_EXTS = ['.mp4', '.m4v', '.mov', '.mkv', '.vtt', '.srt'];
export const IMPORT_EXTS = [...IMAGE_EXTS, ...AUDIO_EXTS, ...MODEL_EXTS, ...VIDEO_EXTS];

/** Raw bytes in one call (base64 grows them by a third; the bridge takes 64 MB a message). */
export const MAX_IMPORT_BYTES = 40 * 1024 * 1024;
/** Files from one folder. */
const MAX_FILES = 200;

const extOf = (/** @type {string} */ name) => path.extname(name).toLowerCase();
const allowed = (/** @type {string} */ name) => IMPORT_EXTS.includes(extOf(name));

/** @typedef {{ name: string, data: string }} ImportFile */

/**
 * The files an asset_import names, as `{ name, data }` (base64; a folder's files by their path inside it, so a
 * .gltf finds its .bin and textures/).
 * @param {{ path?: string, url?: string, base64?: { name: string, data: string } }} args
 * @param {{ fetch?: typeof fetch }} [opts]
 * @returns {Promise<ImportFile[]>}
 */
export async function readImport(args, opts = {}) {
    const given = ['path', 'url', 'base64'].filter(k => /** @type {any} */ (args)[k] !== undefined);
    if (given.length !== 1) throw new Error('asset_import takes one of path (a file or folder on this machine), url, base64 or source.');
    if (args.base64) {
        const { name, data } = args.base64;
        if (!allowed(name)) throw new Error(`"${name}": asset_import takes images, audio and models, and videos with their captions (${IMPORT_EXTS.join(' ')}).`);
        const bytes = Buffer.byteLength(data, 'base64');
        if (bytes > MAX_IMPORT_BYTES) throw new Error(`${name} is ${mb(bytes)}: at most ${mb(MAX_IMPORT_BYTES)} in one call.`);
        return [{ name: path.basename(name), data }];
    }
    if (args.url) return [await fetchOne(args.url, opts.fetch ?? fetch)];
    return readPath(String(args.path));
}

const mb = (/** @type {number} */ n) => `${(n / 1048576).toFixed(1)} MB`;

/** @param {string} target @returns {ImportFile[]} */
function readPath(target) {
    if (!path.isAbsolute(target)) throw new Error(`path is absolute: "${target}" is not.`);
    let st;
    try { st = fs.statSync(target); } catch { throw new Error(`Nothing at ${target}.`); }
    /** @type {{ abs: string, rel: string }[]} */
    const picked = [];
    if (st.isFile()) {
        if (!allowed(target)) throw new Error(`"${path.basename(target)}": asset_import takes images, audio and models, and videos with their captions (${IMPORT_EXTS.join(' ')}).`);
        picked.push({ abs: target, rel: path.basename(target) });
    } else if (st.isDirectory()) {
        const visit = (/** @type {string} */ dir, /** @type {number} */ depth) => {
            for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
                const abs = path.join(dir, e.name);
                if (e.isDirectory()) { if (depth < 4 && !e.name.startsWith('.')) visit(abs, depth + 1); continue; }
                if (!allowed(e.name)) continue;
                picked.push({ abs, rel: path.relative(target, abs).split(path.sep).join('/') });
                if (picked.length > MAX_FILES) throw new Error(`More than ${MAX_FILES} asset files under ${target}: point at a smaller folder.`);
            }
        };
        visit(target, 0);
        if (!picked.length) throw new Error(`No images, audio, models or videos under ${target}.`);
    } else throw new Error(`${target} is not a file or folder.`);
    let total = 0;
    for (const p of picked) total += fs.statSync(p.abs).size;
    if (total > MAX_IMPORT_BYTES) throw new Error(`${mb(total)} under ${target}: at most ${mb(MAX_IMPORT_BYTES)} in one call (import its files in parts).`);
    return picked.map(p => ({ name: p.rel, data: fs.readFileSync(p.abs).toString('base64') }));
}

/** @type {Record<string, string>} */
const TYPE_EXT = {
    'image/png': '.png', 'image/jpeg': '.jpg', 'image/webp': '.webp', 'image/gif': '.gif', 'image/bmp': '.bmp',
    'audio/wav': '.wav', 'audio/x-wav': '.wav', 'audio/mpeg': '.mp3', 'audio/ogg': '.ogg', 'audio/flac': '.flac',
    'model/gltf-binary': '.glb', 'model/gltf+json': '.gltf',
    'video/mp4': '.mp4', 'video/webm': '.webm', 'video/quicktime': '.mov', 'video/x-matroska': '.mkv',
};

/** @param {string} url @param {typeof fetch} doFetch @returns {Promise<ImportFile>} */
async function fetchOne(url, doFetch) {
    let u;
    try { u = new URL(url); } catch { throw new Error(`"${url}" is not a URL.`); }
    if (u.protocol !== 'https:' && u.protocol !== 'http:') throw new Error('url is http(s).');
    const res = await doFetch(u, { redirect: 'follow' });
    if (!res.ok) throw new Error(`${u.host} answered ${res.status} for ${u.pathname}.`);
    const length = Number(res.headers.get('content-length') ?? 0);
    if (length > MAX_IMPORT_BYTES) throw new Error(`${url} is ${mb(length)}: at most ${mb(MAX_IMPORT_BYTES)}.`);
    let name = decodeURIComponent(path.posix.basename(u.pathname)) || 'download';
    if (!allowed(name)) {
        const ext = TYPE_EXT[(res.headers.get('content-type') ?? '').split(';')[0].trim()];
        if (!ext) throw new Error(`${url} is not an image, audio or model file, or a video (${res.headers.get('content-type') ?? 'no content type'}).`);
        name = `${name.replace(/\.[^.]*$/, '')}${ext}`;
    }
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length > MAX_IMPORT_BYTES) throw new Error(`${url} is ${mb(buf.length)}: at most ${mb(MAX_IMPORT_BYTES)}.`);
    return { name, data: buf.toString('base64') };
}
