import { quat, vec3 } from "gl-matrix";
import { v4 as uuidv4 } from 'uuid';
import { Node } from "./node";
import { DecalNode } from "./decalNode";
import { ParticleSystemNode } from "./particleSystemNode";
import { authoring } from "../../eventBus";
import { Material } from "../../../graphics/material";
import { finiteOr } from "../../math";
import {
    cloneSpriteEffect, parseSpriteEffect, serializeSpriteEffect, spriteEffectDuration, SpriteEffect, type SpriteEffectDef,
} from "../../../particles/spriteEffect";
import { spriteEffectSystem } from "../../../particles/spriteEffectSystem";
import { spriteEffectShadowCard, spriteEffectShadowPlane } from "../../../particles/spriteEffectShadow";
import { seedSalt } from "../../../particles/particleRuntime";
import type { ShadowCard, ShadowCardCaster } from "../../../graphics/shadowCard";

export interface SpriteEffectNodeOptions {
    /** The effect. Embedded, so a scene plays without its asset library. */
    effect?: unknown;
    /** The `.spritefx` asset this node mirrors, or null for an unlinked copy. */
    spriteEffectId?: string | null;
    /** Play when the node starts (default on). */
    autoplay?: boolean;
    /** Multiplies its playback speed. */
    speed?: number;
    /** Multiplies its colour and opacity. */
    tint?: [number, number, number, number];
    /** Lay the liquid's stain (when the effect has one). Default on. */
    stain?: boolean;
    /** Remove the node once a one-shot has played and its stain has faded (what `spawn` makes). */
    removeWhenDone?: boolean;
}

/** The event a sprite effect dispatches at itself when a one-shot has played (`@eventListener('spriteEffect:finished')`). */
export const SPRITE_EFFECT_FINISHED = 'spriteEffect:finished';

/** How long a stain takes to fade once its lifetime is up, seconds. */
const STAIN_FADE = 1.5;
const UP = vec3.fromValues(0, 1, 0);

/**
 * Plays a sprite effect (particles/spriteEffect.ts): a baked flipbook standing where the node is, a fire, a smoke
 * plume, a splash. It is drawn by the particle renderer as one still particle (particles/spriteEffectSystem.ts), so
 * it takes the scene's light exactly as its bake allows (six-way lightmaps, surface maps, or flat), the sun's
 * shadow, and a multi-view bake's views as the camera moves round it.
 *
 * A liquid's effect also has a stain: a decal flipbook the node lays on the ground under it when it plays, at the
 * baked offset, which spreads as the spray lands and stays for its lifetime. It exists only in the application (never
 * in the saved scene, nor in Studio's edit view).
 *
 * Scripts play one where something happens with {@link SpriteEffectNode.spawn}:
 * `SpriteEffectNode.spawn(this.hit, this.scene!.root, point, { normal })`.
 */
export class SpriteEffectNode extends ParticleSystemNode implements ShadowCardCaster {
    private _effect: SpriteEffectDef;
    private _spriteEffectId: string | null;
    private _speed: number;
    private _stainOn: boolean;
    private _removeWhenDone: boolean;
    private _stain: DecalNode | null = null;
    /** Seconds since it last started playing; -1 when it has not. */
    private _age = -1;
    private _finished = false;

    constructor(name: string, options: SpriteEffectNodeOptions = {}, id: string = uuidv4()) {
        const effect = parseSpriteEffect(options.effect);
        const speed = Math.max(0, finiteOr(options.speed, 1));
        super(name, {
            system: spriteEffectSystem(effect), playOnStart: options.autoplay !== false, simulationSpeed: speed,
            tint: options.tint, lodEnabled: false,
        }, id, 'spriteEffect');
        this._effect = effect;
        this._spriteEffectId = typeof options.spriteEffectId === 'string' ? options.spriteEffectId : null;
        this._speed = speed;
        this._stainOn = options.stain !== false;
        this._removeWhenDone = options.removeWhenDone === true;
    }

