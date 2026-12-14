// What the two particle renderers (billboards, meshes) share: the uniform blocks, the bindings, how a
// particle's look is derived from its state, and the fragment shading. Each renderer adds only its own
// vertex stage.
//
// Two uniform blocks, one per stage — a block read from both stages is a GLSL ES link error (see
// tests/glslProgramLinkability.test.ts).
//
// HOW A LIT PARTICLE TAKES LIGHT. One description of its surface (`ParticleShade`) and one response to a light
// (`particleLightResponse`), used by the sun, the strongest local light the CPU picked, and — in the `lit`
// build variant (PARTICLE_LIT, see particleBillboard.wgsl) — by every point and spot light the frame's cluster
// grid holds, per pixel, each through its shadow map when it casts one, with the sun's cascaded shadow and the
// clouds' on the sun's term. Four modes:
//   standard  a card, half-Lambert (Lambert, softened by the translucency, once a normal map gives it relief);
//   pbr       the same with a GGX highlight and the probe or sky reflected (an ORM map, metallic, roughness < 1);
//   rain      a drop: the light round it and a glint where a light is behind it;
//   six-way   baked lightmaps (src/particles/particleSources's cousin sixWaySprites.ts, a tileset's, the FX
//             Creator's): the light's direction in the particle's own frame picks and blends three of six
//             responses, as a lit sprite's do (spriteLit.wgsl), for smoke and mist that glow where they face a light.
// The ambient it takes is by direction where the surface has one (a normal, a frame): the sky above, less below.

#include "./particleCommon.wgsl"
#include "./particleLut.wgsl"
#include "./transparentFog.wgsl"

const DRAW_COLOR_LIFE: u32  = 1u;
const DRAW_SIZE_LIFE: u32   = 2u;
const DRAW_COLOR_SPEED: u32 = 4u;
const DRAW_SIZE_SPEED: u32  = 8u;
const DRAW_LOCAL: u32       = 16u;
const DRAW_SORTED: u32      = 32u;

struct ParticleDrawVertex {
    u_viewProj: mat4x4<f32>,      // the raster projection, backend clip convention
    u_emitter: mat4x4<f32>,       // simulation space -> world
    u_camRight: vec4<f32>,        // xyz, state texture width
    u_camUp: vec4<f32>,           // xyz, sort texture width
    u_camPos: vec4<f32>,          // xyz, alignment (0 camera, 1 velocity, 2 vertical, 3 horizontal)
    u_camForward: vec4<f32>,      // xyz, velocity stretch
    u_drawMask: vec4<f32>,        // feature bits, size scale, first live slot, capacity
    u_tint: vec4<f32>,
    u_flipbook: vec4<f32>,        // columns, rows, frames, mode (0 over life, 1 fps)
    u_flipbook2: vec4<f32>,       // fps, cycles, random start, frame blend
    u_speedRange: vec4<f32>,      // colour-by-speed min, max, size-by-speed min, max
    u_stretchRange: vec4<f32>,    // velocity stretch multiplier: min, max (random per particle), shutter (s), min width (px)
    u_viewport: vec4<f32>,        // the target's width, height (px), a billboard's width over height (0 or 1 square), 0
    // A flipbook baked from every angle (particles/particleViews.ts): x = views per side of its octahedral set (0: one
    // view, the plain flipbook), yz unused, w = each particle's random turn of them, ± (rad).
    u_views: vec4<f32>,
    // A single-view billboard's pivot (RenderSettings.pivot) as its offset from the tile's middle, in half-tiles: xy;
    // zw unused. Zero: the middle. A multi-view one's: the point its views are lined up on (particleViews.ts `anchor`),
    // xyz in tiles from the card's middle, the effect's frame; w unused.
    u_pivot: vec4<f32>,
};
@group(1) @binding(0) var<uniform> u_draw: ParticleDrawVertex;

struct ParticleDrawFragment {
    u_fragParams: vec4<f32>,      // blend (0 alpha, 1 additive, 2 cutout), cutoff, softness (m), brightness
    u_depthParams: vec4<f32>,     // near, far, orthographic, depth valid
    u_fragMask: vec4<f32>,        // has texture, lit, 1 / screen width, 1 / screen height
    u_ambient: vec4<f32>,         // lit: ambient rgb; w = 1 for a mesh (no procedural disc)
    u_sunDir: vec4<f32>,          // lit: direction TO the sun, xyz; w = near fade (m, 0 off), lit or not
    u_sunColor: vec4<f32>,        // lit: key light (sun, or the moon at night) irradiance rgb; w = translucency
    u_keyDir: vec4<f32>,          // lit: direction TO the strongest point / spot light reaching the effect
    u_keyColor: vec4<f32>,        // lit: that light's irradiance rgb (zero when none reaches); w = pre-exposure
    u_surface: vec4<f32>,         // lit: roughness, metallic, normal strength, SURFACE_* bits
    u_viewPos: vec4<f32>,         // lit: camera xyz; w = reflections: 0 the ambient, 1 sRGB cube, 2 linear cube
    u_ambientUp: vec4<f32>,       // lit: the fill a surface facing straight up gets (rgb); w = 1 when local lights are per pixel
    u_lightParams: vec4<f32>,     // x = occlusion: how much of what is behind an alpha-blended particle it hides (1 ordinary);
                                  // y = lit: the plane its own shadow card lies in, dot(point, toSun) (m;
                                  // ParticleSystemNode.sunShadowPlane), z = 1 when it has one; w unused
};
@group(1) @binding(1) var<uniform> u_frag: ParticleDrawFragment;

// `u_surface.w` bits. PBR: a highlight and metallic at all (any map, or a factor off its default) --
// without it a lit emitter shades as it always has, half-Lambert and no highlight.
const SURFACE_NORMAL_MAP: u32 = 1u;
const SURFACE_ORM_MAP: u32    = 2u;
const SURFACE_PBR: u32        = 4u;
// A raindrop (render `shading: 'rain'`): the light round it and a glint, not a lit card.
const SURFACE_RAIN: u32       = 8u;
// Six-way lightmaps (render `shading: 'sixWay'`): the maps at bindings 10 and 12 are the positive and negative
// lightmaps, not the normal and ORM maps.
const SURFACE_SIX_WAY: u32    = 16u;
const PARTICLE_PI: f32 = 3.14159265;
/** The env cube's mip at roughness 1, as pbrForward's MAX_REFLECTION_LOD. */
const PARTICLE_REFLECTION_LOD: f32 = 4.0;

