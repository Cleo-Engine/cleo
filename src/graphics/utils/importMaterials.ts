import type { GltfParseResult } from './gltfLoader';
import { applyImportRules, bakesWanted, factsWanted, type BakeRequest, type BakeResult, type ImageRef, type ImportFacts,
         type ImportRoute } from './importMaterialRules';
import { alphaOfFileName, alphaOfMime, footprintStats, sniffImage, type FootprintStats, type HeaderAlpha } from './textureFacts';
import { bakeSpecGloss, bakeSpecularLevel, bakeTransmissionOpacity, type RgbaImage } from './textureBake';

/**
 * The import rules (utils/importMaterialRules.ts) run over a parsed model: the images they ask about are read and
 * measured, the maps they want baked are baked and added to the model, and the rules then refine every material and
 * leave their notes on `parsed.notes`. Runs in the import worker (applications/studio/src/workers/importJobs.ts) or
 * inline, before the result's buffers are transferred: the bytes, the uploaded files and the meshes' UVs are all
 * here. Never touches the DOM -- pixels come from `createImageBitmap` and `OffscreenCanvas`, and without them (an old
 * Safari, Node) the rules run on what the files' headers say alone, and nothing is baked.
 */

/** Decodes images to RGBA8 and encodes them as PNG. */
export interface ImageCodec {
    /** The pixels, scaled to fit `maxSize` on the long side when given. Null when the image does not decode. */
    decode(bytes: Uint8Array, mime: string, maxSize?: number): Promise<RgbaImage | null>;
    encodePng(image: RgbaImage): Promise<Uint8Array | null>;
}

/** Facts are measured at this size at most: plenty for a class and a mean. */
const FACT_SIZE = 256;
/** Bakes are made at their sources' size, up to this. */
const BAKE_SIZE = 2048;

