// Lit tilemap layer program (TilemapLayerConfig.lit): a tilemap.wgsl chunk band that takes the scene's lights in the
// flat 2D frame (render/frame2d.ts) instead of showing its tiles as they are.
//
//   colour   = tile * tint * (ambient + sun + every point and spot light reaching the pixel)
//
// The AMBIENT is the 2D scene's own (RenderSettings.ambient2D, display-referred: white is the tile as drawn), so a
// lit layer with no light near it is the art times the ambient. The lights are the same Light nodes as 3D, through
// the frame's clustered light grid (an orthographic frame's one cluster holds them all), at the flat frame's
// fixed light exposure (`u_lightScale`, FrameView.lightScale2D): a torch of real lumens lights a 2D room as it
// would at night.
//
// NORMALS. A tileset with a normal map (Tileset.normalTextureId, tangent space, OpenGL: green up the picture)
// bends each pixel's normal; the map is read at the tile's own UV, so it follows regions and animation frames. The
// tile's texture axes come per vertex (`a_frame`, the cell's turn: TileMesh `frameCode`), never from screen
// derivatives, which straddle two tiles at every seam. Without a map a tile faces the camera and takes its light
// half-Lambert, as a flat lit sprite does (spriteLit.wgsl mode 0), so lit tiles and lit sprites match.
//
// 2D SHADOWS. A light that Casts Shadows is blocked by the Light Occluder 2Ds (chunks/shadow2D.wgsl): where one
// stands between it and the pixel, its light (and the sun's) is taken away by as much as the tile takes shadows
// (`a_shadow`, TileMeta.shadowIntensity): at 1 a pixel no light reaches is the art times the 2D ambient.

#include "./chunks/tonemap.wgsl"
// pbrLighting first, for the SpotLight struct and the falloff the surfaces use.
#include "./chunks/pbrLighting.wgsl"
#include "./chunks/clusteredLights.wgsl"
#include "./chunks/shadow2D.wgsl"

const TILE_LIT_PI: f32 = 3.14159265359;

struct VertexOutput {
    @builtin(position) position: vec4<f32>,
    @location(0) uv: vec2<f32>,
    @location(1) tint: vec4<f32>,
    @location(2) worldPos: vec3<f32>,
    // The positive distance in front of the camera: the cluster's slice.
    @location(3) viewDepth: f32,
    // The tile's texture axes in the world plane, unit: +u (the normal map's x) in xy, +v (its y) in zw.
    @location(4) @interpolate(flat) frame: vec4<f32>,
    // How much the occluders' shadows darken it, 0..1.
    @location(5) @interpolate(flat) receive: f32,
};

struct TilemapTransform {
    u_model: mat4x4<f32>,
    u_view: mat4x4<f32>,
    u_projection: mat4x4<f32>,
};
@group(1) @binding(0) var<uniform> u_transform: TilemapTransform;

struct TilemapLitShade {
    /** The frame's pre-exposure: tiles and light records are stored multiplied by it. 0 reads as 1. */
    u_preExposure: f32,
    /** 1 when the tileset has a normal map bound beside its atlas. */
    u_hasNormal: i32,
    /** The flat frame's light exposure: what every light (local and sun) is multiplied by. */
    u_lightScale: f32,
    /** The 2D ambient, linear, display-referred (RenderSettings.ambient2D). */
    u_ambient2D: vec3<f32>,
    /** Unit direction TOWARD the key directional light; its colour times its intensity (internal units). */
    u_sunDir: vec3<f32>,
    u_sunColor: vec3<f32>,
};
@group(1) @binding(1) var<uniform> u_shade: TilemapLitShade;

@group(0) @binding(0) var u_tileset_texture: texture_2d<f32>;
@group(0) @binding(1) var u_tileset_sampler: sampler;
@group(0) @binding(2) var u_normal_texture: texture_2d<f32>;
@group(0) @binding(3) var u_normal_sampler: sampler;

/**
 * The texture axes of a cell turned by `code` (bit 0 the diagonal flip, bit 1 the mirror in X, bit 2 in Y; the
 * order TileMesh `orientUVFlags` applies them): +u, then +v, as world directions in the map's plane.
 */