#ifdef PARTICLE_LIT
// The `lit` variant: the sun's cascaded shadow and the cloud shadow, and the clustered point and spot lights.
// pbrLighting first, for the SpotLight struct and the falloff the surfaces use (as spriteLit.wgsl).
#include "./shadows.wgsl"
#include "./pbrLighting.wgsl"
#include "./clusteredLights.wgsl"
#endif

@group(0) @binding(0) var u_p0_texture: texture_2d<f32>;
@group(0) @binding(1) var u_p1_texture: texture_2d<f32>;
@group(0) @binding(2) var u_p2_texture: texture_2d<f32>;
@group(0) @binding(3) var u_p3_texture: texture_2d<f32>;
@group(0) @binding(4) var u_lut_texture: texture_2d<f32>;
@group(0) @binding(5) var u_sprite_texture: texture_2d<f32>;
@group(0) @binding(6) var u_sprite_sampler: sampler;
@group(0) @binding(7) var u_sceneDepth_texture: texture_depth_2d;
@group(0) @binding(8) var u_sceneDepth_sampler: sampler;
// Back-to-front slot order, written by the sort (particleSort*.wgsl): (key, slot). Read only when sorted.
@group(0) @binding(9) var u_order_texture: texture_2d<f32>;
// Lit emitters' surface: a tangent-space normal map and an ORM map, cut into the sprite's flipbook cells
// (white 1x1 when absent), and the reflection cube (the probe or sky the forward path reflects). With six-way
// shading the same two bindings hold the positive and negative lightmaps instead.
@group(0) @binding(10) var u_normalMap_texture: texture_2d<f32>;
@group(0) @binding(11) var u_normalMap_sampler: sampler;
@group(0) @binding(12) var u_ormMap_texture: texture_2d<f32>;
@group(0) @binding(13) var u_ormMap_sampler: sampler;
@group(0) @binding(14) var u_particleEnv_texture: texture_cube<f32>;
@group(0) @binding(15) var u_particleEnv_sampler: sampler;
// The fog the particle is seen through (chunks/transparentFog.wgsl, render/transparentFog.ts): the frame's.
@group(0) @binding(16) var u_fogVolume_texture: texture_2d<f32>;
@group(0) @binding(17) var u_fogVolume_sampler: sampler;

struct ParticleVaryings {
    @builtin(position) position: vec4<f32>,
    @location(0) uv: vec2<f32>,
    @location(1) uvNext: vec2<f32>,
    @location(2) color: vec4<f32>,
    @location(3) frameBlend: f32,
    @location(4) viewDepth: f32,
    @location(5) normal: vec3<f32>,
    // World position, for the view vector and the normal map's frame (from its screen derivatives).
    @location(6) worldPos: vec3<f32>,
    // A billboard's own frame, the same over the whole quad: its texture's right (xyz) and, in w, half its size
    // (the nearest a light is taken to be, below), and its texture's up. Zero on a mesh, which has neither.
    @location(7) @interpolate(flat) axisU: vec4<f32>,
    @location(8) @interpolate(flat) axisV: vec4<f32>,
    // A multi-view flipbook (u_views): this point of the quad in each of up to four baked views (0..1 inside a
    // view's tile), those views' atlas cells at the current frame, their weights (summing to 1), and the atlas
    // grid: columns, rows, the next frame's cell less this one's, and w = 1 when views are drawn at all. All zero
    // otherwise (a mesh, a plain flipbook), which the fragment stage reads as "the plain flipbook".
    @location(9) viewUv01: vec4<f32>,
    @location(10) viewUv23: vec4<f32>,
    @location(11) @interpolate(flat) viewCells: vec4<f32>,
    @location(12) @interpolate(flat) viewWeights: vec4<f32>,
    @location(13) @interpolate(flat) viewGrid: vec4<f32>,
};

/** A particle, as the renderers see it: world space, with every over-life and by-speed module applied. */
struct ParticleLook {
    alive: bool,
    center: vec3<f32>,
    velocity: vec3<f32>,
    speed: f32,
    size: f32,
    color: vec4<f32>,
    life: f32,
    age: f32,
    rotation: f32,
    seed: f32,
};

fn deadVaryings() -> ParticleVaryings {
    var out: ParticleVaryings;
    // Every vertex on the same point outside the clip volume: no fragments, no NaNs.
    out.position = vec4<f32>(2.0, 2.0, 2.0, 1.0);
    out.uv = vec2<f32>(0.0);
    out.uvNext = vec2<f32>(0.0);
    out.color = vec4<f32>(0.0);
    out.frameBlend = 0.0;
    out.viewDepth = 0.0;
    out.normal = vec3<f32>(0.0, 1.0, 0.0);
    out.worldPos = vec3<f32>(0.0);
    out.axisU = vec4<f32>(0.0);
    out.axisV = vec4<f32>(0.0);
    return out;
}