    /**
     * Play `effect` at `position` (world) under `parent`, once, and remove it when it is done: a blood spray where a
     * blow landed, a puff where something fell. `normal` (world) turns the effect's up to it, so a stain is laid
     * on the surface hit, a wall as well as a floor. Returns the node, already playing.
     */
    public static spawn(effect: SpriteEffect | SpriteEffectDef | unknown, parent: Node, position: ArrayLike<number>,
                        options: { normal?: ArrayLike<number>; scale?: number; name?: string } = {}): SpriteEffectNode {
        const def = effect instanceof SpriteEffect ? effect.def : effect;
        const node = new SpriteEffectNode(options.name ?? 'Sprite Effect', { effect: def, removeWhenDone: true });
        parent.addChild(node);
        node.setPosition(vec3.fromValues(position[0], position[1], position[2]));
        const n = options.normal;
        if (n && Math.hypot(n[0], n[1], n[2]) > 1e-6) {
            const to = vec3.normalize(vec3.create(), vec3.fromValues(n[0], n[1], n[2]));
            node.setQuaternion(quat.rotationTo(quat.create(), UP, to));
        }
        if (options.scale && options.scale > 0) node.setUniformScale(options.scale);
        node.restart();
        return node;
    }

    // -----------------------------------------------------------------------------------------------
    // The effect
    // -----------------------------------------------------------------------------------------------

    /** The embedded effect. Treat as read-only; replace it through {@link setEffect}. */
    public get effect(): SpriteEffectDef { return this._effect; }

    /** Replace the effect (Studio pushes an edited asset through this). Playing on, from the start. */
    public setEffect(effect: unknown): void {
        this._effect = parseSpriteEffect(effect);
        this.setSystem(spriteEffectSystem(this._effect), true);
        this._clearStain();
        this._notifyChange('component', 'effect');
    }

    public get spriteEffectId(): string | null { return this._spriteEffectId; }
    public set spriteEffectId(value: string | null) {
        if (value === this._spriteEffectId) return;
        const prev = this._spriteEffectId;
        this._spriteEffectId = value;
        this._notifyChange('component', 'spriteEffectId', prev, value);
    }

    /** Playback speed: 0.5 is half speed. */
    public get speed(): number { return this._speed; }
    public set speed(value: number) {
        this._speed = Math.max(0, finiteOr(value, 1));
        this.simulationSpeed = this._speed;
    }

    /** Lay the liquid's stain when it plays (when the effect has one). */
    public get stain(): boolean { return this._stainOn; }
    public set stain(value: boolean) {
        this._stainOn = value !== false;
        if (!this._stainOn) this._clearStain();
    }

    /** Remove the node when a one-shot is done (what {@link spawn} makes). */
    public get removeWhenDone(): boolean { return this._removeWhenDone; }
    public set removeWhenDone(value: boolean) { this._removeWhenDone = value === true; }

    /** Whether it casts a shadow (the effect says; a lit smoke does, a glowing flame does not). */
    public get castsShadow(): boolean { return this._effect.castShadow && this._effect.spray && this.visible; }

    /** Seconds since it started playing, scaled by its speed; -1 before it has. Read by the shadow pass. */
    public get age(): number { return this._age; }

    /**
     * The card it casts into the sun's shadow (particles/spriteEffectShadow.ts), while it plays and casts one: its
     * frame, turned to the light. Asked by the shadow pass (render/shadows.ts) once a frame.
     */
    public shadowCard(toSun: ArrayLike<number>, out: ShadowCard): boolean {
        if (!this.castsShadow || !this.isAlive || this.previewSuppressed) return false;
        // Its own random start for a loop's frame, the same every frame: from its id, as its emitters' seeds are.
        const phase = (seedSalt(this.id) & 0xffff) / 0x10000;
        return spriteEffectShadowCard(this._effect, this.worldTransform, toSun, this._age, phase,
                                      this.tint[3] * this.effectiveFade, out);
    }

    /** While it casts a shadow, the plane its card lies in: its pixels behind it take the sun's from on it (spriteEffectShadowPlane). */
    public sunShadowPlane(toSun: ArrayLike<number>): number | null {
        return this.castsShadow ? spriteEffectShadowPlane(this._effect, this.worldTransform, toSun) : null;
    }

    // -----------------------------------------------------------------------------------------------
    // Playback
    // -----------------------------------------------------------------------------------------------

    public play(): void {
        const was = this.isAlive;
        super.play();
        if (!was) this._begin();
    }

    public restart(): void {
        super.restart();
        this._begin();
    }

    public stop(clear: boolean = false): void {
        super.stop(clear);
        if (clear) this._clearStain();
    }

    private _begin(): void {
        this._age = 0;
        this._finished = false;
        this._layStain();
    }

