// A card a node casts into the sun's shadow cascades in place of geometry: a sprite effect's flipbook frame turned to
// the light (particles/spriteEffectShadow.ts builds it, render/shadows.ts draws it through shadowMapCard.wgsl). The
// shadow pass asks each particle system for one, so it never names a node type.

/** One card, in world space. */
export interface ShadowCard {
    /** The card's centre. */
    readonly centre: Float32Array;
    /** Half the card across, and half the card up (the image's right and up), facing the light. */
    readonly right: Float32Array;
    readonly up: Float32Array;
    /** A sphere round the card, about its centre. */
    radius: number;
    /** The atlas whose alpha is the card's coverage. */
    textureId: string;
    /** The atlas's columns and rows, and the two cells mixed (`blend` of the second). */
    columns: number;
    rows: number;
    cellA: number;
    cellB: number;
    blend: number;
    /** Multiplies the atlas's alpha (the effect's opacity). */
    coverage: number;
}

/** A node that casts a card: fills `out` and returns true while it casts one. `toSun` is a unit vector, world. */
export interface ShadowCardCaster {
    shadowCard(toSun: ArrayLike<number>, out: ShadowCard): boolean;
}

export function makeShadowCard(): ShadowCard {
    return {
        centre: new Float32Array(3), right: new Float32Array(3), up: new Float32Array(3), radius: 0,
        textureId: '', columns: 1, rows: 1, cellA: 0, cellB: 0, blend: 0, coverage: 1,
    };
}

/** Whether `node` casts cards (implements {@link ShadowCardCaster}). */
export function castsShadowCards(node: unknown): node is ShadowCardCaster {
    return typeof (node as Partial<ShadowCardCaster> | null)?.shadowCard === 'function';
}