fn particleLook(instanceIndex: u32) -> ParticleLook {
    var look: ParticleLook;
    let mask = u_draw.u_drawMask.x;
    // Instances cover only the live window, which starts at slot `u_drawMask.z` and wraps round the
    // ring. A sorted emitter draws its whole pool through the order texture instead (z is 0 then).
    var slot = (instanceIndex + u32(u_draw.u_drawMask.z)) % max(1u, u32(u_draw.u_drawMask.w));
    if (hasFeature(mask, DRAW_SORTED)) {
        let order = textureLoad(u_order_texture, particleTexel(instanceIndex, u32(u_draw.u_camUp.w)), 0);
        slot = u32(order.y);
    }
    let texel = particleTexel(slot, u32(u_draw.u_camRight.w));
    let s0 = textureLoad(u_p0_texture, texel, 0);
    let s1 = textureLoad(u_p1_texture, texel, 0);
    look.alive = s1.w > 0.0;
    if (!look.alive) { return look; }
    let s2 = textureLoad(u_p2_texture, texel, 0);
    let s3 = textureLoad(u_p3_texture, texel, 0);

    look.life = clamp(s0.w / s1.w, 0.0, 1.0);
    look.age = s0.w;
    look.rotation = s2.x;
    look.seed = fract(s2.w);   // the collision flag rides on the seed for one step; see particleSimCore
    look.center = s0.xyz;
    look.velocity = s1.xyz;
    if (hasFeature(mask, DRAW_LOCAL)) {
        look.center = (u_draw.u_emitter * vec4<f32>(look.center, 1.0)).xyz;
        look.velocity = (u_draw.u_emitter * vec4<f32>(look.velocity, 0.0)).xyz;
    }
    look.speed = length(look.velocity);

    look.size = s2.z * u_draw.u_drawMask.y;
    if (hasFeature(mask, DRAW_SIZE_LIFE)) { look.size = look.size * particleLut(LUT_SCALARS, look.life).x; }
    if (hasFeature(mask, DRAW_SIZE_SPEED)) {
        let t = (look.speed - u_draw.u_speedRange.z) / max(1e-4, u_draw.u_speedRange.w - u_draw.u_speedRange.z);
        look.size = look.size * particleLut(LUT_SCALARS, t).y;
    }
    look.color = s3 * u_draw.u_tint;
    if (hasFeature(mask, DRAW_COLOR_LIFE)) { look.color = look.color * particleLut(LUT_COLOR_OVER_LIFE, look.life); }
    if (hasFeature(mask, DRAW_COLOR_SPEED)) {
        let t = (look.speed - u_draw.u_speedRange.x) / max(1e-4, u_draw.u_speedRange.y - u_draw.u_speedRange.x);
        look.color = look.color * particleLut(LUT_COLOR_BY_SPEED, t);
    }
    return look;
}

fn flipbookUv(frame: f32, uv: vec2<f32>) -> vec2<f32> {
    let columns = max(1.0, u_draw.u_flipbook.x);
    let rows = max(1.0, u_draw.u_flipbook.y);
    let column = frame - floor(frame / columns) * columns;
    let row = floor(frame / columns);
    // Atlas row 0 is the image's TOP, which an uploaded (flipped) texture holds at v = 1.
    return vec2<f32>((column + uv.x) / columns, (rows - row - 1.0 + uv.y) / rows);
}

/** The particle's flipbook frame now: x = the frame, y = the next one, z = how far toward it (0 without blending). */
fn particleFrame(look: ParticleLook) -> vec3<f32> {
    let frames = max(1.0, u_draw.u_flipbook.z);
    var f = select(look.life * frames * max(u_draw.u_flipbook2.y, 1e-3), look.age * u_draw.u_flipbook2.x,
                   u_draw.u_flipbook.w > 0.5);
    if (u_draw.u_flipbook2.z > 0.5) { f = f + floor(look.seed * frames); }
    let frame0 = f - floor(f / frames) * frames;
    let whole = floor(frame0);
    let next = select(whole + 1.0, 0.0, whole + 1.0 >= frames);
    return vec3<f32>(whole, next, select(0.0, frame0 - whole, u_draw.u_flipbook2.w > 0.5));
}

/** Flipbook frame uvs for `uv` (0..1 over the sprite or mesh chart), written into `out`. */
fn applyFlipbook(out: ptr<function, ParticleVaryings>, look: ParticleLook, uv: vec2<f32>) {
    let frame = particleFrame(look);
    (*out).uv = flipbookUv(frame.x, uv);
    (*out).uvNext = flipbookUv(frame.y, uv);
    (*out).frameBlend = frame.z;
}

// --- Multi-view flipbooks (particles/particleViews.ts is the TypeScript twin; change both or neither) ---------
//
// An octahedral set of N x N views over the upper hemisphere. The particle is ONE card square to the camera; the three
// views round the camera's direction are blended on it, each sampled at the card's own uv turned to that view's image
// axes as they lie on the card (`particleViewCardUv`), never re-projected onto the view's own plane: the views do not
// part into crossing cards as the camera moves. Below the horizon the views are picked as from the horizon.

/** The views a camera in direction `toEye` (unit, the effect's frame) is nearest to, and their weights. */
struct ParticleViewPick {
    ids: vec4<f32>,
    weights: vec4<f32>,
};

/** Views per side of the set (u_views.x), or 0: one view. */
fn particleOctSide() -> f32 {
    return select(0.0, max(2.0, u_draw.u_views.x), u_draw.u_views.x > 0.5);
}

/** A direction -> its hemi-octahedral uv in [0, 1]². As particleViews.ts `hemiOctEncode`. */
fn particleHemiOctEncode(d: vec3<f32>) -> vec2<f32> {
    let s = max(abs(d.x) + abs(d.y) + abs(d.z), 1e-6);
    let px = d.x / s;
    let pz = d.z / s;
    return vec2<f32>((px + pz) * 0.5 + 0.5, (px - pz) * 0.5 + 0.5);
}

/** Hemi-octahedral uv -> the unit direction, y >= 0. As particleViews.ts `hemiOctDecode`. */
fn particleHemiOctDecode(uv: vec2<f32>) -> vec3<f32> {
    let a = uv.x * 2.0 - 1.0;
    let b = uv.y * 2.0 - 1.0;
    let x = (a + b) * 0.5;
    let z = (a - b) * 0.5;
    return normalize(vec3<f32>(x, max(0.0, 1.0 - abs(x) - abs(z)), z));
}

/** View `index`'s camera: yaw and pitch, radians. Cell (index mod n, index div n); it looks back along its direction. */
fn particleViewOf(index: f32) -> vec2<f32> {
    let n = max(2.0, particleOctSide());
    let row = floor(index / n);
    let d = particleHemiOctDecode(vec2<f32>(index - row * n, row) / (n - 1.0));
    let yaw = select(0.0, atan2(-d.x, -d.z), length(d.xz) > 1e-5);
    return vec2<f32>(yaw, asin(clamp(d.y, -1.0, 1.0)));
}

