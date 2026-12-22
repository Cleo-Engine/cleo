import type { CameraNode } from '../../core/scene/nodes/cameraNode';
import type { Scene } from '../../core/scene/scene';
import { Framebuffer } from '../framebuffer';
import { FramebufferPool } from '../renderGraph/pool';
import { TextureManager } from '../systems/textureManager';
import type { Texture } from '../texture';
import { ExposureViewState } from './autoExposure';

/**
 * Cameras that draw into a Render Texture (`CameraNode.output`): which of them draw this frame, and what each keeps
 * between frames. The renderer draws them after the frame's own view (`Renderer._renderCameraOutputs`), each as the
 * application would show it on screen (FrameView.feed).
 */

/** Frames since a texture was last drawn for it still to count as on screen. */
export const OUTPUT_SEEN_FRAMES = 2;
/** Frames a set of view-sized buffers outlives its last use. */
const BUFFERS_KEPT_FRAMES = 240;

/** What one output camera keeps from picture to picture. */
export class CameraOutputState {
    /** Its own metering and adaptation. */
    readonly exposure = new ExposureViewState();
    /** The renderer's frame it was last drawn in; -1 never. */
    drawnAt = -1;
    /** The texture it last drew into: another one starts over. */
    texture: Texture | null = null;
}

/** An output camera as the schedule sees it. */
export interface OutputCandidate {
    readonly update: CameraNode['outputUpdate'];
    readonly interval: number;
    /** `CameraNode.capture` was called since it last drew. */
    readonly requested: boolean;
    /** The frame it last drew in; -1 never. */
    readonly drawnAt: number;
    /** The frame its texture was last drawn on something; -1 never. */
    readonly seenAt: number;
}

/** Whether an output camera has a picture to draw at `frame`. Every one draws its first at once, but a manual one. */
export function outputDue(c: OutputCandidate, frame: number): boolean {
    if (c.requested) return true;
    if (c.update === 'manual') return false;
    if (c.drawnAt < 0) return true;
    switch (c.update) {
        case 'always': return true;
        case 'interval': return frame - c.drawnAt >= c.interval;
        default: return c.seenAt >= 0 && frame - c.seenAt <= OUTPUT_SEEN_FRAMES;
    }
}

/** Which of `candidates` draw at `frame`: those due, at most `limit`, the ones asked for by script and then the longest waiting first. */
export function chooseOutputs<T extends OutputCandidate>(candidates: readonly T[], frame: number, limit: number): T[] {
    const due = candidates.filter(c => outputDue(c, frame));
    if (due.length <= limit) return due;
    return due.sort((a, b) => Number(b.requested) - Number(a.requested) || a.drawnAt - b.drawnAt).slice(0, Math.max(0, limit));
}

/**
 * The renderer's view-sized buffers at one size other than the frame's. {@link exchange} swaps what the live
 * Framebuffer objects hold for this set's, and again to swap it back: every pass keeps the object it knows, and a
 * small picture costs its own size rather than reallocating the frame's buffers.
 */
export class ViewBuffers {
    private readonly _held = new Map<Framebuffer, Framebuffer>();
    /** The post chain's buffers at this size. */
    public readonly postPool = new FramebufferPool();
    /** Where the picture resolves, before it is copied to its texture: a camera may see the screen showing it. */
    public readonly picture = new Framebuffer({ colorTextureOptions: { mipMap: false }, depth: false });
    public usedAt = 0;
    /** Whether the fixed buffers were made (Renderer._sizeTargets). */
    public sized = false;

    constructor(public readonly width: number, public readonly height: number) {
        this.picture.create(width, height);
    }

    public exchange(live: Iterable<Framebuffer>): void {
        for (const fbo of live) {
            let held = this._held.get(fbo);
            if (!held) this._held.set(fbo, held = new Framebuffer());
            fbo.exchange(held);
        }
    }

    public get byteSize(): number {
        let bytes = this.postPool.byteSize;
        for (const fbo of [this.picture, ...this._held.values()]) {
            for (const color of fbo.colors) bytes += color.byteSize;
            if (fbo.depth) bytes += fbo.depth.byteSize;
        }
        return bytes;
    }

    public destroy(): void {
        for (const fbo of this._held.values()) fbo.destroy();
        this._held.clear();
        this.picture.destroy();
        this.postPool.destroy();
    }
}

/** Every output camera's state, and the buffers they share by size. */
export class CameraOutputs {
    private readonly _states = new Map<CameraNode, CameraOutputState>();
    private readonly _buffers = new Map<string, ViewBuffers>();
    /** Drawn this frame, for the exposure readback at the end of it. */
    public readonly drawn: CameraOutputState[] = [];
    /** Pictures at most per frame (RenderSettings.cameraOutputsPerFrame). */
    public perFrame = 2;

    /** The cameras of `scene` to draw at `frame`, with their texture. `all`: every one, whatever its update (a movie). */
    public choose(scene: Scene, frame: number, all: boolean): { node: CameraNode; texture: Texture; state: CameraOutputState }[] {
        for (const [node, state] of this._states)
            if (node.scene !== scene || !node.output) this._release(node, state);
        const candidates = [];
        for (const node of scene.cameras) {
            if (!node.active || !node.output || node.markForRemoval) continue;
            const texture = TextureManager.Instance.renderTexture(node.output);
            if (!texture) continue;
            let state = this._states.get(node);
            if (!state) this._states.set(node, state = new CameraOutputState());
            if (state.texture !== texture) { state.texture = texture; state.drawnAt = -1; }
            candidates.push({ node, texture, state, update: node.outputUpdate, interval: node.outputInterval,
                              requested: node.captureRequested, drawnAt: state.drawnAt, seenAt: texture.lastDrawn });
        }
        return all ? candidates.filter(c => c.update !== 'manual' || c.requested) : chooseOutputs(candidates, frame, this.perFrame);
    }

    /** The buffers for a picture of `width` x `height`; `faces`, those of the views a Wide Camera's picture is joined from. */
    public buffers(width: number, height: number, frame: number, faces = false): ViewBuffers {
        const key = `${width}x${height}${faces ? ' faces' : ''}`;
        let set = this._buffers.get(key);
        if (!set) this._buffers.set(key, set = new ViewBuffers(width, height));
        set.usedAt = frame;
        return set;
    }

    /** Free the buffers no picture has used for a while. Only where nothing recorded still draws into them. */
    public sweep(frame: number): void {
        for (const [key, set] of this._buffers) {
            if (frame - set.usedAt < BUFFERS_KEPT_FRAMES) continue;
            set.destroy();
            this._buffers.delete(key);
        }
    }

    /** Free every set of buffers: a setting they were sized by changed. */
    public dropBuffers(): void {
        for (const set of this._buffers.values()) set.destroy();
        this._buffers.clear();
    }

    public releaseAll(): void {
        for (const [node, state] of this._states) this._release(node, state);
        this.dropBuffers();
    }

    public get byteSize(): number {
        let bytes = 0;
        for (const set of this._buffers.values()) bytes += set.byteSize;
        return bytes;
    }

    private _release(node: CameraNode, state: CameraOutputState): void {
        for (const fbo of state.exposure.exposureFBOs) fbo.destroy();
        this._states.delete(node);
    }
}
