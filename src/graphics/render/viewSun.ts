import type { LightNode } from '../../core/scene/nodes/lightNode';
import { DEFAULT_RENDER_LAYER } from '../../core/renderLayers';

// Which directional light is "the sun", asked one way everywhere.
//
// The deferred and forward programs shade ONE directional light (`u_dirLight`) and the cascades shadow one, so every
// view picks one: of the directional lights it is lit by (its camera's Lit by mask against each light's render
// layers), the first in the scene's traversal order that casts shadows, else the first. That light is shaded, and
// shadowed when it casts. Shading, shadowing and every per-view reader of the sun (water and fluid glints, volume
// scans, lit particles and sprites, parallax self-shadowing) ask here, so they can no longer disagree: a scene with
// two directional lights used to shade with the LAST one while it shadowed with the first.
//
// The SKY follows one light in every view, the sky sun: the directional light that Drives the sky, else the view sun
// of the Default layer. The atmosphere, the sky light, the clouds and their shadows, the night ambient and the moon
// are baked once per frame from it, whichever sun a view shades with.
//
// Only lights on the Default layer bake (probes, GI Volumes): a bake is shared by every view, and a light on another
// layer is meant for the views lit by it alone.

/** @experimental Whether `light` lights a view lit by `lightMask` (Camera.lightMask): its render layers meet the mask. */
export function lightInView(light: LightNode, lightMask: number): boolean {
    return (light.renderLayers & lightMask) !== 0;
}

/** @experimental Whether `light` goes into probe and GI Volume bakes: set to bake, and on the Default layer. */
export function lightBakes(light: LightNode): boolean {
    return light.bake && (light.renderLayers & DEFAULT_RENDER_LAYER) !== 0;
}

/** The first directional light `accept` keeps that casts shadows, else the first it keeps, else null. */
function firstSun(lights: Iterable<LightNode>, accept: (light: LightNode) => boolean): LightNode | null {
    let first: LightNode | null = null;
    for (const light of lights) {
        if (light.type !== 'directional' || !accept(light)) continue;
        if (light.castShadows) return light;
        first ??= light;
    }
    return first;
}

/** @experimental The sun of a view lit by `lightMask`: the directional light it shades with, and shadows with when it casts. */
export function resolveViewSun(lights: Iterable<LightNode>, lightMask: number): LightNode | null {
    return firstSun(lights, light => lightInView(light, lightMask));
}

/** @experimental The sun a probe or GI Volume bake is lit by: the view sun of the lights that bake. */
export function resolveBakeSun(lights: Iterable<LightNode>): LightNode | null {
    return firstSun(lights, lightBakes);
}

/** @experimental The sky sun: the Default-layer directional light that Drives the sky, else the Default layer's view sun. */
export function resolveSkySun(lights: Iterable<LightNode>): LightNode | null {
    for (const light of lights)
        if (light.type === 'directional' && light.drivesSky && (light.renderLayers & DEFAULT_RENDER_LAYER) !== 0) return light;
    return resolveViewSun(lights, DEFAULT_RENDER_LAYER);
}

/**
 * @experimental The directional lights a view lit by `lightMask` accepts but does not shade, because another is its sun: what
 * Studio warns about. Empty for a view with one directional light, or none.
 */
export function ignoredSuns(lights: Iterable<LightNode>, lightMask: number): LightNode[] {
    const sun = resolveViewSun(lights, lightMask);
    const out: LightNode[] = [];
    for (const light of lights) if (light !== sun && light.type === 'directional' && lightInView(light, lightMask)) out.push(light);
    return out;
}
