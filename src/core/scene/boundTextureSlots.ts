// What a Data Binding shows in a slot of a node's materials (core/scene/boundAsset.ts, BoundTextureOptions): the node's
// materials swapped for copies with that slot changed, and back again when it goes. A node saves its own materials
// through {@link BoundTextureSlots.withOriginals}. The loading is src/remote/boundTextureContent.ts, read on demand.

import { TextureManager } from '../../graphics/systems/textureManager';
import type { Material } from '../../graphics/material';

/** What a node shows in a slot of its materials, for {@link BoundTextureSlots}. */
export interface Shown {
    slot: string;
    materialIndex: number | undefined;
    id: string;
    owned: boolean;
}

/**
 * The texture a binding shows in a slot of a node's materials. The node's materials are swapped for copies with that
 * slot changed, and back again when it goes; a node saves its own through {@link withOriginals}.
 */
export class BoundTextureSlots {
    private _originals: Material[] | null = null;
    private _shown: Shown | null = null;

    constructor(private readonly _get: () => Material[], private readonly _set: (materials: Material[]) => void) {}

    /** What shows now, or null. */
    public get shown(): Readonly<Shown> | null { return this._shown; }

    /**
     * Show texture `id` in `slot` (of material `materialIndex`, or of every one). Returns what showed before, which
     * the caller lets go of ({@link release}) or shows again.
     */
    public show(slot: string, materialIndex: number | undefined, id: string, owned: boolean): Shown | null {
        const originals = this._originals ?? this._get();
        this._originals = originals;
        this._set(originals.map((m, i) => (materialIndex === undefined || i === materialIndex ? withTexture(m, slot, id) : m)));
        const was = this._shown;
        this._shown = { slot, materialIndex, id, owned };
        return was;
    }

    /** The node's own materials back, and the texture read for it let go of. */
    public clear(): void {
        if (this._originals) this._set(this._originals);
        this._originals = null;
        const was = this._shown;
        this._shown = null;
        release(was);
    }

    /** Run `fn` (a save) with the node's own materials in place. */
    public withOriginals<T>(fn: () => T): T {
        if (!this._originals) return fn();
        const shown = this._get();
        this._set(this._originals);
        try { return fn(); } finally { this._set(shown); }
    }
}

/** Let go of a texture read from an address for a node. */
export function release(shown: { id: string; owned: boolean } | null | undefined): void {
    if (!shown?.owned) return;
    const texture = TextureManager.Instance.getTexture(shown.id);
    TextureManager.Instance.removeTexture(shown.id);
    texture?.delete();
}

/**
 * A copy of `material` with texture `id` in `slot` and the slot's `has…` flag on: the same shading, the same
 * everything else, its texture and property maps its own.
 */
function withTexture(material: Material, slot: string, id: string): Material {
    const copy = Object.assign(Object.create(Object.getPrototypeOf(material)), material) as Material;
    copy.textures = new Map(material.textures);
    copy.properties = new Map(material.properties);
    copy.textures.set(slot, id);
    copy.properties.set(`has${slot[0].toUpperCase()}${slot.slice(1)}`, true);
    return copy;
}