fn tileFrame(code: u32) -> vec4<f32> {
    let sx = select(1.0, -1.0, (code & 2u) != 0u);
    let sy = select(1.0, -1.0, (code & 4u) != 0u);
    if ((code & 1u) != 0u) { return vec4<f32>(0.0, sx, sy, 0.0); }
    return vec4<f32>(sx, 0.0, 0.0, sy);
}

@vertex
fn vs_main(
    @location(0) position: vec2<f32>,
    @location(1) texCoord: vec2<f32>,
    @location(2) color: vec4<f32>,
    @location(3) frameCode: f32,
    @location(4) shadow: f32,
) -> VertexOutput {
    var out: VertexOutput;
    out.uv = texCoord;
    out.tint = color;
    let world = u_transform.u_model * vec4<f32>(position, 0.0, 1.0);
    let view = u_transform.u_view * world;
    out.worldPos = world.xyz;
    out.viewDepth = -view.z;
    out.frame = tileFrame(u32(frameCode + 0.5));
    out.receive = shadow;
    out.position = u_transform.u_projection * view;
    return out;
}

@fragment
fn fs_main(in: VertexOutput) -> @location(0) vec4<f32> {
    // Both samples first, in uniform control flow, before anything can discard.
    let texel = textureSample(u_tileset_texture, u_tileset_sampler, in.uv);
    let nmap = textureSample(u_normal_texture, u_normal_sampler, in.uv);
    // As tilemap.wgsl: a fully transparent texel never tints what is behind it.
    if (texel.a < 0.004) { discard; }

    let s = u_shade;
    let albedo = toLinear(texel.rgb) * toLinear(in.tint.rgb);
    let toward = vec3<f32>(0.0, 0.0, 1.0);
    let mapped = s.u_hasNormal != 0;
    var N = toward;
    if (mapped) {
        let nt = nmap.xyz * 2.0 - 1.0;
        N = normalize(vec3<f32>(in.frame.xy, 0.0) * nt.x + vec3<f32>(in.frame.zw, 0.0) * nt.y + toward * nt.z);
    }

    // The key directional light: Lambert on a mapped tile, half-Lambert on a flat one.
    let sunNL = dot(N, s.u_sunDir);
    var light = s.u_sunColor * select(sunNL * 0.5 + 0.5, max(sunNL, 0.0), mapped) * s.u_lightScale / TILE_LIT_PI;
    if (dot(s.u_sunColor, s.u_sunColor) > 0.0) { light *= mix(1.0, shadow2DSunVisible(in.worldPos.xy, s.u_sunDir), in.receive); }

    // Every point and spot light reaching the pixel, as the surfaces take them (falloff, cone, source radius).
    let cluster = cleoClusterOf(in.position.xy, in.viewDepth);
    let first = cleoClusterOffset(cluster);
    let count = cleoClusterCount(cluster);
    let k = s.u_lightScale / max(s.u_preExposure, 1e-8);
    for (var i = 0; i < count; i++) {
        let record = cleoClusterLight(first + i);
        let cl = cleoLight(record);
        if (cleoLightReaches(cl.light, in.worldPos)) {
            let toLight = cl.light.position - in.worldPos;
            let d2 = max(dot(toLight, toLight), cl.light.sourceRadius * cl.light.sourceRadius);
            let L = toLight * inverseSqrt(max(dot(toLight, toLight), 1e-8));
            let cone = spotAttenuation(dot(-L, cl.light.direction), cl.light.coneScale, cl.light.coneOffset);
            let seen = mix(1.0, shadow2DVisible(in.worldPos.xy, cl.light.position.xy, record), in.receive);
            let E = cl.light.color * (cl.light.intensity * distanceAttenuation(d2, cl.light.invRangeSquared) * cone * k * seen);
            let nl = dot(N, L);
            light += E * select(nl * 0.5 + 0.5, max(nl, 0.0), mapped) / TILE_LIT_PI;
        }
    }

    let preExposure = select(1.0, s.u_preExposure, s.u_preExposure > 0.0);
    let rgb = albedo * (s.u_ambient2D + light) * preExposure;
    return vec4<f32>(min(rgb, vec3<f32>(32768.0)), texel.a * in.tint.a);
}
