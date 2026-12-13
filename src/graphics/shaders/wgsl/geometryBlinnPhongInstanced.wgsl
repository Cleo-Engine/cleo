// Deferred geometry pass for Blinn-Phong materials, instanced: placed models drawn as groups, and the
// meshes of a landscape's foliage rules.
//
// Build-time variants (see programVariants.ts):
//   foliage — a Blinn-Phong FOLIAGE material (the Foliage extra, graphics/materialExtras.ts): wind, interaction,
//             per-plant variation and weather, as the PBR family's foliage variant. Nothing else draws with it.
// The base program reads the weather's shelter map too (CLEO_INSTANCED_WEATHER), so every variant shares
// one bind group, as geometryPBRInstanced.wgsl's do.
// @variant foliage CLEO_WIND=1 CLEO_FOLIAGE=1

#define CLEO_INSTANCED_WEATHER 1
#include "./chunks/instancedVertex.wgsl"
#include "./chunks/blinnPhongGBuffer.wgsl"