/** The direction views are picked by: `toEye` brought up to the horizon; straight up from below, the front view's. */
fn particlePickDirection(toEye: vec3<f32>) -> vec3<f32> {
    let lifted = vec3<f32>(toEye.x, max(toEye.y, 0.0), toEye.z);
    if (dot(lifted, lifted) < 1e-8) { return vec3<f32>(0.0, 0.0, -1.0); }
    return normalize(lifted);
}

/** The three cells of the grid triangle round the direction, by barycentric weight (as an octahedral impostor's). */
fn particleViewsPick(toEye: vec3<f32>) -> ParticleViewPick {
    var pick: ParticleViewPick;
    let n = max(2.0, particleOctSide());
    let g = clamp(particleHemiOctEncode(particlePickDirection(toEye)) * (n - 1.0), vec2<f32>(0.0), vec2<f32>(n - 1.0 - 1e-4));
    let c = floor(g);
    let f = g - c;
    var c0 = c;
    var c1 = c + vec2<f32>(1.0, 0.0);
    var c2 = c + vec2<f32>(0.0, 1.0);
    var w = vec3<f32>(1.0 - f.x - f.y, f.x, f.y);
    if (f.x + f.y >= 1.0) {
        c0 = c + vec2<f32>(1.0, 1.0);
        c1 = c + vec2<f32>(0.0, 1.0);
        c2 = c + vec2<f32>(1.0, 0.0);
        w = vec3<f32>(f.x + f.y - 1.0, 1.0 - f.x, 1.0 - f.y);
    }
    pick.ids = vec4<f32>(c0.y * n + c0.x, c1.y * n + c1.x, c2.y * n + c2.x, 0.0);
    pick.weights = vec4<f32>(w, 0.0);
    return pick;
}

/**
 * Where the card point `q` (the effect's frame, from the card's centre, square to `toEye`) samples view `index`'s tile:
 * the card's own position turned by the view's image axes as they best lie on the card, height counting four times
 * breadth so an upright effect stays upright in every view (core/math.ts `viewAxesOnCard`). Linear in `q`, so exact
 * per corner. `cardRight` is the card's right; `half` is the tile's half-size.
 */
fn particleViewCardUv(index: f32, q: vec3<f32>, toEye: vec3<f32>, cardRight: vec3<f32>, half: f32) -> vec2<f32> {
    // Shifted so the anchor (u_pivot.xyz) lies where the camera sees it: the views agree where they blend.
    let yp = particleViewOf(index);
    let cp = cos(yp.y);
    let right = vec3<f32>(-cos(yp.x), 0.0, sin(yp.x));
    let up = cross(right, vec3<f32>(cp * sin(yp.x), -sin(yp.y), cp * cos(yp.x)));
    let rc = normalize(cardRight);
    let uc = cross(toEye, rc);
    let w = vec3<f32>(1.0, 4.0, 1.0);
    let a = dot(rc * w, right) + dot(uc * w, up);
    let b = dot(uc * w, right) - dot(rc * w, up);
    let l = length(vec2<f32>(a, b));
    let cs = select(vec2<f32>(1.0, 0.0), vec2<f32>(a, b) / max(l, 1e-6), l > 1e-6);
    let r = rc * cs.x + uc * cs.y;
    let u = uc * cs.x - rc * cs.y;
    let p = u_draw.u_pivot.xyz;
    return vec2<f32>(dot(q, r), dot(q, u)) / (2.0 * max(half, 1e-6)) + 0.5 + vec2<f32>(dot(p, right - r), dot(p, up - u));
}

/** Atlas uv of `uv` (0..1 in a tile) in cell `cell` of a `grid.x` x `grid.y` atlas (row 0 the image's top). */
fn particleViewCellUv(cell: f32, uv: vec2<f32>, grid: vec4<f32>) -> vec2<f32> {
    let columns = max(1.0, grid.x);
    let rows = max(1.0, grid.y);
    let column = cell - floor(cell / columns) * columns;
    let row = floor(cell / columns);
    let c = clamp(uv, vec2<f32>(0.0), vec2<f32>(1.0));
    return vec2<f32>((column + c.x) / columns, (rows - row - 1.0 + c.y) / rows);
}

/**
 * A map of a multi-view flipbook at this pixel: each view's frame and the next blended, the views blended by weight
 * -- premultiplied by their own alpha (a colour or coverage map: a view that shows nothing here takes nothing from
 * the others), or as plain values. Sampled with explicit gradients, so it is valid in any control flow.
 */
fn particleViewsBlend(tex: texture_2d<f32>, smp: sampler, in: ParticleVaryings, ddx: vec2<f32>, ddy: vec2<f32>,
                      premultiplied: bool) -> vec4<f32> {
    var uvs = array<vec2<f32>, 4>(in.viewUv01.xy, in.viewUv01.zw, in.viewUv23.xy, in.viewUv23.zw);
    var acc = vec4<f32>(0.0);
    var wsum = 0.0;
    for (var i = 0; i < 4; i++) {
        let w = in.viewWeights[i];
        if (w <= 0.004) { continue; }
        let uv = uvs[i];
        let inside = select(0.0, 1.0, all(uv >= vec2<f32>(0.0)) && all(uv <= vec2<f32>(1.0)));
        let cell = in.viewCells[i];
        let a = textureSampleGrad(tex, smp, particleViewCellUv(cell, uv, in.viewGrid), ddx, ddy);
        let b = textureSampleGrad(tex, smp, particleViewCellUv(cell + in.viewGrid.z, uv, in.viewGrid), ddx, ddy);
        let tap = mix(a, b, in.frameBlend) * inside;
        if (premultiplied) { acc += vec4<f32>(tap.rgb * tap.a, tap.a) * w; } else { acc += tap * w; }
        wsum += w;
    }
    if (premultiplied) { return vec4<f32>(acc.rgb / max(acc.a, 1e-5), acc.a); }
    return acc / max(wsum, 1e-5);
}

// View depth from a depth-buffer value: the distance along the camera axis the vertex stage measured.
fn linearSceneDepth(d: f32) -> f32 {
    let near = u_frag.u_depthParams.x;
    let far = u_frag.u_depthParams.y;
    if (u_frag.u_depthParams.z > 0.5) { return near + d * (far - near); }
    let z = d * 2.0 - 1.0;
    return 2.0 * near * far / (far + near - z * (far - near));
}

