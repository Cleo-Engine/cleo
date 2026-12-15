import type { BundleLibraries } from '../../utils/bundle'
import { committedVfs } from '../assets/VfsContext'

// The project's libraries as the prefab planner and the installed-prefab index read them: the Assets explorer's
// committed records, which every library is in (the engine context lists only some). Empty before it is ready.

export function projectPrefabLibraries(): Partial<BundleLibraries> {
  const d = committedVfs()?.depsRef.current
  if (!d) return {}
  return {
    materials: d.materials, terrainMaterials: d.terrainMaterials, templates: d.templates, models: d.models, scripts: d.scripts,
    animationFields: d.animationFields, animations: d.animations, rigs: d.rigs, tilesets: d.tilesets, aiBrains: d.aiBrains,
    particleSystems: d.particleSystems, spriteEffects: d.spriteEffects, motionDatabases: d.motionDatabases, sequences: d.sequences, surfaces: d.surfaces, faces: d.faces, musicAssets: d.musicAssets,
    dialogueAssets: d.dialogueAssets, landscapeGeometries: d.landscapeGeometries, spriteAnimAssets: d.spriteAnimAssets,
    animControllers: d.animControllers, boneMasks: d.boneMasks, poseAssets: d.poseAssets, audioSources: d.audioSources,
    soundSamples: d.soundSamples, images: d.images, textures: d.textures,
  }
}
