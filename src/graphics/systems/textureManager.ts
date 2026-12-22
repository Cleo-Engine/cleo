import { loadImage } from "../imageLoad";
import { isTga, tgaToPng } from '../utils/tga';
import { CubemapFaces, Texture, TextureConfig } from "../texture";
import { parseBase64DataUri } from "../../core/base64";
import { Logger } from "../../core/logger";
import { v4 as uuidv4 } from 'uuid';
import { device } from '../rhi/deviceHandle';
import { compressedSizeError } from '../rhi/types';
import { readKtx2Index, isKtx2, type Ktx2Index } from '../ktx2/ktx2Index';
import { rgbaToPng } from '../utils/pngEncode';
import { chooseTranscodeTarget, prefersBC, RGBA8_CHOICE, type TranscodeChoice } from '../ktx2/formatSelect';
import { ktx2ToRgba, type Ktx2Transcoder } from '../ktx2/transcoder';
import { TextureStreamer, type Ktx2RangeSource } from '../streaming/textureStreamer';

/**
 * Decode an encoded image through a blob: URL into an `HTMLImageElement` (never an ImageBitmap: see
 * addTextureFromBytes). The URL comes back with it, owned by the caller; revoked here only on failure.
 */
/**
 * Load `url` into `image` with its pixels decoded before anything uploads it: once loaded, `decode()` does the
 * decoding off the main thread, where a plain `onload` leaves it to the upload itself (texImage2D decodes a 4K map
 * synchronously, a few hundred milliseconds the page is frozen for). Where `decode()` is missing or refuses (an
 * older browser, a detached document) the load alone resolves it.
 */
function loadDecoded(image: HTMLImageElement, url: string): Promise<void> {
    return new Promise<void>((resolve, reject) => {
        image.onload = () => {
            if (typeof image.decode !== 'function') { resolve(); return; }
            image.decode().then(() => resolve(), () => resolve());
        };
        image.onerror = () => reject(new Error('the image did not decode'));
        image.src = url;
    });
}

function decodeBlob(blob: Blob): Promise<{ image: HTMLImageElement; url: string }> {
    const url = URL.createObjectURL(blob);
    const image = new Image();
    return loadDecoded(image, url).then(() => ({ image, url }), e => { URL.revokeObjectURL(url); throw e; });
}

/**
 * What a published application keeps of a texture once its image is on the GPU (see {@link
 * TextureManager.setRetention}). Studio sets none and keeps everything: it saves, publishes and previews from what it
 * kept.
 */
export interface TextureRetention {
    /** Keep the decoded image of `id` (`width` x `height`) after upload, because something reads it. */
    keep(id: string, width: number, height: number): boolean;
    /** The encoded image of `id` once more, for {@link TextureManager.ensureImage}; null when it cannot be had. */
    reload(id: string): Promise<Blob | null>;
}

/**
 * Something that writes a texture each frame from outside the draws: a Video node's picture. Pumped by the renderer
 * before anything binds a texture (TextureManager.addLiveSource).
 */
export interface LiveTextureSource {
    /** Write this frame's picture, if there is a new one and anything still draws it. `frame`: the renderer's counter. */
    pump(frame: number): void;
}

export class TextureManager {
    private static _instance: TextureManager | null = null;
    private _textures: Map<string, Texture>;
    /** Images still decoding into a registered texture. See {@link pendingLoads}. */
    private _pending = 0;
    private _idle: (() => void)[] = [];
    private _retention: TextureRetention | null = null;
    /** ensureImage decodes in flight, by id, so concurrent askers share one. */
    private _reloading = new Map<string, Promise<boolean>>();
    private _imageRevision = 0;
    /** Textures registered from a File whose bytes are still being read, by id. See {@link isAwaitingBytes}. */
    private _awaitingBytes = new Map<string, Texture>();
    /** Inside {@link bytesOnly}: how deep. */
    private _bytesOnlyDepth = 0;
    /** Textures registered for their bytes alone: never decoded, never uploaded. */
    private readonly _bytesOnly = new WeakSet<Texture>();
    /** What writes a texture each frame from outside the draws (a video's picture). See {@link addLiveSource}. */
    private readonly _liveSources = new Set<LiveTextureSource>();
    /** What registers a texture asked for and not registered (a published application's). See {@link setTextureLoader}. */
    private _loader: ((id: string) => boolean) | null = null;
    /** The ids already put to the loader since it was set, so a draw that keeps asking asks it once. */
    private readonly _askedLoader = new Set<string>();

    private constructor() {
        this._textures = new Map<string, Texture>();
    }

    /**
     * Have `source` pumped once a frame, before anything binds a texture (Renderer.pumpTextures): a Video node writes
     * its newest picture there, so every view of the frame shows the same one. Until {@link removeLiveSource}.
     */
    public addLiveSource(source: LiveTextureSource): void { this._liveSources.add(source); }
    public removeLiveSource(source: LiveTextureSource): void { this._liveSources.delete(source); }