/** GGX x Smith x Schlick, times N.L: a light's highlight per unit of its irradiance (liquidRender.ts `ggxSpecular`). */
fn particleSpecular(n: vec3<f32>, v: vec3<f32>, l: vec3<f32>, roughness: f32, f0: vec3<f32>) -> vec3<f32> {
    let nl = dot(n, l);
    if (nl <= 0.0) { return vec3<f32>(0.0); }
    let nv = max(dot(n, v), 1e-4);
    let h = normalize(v + l);
    let nh = max(dot(n, h), 0.0);
    let vh = max(dot(v, h), 0.0);
    let a = max(roughness * roughness, 0.002);
    let a2 = a * a;
    let dd = nh * nh * (a2 - 1.0) + 1.0;
    let D = a2 / (PARTICLE_PI * dd * dd);
    let k = a * 0.5;
    let G = (nl / (nl * (1.0 - k) + k)) * (nv / (nv * (1.0 - k) + k));
    let F = f0 + (vec3<f32>(1.0) - f0) * pow(1.0 - vh, 5.0);
    return F * (D * G / (4.0 * nv));
}

/** Karis' split-sum DFG fit, as pbrLighting.wgsl `EnvBRDFApprox`: the reflection's energy is f0 x A + B. */
fn particleEnvBrdf(nv: f32, roughness: f32) -> vec2<f32> {
    let c0 = vec4<f32>(-1.0, -0.0275, -0.572, 0.022);
    let c1 = vec4<f32>(1.0, 0.0425, 1.04, -0.04);
    let r = roughness * c0 + c1;
    let a004 = min(r.x * r.x, exp2(-9.28 * nv)) * r.x + r.y;
    return vec2<f32>(-1.04, 1.04) * a004 + r.zw;
}

/**
 * The normal map's tangent-space vector `t` onto the surface with normal `n`: the frame is the gradient of
 * the texture coordinates over the surface (Schuler 2013, "Normal Mapping without Precomputed Tangents"),
 * from screen derivatives, signed by its determinant so neither the card's facing nor the backend's screen
 * y direction can mirror it. +v is the image's up (uploads are flipped; see flipbookUv).
 */
fn particleMappedNormal(n: vec3<f32>, t: vec3<f32>, dpx: vec3<f32>, dpy: vec3<f32>, duvx: vec2<f32>, duvy: vec2<f32>) -> vec3<f32> {
    let dp2perp = cross(dpy, n);
    let dp1perp = cross(n, dpx);
    let det = dot(dpx, dp2perp);
    if (abs(det) < 1e-20) { return n; }
    let s = sign(det);
    let T = (dp2perp * duvx.x + dp1perp * duvy.x) * s;
    let B = (dp2perp * duvx.y + dp1perp * duvy.y) * s;
    let invmax = inverseSqrt(max(max(dot(T, T), dot(B, B)), 1e-30));
    return normalize(T * (invmax * t.x) + B * (invmax * t.y) + n * t.z);
}

/**
 * Light passing THROUGH a thin particle (a raindrop, a flake) and leaving its unlit side: the same model
 * as a leaf, `thinTransmission` in chunks/pbrLighting.wgsl. A small Lambert leak about -n plus a forward
 * lobe about the light as seen from the camera, so it glows when looked through toward the light and is
 * faint from the side. Additive on top of the front face; tinted by the particle's own colour `c`.
 */
fn particleTransmission(n: vec3<f32>, v: vec3<f32>, l: vec3<f32>, c: vec3<f32>, t: f32) -> vec3<f32> {
    let back = clamp(-dot(n, l), 0.0, 1.0);
    let lobe = pow(clamp(dot(-v, l), 0.0, 1.0), 6.0);
    let glow = 0.2 * back + 3.0 * lobe * (0.35 + 0.65 * back);
    return c * (t * glow / PARTICLE_PI);
}

// ---- how a lit particle takes light -----------------------------------------------------------------

const SHADE_STANDARD: u32 = 0u;
const SHADE_PBR: u32      = 1u;
const SHADE_RAIN: u32     = 2u;
const SHADE_SIX_WAY: u32  = 3u;

/** What a lit particle is, to a light: set once per pixel by `shadeParticle`. */
struct ParticleShade {
    mode: u32,
    /** The colour a light is scattered with: the particle's, times its brightness. */
    base: vec3<f32>,
    /** The surface normal, facing the viewer (standard and PBR). */
    n: vec3<f32>,
    /** Toward the viewer. */
    V: vec3<f32>,
    /** Half-Lambert 1, Lambert 0: what a normal map's relief is lit with. */
    wrap: f32,
    translucency: f32,
    roughness: f32,
    metallic: f32,
    f0: vec3<f32>,
    /** Whether its ambient is by direction (it has a normal): the sky above, less below. */
    hemisphere: bool,
    /** Six-way: its frame (the texture's right and up, and BACK, away from the camera) and its two lightmaps. */
    frameU: vec3<f32>,
    frameV: vec3<f32>,
    frameBack: vec3<f32>,
    pos: vec4<f32>,
    neg: vec4<f32>,
};

/** Six-way: how much light from `l` (a unit direction toward it, in the particle's frame) the lightmaps scatter to the eye (spriteLit.wgsl `sixWayLight`). */
fn particleSixWayLight(l: vec3<f32>, pos: vec4<f32>, neg: vec4<f32>) -> f32 {
    let w = l * l;
    let x = select(neg.r, pos.r, l.x > 0.0);
    let y = select(neg.g, pos.g, l.y > 0.0);
    let z = select(neg.b, pos.b, l.z > 0.0);
    return w.x * x + w.y * y + w.z * z;
}

/** `d`, a world direction, in the particle's frame (right, up, back). */
fn particleInFrame(s: ParticleShade, d: vec3<f32>) -> vec3<f32> {
    return vec3<f32>(dot(d, s.frameU), dot(d, s.frameV), dot(d, s.frameBack));
}

/**
 * What a light of irradiance `E` (rgb) from the unit direction `L` makes of the particle: the radiance it sends
 * to the eye. `sun`: the sun's glint (a tighter lobe) rather than a lamp's. The same for the sun, the key light
 * and every light of the cluster grid.
 */
