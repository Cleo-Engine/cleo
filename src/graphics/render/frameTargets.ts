import { Framebuffer } from '../framebuffer';

/**
 * The render targets more than one renderer subsystem reads or writes: the HDR scene buffer and its
 * depth snapshot, the G-buffer, the velocity buffer, the Studio overlay layer and the refraction copy.
 * Allocated by `Renderer._allocateTargets`, sized by `_createTargets` / `_resizeBuffers`; a target only
 * one subsystem uses lives in that subsystem instead.
 *
 * Each field was a private on Renderer before the split; the notes below are the ones those fields
 * carried.
 */
export class FrameTargets {
    /** The HDR scene colour (float) and depth every pass composites into; the post chain reads it. */
    public scene!: Framebuffer;
    // Snapshot of scene's depth, taken after the opaque forward draw so fullscreen passes can
    // sample full opaque depth without a read/write feedback on the bound scene.
    public sceneDepth!: Framebuffer;
    /**
     * The scene's COLOUR, copied for what refracts it (`u_sceneColor`): the transparents that refract
     * (Refraction, a custom material that reads it), copied where the transparent plan says
     * (`ForwardPass._snapshotSceneColor`), and water. Allocated on first use, by `refractionTarget`. It has
     * a mip chain, built only for a reader that blurs.
     */
    public refraction: Framebuffer | null = null;

    /** `refraction`, allocated and sized to `width` x `height`. */
    public refractionTarget(width: number, height: number): Framebuffer {
        const fbo = this.refraction ??= new Framebuffer({ colorTextureOptions: { mipMap: true, precision: 'high' }, depth: false });
        if (fbo.width !== width || fbo.height !== height) fbo.create(width, height);
        return fbo;
    }
    /** The deferred G-buffer: three float colour attachments plus depth. */
    public gBuffer!: Framebuffer;
    // Full-res per-pixel velocity. RAW motion: TAA reads the same buffer as motion blur and needs the
    // unscaled delta. Motion blur's tile-res TileMax/NeighborMax stay with motion blur.
    public velocity!: Framebuffer;
    // The Studio overlay layer: grid, gizmos, helper wireframes, helper icons. Its own colour buffer
    // so the post chain never sees any of it, composited over the resolved image in `present`'s wake.
    public overlay!: Framebuffer;
}