    /** Pump every live source (see {@link addLiveSource}). `frame` is the renderer's frame counter. */
    public pumpLiveSources(frame: number): void {
        if (this._liveSources.size === 0) return;
        // Copied: a source may leave (its node removed) from inside its pump.
        for (const source of [...this._liveSources]) {
            try { source.pump(frame); } catch (e) { console.warn('A live texture source failed:', e); }
        }
    }

    public static get Instance(): TextureManager {
        if (!TextureManager._instance)
            TextureManager._instance = new TextureManager();
        return TextureManager._instance;
    }

    /**
     * Register a texture and return the id it is stored under.
     * @param id Omit to generate one, in which case the return value is the only handle to it.
     */
    public addTexture(texture: Texture, id?: string): string {
        const identifier = id || uuidv4();
        this._textures.set(identifier, texture);
        return identifier;
    }

    /** Render Textures: textures cameras draw into (CameraNode.output), by id, with their config. See {@link addRenderTexture}. */
    private readonly _renderTextures = new Map<string, string>();

    /**
     * Register an empty texture of `width` x `height` for a camera to draw into (CameraNode.output) and anything to
     * show, as it would any other. Black until a camera has drawn. Registering an id again resizes it, keeping the
     * texture whoever shows it holds. `config` is its wrapping, filtering and mipmaps.
     */
    public addRenderTexture(width: number, height: number, config?: TextureConfig, id?: string): string {
        const identifier = id || uuidv4();
        const side = (v: number) => Math.min(4096, Math.max(1, Math.round(Number.isFinite(v) ? v : 512)));
        const w = side(width), h = side(height);
        const key = JSON.stringify(config ?? {});
        const existing = this.renderTexture(identifier);
        if (existing && this._renderTextures.get(identifier) === key) {
            if (existing.width !== w || existing.height !== h) existing.create(null, w, h);
            return identifier;
        }
        // Eight bits a channel: the picture as the screen would show it, and what a readback takes.
        const texture = new Texture({ ...config, format: undefined, precision: 'low', usage: 'color', target: 'texture2D' });
        texture.create(null, w, h);
        this.removeTexture(identifier);
        this._textures.set(identifier, texture);
        this._renderTextures.set(identifier, key);
        return identifier;
    }

    /** The Render Texture registered as `id`, or null when there is none or `id` is an image. */
    public renderTexture(id: string): Texture | null {
        return this._renderTextures.has(id) ? this._textures.get(id) ?? null : null;
    }

    /** Every Render Texture registered: what a published application registers again at its start. */
    public renderTextures(): { id: string; width: number; height: number; config: TextureConfig }[] {
        return [...this._renderTextures].flatMap(([id, config]) => {
            const texture = this._textures.get(id);
            return texture ? [{ id, width: texture.width, height: texture.height, config: JSON.parse(config) }] : [];
        });
    }

    private readonly _pictureReads = new Map<string, { promise: Promise<ImageData | null>; settle: (picture: ImageData | null) => void }>();

    /**
     * The picture a Render Texture holds, for the page (a UI image, a thumbnail): read back at the end of the next
     * frame drawn, without stalling it. Counts as something showing it, so a camera that draws only while it is seen
     * draws. Null when `id` is no Render Texture.
     */
    public readRenderTexture(id: string): Promise<ImageData | null> {
        if (!this.renderTexture(id)) return Promise.resolve(null);
        const asked = this._pictureReads.get(id);
        if (asked) return asked.promise;
        let settle!: (picture: ImageData | null) => void;
        const promise = new Promise<ImageData | null>(resolve => { settle = resolve; });
        this._pictureReads.set(id, { promise, settle });
        return promise;
    }

    /** @internal The Render Textures {@link readRenderTexture} waits on, for the renderer. */
    public pictureReads(): Iterable<string> { return this._pictureReads.keys(); }

    /** @internal Read back what was asked for. Only where nothing recorded is still to be submitted. */
    public servePictureReads(): void {
        for (const [id, { settle }] of this._pictureReads) {
            const texture = this.renderTexture(id);
            if (!texture) { settle(null); continue; }
            const width = texture.width, height = texture.height;
            // Rows bottom-up on both backends: a texture holds its picture as an image's upload does (flipped).
            void device.readPixels(texture.attachmentView, 0, 0, width, height).then(rows => {
                const picture = new ImageData(width, height);
                const stride = width * 4;
                for (let y = 0; y < height; y++) picture.data.set(rows.subarray((height - 1 - y) * stride, (height - y) * stride), y * stride);
                // Over anything it sits on: what the camera drew is opaque.
                for (let i = 3; i < picture.data.length; i += 4) picture.data[i] = 255;
                settle(picture);
            }, () => settle(null));
        }
        this._pictureReads.clear();
    }

    /**
     * Textures registered whose image has not arrived yet: they draw as nothing (or their fallback) until it
     * does. A movie render waits for none before each frame ({@link whenLoaded}).
     */
    public get pendingLoads(): number { return this._pending; }

