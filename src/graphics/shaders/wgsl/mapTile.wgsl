// A map's ground in the G-buffer (render/mapTiles.ts): rough, unpolished ground in its pictures' colours, which the
// lighting pass lights and shadows like any other surface. A map in Exact colours is drawn here too: it hides and is
// hidden, lights what stands on it and sets the exposure as ground would, and its exact picture is laid over it after
// the tone mapping (mapTileComposite.wgsl).

#include "./chunks/tonemap.wgsl"
#include "./chunks/octNormal.wgsl"
#include "./chunks/mapTile.wgsl"

struct GBuffer {
    @location(0) gAlbedoMetallic: vec4<f32>,
    @location(1) gNormalRoughness: vec4<f32>,
    @location(2) gEmissiveAO: vec4<f32>,
    @location(3) gExtras: vec4<f32>,
};

@fragment
fn fs_main(in: MapTileVaryings) -> GBuffer {
    let colour = mapColour(in);
    if (mapOutside(in)) { discard; }
    let normal = octEncode(normalize(in.normal));
    var out: GBuffer;
    out.gExtras = vec4<f32>(0.0);
    out.gAlbedoMetallic = vec4<f32>(min(colour, vec3<f32>(1.0)), 0.0);
    out.gNormalRoughness = vec4<f32>(normal.x, normal.y, 0.2, 1.0);
    out.gEmissiveAO = vec4<f32>(0.0, 0.0, 0.0, 1.0);
    return out;
}
