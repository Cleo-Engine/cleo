// Unlit material program: basicSkinnedVertex + basicForward.

// Build-time variants (see programVariants.ts): the transparency EXTRAS compiled in, as basic.wgsl.
// @variant extras CLEO_EXTRAS=1

#include "./chunks/basicSkinnedVertex.wgsl"
#include "./chunks/tonemap.wgsl"
#include "./chunks/basicForward.wgsl"
