// Forward PBR material.
// Same shading as deferredLighting.wgsl, computed per object from interpolated varyings.

// Build-time variants (see programVariants.ts): one shadow filter each, chosen by the render setting,
// with the parallax march compiled in only for materials that use it (the `.pom` pair).
// @variant pcf CLEO_SHADOW_FILTER=0 CLEO_POM=0
// @variant poisson CLEO_SHADOW_FILTER=1 CLEO_POM=0
// @variant pcf.pom CLEO_SHADOW_FILTER=0 CLEO_POM=1
// @variant poisson.pom CLEO_SHADOW_FILTER=1 CLEO_POM=1
// The material EXTRAS compiled in (chunks/materialExtras.wgsl): only materials with one switched on draw with these.
// @variant pcf.extras CLEO_SHADOW_FILTER=0 CLEO_POM=0 CLEO_EXTRAS=1
// @variant poisson.extras CLEO_SHADOW_FILTER=1 CLEO_POM=0 CLEO_EXTRAS=1
// @variant pcf.pom.extras CLEO_SHADOW_FILTER=0 CLEO_POM=1 CLEO_EXTRAS=1
// @variant poisson.pom.extras CLEO_SHADOW_FILTER=1 CLEO_POM=1 CLEO_EXTRAS=1
// An Element Model batch (graphics/elementStates.ts): its glass (each element's own look, the ghosts collapsed),
// and its ghosts (the ghost material's look, everything else collapsed).
// @variant pcf.element CLEO_SHADOW_FILTER=0 CLEO_POM=0 CLEO_ELEMENT=1
// @variant poisson.element CLEO_SHADOW_FILTER=1 CLEO_POM=0 CLEO_ELEMENT=1
// @variant pcf.elementGhost CLEO_SHADOW_FILTER=0 CLEO_POM=0 CLEO_ELEMENT=2
// @variant poisson.elementGhost CLEO_SHADOW_FILTER=1 CLEO_POM=0 CLEO_ELEMENT=2

#include "./chunks/modelVertex.wgsl"
#include "./chunks/tonemap.wgsl"
#include "./chunks/shadows.wgsl"
#include "./chunks/pbrLighting.wgsl"
#include "./chunks/clusteredLights.wgsl"
#include "./chunks/pbrForward.wgsl"
