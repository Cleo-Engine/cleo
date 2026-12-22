import { device } from './rhi/deviceHandle';
import type { RenderTarget } from './rhi/resources';
import { Texture, TextureConfig } from './texture';

interface FrameBufferOptions {
    usage?: 'color' | 'depth';
    colorAttachments?: number;
    colorTextureOptions?: TextureConfig;
    /**
     * Per-attachment overrides of `colorTextureOptions`, by index: an attachment with an entry here takes
     * that config instead (the G-buffer's 8-bit extras target beside its three half-float ones).
     */
    colorAttachmentOptions?: readonly (TextureConfig | undefined)[];
    /** Allocate a depth attachment. Default true; set false for depth-test-off fullscreen targets. */
    depth?: boolean;
}

/**
 * A screen-sized render target: N colour textures and an optional depth texture, reallocated together.
 * Owns the textures; the framebuffer object itself belongs to the device's render-target cache.
 */
export class Framebuffer {
    private _width: number;
    private _height: number;
    private _colors: Texture[];
    private _depth: Texture | null;
    private _options: FrameBufferOptions;

    constructor(options?: FrameBufferOptions) {
        this._width = 0;
        this._height = 0;
        this._options = {
            usage: options?.usage || 'color',
            colorAttachments: options?.colorAttachments || 1,
            colorTextureOptions: options?.colorTextureOptions || undefined,
            colorAttachmentOptions: options?.colorAttachmentOptions,
            depth: options?.depth !== false
        };
        this._colors = [];
        this._depth = null;
    }

    public create(width: number, height: number): Framebuffer {
        this._width = width;
        this._height = height;

        // Deleting the old attachments also evicts the render target they belonged to.
        for (const color of this._colors) color.delete();
        this._colors = [];
        this._depth?.delete();
        this._depth = null;

        // `usage: 'depth'` means depth and nothing else — no colour attachments at all.
        if (this._options.usage === 'color') {
            for (let i = 0; i < (this._options.colorAttachments as number); i++) {
                const color = new Texture(this._options.colorAttachmentOptions?.[i] ?? this._options.colorTextureOptions);
                color.create(null, width, height);
                this._colors.push(color);
            }
        }

        if (this._options.depth !== false) {
            this._depth = new Texture({ usage: 'depth', mipMap: false });
            this._depth.create(null, width, height);
        }

        // Attaching, draw buffers and the completeness check all happen here.
        this.renderTarget;
        return this;
    }

    public recreate(): void {
        this.create(this._width, this._height);
    }

    public resize(width: number, height: number): void {
        this._width = width;
        this._height = height;

        this.recreate();
    }

    /** This framebuffer as an RHI render target. Deduped by the device, so calling it per pass is free. */
    public get renderTarget(): RenderTarget {
        return device.createRenderTarget({
            label: 'framebuffer',
            colorViews: this._colors.map(c => c.attachmentView),
            depthView: this._depth ? this._depth.attachmentView : undefined,
        });
    }

    /**
     * This framebuffer's first `colorCount` colour attachments and its depth, as a render target of their own:
     * a pass that rewrites only some of the targets (the decal resolve over the G-buffer's surface targets)
     * leaves the rest as they were. Deduped by the device like {@link renderTarget}.
     */
    public renderTargetFor(colorCount: number): RenderTarget {
        return device.createRenderTarget({
            label: 'framebuffer',
            colorViews: this._colors.slice(0, colorCount).map(c => c.attachmentView),
            depthView: this._depth ? this._depth.attachmentView : undefined,
        });
    }

    /**
     * Swap attachments and size with `other`: whoever holds this object then draws at the other's size
     * (render/cameraOutputs.ts ViewBuffers). What {@link create} allocates next is still this one's formats.
     */
    public exchange(other: Framebuffer): void {
        [this._width, other._width] = [other._width, this._width];
        [this._height, other._height] = [other._height, this._height];
        [this._colors, other._colors] = [other._colors, this._colors];
        [this._depth, other._depth] = [other._depth, this._depth];
    }

    /** Release every attachment this target owns; the framebuffer object goes with them. */
    public destroy(): void {
        for (const color of this._colors) color.delete();
        this._colors = [];
        this._depth?.delete();
        this._depth = null;
    }
    public get colors(): Texture[] { return this._colors; }
    public get depth(): Texture { return this._depth!; }
    public get width(): number { return this._width; }
    public get height(): number { return this._height; }
}