    /**
     * True while `id` was registered from a File ({@link addTextureFromFile}) and its bytes have not been read
     * yet: {@link getSource} says null for now, but WILL have them. A reader deciding whether a texture has bytes
     * to keep (Studio's texture records) must wait for these rather than file the texture as byte-less for good.
     */
    public isAwaitingBytes(id: string): boolean {
        const reading = this._awaitingBytes.get(id);
        return !!reading && this._textures.get(id) === reading;
    }

    /** Resolves once no texture is still loading (at once when none is). */
    public whenLoaded(): Promise<void> {
        if (this._pending === 0) return Promise.resolve();
        return new Promise(resolve => this._idle.push(resolve));
    }

    /**
     * Moves whenever a texture's decoded image arrives ({@link Texture.data}): a reader that found an image
     * missing (still loading, or released) knows to look again.
     */
    public get imageRevision(): number { return this._imageRevision; }

    /**
     * What to keep of each texture after upload. A published application sets one, so a texture read from data.bin
     * keeps neither its encoded bytes nor, unless `keep` says so, its decoded image; null (Studio's)
     * keeps both, as always.
     */
    public setRetention(retention: TextureRetention | null): void { this._retention = retention; }

    private _transcoder: Ktx2Transcoder | null = null;
    /** Compressed textures whose file was encoded flipped (see addCompressedTexture). */
    private _ktx2Flipped = new Set<string>();

    /**
     * What turns KTX2 textures into GPU blocks: the host's (a Basis worker pool, ktx2/basisWorkerPool.ts), set once
     * at startup. Without one, {@link addCompressedTexture} fails every texture.
     */
    public setTranscoder(transcoder: Ktx2Transcoder | null): void { this._transcoder = transcoder; }
    public get transcoder(): Ktx2Transcoder | null { return this._transcoder; }

    /**
     * Register a texture from a Basis-encoded KTX2 file (ETC1S or UASTC), transcoded to the best format this device
     * samples (ktx2/formatSelect.ts) and uploaded level by level, smallest first. The id is usable at once, as with
     * {@link addTextureFromBlob}; `loaded` resolves true once every level is on the GPU, false when the texture could
     * not be made (it is then dropped, with a warning).
     *
     * The file's orientation and mips were baked in when it was encoded, so `config.flipY` and `config.mipMap` are
     * overridden: nothing is flipped, and the chain is the file's. No pixels are kept: such a texture has no `data`
     * and no `source`; with a {@link setRetention} policy, {@link ensureImage} decodes its level 0 for a reader.
     *
     * `bytes` may be a promise (a published application reading data.bin) when `index` says what the file is: the
     * texture is then registered and allocated at once, and filled when the bytes land.
     */
    public addCompressedTexture(bytes: Uint8Array | Promise<Uint8Array>, config?: TextureConfig, id?: string,
                                index?: Ktx2Index): { id: string; loaded: Promise<boolean> } {
        const identifier = id || uuidv4();
        if (!index) {
            try {
                if (!(bytes instanceof Uint8Array)) throw new Error('its index is needed when its bytes are still on the way');
                index = readKtx2Index(bytes);
            } catch (err) {
                Logger.warn(`Could not read KTX2 texture "${identifier}": ${(err as Error).message}`, 'Texture');
                return { id: identifier, loaded: Promise.resolve(false) };
            }
        }
        const made = this._compressedTextureFor(index, config, identifier);
        if (!made) return { id: identifier, loaded: Promise.resolve(false) };
        const { texture, choice, blocks } = made;
        this._textures.set(identifier, texture);
        if (blocks) texture.allocateCompressed(index.width, index.height, index.levelCount);

        this._beginLoad();
        const transcoder = this._transcoder;
        const target = choice.basis;
        // Blocks: every level, smallest first, so what lands first is drawable. RGBA8: level 0, mips built on the GPU.
        const levels = blocks ? [...Array(index.levelCount).keys()].reverse() : [0];
        const loaded = (async () => {
            if (!transcoder) throw new Error('no texture transcoder is set (TextureManager.setTranscoder)');
            const file = await bytes;
            if (this._textures.get(identifier) !== texture) return false;
            const out = await transcoder.transcode({ file, levels, target });
            if (this._textures.get(identifier) !== texture) return false;   // removed or replaced meanwhile
            if (blocks) {
                for (const level of out) texture.writeCompressedLevel(level.level, level.data);
            } else {
                const base = out[0];
                texture.createFromPixels(new Uint8ClampedArray(base.data.buffer, base.data.byteOffset, base.data.byteLength),
                                         base.width, base.height);
            }
            return true;
        })().catch(err => {
            Logger.warn(`Failed to transcode KTX2 texture "${identifier}": ${err?.message ?? err}`, 'Texture');
            if (this._textures.get(identifier) === texture) { this._textures.delete(identifier); texture.delete(); }
            return false;
        }).finally(() => this._endLoad());
        return { id: identifier, loaded };
    }

