// Forward Cel (toon) material, skinned.
//
// Same tail as cel.wgsl; only the vertex chunk differs. The skinned chunk puts bone indices and weights
// at locations 5 and 6, which is the LIT family's layout — that is what lets a cel mesh fall through the
// `basicFamily` tests in the shadow and object-velocity passes onto their default programs.

// Build-time variants (see programVariants.ts): one shadow filter each, chosen by the render setting.
// @variant pcf CLEO_SHADOW_FILTER=0
// @variant poisson CLEO_SHADOW_FILTER=1
// The material EXTRAS compiled in (chunks/materialExtras.wgsl): only materials with one switched on draw with these.
// @variant pcf.extras CLEO_SHADOW_FILTER=0 CLEO_EXTRAS=1
// @variant poisson.extras CLEO_SHADOW_FILTER=1 CLEO_EXTRAS=1

#include "./chunks/skinnedVertex.wgsl"
#include "./chunks/tonemap.wgsl"
#include "./chunks/shadows.wgsl"
#include "./chunks/pbrLighting.wgsl"
#include "./chunks/clusteredLights.wgsl"
#include "./chunks/celForward.wgsl"
