// What the Foliage & instancing feature adds to the engine API (scripts' `import { ... } from 'cleo'`, and the full
// barrel src/cleo.ts): the Instanced Model node, and the foliage layers, impostors, interaction and colliders that
// both it and a landscape's plants draw and collide through. The runtime barrel src/cleoCore.ts leaves these out: a
// published application loads the feature as a chunk.
export { InstancedModelNode, INSTANCE_STRIDE, MAX_MODEL_INSTANCES, ALWAYS_COLLIDE_INSTANCES } from "../../core/scene/nodes/instancedModelNode";
export type { InstancedModelPrototype, ModelInstance } from "../../core/scene/nodes/instancedModelNode";
export { FoliageLayer, crossQuadGeometry, MAX_INSTANCES, FOLIAGE_DRAW_TRIANGLE_BUDGET, foliageEffectiveCull, foliageLodBands, foliageDensityScale, FOLIAGE_DENSITY_STEPS } from "../../terrain/foliage";
export type { FoliageKind, FoliageParams } from "../../terrain/foliage";
export { FoliageInteraction, gatherFoliageInteractors, MAX_INTERACT_STAMPS, INTERACT_RANGE, type FoliageInteractor } from "../../graphics/foliageInteraction";
export { bakeOctahedralImpostor, rgbaSampler, impostorSphere } from "../../terrain/octahedralBake";
export type { OctahedralBakePart, OctahedralBakeOptions, OctahedralBakeResult } from "../../terrain/octahedralBake";
export { parseOctahedralInfo, OCTA_DEFAULT_FRAMES } from "../../terrain/octahedralImpostor";
export type { OctahedralImpostorInfo } from "../../terrain/octahedralImpostor";
export { FoliageColliderField, DEFAULT_FOLIAGE_COLLIDERS } from "../../terrain/foliageColliders";
export type { FoliageColliderSettings } from "../../terrain/foliageColliders";