    /**
     * The texture a KTX2 file of `index` is uploaded into, in the best format this device samples it as (ktx2/
     * formatSelect.ts; RGBA8 with GPU mips where it has no block format for it), nothing allocated. Null, with a
     * warning, when the device cannot sample it at all.
     */
    private _compressedTextureFor(index: Ktx2Index, config: TextureConfig | undefined, identifier: string):
        { texture: Texture; choice: TranscodeChoice; blocks: boolean } | null {
        let choice: TranscodeChoice | null = chooseTranscodeTarget(index, device.capabilities.compressedFormats,
                                                                    { preferBC: prefersBC() });
        // A file not padded to whole blocks cannot be allocated compressed on every device: decoded instead.
        if (choice && choice !== RGBA8_CHOICE && compressedSizeError(choice.format, index.width, index.height))
            choice = index.mode === 'uastc-hdr' ? null : RGBA8_CHOICE;
        if (!choice) {
            Logger.warn(`KTX2 texture "${identifier}" is ${index.mode}, which this device cannot sample`, 'Texture');
            return null;
        }
        const blocks = choice !== RGBA8_CHOICE;
        const texture = new Texture({
            ...config,
            // TextureConfig.flipY reads backwards (see there): true uploads as stored, which the encoder already flipped.
            flipY: true,
            mipMap: index.levelCount > 1 || !blocks,
            ...(blocks ? { format: choice.format } : { format: undefined, precision: 'low' as const, channels: 'rgba' as const }),
        });
        // The encoder baked the flip in (TextureConfig.flipY false: flipped), so an image decoded back for a reader
        // is upside down by the same rows (ensureImage).
        if (config?.flipY !== true) this._ktx2Flipped.add(identifier); else this._ktx2Flipped.delete(identifier);
        return { texture, choice, blocks };
    }

    /**
     * The streamer of KTX2 textures registered by {@link addStreamedTexture}: their levels read as they are wanted,
     * under its memory budget (graphics/streaming/textureStreamer.ts). The renderer pumps it once a frame.
     */
    public readonly streamer = new TextureStreamer(() => this._transcoder,
        { alive: (id, texture) => this._textures.get(id) === texture });

    /**
     * Register a texture whose KTX2 file is read from `source` a range at a time: `index` (the file's, from
     * ktx2/ktx2Index.ts) says what it is, so the id is usable at once. `loaded` resolves true once its preview (its
     * levels up to 128 texels) is drawn, which is all a first frame waits for; its finer levels follow, as the
     * streamer's budget allows, and may be given back when it is out of view. False when it cannot be read at all
     * (it is then dropped, with a warning). `options.maxSize`: its levels larger than this many texels a side are
     * never read (a texture read from an address someone else chose).
     */
    public addStreamedTexture(index: Ktx2Index, source: Ktx2RangeSource, config?: TextureConfig, id?: string,
                              options: { maxSize?: number } = {}): { id: string; loaded: Promise<boolean> } {
        const identifier = id || uuidv4();
        const made = this._compressedTextureFor(index, config, identifier);
        if (!made) return { id: identifier, loaded: Promise.resolve(false) };
        const { texture, choice, blocks } = made;
        this._textures.set(identifier, texture);
        this._beginLoad();
        const loaded = new Promise<boolean>(resolve => {
            this.streamer.add(identifier, texture, index, source,
                              { format: blocks ? choice.format : null, target: choice.basis }, resolve, options);
        }).then(ok => {
            if (!ok && this._textures.get(identifier) === texture) { this._textures.delete(identifier); texture.delete(); }
            if (ok) this._imageRevision++;
            return ok;
        }).finally(() => this._endLoad());
        return { id: identifier, loaded };
    }

    private _beginLoad(): void { this._pending++; }

    private _endLoad(): void {
        this._pending = Math.max(0, this._pending - 1);
        if (this._pending > 0) return;
        const waiting = this._idle;
        this._idle = [];
        for (const resolve of waiting) resolve();
    }

    public addTextureFromPath(path: string, config?: TextureConfig, id?: string): string {
        const identifier = id || uuidv4();
        const texture = new Texture(config);
        this._textures.set(identifier, texture);
        this._beginLoad();
        loadImage(path).then((image: HTMLImageElement) => {
            texture.create(image, image.width, image.height);
            this._imageRevision++;
        }).catch((err) => {
            // Drop the texture rather than let the load promise surface as an unhandled rejection.
            Logger.print('warn', ['Failed to load texture from path:', path, err], 'Texture');
            this._textures.delete(identifier);
        }).finally(() => this._endLoad());
        return identifier;
    }

    /**
     * Register an ALREADY-DECODED image, ready the instant this returns. Pass `source` whenever the
     * caller still holds the compressed bytes — without them the texture cannot be persisted.
     */
    public addTextureFromData(
        data: HTMLImageElement,
        config?: TextureConfig,
        id?: string,
        source?: { bytes: Uint8Array; mime: string },
    ): string {
        const texture = new Texture(config);
        texture.create(data, data.width, data.height);
        this._imageRevision++;
        if (source) texture.setSource(source.bytes, source.mime);
        const identifier = id || uuidv4();
        return this.addTexture(texture, identifier);
    }