/** The codec of a browser or a worker in one, or null without `createImageBitmap` and `OffscreenCanvas`. */
export function browserImageCodec(): ImageCodec | null {
    const g = globalThis as any;
    if (typeof g.createImageBitmap !== 'function' || typeof g.OffscreenCanvas !== 'function') return null;
    return {
        async decode(bytes, mime, maxSize) {
            try {
                const blob = new Blob([bytes as Uint8Array<ArrayBuffer>], { type: mime });
                const bitmap: ImageBitmap = await g.createImageBitmap(blob, { premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
                const scale = maxSize ? Math.min(1, maxSize / Math.max(bitmap.width, bitmap.height)) : 1;
                const width = Math.max(1, Math.round(bitmap.width * scale));
                const height = Math.max(1, Math.round(bitmap.height * scale));
                const canvas = new g.OffscreenCanvas(width, height);
                const ctx = canvas.getContext('2d', { willReadFrequently: true });
                if (!ctx) return null;
                ctx.drawImage(bitmap, 0, 0, width, height);
                bitmap.close?.();
                const data = ctx.getImageData(0, 0, width, height).data as Uint8ClampedArray;
                return { data, width, height };
            } catch {
                return null;
            }
        },
        async encodePng(image) {
            try {
                const canvas = new g.OffscreenCanvas(image.width, image.height);
                const ctx = canvas.getContext('2d');
                if (!ctx) return null;
                ctx.putImageData(new g.ImageData(image.data, image.width, image.height), 0, 0);
                const blob: Blob = await canvas.convertToBlob({ type: 'image/png' });
                return new Uint8Array(await blob.arrayBuffer());
            } catch {
                return null;
            }
        },
    };
}

/** The bytes and type of one image the rules may read, or null where there are none to read. */
type ImageBytes = { bytes: Uint8Array; mime: string } | null;

function mimeOfName(name: string): string {
    const ext = name.toLowerCase().split('.').pop();
    return ext === 'png' ? 'image/png' : ext === 'webp' ? 'image/webp' : ext === 'jpg' || ext === 'jpeg' ? 'image/jpeg'
        : ext === 'avif' ? 'image/avif' : ext === 'gif' ? 'image/gif' : 'application/octet-stream';
}

function bytesOfDataUri(uri: string): ImageBytes {
    const m = /^data:([^;,]+)?(;base64)?,([\s\S]*)$/.exec(uri);
    if (!m) return null;
    const mime = m[1] || 'image/png';
    if (!m[2]) return { bytes: new TextEncoder().encode(decodeURIComponent(m[3])), mime };
    const bin = atob(m[3]);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return { bytes, mime };
}

/**
 * Measure, bake and run the import rules over `parsed`, in place. `files` are every file that came with the model
 * (sidecar maps among them); `route` the reader it came through.
 */
export async function refineImportedMaterials(parsed: GltfParseResult, files: readonly File[], route: ImportRoute,
                                              codec: ImageCodec | null = browserImageCodec()): Promise<void> {
    const sidecars = files.map(f => f.name);
    const byName = (name: string) => files.find(f => f.name === name) ?? files.find(f => f.name.toLowerCase() === name.toLowerCase());

    const bytesCache = new Map<ImageRef, Promise<ImageBytes>>();
    const bytesOf = (ref: ImageRef): Promise<ImageBytes> => {
        let p = bytesCache.get(ref);
        if (!p) {
            p = (async (): Promise<ImageBytes> => {
                if (typeof ref === 'string') {
                    const file = byName(ref.slice('file:'.length));
                    return file ? { bytes: new Uint8Array(await file.arrayBuffer()), mime: file.type || mimeOfName(file.name) } : null;
                }
                const image = parsed.images[ref];
                if (!image) return null;
                if (image.kind === 'bytes') return { bytes: image.bytes, mime: image.mime };
                if (image.kind === 'dataUri') return bytesOfDataUri(image.uri);
                if (image.kind === 'file') {
                    const file = byName(image.fileName);
                    return file ? { bytes: new Uint8Array(await file.arrayBuffer()), mime: file.type || mimeOfName(file.name) } : null;
                }
                return null;
            })();
            bytesCache.set(ref, p);
        }
        return p;
    };
    const nameOf = (ref: ImageRef): string | undefined => {
        if (typeof ref === 'string') return ref.slice('file:'.length);
        const image = parsed.images[ref];
        return image?.kind === 'file' ? image.fileName : image?.kind === 'path' || image?.kind === 'missing' ? image.uri : undefined;
    };

    // ---- Facts ----------------------------------------------------------------------------------------------
    const header = new Map<ImageRef, HeaderAlpha>();
    const stats = new Map<string, FootprintStats>();
    const small = new Map<ImageRef, Promise<RgbaImage | null>>();
    for (const request of factsWanted(parsed, sidecars)) {
        const data = await bytesOf(request.ref);
        if (!header.has(request.ref)) {
            const image = typeof request.ref === 'number' ? parsed.images[request.ref] : undefined;
            header.set(request.ref, data ? (() => {
                const sniffed = sniffImage(data.bytes).alpha;
                return sniffed !== 'unknown' ? sniffed : alphaOfMime(data.mime);
            })() : image?.kind === 'bytes' ? alphaOfMime(image.mime) : alphaOfFileName(nameOf(request.ref)));
        }
        if (!codec || !data) continue;
        let pixels = small.get(request.ref);
        if (!pixels) { pixels = codec.decode(data.bytes, data.mime, FACT_SIZE); small.set(request.ref, pixels); }
        const img = await pixels;
        if (!img) continue;
        const meshes = parsed.meshes.filter(m => m.materialIndex === request.material).map(m => m.geometry);
        stats.set(`${request.material}|${request.ref}`,
                  footprintStats(img.data, img.width, img.height, meshes, header.get(request.ref) !== 'none'));
    }
    const facts: ImportFacts = {
        footprint: (material, ref) => stats.get(`${material}|${ref}`),
        headerAlpha: (ref) => header.get(ref) ?? alphaOfFileName(nameOf(ref)),
    };

    // ---- Bakes ----------------------------------------------------------------------------------------------
    const bakes: BakeResult[] = [];
    if (codec) {
        const full = new Map<number, Promise<RgbaImage | null>>();
        const pixels = async (index: number | undefined): Promise<RgbaImage | null> => {
            if (index === undefined) return null;
            let p = full.get(index);
            if (!p) {
                p = (async () => {
                    const data = await bytesOf(index);
                    return data ? codec.decode(data.bytes, data.mime, BAKE_SIZE) : null;
                })();
                full.set(index, p);
            }
            return p;
        };
        const add = async (image: RgbaImage, name: string): Promise<number | undefined> => {
            const png = await codec.encodePng(image);
            if (!png) return undefined;
            const index = parsed.images.length;
            parsed.images.push({ kind: 'bytes', bytes: png, mime: 'image/png', name });
            if (parsed.imageNames) parsed.imageNames.push(name);
            return index;
        };
        for (const request of bakesWanted(parsed)) {
            const label = safeName(parsed.materials[request.material]?.name || `material_${request.material}`);
            const done = await bake(request, pixels, add, label);
            if (done) bakes.push(done);
        }
    }

    const notes = applyImportRules(parsed, facts, { route, sidecars, bakes });
    parsed.notes = [...(parsed.notes ?? []), ...notes];
}

async function bake(request: BakeRequest, pixels: (index: number | undefined) => Promise<RgbaImage | null>,
                    add: (image: RgbaImage, name: string) => Promise<number | undefined>, label: string): Promise<BakeResult | null> {
    if (request.kind === 'specGloss') {
        const diffuse = await pixels(request.diffuse);
        const specGloss = await pixels(request.specGloss);
        if ((request.diffuse !== undefined && !diffuse) || (request.specGloss !== undefined && !specGloss)) return null;
        const out = bakeSpecGloss(diffuse, specGloss, request.diffuseFactor, request.specularFactor, request.glossiness, BAKE_SIZE);
        const baseColor = await add(out.baseColor, `${label}_basecolor.png`);
        const metallicRoughness = await add(out.metallicRoughness, `${label}_metalrough.png`);
        return baseColor !== undefined && metallicRoughness !== undefined ? { request, images: { baseColor, metallicRoughness } } : null;
    }
    if (request.kind === 'specular') {
        const strength = await pixels(request.strength);
        const color = await pixels(request.color);
        if ((request.strength !== undefined && !strength) || (request.color !== undefined && !color)) return null;
        const out = bakeSpecularLevel(strength, color, request.ior, request.factor, request.colorFactor, BAKE_SIZE);
        const specularMap = await add(out, `${label}_specular.png`);
        return specularMap !== undefined ? { request, images: { specularMap } } : null;
    }
    const transmission = await pixels(request.texture);
    if (!transmission) return null;
    const mask = await add(bakeTransmissionOpacity(transmission, request.factor, BAKE_SIZE), `${label}_opacity.png`);
    return mask !== undefined ? { request, images: { mask } } : null;
}

/** A material name as a file name's stem. */
function safeName(name: string): string {
    return name.replace(/[^A-Za-z0-9_\-]+/g, '_').replace(/^_+|_+$/g, '') || 'material';
}
