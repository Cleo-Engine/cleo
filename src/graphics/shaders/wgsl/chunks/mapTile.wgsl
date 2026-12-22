// A map tile (render/mapTiles.ts): its surface, its pictures and the shading of its relief. Shared by the G-buffer
// program (mapTile.wgsl) and the one that writes a colour (mapTileForward.wgsl); each adds its own fragment stage. One
// uniform block per stage: a block read by both is a GLSL ES link error.
//
// A tile has two pictures, the map's and the one laid over it. Each is its own tile's or, until that has come, a part of
// one above it: `u_basePart` and `u_overPart` say which part. Rows run from the north, so a picture's v is the tile's.
// Their colours come multiplied by their alpha (src/mapTiles/decode.ts), so an edge between seen and see-through mixes
// true.

struct MapTileVertexUniforms {
    u_viewProj: mat4x4<f32>,     // the raster projection and the view, backend clip convention
    u_model: mat4x4<f32>,        // the tile's centre in the map, then the node -> world
    u_centre: vec4<f32>,         // the tile's centre in the map: x east, z south of the place
};
@group(1) @binding(0) var<uniform> u_mapVert: MapTileVertexUniforms;

struct MapTileFragmentUniforms {
    u_basePart: vec4<f32>,       // the part of the base picture: u, v, side; 1 when there is one
    u_overPart: vec4<f32>,       // the same for the picture over it
    u_look: vec4<f32>,           // the picture over it's opacity, brightness, relief shading, how much light it sends (or 1)
    u_edge: vec4<f32>,           // the map's radius, the alpha written, 0, 0
};
@group(1) @binding(1) var<uniform> u_mapFrag: MapTileFragmentUniforms;

@group(0) @binding(0) var u_base_texture: texture_2d<f32>;
@group(0) @binding(1) var u_base_sampler: sampler;
@group(0) @binding(2) var u_over_texture: texture_2d<f32>;
@group(0) @binding(3) var u_over_sampler: sampler;

struct MapTileVaryings {
    // Invariant: a map in Exact colours is drawn again against the depth its first draw left (mapTileCover.wgsl).
    @builtin(position) @invariant position: vec4<f32>,
    @location(0) place: vec2<f32>,       // 0..1 across the tile, from its north-west corner
    @location(1) flat: vec2<f32>,        // metres east and south of the map's place
    @location(2) normal: vec3<f32>,      // world
    @location(3) mapNormal: vec3<f32>,   // the same in the map's own frame: its relief is lit from the map's north-west
};

@vertex
fn vs_main(@location(0) offset: vec3<f32>, @location(1) place: vec2<f32>, @location(2) normal: vec4<f32>) -> MapTileVaryings {
    var out: MapTileVaryings;
    out.position = u_mapVert.u_viewProj * (u_mapVert.u_model * vec4<f32>(offset, 1.0));
    out.place = place;
    out.flat = u_mapVert.u_centre.xz + offset.xz;
    out.normal = (u_mapVert.u_model * vec4<f32>(normal.xyz, 0.0)).xyz;
    out.mapNormal = normal.xyz;
    return out;
}

/** The ground where no picture shows it: a light clay. Linear. */
const MAP_GROUND: vec3<f32> = vec3<f32>(0.42, 0.40, 0.37);
/** The light a printed map's relief is shaded by: from the north-west, 45 degrees up. */
const MAP_RELIEF_LIGHT: vec3<f32> = vec3<f32>(-0.5, 0.70710678, -0.5);

fn mapPicture(texel: vec4<f32>) -> vec4<f32> {
    // Out of its alpha, decoded (the engine's sRGB, chunks/tonemap.wgsl), and the alpha kept beside it.
    return vec4<f32>(toLinear(clamp(texel.rgb / max(texel.a, 0.004), vec3<f32>(0.0), vec3<f32>(1.0))), texel.a);
}

/** Whether the point is past the map's edge. Asked after every texture was read: a discard must not come first. */
fn mapOutside(in: MapTileVaryings) -> bool {
    return dot(in.flat, in.flat) > u_mapFrag.u_edge.x * u_mapFrag.u_edge.x;
}

/** The ground's colour, linear: the pictures over the clay. */
fn mapColour(in: MapTileVaryings) -> vec3<f32> {
    let base = mapPicture(textureSample(u_base_texture, u_base_sampler, u_mapFrag.u_basePart.xy + in.place * u_mapFrag.u_basePart.z));
    let over = mapPicture(textureSample(u_over_texture, u_over_sampler, u_mapFrag.u_overPart.xy + in.place * u_mapFrag.u_overPart.z));
    var colour = mix(MAP_GROUND, base.rgb, base.a * u_mapFrag.u_basePart.w);
    colour = mix(colour, over.rgb, over.a * u_mapFrag.u_overPart.w * u_mapFrag.u_look.x);
    return colour * u_mapFrag.u_look.y;
}

/** What the sky gives a slope the relief's light does not reach, as a share of all its light. */
const MAP_RELIEF_SKY: f32 = 0.3;

/** How a printed map shades the slope: 1 on flat ground. */
fn mapRelief(in: MapTileVaryings) -> f32 {
    let facing = max(dot(normalize(in.mapNormal), MAP_RELIEF_LIGHT), 0.0);
    let shade = mix(MAP_RELIEF_SKY, 1.0, facing) / mix(MAP_RELIEF_SKY, 1.0, MAP_RELIEF_LIGHT.y);
    return mix(1.0, shade, u_mapFrag.u_look.z);
}