    /**
     * Create a texture from a `data:<mime>;base64,…` URI, decoded to bytes and routed through
     * {@link addTextureFromBytes} so it retains its source. Non-base64 URIs take the plain `<img>` path.
     */
    public addTextureFromBase64(base64: string | undefined, config?: TextureConfig, id?: string): string | undefined {
        if (!base64) return undefined;

        const parsed = parseBase64DataUri(base64);
        if (parsed) return this.addTextureFromBytes(parsed.bytes, parsed.mime, config, id);

        // Not a base64 data URI — decode it as an image source directly.
        const identifier = id || uuidv4();
        const texture = new Texture(config);
        this._textures.set(identifier, texture);

        const image = new Image();
        this._beginLoad();
        image.onerror = () => {
            Logger.error('Failed to load image from data URI', 'Texture');
            this.createFallbackTexture(texture, identifier);
            this._endLoad();
        };
        image.onload = () => {
            if (image.width > 0 && image.height > 0 && image.complete) {
                texture.create(image, image.width, image.height);
                this._imageRevision++;
            } else {
                this.createFallbackTexture(texture, identifier);
            }
            this._endLoad();
        };
        image.src = base64;

        return identifier;
    }

    /** The compressed bytes a texture was decoded from, or null (built-ins and path-loaded images have none). */
    public getSource(id: string): { bytes: Uint8Array; mime: string } | null {
        return this._textures.get(id)?.source ?? null;
    }
    
    private createFallbackTexture(texture: Texture, identifier: string): void {
        try {
            // Create a 1x1 white pixel
            const canvas = document.createElement('canvas');
            canvas.width = 1;
            canvas.height = 1;
            const ctx = canvas.getContext('2d');
            if (ctx) {
                ctx.fillStyle = 'white';
                ctx.fillRect(0, 0, 1, 1);
                
                const fallbackImage = new Image();
                fallbackImage.onload = () => {
                    Logger.info('Fallback texture created successfully', 'Texture');
                    texture.create(fallbackImage, 1, 1);
                };
                fallbackImage.src = canvas.toDataURL();
            }
        } catch (err) {
            Logger.print('error', ['Failed to create fallback texture:', err], 'Texture');
            this._textures.delete(identifier);
        }
    }

    /**
     * Create a texture from compressed image bytes, decoded from a Blob URL and retained on the Texture
     * so serialization needs no canvas re-encode. Uploads an `HTMLImageElement`, never an `ImageBitmap`
     * — `UNPACK_FLIP_Y_WEBGL` is inconsistent with the latter and the flip is load-bearing.
     */
    public addTextureFromBytes(bytes: Uint8Array, mime: string, config?: TextureConfig, id?: string): string | undefined {
        if (!bytes || bytes.length === 0) return undefined;

        const identifier = id || uuidv4();
        const texture = new Texture(config);
        if (this._bytesOnlyDepth) this._bytesOnly.add(texture);

        // Register immediately so callers get a usable id synchronously; the image decodes async.
        this._textures.set(identifier, texture);
        this._decodeInto(texture, identifier, bytes, mime);

        return identifier;
    }

    /** Decode compressed bytes into an already-registered texture, retaining them for serialization. */
    private _decodeInto(texture: Texture, identifier: string, bytes: Uint8Array, mime: string): void {
        // No browser decodes a KTX2 either: it becomes a PNG of its level 0 (transcoded to RGBA8), and the texture
        // keeps the PNG. What Studio does with an imported .ktx2 or a glTF's KHR_texture_basisu image, so a project
        // only ever stores decodable images; publishing encodes them again (and to the device's format in a player).
        // Told by the bytes, never the mime: a project saves the PNG under the file's old name (`x.ktx2`), and the
        // mime read back from that name would send a PNG through here.
        if (isKtx2(bytes)) {
            this._beginLoad();
            const fail = (why: string) => { Logger.warn(`Could not read KTX2 texture "${identifier}": ${why}`, 'Texture'); this._textures.delete(identifier); };
            const transcoder = this._transcoder;
            if (!transcoder) { fail('no texture transcoder is set (TextureManager.setTranscoder)'); this._endLoad(); return; }
            void ktx2ToRgba(transcoder, bytes)
                .then(level => rgbaToPng(new Uint8ClampedArray(level.data.buffer, level.data.byteOffset, level.data.byteLength), level.width, level.height))
                .then(png => {
                    if (this._textures.get(identifier) !== texture) return;   // removed or replaced meanwhile
                    if (png) this._decodeInto(texture, identifier, png, 'image/png');
                    else fail('there is no canvas here to make a PNG with');
                }, error => fail(String((error as Error)?.message ?? error)))
                .finally(() => this._endLoad());
            return;
        }
        // No browser decodes a TGA: it becomes a PNG first, and the texture keeps the PNG (utils/tga.ts).
        if (isTga(bytes, mime)) {
            this._beginLoad();
            void tgaToPng(bytes).then(png => {
                if (this._textures.get(identifier) !== texture) return;   // removed or replaced meanwhile
                if (png) this._decodeInto(texture, identifier, png, 'image/png');
                else { Logger.warn('Could not read a TGA texture', 'Texture'); this._textures.delete(identifier); }
            }, () => { Logger.warn('Could not read a TGA texture', 'Texture'); this._textures.delete(identifier); })
                .finally(() => this._endLoad());
            return;
        }
        texture.setSource(bytes, mime);
        // Registered only for its bytes (bytesOnly): what a reader asks of it is there; nothing draws it.
        if (this._bytesOnly.has(texture)) return;

        // Cast: a Uint8Array is a valid BlobPart at runtime, but lib.dom's type is narrower.
        const blob = new Blob([bytes as unknown as BlobPart], { type: mime });
        const url = URL.createObjectURL(blob);
        // The URL must live for the texture's lifetime: the asset explorer previews cards straight off
        // `texture.data.src`, so revoking on load breaks every one of them.
        texture.setObjectUrl(url);

        const drop = (reason: string) => {
            Logger.warn(reason, 'Texture');
            texture.revokeObjectUrl();
            this._textures.delete(identifier);
        };

        const image = new Image();
        this._beginLoad();
        const upload = () => {
            if (image.width > 0 && image.height > 0) {
                texture.create(image, image.width, image.height);
                this._imageRevision++;
            } else {
                drop(`Invalid image dimensions from bytes: ${image.width}x${image.height}`);
            }
            this._endLoad();
        };
        loadDecoded(image, url).then(upload, () => { drop('Failed to decode texture bytes'); this._endLoad(); });
    }