fn particleLightResponse(s: ParticleShade, L: vec3<f32>, E: vec3<f32>, sun: bool) -> vec3<f32> {
    if (s.mode == SHADE_RAIN) {
        // A drop is a lens, not a diffuse surface: no Lambert term, a tight forward glint where the light is
        // behind it and a small reflection off its face.
        let c = clamp(dot(-s.V, L), 0.0, 1.0);
        let glint = select(pow(c, 16.0) * 3.0 + pow(c, 3.0) * 0.25 + 0.04, pow(c, 24.0) * 2.0 + pow(c, 4.0) * 0.12 + 0.02, sun);
        return s.base * E * (glint / PARTICLE_PI);
    }
    if (s.mode == SHADE_SIX_WAY) {
        // The light in the particle's own frame picks and blends three of the six baked responses; a forward
        // lobe adds the glow of looking through it toward the light (the back-lit core, thin at its edges).
        let lobe = pow(clamp(dot(-s.V, L), 0.0, 1.0), 6.0);
        let response = particleSixWayLight(particleInFrame(s, L), s.pos, s.neg) + s.translucency * 3.0 * lobe * s.pos.b;
        return s.base * E * (response / PARTICLE_PI);
    }
    let d = max((dot(s.n, L) + s.wrap) / (1.0 + s.wrap), 0.0);
    var out = s.base * (1.0 - s.metallic) * E * (d / PARTICLE_PI);
    if (s.mode == SHADE_PBR) { out += E * particleSpecular(s.n, s.V, L, s.roughness, s.f0); }
    // Translucency: the light through the particle (a drop lit from behind glows).
    if (s.translucency > 0.0) { out += E * particleTransmission(s.n, s.V, L, s.base, s.translucency); }
    return out;
}

/**
 * The indirect light the particle takes, irradiance: the effect's fill (`u_ambient`) where the surface has no
 * direction to it; by direction where it has one, the sky above and less below (the mean kept); and for six-way
 * lightmaps the mean of the six responses with the sky's upward gradient run through them in the particle's frame.
 */
fn particleAmbient(s: ParticleShade) -> vec3<f32> {
    let flat = u_frag.u_ambient.rgb;
    let up = u_frag.u_ambientUp.rgb;
    if (s.mode == SHADE_RAIN) { return flat * 1.15; }
    if (s.mode == SHADE_SIX_WAY) {
        let fill = (s.pos.r + s.pos.g + s.pos.b + s.neg.r + s.neg.g + s.neg.b) / 6.0;
        let fy = particleInFrame(s, vec3<f32>(0.0, 1.0, 0.0));
        // A sky that is `up` straight up and `2 flat - up` straight down, reflected through the six responses:
        // each axis adds its (positive - negative) response over eight.
        let tilt = (fy.x * (s.pos.r - s.neg.r) + fy.y * (s.pos.g - s.neg.g) + fy.z * (s.pos.b - s.neg.b)) * 0.125;
        return max(flat * fill + (up - flat) * tilt, vec3<f32>(0.0));
    }
    if (s.hemisphere) {
        let down = max(flat * 2.0 - up, vec3<f32>(0.0));
        return mix(down, up, 0.5 + 0.5 * s.n.y);
    }
    return flat;
}

// The sun's visibility at the particle and the local lights it takes per pixel: nothing in the base program,
// which has no shadow cascades or light grid bound; the `lit` variant's own.
//
// A billboard's pixel shows a volume of smoke, not the point on its card, so the sun's shadow is averaged over a ball
// round it as wide as the particle's body (`radius`, its half size; 0, a mesh: one tap where it is): eight taps
// spread through the ball, the same for every pixel, so a model's shadow falls across the smoke as a soft gradient
// instead of a hard line cut on a card that turns with the camera. At the shadow strength the scene sets, and the
// clouds'.
//
// A sprite effect that casts the sun's shadow (shadowMapCard.wgsl) has its card in a plane square to the sun
// (u_lightParams.y): a tap behind it is lifted onto it, along the light, so it lands on the same shadow texel and the
// effect never shades itself, while anything nearer the sun than its card still does.
fn particleSunVisibility(worldPos: vec3<f32>, viewDepth: f32, fragXY: vec2<f32>, radius: f32) -> f32 {
#ifdef PARTICLE_LIT
    cleoFragCoord = fragXY;
    let toSun = u_frag.u_sunDir.xyz;
    let casts = u_frag.u_lightParams.z > 0.5;
    let ball = radius * 0.3;
    let taps = select(1, 8, ball > 1e-3);
    var sum = 0.0;
    for (var i = 0; i < taps; i++) {
        // A spiral through the ball: from the middle out, round and from top to bottom.
        let k = f32(i) + 0.5;
        let y = 1.0 - k * 0.25;
        let ring = sqrt(max(0.0, 1.0 - y * y));
        let phi = k * 2.3999632;
        let p = worldPos + vec3<f32>(ring * cos(phi), y, ring * sin(phi)) * (ball * sqrt(k * 0.125) * select(0.0, 1.0, taps > 1));
        let lift = select(0.0, max(0.0, u_frag.u_lightParams.y - dot(p, toSun) + 0.05), casts);
        sum += shadowVisibility(p + toSun * lift, viewDepth);
    }
    let tap = sum / f32(taps);
    return (1.0 - (1.0 - tap) * u_shadow.u_shadowStrength) * cleoCloudShadow(worldPos);
#else
    return 1.0;
#endif
}

