// A map's ground as a colour (render/mapTiles.ts): into the Exact layer, its pictures as they are; or, in the forward
// pipeline, straight into the scene colour, unlit and pre-exposed as every forward source is.

#include "./chunks/tonemap.wgsl"
#include "./chunks/mapTile.wgsl"

@fragment
fn fs_main(in: MapTileVaryings) -> @location(0) vec4<f32> {
    let colour = mapColour(in) * mapRelief(in);
    if (mapOutside(in)) { discard; }
    // The Exact layer's alpha says there is a map there; in the scene colour alpha is the bloom mask, 0 for unlit.
    return vec4<f32>(min(colour * u_mapFrag.u_look.w, vec3<f32>(32768.0)), u_mapFrag.u_edge.y);
}