    /**
     * Register a texture whose encoded image arrives as `blob` (or a promise of one) and is decoded and
     * uploaded when it does. Keeps no copy of the encoded bytes, so such a texture cannot be serialized: what a
     * published application does with the textures it reads from data.bin. The id is usable at once, as with
     * {@link addTextureFromBytes}; `loaded` resolves true once the image is on the GPU (false if it never gets
     * there, the texture then being dropped). With a {@link setRetention} policy the decoded image is let go
     * after upload unless the policy keeps it.
     */
    public addTextureFromBlob(blob: Blob | Promise<Blob>, config?: TextureConfig, id?: string): { id: string; loaded: Promise<boolean> } {
        const identifier = id || uuidv4();
        const texture = new Texture(config);
        this._textures.set(identifier, texture);
        this._beginLoad();
        const loaded = Promise.resolve(blob)
            .then(b => decodeBlob(b))
            .then(({ image, url }) => {
                // Removed or replaced while it decoded: nothing to upload into.
                if (this._textures.get(identifier) !== texture) { URL.revokeObjectURL(url); return false; }
                texture.setObjectUrl(url);
                if (!(image.width > 0 && image.height > 0)) throw new Error(`invalid image dimensions ${image.width}x${image.height}`);
                texture.create(image, image.width, image.height);
                this._imageRevision++;
                if (this._retention && !this._retention.keep(identifier, image.naturalWidth, image.naturalHeight)) texture.releaseImage();
                return true;
            })
            .catch(err => {
                Logger.warn(`Failed to decode texture "${identifier}": ${err?.message ?? err}`, 'Texture');
                texture.revokeObjectUrl();
                if (this._textures.get(identifier) === texture) this._textures.delete(identifier);
                return false;
            })
            .finally(() => this._endLoad());
        return { id: identifier, loaded };
    }

    /**
     * Decode a released texture's image again (see {@link setRetention}) for a reader of {@link Texture.data}:
     * a UI image a script pointed at a texture nothing showed before, say. Resolves true once `data` is there
     * (at once when it never left); concurrent calls share one decode. Never re-uploads: the GPU copy is
     * already right.
     */
    public ensureImage(id: string): Promise<boolean> {
        const texture = this._textures.get(id);
        if (!texture) return Promise.resolve(false);
        // A compressed texture never had an image to let go; its file's level 0 is decoded instead.
        if (!texture.released && !(texture.compressed && !texture.data)) return Promise.resolve(!!texture.data);
        const pending = this._reloading.get(id);
        if (pending) return pending;
        const retention = this._retention;
        if (!retention) return Promise.resolve(false);
        const job = retention.reload(id)
            .then(blob => (blob ? this.decodableBlob(id, blob) : null))
            .then(blob => (blob ? decodeBlob(blob) : null))
            .then(decoded => {
                if (!decoded) return false;
                if (this._textures.get(id) !== texture) { URL.revokeObjectURL(decoded.url); return false; }
                texture.adoptImage(decoded.image, decoded.url);
                this._imageRevision++;
                return true;
            })
            .catch(err => {
                Logger.warn(`Could not decode texture "${id}" again: ${err?.message ?? err}`, 'Texture');
                return false;
            })
            .finally(() => this._reloading.delete(id));
        this._reloading.set(id, job);
        return job;
    }

    /**
     * Texture `id`'s encoded file as an image a browser shows: as it is, or for a KTX2 file a PNG of its level 0,
     * the right way up (null without a transcoder). What a page showing a compressed texture as an <img> needs.
     */
    public async decodableBlob(id: string, blob: Blob): Promise<Blob | null> {
        const bytes = new Uint8Array(await blob.arrayBuffer());
        if (!isKtx2(bytes)) return blob;
        if (!this._transcoder) return null;
        const level = await ktx2ToRgba(this._transcoder, bytes);
        const rows = new Uint8ClampedArray(level.data.buffer, level.data.byteOffset, level.data.byteLength);
        if (this._ktx2Flipped.has(id)) flipRows(rows, level.width, level.height);
        const png = await rgbaToPng(rows, level.width, level.height);
        return png ? new Blob([png as BlobPart], { type: 'image/png' }) : null;
    }

