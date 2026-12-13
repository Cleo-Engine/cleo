// Forward Cel (toon) shading for INSTANCED draws: the meshes of a landscape's foliage rules whose material is Cel.
// A toon material cannot go through the deferred pass (its lighting is Cook-Torrance), so these plants draw in
// the forward pass, from the chunks the G-buffer foliage pass culled (render/foliage.ts forwardFoliagePass).
//
// Build-time variants (see programVariants.ts): one shadow filter each, and
//   foliage — a Cel FOLIAGE material (the Foliage extra, graphics/materialExtras.ts): wind, interaction,
//             per-plant variation and weather, as the PBR and Blinn-Phong families' foliage variants.
// @variant pcf CLEO_SHADOW_FILTER=0
// @variant poisson CLEO_SHADOW_FILTER=1
// @variant pcf.foliage CLEO_SHADOW_FILTER=0 CLEO_WIND=1 CLEO_FOLIAGE=1
// @variant poisson.foliage CLEO_SHADOW_FILTER=1 CLEO_WIND=1 CLEO_FOLIAGE=1

#define CLEO_INSTANCED_WEATHER 1
#include "./chunks/instancedVertex.wgsl"
#include "./chunks/tonemap.wgsl"
#include "./chunks/shadows.wgsl"
#include "./chunks/pbrLighting.wgsl"
#include "./chunks/clusteredLights.wgsl"
#include "./chunks/celForward.wgsl"
