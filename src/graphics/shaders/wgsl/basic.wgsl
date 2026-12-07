// Unlit material program: basicVertex + basicForward.

// Build-time variants (see programVariants.ts): the transparency EXTRAS compiled in (graphics/materialExtras.ts,
// chunks/materialExtrasTransparency.wgsl); only a transparent material with one switched on draws with it.
// @variant extras CLEO_EXTRAS=1

#include "./chunks/basicVertex.wgsl"
#include "./chunks/tonemap.wgsl"
#include "./chunks/basicForward.wgsl"