    public addTextureFromFile(file: File, config?: TextureConfig, id?: string): string | undefined {
        if (!file) return undefined;

        const identifier = id || uuidv4();
        const texture = new Texture(config);
        if (this._bytesOnlyDepth) this._bytesOnly.add(texture);

        // Register SYNCHRONOUSLY: `awaitTexturesReady` reads an unknown id as "nothing to wait for", so
        // a late registration lets an import serialize before the texture has decoded.
        this._textures.set(identifier, texture);

        // Until the read lands the texture has no bytes, and a reader must not take that as final: an import
        // emits SCENE_CHANGED while it is still reading, and a texture record minted then (Studio) said
        // "no stored image" for good, so the bytes never reached a save.
        this._awaitingBytes.set(identifier, texture);
        this._beginLoad();
        file.arrayBuffer()
            .then(buf => {
                // Replaced or removed while it read: the bytes belong to nothing.
                if (this._textures.get(identifier) !== texture) return;
                this._decodeInto(texture, identifier, new Uint8Array(buf), file.type || 'image/png');
            })
            .catch(() => {
                Logger.print('warn', ['Failed to read texture file:', file.name], 'Texture');
                if (this._textures.get(identifier) === texture) this._textures.delete(identifier);
            })
            .finally(() => {
                if (this._awaitingBytes.get(identifier) === texture) this._awaitingBytes.delete(identifier);
                this._endLoad();
            });

        return identifier;
    }

    /**
     * The texture registered under `id`, or undefined. Absent ids are routine — entries drop on failure. With a
     * {@link setTextureLoader loader}, an absent id is put to it once, and what it registers is answered at once.
     */
    public getTexture(id: string): Texture | undefined {
        const texture = this._textures.get(id);
        if (texture || !this._loader || this._askedLoader.has(id)) return texture;
        this._askedLoader.add(id);
        return this._loader(id) ? this._textures.get(id) : undefined;
    }

    /**
     * Register textures as they are first asked for: `loader` is given an id {@link getTexture} has not got, once, and
     * answers whether it registered one under it (a published application loads each scene's textures with the scene,
     * and this one late: a script that names a texture no scene of it lists). Until its image arrives, what draws it
     * draws the fallback, as for any texture still loading. Null stops it.
     *
     * @experimental
     */
    public setTextureLoader(loader: ((id: string) => boolean) | null): void {
        this._loader = loader;
        this._askedLoader.clear();
    }

    /**
     * Forget `id` and free its GPU texture: a published application letting go of what the scene it left drew and the
     * next one does not. Unlike {@link removeTexture}, nothing may draw it afterwards; asked for again, it is looked up
     * (and put to the loader) afresh.
     *
     * @experimental
     */
    public releaseTexture(id: string): void {
        this._askedLoader.delete(id);
        const texture = this._textures.get(id);
        if (!texture) return;
        this.streamer.remove(texture);
        this._textures.delete(id);
        this._renderTextures.delete(id);
        this._ktx2Flipped.delete(id);
        this._awaitingBytes.delete(id);
        texture.delete();
        this._imageRevision++;
    }

    /**
     * A texture as a self-contained data URL, or undefined when it has no image to embed. Retained
     * source bytes are re-wrapped directly; only a path-loaded image pays the canvas re-encode.
     */
    public serializeTexture(id: string): string | undefined {
        const texture = this._textures.get(id);
        if (!texture) return undefined;

        // 1. Created from bytes: re-wrap the ORIGINAL compressed bytes, which keeps a JPEG a JPEG.
        const source = texture.sourceUri;
        if (source) return source;

        // Data-backed textures have no image to draw; those subsystems serialize their own pixels.
        if (!(texture.data instanceof HTMLImageElement)) return undefined;

        // 2. Created from a data URL (an asset restored from storage): reuse it verbatim.
        const image = texture.data as HTMLImageElement;
        if (image.src && image.src.startsWith('data:')) return image.src;

        // 3. Path-loaded image (an http/relative src, no bytes retained): re-encode through a canvas.
        const canvas = document.createElement('canvas');
        canvas.width = texture.width;
        canvas.height = texture.height;
        const ctx = canvas.getContext('2d');
        // Only null under context loss or OOM; every caller reads undefined as "nothing to embed".
        if (!ctx) return undefined;
        ctx.drawImage(image, 0, 0);

        return canvas.toDataURL('image/png', 1.0);
    }