fn particleLocalLights(s: ParticleShade, worldPos: vec3<f32>, viewDepth: f32, fragXY: vec2<f32>, lightRadius: f32) -> vec3<f32> {
#ifdef PARTICLE_LIT
    var sum = vec3<f32>(0.0);
    let cluster = cleoClusterOf(fragXY, viewDepth);
    let first = cleoClusterOffset(cluster);
    let count = cleoClusterCount(cluster);
    // The light records are pre-exposed; this program's light is absolute and multiplied once at the end.
    let k = 1.0 / max(select(1.0, u_frag.u_keyColor.w, u_frag.u_keyColor.w > 0.0), 1e-8);
    for (var i = 0; i < count; i++) {
        let cl = cleoLight(cleoClusterLight(first + i));
        if (cleoLightReaches(cl.light, worldPos)) {
            let toLight = cl.light.position - worldPos;
            // A particle stands for a VOLUME as thick as it is wide, so a light inside it lights that volume, not
            // the one pixel it sits on: the nearest a light is taken to be is the particle's half size. Without
            // it a lamp at a smoke's root is a 1/d^2 spike, a white orb at night.
            let floorRadius = max(cl.light.sourceRadius, lightRadius);
            let d2 = max(dot(toLight, toLight), floorRadius * floorRadius);
            let L = toLight * inverseSqrt(max(dot(toLight, toLight), 1e-8));
            let cone = spotAttenuation(dot(-L, cl.light.direction), cl.light.coneScale, cl.light.coneOffset);
            // Through the light's shadow map when it casts one: a lamp behind a pillar leaves the smoke past it
            // dark. Offset toward the light, as a medium has no surface normal.
            let seen = cleoPunctualVisibility(cl.spotShadowLayer, cl.pointShadowSlot, worldPos, L, cl.light.position);
            let E = cl.light.color * (cl.light.intensity * distanceAttenuation(d2, cl.light.invRangeSquared) * cone * k * seen);
            sum += particleLightResponse(s, L, E, false);
        }
    }
    return sum;
#else
    return vec3<f32>(0.0);
#endif
}