    public update(delta: number, time: number): void {
        super.update(delta, time);
        if (this._age < 0 || !this.scene || this.previewSuppressed) return;
        if (!this.isPaused) this._age += delta * this._speed;
        this._fadeStain();
        if (this._effect.loop || this._age < spriteEffectDuration(this._effect)) return;
        if (!this._finished) {
            this._finished = true;
            this.dispatchEvent(SPRITE_EFFECT_FINISHED);
        }
        if (!this._removeWhenDone || this.isDespawning) return;
        // A stain that stays for good keeps the node; one with a lifetime is waited for.
        const stain = this._stain ? this._effect.stain : null;
        const stainDone = !stain || (stain.lifetime > 0 && this._age >= this._stainEnd() + STAIN_FADE);
        // Nothing is left to see, so no dissolve: gone at once (unlinked at the scene's next update).
        if (stainDone) this.remove({ immediate: true });
    }

    // -----------------------------------------------------------------------------------------------
    // The stain
    // -----------------------------------------------------------------------------------------------

    /** When the stain has spread and its lifetime is up, seconds from the start. */
    private _stainEnd(): number {
        const s = this._effect.stain;
        if (!s) return 0;
        return (s.fps > 0 ? s.frames / s.fps : 0) + s.lifetime;
    }

    /** Lay the stain under the effect, in the application only: Studio's edit view never holds it. */
    private _layStain(): void {
        const s = this._effect.stain;
        if (!s || !s.enabled || !this._stainOn || authoring.enabled) return;
        this._clearStain();
        const material = Material.PBR({
            baseColor: [1, 1, 1], roughness: s.roughness, metallic: 0,
            textures: {
                baseColorTexture: s.colorTextureId,
                ...(s.normalTextureId ? { normalMap: s.normalTextureId } : {}),
                ...(s.ormTextureId ? { roughnessMap: s.ormTextureId, metallicMap: s.ormTextureId, occlusionMap: s.ormTextureId } : {}),
            },
        });
        const decal = new DecalNode('Stain', {
            // As deep as it is wide, centred on the foot: it reaches the ground a little below and a little above.
            size: [s.size[0], Math.max(0.25, Math.min(s.size[0], s.size[1])), s.size[1]],
            material,
            albedoOpacity: s.albedoOpacity,
            flipbook: { columns: s.columns, rows: s.rows, frames: s.frames, fps: s.fps, loop: false, blend: true },
        });
        decal.setPosition(vec3.fromValues(s.offset[0], 0, s.offset[1]));
        this.addChild(decal);
        decal.playFlipbook();
        this._stain = decal;
    }

    private _fadeStain(): void {
        const decal = this._stain, s = this._effect.stain;
        if (!decal || !s || s.lifetime <= 0) return;
        const t = (this._age - this._stainEnd()) / STAIN_FADE;
        if (t <= 0) return;
        decal.opacity = Math.max(0, 1 - t);
        if (t >= 1) this._clearStain();
    }

    private _clearStain(): void {
        const decal = this._stain;
        this._stain = null;
        if (decal && decal.parent) decal.parent.removeChild(decal);
    }

    /** The stain is the application's, not the scene's: never saved. */
    protected _serializableChildren(): Node[] {
        return this._children.filter(c => c !== this._stain);
    }

    // -----------------------------------------------------------------------------------------------
    // Serialization
    // -----------------------------------------------------------------------------------------------

    protected _serializePayload(): any {
        const tint = this.tint;
        return {
            spriteEffect: {
                effect: serializeSpriteEffect(this._effect),
                spriteEffectId: this._spriteEffectId,
                autoplay: this.playOnStart,
                ...(this._speed !== 1 ? { speed: this._speed } : {}),
                ...(tint.some(v => v !== 1) ? { tint: [...tint] } : {}),
                ...(!this._stainOn ? { stain: false } : {}),
                ...(this._removeWhenDone ? { removeWhenDone: true } : {}),
            },
        };
    }

    public static parse(parent: Node, json: any) {
        const node = new SpriteEffectNode(json.name, json.spriteEffect ?? {}, json.id);
        // finishParse ATTACHES the node. Never call parent.addChild after it — see tests/nodeParse.test.ts.
        Node.finishParse(node, parent, json);
    }

    /** A copy of the effect, for a caller that edits it. */
    public cloneEffect(): SpriteEffectDef { return cloneSpriteEffect(this._effect); }
}