    /**
     * Snapshot textures as `{ id, data, config }` records. Pass `ids` for a subset — a caller that needs
     * a handful must, since filtering a whole-project snapshot afterwards is Studio's worst stall.
     */
    public serializeTextureData(ids?: Iterable<string>): any {
        const textures: {id: string, data: string, config: any}[] = [];

        if (ids) {
            for (const id of ids) {
                const texture = this._textures.get(id);
                if (!texture) continue;
                const data = this.serializeTexture(id);
                if (!data) continue; // skip data-backed textures (no image to embed)
                textures.push({ id, data, config: texture.config });
            }
            return textures;
        }

        this._textures.forEach((texture, id) => {
            const data = this.serializeTexture(id);
            if (!data) return; // skip data-backed textures (no image to embed)
            textures.push({ id, data, config: texture.config });
        });
        return textures;
    }

    /**
     * Snapshot textures as raw compressed bytes — the binary twin of {@link serializeTextureData}, for
     * consumers writing binary rather than JSON. Path-loaded images fall back through the canvas path.
     */
    public serializeTextureBytes(ids?: Iterable<string>): { id: string, bytes: Uint8Array, mime: string, config: any }[] {
        const out: { id: string, bytes: Uint8Array, mime: string, config: any }[] = [];

        const collect = (id: string, texture: Texture): void => {
            // 1. The common case: original compressed bytes, already on the Texture. No work at all.
            const source = texture.source;
            if (source) {
                out.push({ id, bytes: source.bytes, mime: source.mime, config: texture.config });
                return;
            }

            // 2. No retained bytes: go through the data-URL path and decode back. Costs a canvas encode.
            const uri = this.serializeTexture(id);
            if (!uri) return; // data-backed texture, or no 2D context — nothing to embed
            const parsed = parseBase64DataUri(uri);
            if (!parsed) return;
            out.push({ id, bytes: parsed.bytes, mime: parsed.mime, config: texture.config });
        };

        if (ids) {
            for (const id of ids) {
                const texture = this._textures.get(id);
                if (texture) collect(id, texture);
            }
            return out;
        }

        this._textures.forEach((texture, id) => collect(id, texture));
        return out;
    }

    /** The six faces as data URLs, or undefined if a 2D canvas context cannot be obtained. */
    public serializeCubeMap(texture: Texture): {
        positiveX: string,
        negativeX: string,
        positiveY: string,
        negativeY: string,
        positiveZ: string,
        negativeZ: string
    } | undefined {
        const base64Images = [];

        const canvas = document.createElement('canvas');
        // Null only under context loss or OOM — bail rather than throw.
        const ctx = canvas.getContext('2d');
        if (!ctx) return undefined;

        const data = texture.data as CubemapFaces;
        const images = [
            data.posX,
            data.negX,
            data.posY,
            data.negY,
            data.posZ,
            data.negZ
        ];

        for (let i = 0; i < images.length; i++) {
            canvas.width = images[i].width;
            canvas.height = images[i].height;
            ctx.drawImage(images[i], 0, 0);
            base64Images.push(canvas.toDataURL('image/png', 1.0));
        }
        
        return {
            positiveX: base64Images[0],
            negativeX: base64Images[1],
            positiveY: base64Images[2],
            negativeY: base64Images[3],
            positiveZ: base64Images[4],
            negativeZ: base64Images[5]
        }
    }

    /**
     * Run `fn` with the textures it registers from bytes or files kept for their BYTES alone: {@link getSource} has
     * them (once read), but they are never decoded nor put on the GPU. For textures made only to be written out
     * again -- a model's materials saved as files -- which would otherwise cost a full upload each (a 4K map holds
     * the page for a quarter of a second) and be thrown away. Remove them when done.
     */
    public bytesOnly<T>(fn: () => T): T {
        this._bytesOnlyDepth++;
        try { return fn(); } finally { this._bytesOnlyDepth--; }
    }

    public removeTexture(id: string): void {
        // Release the blob: URL only. The GPU texture is left alone — other holders may still draw it.
        const texture = this._textures.get(id);
        texture?.revokeObjectUrl();
        if (texture) this.streamer.remove(texture);
        this._textures.delete(id);
        this._renderTextures.delete(id);
        this._ktx2Flipped.delete(id);
    }

    /**
     * Forget every texture but those in `keep`, and free each one's GPU texture: a project closing in a window
     * that goes on to open another (Studio). Nothing may draw the dropped ones afterwards, so the scene that
     * used them must be gone first.
     */
    public clearExcept(keep: ReadonlySet<string>): void {
        for (const [id, texture] of [...this._textures]) {
            if (keep.has(id)) continue;
            this.streamer.remove(texture);
            this._textures.delete(id);
            this._renderTextures.delete(id);
            this._ktx2Flipped.delete(id);
            texture.delete();
        }
        this._imageRevision++;
    }

    public get textures(): Map<string, Texture> {
        return this._textures;
    }
}

/** Reverse the row order of an RGBA8 image in place. */
function flipRows(rgba: Uint8ClampedArray, width: number, height: number): void {
    const stride = width * 4;
    const row = new Uint8ClampedArray(stride);
    for (let top = 0, bottom = height - 1; top < bottom; top++, bottom--) {
        row.set(rgba.subarray(top * stride, top * stride + stride));
        rgba.copyWithin(top * stride, bottom * stride, bottom * stride + stride);
        rgba.set(row, bottom * stride);
    }
}