fn shadeParticle(in: ParticleVaryings) -> vec4<f32> {
    // Everything with an implicit or explicit derivative comes first, in uniform control flow (before any
    // discard): the sprite, the surface maps, and the frame the normal map needs.
    let dpx = dpdx(in.worldPos);
    let dpy = dpdy(in.worldPos);
    let duvx = dpdx(in.uv);
    let duvy = dpdy(in.uv);
    var normalTexel = mix(textureSample(u_normalMap_texture, u_normalMap_sampler, in.uv),
                          textureSample(u_normalMap_texture, u_normalMap_sampler, in.uvNext), in.frameBlend);
    var ormTexel = mix(textureSample(u_ormMap_texture, u_ormMap_sampler, in.uv),
                       textureSample(u_ormMap_texture, u_ormMap_sampler, in.uvNext), in.frameBlend);
    var spriteTexel = mix(textureSample(u_sprite_texture, u_sprite_sampler, in.uv),
                          textureSample(u_sprite_texture, u_sprite_sampler, in.uvNext), in.frameBlend);
    // A multi-view flipbook: the views round the camera, blended (the plain samples above are then unused).
    let viewDdx = dpdx(in.viewUv01.xy) / max(in.viewGrid.xy, vec2<f32>(1.0));
    let viewDdy = dpdy(in.viewUv01.xy) / max(in.viewGrid.xy, vec2<f32>(1.0));
    if (in.viewGrid.w > 0.5) {
        spriteTexel = particleViewsBlend(u_sprite_texture, u_sprite_sampler, in, viewDdx, viewDdy, true);
        // Six-way: the positive map's alpha is coverage (blended as one); the negative map's is emission.
        normalTexel = particleViewsBlend(u_normalMap_texture, u_normalMap_sampler, in, viewDdx, viewDdy, true);
        ormTexel = particleViewsBlend(u_ormMap_texture, u_ormMap_sampler, in, viewDdx, viewDdy, false);
    }
    let lit = u_frag.u_fragMask.y > 0.5;
    let surface = u_frag.u_surface;
    let flags = u32(surface.w + 0.5);
    // Six-way lightmaps need the billboard's frame (a mesh has none).
    let sixWay = lit && (flags & SURFACE_SIX_WAY) != 0u && in.axisU.w > 0.0;
    var color = in.color;
    // Six-way: the colour atlas where the negative map says it emits (a fire inside its smoke).
    var emission = vec3<f32>(0.0);
    if (u_frag.u_fragMask.x > 0.5) {
        let sprite = spriteTexel;
        if (sixWay) { emission = sprite.rgb * ormTexel.a * u_frag.u_fragParams.w; } else { color = color * sprite; }
    } else if (!sixWay && u_frag.u_ambient.w < 0.5) {
        // A billboard with no texture: a soft round puff, so a fresh emitter reads as particles rather
        // than squares.
        let r = length(in.uv * 2.0 - 1.0);
        let falloff = clamp(1.0 - r * r, 0.0, 1.0);
        color.a = color.a * falloff * falloff;
    }
    // Six-way: the positive map's alpha is the particle's coverage.
    if (sixWay) { color.a = color.a * normalTexel.a; }

    // Near fade: gone by the lens, so a drop or a mote passing the camera never fills the view.
    let nearFade = u_frag.u_sunDir.w;
    if (nearFade > 0.0) { color.a = color.a * smoothstep(0.0, nearFade, in.viewDepth); }

    let blend = i32(u_frag.u_fragParams.x);
    if (blend == 2 && color.a < u_frag.u_fragParams.y) { discard; }
    // Fully transparent texels — a round puff's corners, a sprite's empty border — would blend nothing but
    // still pay the soft-particle depth fetch and the blend. Fill rate is the whole cost of big particles.
    if (blend != 2 && color.a < 1.0 / 512.0) { discard; }

    // Soft particles: fade out as the surface nears the opaque geometry behind it, instead of clipping
    // into it along a hard line.
    let softness = u_frag.u_fragParams.z;
    if (softness > 0.0 && u_frag.u_depthParams.w > 0.5) {
        let uv = in.position.xy * u_frag.u_fragMask.zw;
        let scene = linearSceneDepth(textureSampleLevel(u_sceneDepth_texture, u_sceneDepth_sampler, uv, 0));
        color.a = color.a * clamp((scene - in.viewDepth) / softness, 0.0, 1.0);
    }

    var rgb = color.rgb * u_frag.u_fragParams.w;
    if (lit) {
        var s: ParticleShade;
        s.mode = SHADE_STANDARD;
        s.base = rgb;
        s.V = normalize(u_frag.u_viewPos.xyz - in.worldPos);
        s.n = normalize(in.normal);
        s.wrap = 1.0;
        s.translucency = u_frag.u_sunColor.w;
        s.roughness = 1.0;
        s.metallic = 0.0;
        s.f0 = vec3<f32>(0.04);
        s.hemisphere = false;
        s.frameU = vec3<f32>(1.0, 0.0, 0.0);
        s.frameV = vec3<f32>(0.0, 1.0, 0.0);
        s.frameBack = vec3<f32>(0.0, 0.0, 1.0);
        s.pos = vec4<f32>(1.0);
        s.neg = vec4<f32>(1.0);
        var ao = 1.0;
        var reflection = vec3<f32>(0.0);
        // The billboard's own frame: its texture's right and up, and BACK, away from the camera (a quad seen
        // from behind shows its texture mirrored, and so does its frame).
        var fU = in.axisU.xyz;
        let fV = in.axisV.xyz;
        var back = normalize(-cross(fU, fV));
        if (in.axisU.w > 0.0 && dot(in.worldPos - u_frag.u_viewPos.xyz, back) < 0.0) { back = -back; fU = -fU; }
        let hasNormalMap = (flags & SURFACE_NORMAL_MAP) != 0u;
        let pbr = (flags & SURFACE_PBR) != 0u;
        if ((flags & SURFACE_RAIN) != 0u) {
            s.mode = SHADE_RAIN;
        } else if (sixWay) {
            s.mode = SHADE_SIX_WAY;
            s.frameU = fU;
            s.frameV = fV;
            s.frameBack = back;
            s.pos = normalTexel;
            s.neg = ormTexel;
        } else {
            s.mode = select(SHADE_STANDARD, SHADE_PBR, pbr);
            // A card is seen from both sides: light the side facing the viewer (a flat standard card keeps the
            // face it is drawn with, as it always has).
            if ((pbr || hasNormalMap) && dot(s.n, s.V) < 0.0) { s.n = -s.n; }
            if (pbr) {
                var roughness = surface.x;
                var metallic = surface.y;
                if ((flags & SURFACE_ORM_MAP) != 0u) {
                    ao = ormTexel.r;
                    roughness = roughness * ormTexel.g;
                    metallic = metallic * ormTexel.b;
                }
                s.roughness = clamp(roughness, 0.02, 1.0);
                s.metallic = clamp(metallic, 0.0, 1.0);
                s.f0 = mix(vec3<f32>(0.04), rgb, s.metallic);
            }
            if (hasNormalMap) {
                var t = normalTexel.xyz * 2.0 - 1.0;
                t = vec3<f32>(t.xy * surface.z, max(t.z, 1e-3));
                t = normalize(t);
                if (in.axisU.w > 0.0) {
                    // Its own frame: the map's right, its up, and out of the card toward the viewer.
                    s.n = normalize(fU * t.x + fV * t.y + (-back) * t.z);
                } else {
                    s.n = particleMappedNormal(s.n, t, dpx, dpy, duvx, duvy);
                }
                // Relief reads in Lambert; the more it lets light through, the softer it is shaded.
                s.wrap = clamp(s.translucency, 0.0, 1.0);
            }
            s.hemisphere = pbr || hasNormalMap;
            if (pbr) {
                // What it reflects: the cube, blurred by roughness and fading toward the ambient as it roughens
                // (a box-filtered mip chain is no GGX prefilter). With no cube, the ambient as a sky over a
                // darker ground, so a mirror still shows which way is up.
                let nv = max(dot(s.n, s.V), 1e-4);
                let R = reflect(-s.V, s.n);
                var env = u_frag.u_ambient.rgb * mix(0.35, 1.3, smoothstep(-0.25, 0.25, R.y));
                if (u_frag.u_viewPos.w > 0.5) {
                    let c = textureSampleLevel(u_particleEnv_texture, u_particleEnv_sampler, R, s.roughness * PARTICLE_REFLECTION_LOD).rgb;
                    let cube = select(pow(c, vec3<f32>(2.2)), c, u_frag.u_viewPos.w > 1.5);
                    env = mix(env, cube, pow(1.0 - s.roughness, 4.0));
                }
                let dfg = particleEnvBrdf(nv, s.roughness);
                reflection = env * (s.f0 * dfg.x + dfg.y) * ao;
            }
        }
        // The sun (through its shadow and the clouds'), the strongest local light the CPU picked, and in the
        // `lit` variant every light of the grid.
        let vis = particleSunVisibility(in.worldPos, in.viewDepth, in.position.xy, in.axisU.w);
        var lightOut = s.base * (1.0 - s.metallic) * particleAmbient(s) * ao;
        lightOut += particleLightResponse(s, u_frag.u_sunDir.xyz, u_frag.u_sunColor.rgb * vis, true);
        lightOut += particleLightResponse(s, u_frag.u_keyDir.xyz, u_frag.u_keyColor.rgb, false);
        lightOut += particleLocalLights(s, in.worldPos, in.viewDepth, in.position.xy, in.axisU.w);
        rgb = lightOut + reflection + emission;
    }

    // Stored pre-exposed like every source (graphics/preExposure.ts); 0 — a host that never set it —
    // reads as 1. Below the half-float ceiling.
    let preExposure = select(1.0, u_frag.u_keyColor.w, u_frag.u_keyColor.w > 0.0);
    rgb = min(rgb * preExposure, vec3<f32>(32768.0));

    // Premultiplied out. Alpha blends `one, one-minus-src-alpha`; additive drops the alpha term; cutout
    // is opaque. The scene buffer's own alpha is the bloom mask and the pipelines leave it alone. Occlusion
    // below 1 adds the particle's light (premultiplied by its full alpha) while hiding less of what is behind it.
    //
    // Seen through the fog in front of it (chunks/transparentFog.wgsl): the fog passes ran before the
    // particles. Additive light is only dimmed by it (the in-scatter is already in what it adds onto); a
    // blended particle adds the in-scatter as far as it hides what is behind it.
    let fog = transparentFogAt(in.worldPos);
    if (blend == 1) { return vec4<f32>(rgb * fog.t * color.a, 0.0); }
    if (blend == 2) { return vec4<f32>(transparentFogApply(rgb, fog), 1.0); }
    let coverage = color.a * u_frag.u_lightParams.x;
    return vec4<f32>(rgb * fog.t * color.a + fog.s * coverage, coverage);
}
