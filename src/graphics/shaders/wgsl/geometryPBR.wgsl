// Deferred geometry pass for PBR (metallic-roughness) materials, per-object model matrix.
// Writes surface parameters into the G-buffer; lighting happens later in deferredLighting.fs.

// Build-time variants (see programVariants.ts): the parallax march compiled in only for materials
// that use it.
// @variant flat CLEO_POM=0
// @variant pom CLEO_POM=1
// No `discard` at all, for an opaque material drawn with no dissolve: keeps early-Z (pbrGBuffer.wgsl).
// @variant opaque CLEO_POM=0 CLEO_OPAQUE=1
// The material EXTRAS compiled in (chunks/materialExtras.wgsl). Never opaque: Dissolve discards.
// @variant extras CLEO_POM=0 CLEO_EXTRAS=1
// @variant pom.extras CLEO_POM=1 CLEO_EXTRAS=1
// An Element Model batch (graphics/elementStates.ts): each vertex's element look read, hidden and ghost elements
// collapsed. No discard: an element's look never cuts it.
// @variant element CLEO_POM=0 CLEO_OPAQUE=1 CLEO_ELEMENT=1

// The baked occlusion maps (graphics/bake/, a GI Volume's): the lightmap uvs in, and the map's AO multiplied into
// the G-buffer's. This program only: the static models a bake is for. A runtime branch on the object's record,
// not a variant: a model with no map reads nothing.
#define CLEO_LIGHTMAP_UV 1

#include "./chunks/modelVertex.wgsl"
#include "./chunks/pbrGBuffer.wgsl"
