// A sprite effect as the particle renderer draws it: one particle, born at the effect's foot and still, living the
// flipbook's length (or for good when it loops), with the effect's atlas, lighting and views as its render settings.
// The particle renderer already plays a flipbook frame by frame with a cross-fade, lights it from the scene's lights
// with six-way or surface maps, takes the sun's shadow, and blends a multi-view bake by the camera's direction, so a
// sprite effect is exactly that, held in place.

import { defaultParticleLod, LOD_ALL_LEVELS, makeModule, PARTICLE_SYSTEM_VERSION, type ParticleSystemDef } from './particleSystemAsset';
import { defaultRenderSettings, type RenderSettings } from './particleModules';
import { spriteEffectDuration, spriteEffectViewCount, type SpriteEffectDef } from './spriteEffect';

/** A looping effect's one particle lives this long: for good, as far as anyone watching can tell. */
const FOREVER = 1e6;

/** The tile's width and height in metres: the longer side is `size`. */
export function spriteEffectExtent(def: Pick<SpriteEffectDef, 'size' | 'aspect' | 'views'>): [number, number] {
    // A multi-view bake's tiles are square (the Creator forces them so).
    const aspect = def.views ? 1 : def.aspect;
    return aspect >= 1 ? [def.size, def.size / aspect] : [def.size * aspect, def.size];
}

/** Where the drawn quad's centre sits from the effect's foot, metres up (and across, for an off-centre pivot). */
export function spriteEffectCentre(def: Pick<SpriteEffectDef, 'size' | 'aspect' | 'views' | 'pivot'>): [number, number] {
    const [w, h] = spriteEffectExtent(def);
    return [(0.5 - def.pivot[0]) * w, (0.5 - def.pivot[1]) * h];
}

function renderOf(def: SpriteEffectDef): RenderSettings {
    const r = defaultRenderSettings();
    const surface = def.lighting === 'surface' && !!def.albedoTextureId;
    const sixWay = def.lighting === 'sixWay' && !!def.sixWayPositiveTextureId && !!def.sixWayNegativeTextureId;
    const multiView = spriteEffectViewCount(def) > 1;
    r.mode = 'billboard';
    // The views of a multi-view bake are picked by the camera's whole direction, so its card faces the camera.
    r.alignment = multiView || def.facing === 'camera' ? 'camera' : 'vertical';
    r.blend = def.blend;
    r.textureId = surface ? def.albedoTextureId : def.textureId;
    r.flipbook = {
        columns: def.columns, rows: def.rows, frames: def.frames,
        // A loop runs by the clock (its one particle lives for good); a one-shot spans the particle's life.
        mode: def.loop ? 'fps' : 'life', fps: def.fps, cycles: 1, randomStart: def.loop && def.randomStart, blend: def.crossFade,
    };
    r.softness = def.softness;
    r.emissive = def.emissive;
    r.lit = def.lighting !== 'unlit';
    if (surface) {
        r.normalTextureId = def.normalTextureId;
        r.ormTextureId = def.ormTextureId;
        r.roughness = def.roughness;
        r.metallic = def.metallic;
    }
    if (sixWay) {
        r.shading = 'sixWay';
        r.sixWayPositiveTextureId = def.sixWayPositiveTextureId;
        r.sixWayNegativeTextureId = def.sixWayNegativeTextureId;
    }
    if (multiView && def.views) r.views = { ...def.views, randomYaw: 0 };
    else {
        if (def.aspect !== 1) r.aspect = def.aspect;
        // One view: the card stands on the effect's foot and leans back from it as it turns to the camera, so its
        // base never dips under the ground it stands on.
        r.pivot = [def.pivot[0], def.pivot[1]];
    }
    return r;
}

/** The particle system that draws `def`: one emitter, one particle. */
export function spriteEffectSystem(def: SpriteEffectDef): ParticleSystemDef {
    const duration = spriteEffectDuration(def);
    const [w, h] = spriteEffectExtent(def);
    const [cx, cy] = spriteEffectCentre(def);

    const burst = makeModule('spawnBurst');
    burst.params.bursts = [{ time: 0, count: 1, cycles: 1, interval: 0, probability: 1 }];
    const shape = makeModule('shape');
    shape.params.shape = 'point';
    // A multi-view bake turns its views about the effect's middle, so its particle is there (an octahedral impostor's
    // card is the sphere round its centre); a single view's particle is the foot its card stands on (its pivot).
    const multiView = spriteEffectViewCount(def) > 1;
    shape.params.offset = multiView ? [cx, cy, 0] : [0, 0, 0];
    const lifetime = makeModule('lifetime');
    const life = def.loop ? FOREVER : Math.max(0.01, duration);
    lifetime.params.range = [life, life];
    const velocity = makeModule('velocity');
    velocity.params.mode = 'direction';
    velocity.params.direction = [0, 1, 0];
    velocity.params.speed = [0, 0];
    const size = makeModule('size');
    size.params.range = [def.size, def.size];
    const rotation = makeModule('rotation');
    rotation.params.angle = [0, 0];
    rotation.params.spin = [0, 0];
    const color = makeModule('color');
    color.params.mode = 'constant';
    color.params.colorA = [def.color[0], def.color[1], def.color[2], def.opacity];
    color.params.intensity = def.brightness;

    // What the card can cover, for culling and selection. A multi-view card faces the camera about the middle: its
    // corners reach half a diagonal from it. A single view's leans back from its foot as the camera rises: from the
    // ground to its height, and as far out as its top corner reaches when the camera looks straight down.
    const half = Math.max(w, h) * 0.5;
    const lean = Math.hypot(w * 0.5, h);
    const bounds = multiView
        ? { center: [cx, cy, 0] as [number, number, number], extents: [half * Math.SQRT2, half * Math.SQRT2, half * Math.SQRT2] as [number, number, number] }
        : { center: [0, h * 0.5, 0] as [number, number, number], extents: [lean, h * 0.5, lean] as [number, number, number] };
    return {
        version: PARTICLE_SYSTEM_VERSION,
        emitters: [{
            // A liquid's stain alone: nothing drawn in the air.
            id: 'sprite-effect', name: 'Sprite Effect', enabled: def.spray, capacity: 1,
            // The particle moves with the node: a torch carried keeps its flame on it.
            simSpace: 'local',
            duration: Math.max(0.01, def.loop ? FOREVER : duration),
            looping: false, prewarm: false, startDelay: 0, seed: 1, maxLod: LOD_ALL_LEVELS,
            spawn: [burst],
            init: [shape, lifetime, velocity, size, rotation, color],
            update: [],
            render: renderOf(def),
        }],
        bounds,
        lod: defaultParticleLod(),
    };
}
