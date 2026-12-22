import { Scene, CameraNode, type Material, isDerivedTextureId, isInlineTilesetId, isBuiltinTextureId, particleSystemReferences, allTerrainFoliageRules, isAssetRef, SpriteEffectNode, spriteEffectTextureIds, parseSpriteEffect, isVideoTextureId, videoIdOfTexture } from 'cleo'
import type { AssetFieldKind } from 'cleo'
import { getNodeMaterial, getMaterialIdsOf, MaterialAsset } from './materials'
import { getScreenMaterialIds } from './screenMaterials'
import { collectTextureIds } from './nodeSubtree'
import { ModelAsset, MODEL_ID_VAR, LEGACY_MODEL_ID_VAR } from './models'
import { Template, TEMPLATE_ID_VAR } from './templates'
import { SCRIPT_ID_VAR } from './scripts'
import {
  TerrainMaterialAsset, collectTerrainMaterialTextureIds,
  collectFoliageRuleTextureIds, collectFoliageLayerTextureIds,
} from './terrainMaterials'
import { tilesetTextureIds, type TilesetAsset } from './tilesets'
import { serializedTerrainLayers } from './terrainJson'
import { forEachFieldAssetRef } from './fieldAssets'

// Which texture / material asset ids are actually used anywhere — the main scene plus the asset libraries.
// Used by the Textures and Materials explorers to flag orphaned (unreferenced) assets with a warning badge,
// and (via collectPublishedTextureIds) to decide what a published build actually ships.

/** Texture ids referenced by any material: live main-scene node materials + material/mesh/template/
 *  terrain-material assets + live terrain layers & foliage. */
export function collectReferencedTextureIds(
  scene: Scene | null | undefined,
  materials: MaterialAsset[],
  models: ModelAsset[],
  templates: Template[],
  terrainMaterials: TerrainMaterialAsset[] = [],
  tilesets: TilesetAsset[] = [],
  /**
   * Ids referenced from somewhere that is not a node or an asset — the colour-grading LUT and the
   * lens-dirt mask, both of which live in `RenderSettings`. Nothing in the walks below can reach
   * either, and without them the LUT a scene is graded with, or the dirt overlay its bloom is
   * catching, shows as orphaned and is offered for deletion.
   */
  extraIds: (string | null | undefined)[] = [],
): Set<string> {
  const set = collectSceneTextureIds(scene, extraIds)
  for (const m of materials) collectTextureIds(m.material, set)
  for (const m of models) collectTextureIds(m.nodeJson, set)
  for (const t of templates) collectTextureIds(t.nodeJson, set)
  // A template's Instanced Models name their impostor atlas bare, where the generic walk above cannot see it.
  const walkInstanced = (n: any): void => {
    if (!n || typeof n !== 'object') return
    collectInstancedModelTextureIds(n, set)
    for (const child of n.children ?? []) walkInstanced(child)
  }
  for (const t of templates) walkInstanced(t.nodeJson)
  for (const t of terrainMaterials)
    for (const id of collectTerrainMaterialTextureIds(t.material)) set.add(id)
  // A tileset asset's atlas and its lighting maps (`textureIds` mirrors both, but may be stale on an old record).
  for (const t of tilesets) for (const id of tilesetTextureIds(t)) if (id) set.add(id)
  return set
}

/**
 * Texture ids the SCENE ITSELF names — node materials, live terrain layers and foliage, tilemap and sprite
 * atlases, UI images, plus `extraIds` for the render settings.
 *
 * The scene half of {@link collectReferencedTextureIds}, split out because the two answer different
 * questions. "Which textures does this project use anywhere" is right for an orphan badge and for deciding
 * what a bundle ships. "Which textures does THIS SCENE name" is what the reference graph needs — with the
 * whole-library answer a scene edged directly to almost every texture in the project, and the graph read
 * as a flat star instead of scene -> model -> material -> texture.
 */
export function collectSceneTextureIds(
  scene: Scene | null | undefined,
  extraIds: (string | null | undefined)[] = [],
): Set<string> {
  const set = new Set<string>()
  for (const id of extraIds) if (id) set.add(id)
  if (scene) {
    for (const node of scene.nodes) {
      const mat = getNodeMaterial(node)
      if (mat) collectTextureIds(mat.serialize(), set) // walks the serialized material's textures slot→id map
    }
    // Live terrains: composite splat/layer textures, per-layer source materials, and foliage.
    for (const ln of scene.landscapes) {
      const terrain: any = (ln as any).terrain
      if (!terrain) continue
      // A LIVE material.textures map also holds the engine's derived channel-packed slots, which have no
      // stored bytes; counting one as referenced publishes a texture that cannot be serialized.
      if (terrain.material?.textures)
        for (const id of terrain.material.textures.values()) if (!isDerivedTextureId(id as string)) set.add(id)
      for (const layer of terrain.layers ?? []) {
        const lm = layer?.material
        if (lm?.textures) for (const id of lm.textures.values()) if (!isDerivedTextureId(id as string)) set.add(id) // base + displacementMap
        // A landscape material's further slots are materials of their own.
        for (const slot of lm?.slots ?? [])
          for (const id of slot?.material?.textures?.values?.() ?? []) if (!isDerivedTextureId(id as string)) set.add(id)
        // Whole-landscape, Ground and per-slot foliage alike.
        collectFoliageRuleTextureIds(allTerrainFoliageRules(lm), set)
      }
      collectFoliageLayerTextureIds(terrain.foliage, set)
    }
    // An Element Model's materials by element type (their embedded copies).
    for (const node of scene.nodes)
      for (const m of elementTypeMaterials(node)) for (const id of m.textures.values()) if (!isDerivedTextureId(id)) set.add(id)
    // A Skybox's panorama.
    const sky = scene.skybox as { panoramaId?: string | null } | null
    if (sky?.panoramaId) set.add(sky.panoramaId)
    // A weather volume's snow material (its embedded copy): the landscape draws its maps.
    // And its falling rain or snow's sprite sheet (the engine's own sprites are not assets).
    for (const w of scene.weatherVolumes ?? []) {
      for (const id of w.snowMaterial?.textures?.values?.() ?? []) if (!isDerivedTextureId(id as string)) set.add(id)
      const sprite = w.precipitationSprite?.textureId
      if (sprite && !isBuiltinTextureId(sprite)) set.add(sprite)
    }
    // The Render Texture a camera draws into. A publish ships every one, so only this walk asks.
    for (const camera of scene.cameras ?? []) if (camera.output && !camera.isEditorOwned) set.add(camera.output)
    // A Line's, a Trail's and a Shape 2D's texture: a bare id.
    for (const ribbon of scene.ribbons ?? []) {
      const id = (ribbon as { textureId?: string | null }).textureId
      if (id) set.add(id)
    }
    // Live tilemaps: each layer's tileset draws from one atlas texture, and a lit layer bends its light with the
    // tileset's normal map, so its lighting maps ship too.
    for (const tn of scene.tilemaps)
      for (const ts of tn.tilemap.tilesets.values()) {
        if (ts.textureId) set.add(ts.textureId)
        for (const map of ts.lightingTextureIds) set.add(map)
      }
    // Live sprites: one embedded tileset each. They carry no material asset, so the getNodeMaterial pass
    // above sees nothing of theirs.
    for (const sn of scene.sprites) {
      const id = sn.tileset?.textureId
      if (id) set.add(id)
      // A lit sprite's lighting maps (six-way, normal, ORM) ride on its tileset too.
      for (const map of sn.tileset?.lightingTextureIds ?? []) set.add(map)
    }
    // A placed model's far impostor names its atlas and normals bare, on its LOD group.
    for (const group of scene.lodGroups ?? [])
      if (group.impostor) { set.add(group.impostor.textureId); set.add(group.impostor.normalId) }
    // An Instanced Model wears no material asset: what it draws is the model it embeds, flattened into the
    // shape of a foliage rule, whose sub-mesh materials and far impostor name their textures. Read off that
    // JSON rather than the node's foliage layer, which would be built just to be asked.
    for (const im of scene.instancedModels ?? [])
      if (im.prototype) collectFoliageRuleTextureIds([im.prototype], set)
    // UI images hold a bare texture id — no material, no tileset — so nothing above sees them either.
    for (const un of scene.uiNodes) {
      const id = (un as any).textureId
      if (typeof id === 'string' && id) set.add(id)
    }
    // Particle sprites: each emitter's renderer names its texture directly. Editor-owned nodes (the
    // particle tab's preview) are skipped — what Studio stages is not the scene using a texture.
    for (const pn of scene.particleSystems ?? []) {
      if (pn.isEditorOwned) continue
      for (const id of particleSystemReferences(pn.system).textures) set.add(id)
      // A sprite effect's stain draws from a decal the system does not name.
      if (pn instanceof SpriteEffectNode) for (const id of spriteEffectTextureIds(pn.effect)) set.add(id)
    }
    // A script field's texture (`icon: Texture`).
    collectFieldAssetIds(scene, 'texture', set)
  }
  return set
}

/**
 * Every texture id a SERIALIZED scene tree references — what a published build actually needs. Driven off
 * the scenes, not the asset libraries, so a publish ships what is used rather than everything imported.
 *
 * Deliberately BROAD: an extra texture wastes a few KB, a missing one ships a broken application. Two passes:
 *  1. a generic deep walk over every `textures` slot→id map, catching the indirect cases (a camera's
 *     inline `screenMaterials`, a CustomMaterial's sampler2D uniforms, terrain layer base surfaces);
 *  2. the terrain fields that are NOT inside a `textures` map: `displacementMap` and each foliage rule's
 *     billboard/impostor texture.
 * The terrain's composite splat texture is not here: its pixels ride in the terrain blob.
 */
export function collectPublishedTextureIds(node: any, set: Set<string>): void {
  if (!node || typeof node !== 'object') return

  collectTextureIds(node, set)
  // A script field's texture (`icon: Texture`), stored as `{ $asset: 'texture', id }` in its `scriptVars`.
  forEachFieldAssetRef(node, ref => { if (ref.$asset === 'texture') set.add(ref.id) })

  // A serialized tilemap's atlas ids sit on its embedded tilesets, NOT inside a `textures` map, so the
  // generic walk cannot see them. A sprite embeds a single tileset under `sprite.tileset` rather than a
  // `tilesets` array, so it needs its own line.
  const lightingKeys = ['sixWayPositiveTextureId', 'sixWayNegativeTextureId', 'normalTextureId', 'ormTextureId']
  const walkTilesets = (n: any): void => {
    // A tilemap's tilesets, with their lighting maps (a lit layer's normal map).
    for (const ts of n?.tilemap?.tilesets ?? []) {
      if (ts?.textureId) set.add(ts.textureId)
      for (const key of lightingKeys) if (typeof ts?.[key] === 'string' && ts[key]) set.add(ts[key])
    }
    const spriteTileset = n?.sprite?.tileset
    if (spriteTileset?.textureId) set.add(spriteTileset.textureId)
    // Its lighting maps (Sprite.lit): six-way lightmaps, or a normal and an ORM map.
    for (const key of lightingKeys)
      if (typeof spriteTileset?.[key] === 'string' && spriteTileset[key]) set.add(spriteTileset[key])
    // A uiImage's texture id sits on its `ui` payload, not in a `textures` map. Missing it packs no
    // texture and the published application's UI images come back blank with nothing logged.
    if (typeof n?.ui?.textureId === 'string' && n.ui.textureId) set.add(n.ui.textureId)
    // A Line's, a Trail's and a Shape 2D's, likewise.
    for (const own of [n?.line, n?.trail, n?.shape2D]) if (typeof own?.textureId === 'string' && own.textureId) set.add(own.textureId)
    // A particle node's sprite textures sit on each embedded emitter's renderer, not in a `textures` map.
    // Missing them ships an effect whose billboards sample nothing — silently, in the published application only.
    for (const e of n?.particleSystem?.system?.emitters ?? []) {
      for (const id of [e?.render?.textureId, e?.render?.normalTextureId, e?.render?.ormTextureId,
                        e?.render?.sixWayPositiveTextureId, e?.render?.sixWayNegativeTextureId])
        if (typeof id === 'string' && id && !isBuiltinTextureId(id)) set.add(id)
    }
    // A sprite effect's atlas, lighting maps and stain, on its embedded effect.
    if (n?.type === 'spriteEffect' && n.spriteEffect?.effect)
      for (const id of spriteEffectTextureIds(parseSpriteEffect(n.spriteEffect.effect))) set.add(id)
    // A placed model's far impostor (a LOD group's `impostor`): its atlas and normals, bare ids.
    if (n?.type === 'lodGroup' && n.impostor)
      for (const id of [n.impostor.textureId, n.impostor.normalId]) if (typeof id === 'string' && id) set.add(id)
    // An Instanced Model's far impostor: its atlas sits bare on its prototype's billboard, which the generic
    // walk cannot see (the normals ride in the billboard's `textures` map, which it can).
    collectInstancedModelTextureIds(n, set)
    // A weather volume's falling rain or snow draws its sprite sheet from a bare texture id too.
    const weatherSprite = n?.weather?.precipitationSprite?.textureId
    if (typeof weatherSprite === 'string' && weatherSprite && !isBuiltinTextureId(weatherSprite)) set.add(weatherSprite)
    // A Skybox showing a panorama names it by a bare id (its faces, when it has them, are base64 in the scene).
    const panorama = n?.type === 'skybox' ? n.skybox?.panoramaId : undefined
    if (typeof panorama === 'string' && panorama) set.add(panorama)
    for (const child of n?.children ?? []) walkTilesets(child)
  }
  walkTilesets(node)

  const walkTerrain = (n: any): void => {
    const terrain = n?.terrain
    if (terrain) {
      // Both layer formats: the legacy four slots and the stack's base + paint layers.
      for (const layer of serializedTerrainLayers(terrain)) {
        // Slot surfaces included — collectTerrainMaterialTextureIds walks `slots[]`.
        if (layer.material) for (const id of collectTerrainMaterialTextureIds(layer.material)) set.add(id)
        if (layer.textureId) set.add(layer.textureId) // legacy plain-albedo layers
        collectFoliageRuleTextureIds(allTerrainFoliageRules(layer.material), set)
      }
      // Serialized foliage layers carry the same field names as rules (textureId/models/lods/billboard).
      collectFoliageRuleTextureIds(terrain.foliage, set)
    }
    for (const child of n?.children ?? []) walkTerrain(child)
  }
  walkTerrain(node)
}

/**
 * The textures one SERIALIZED Instanced Model names through the model it embeds (core InstancedModelNode
 * `prototype`, the shape of a mesh foliage rule): its sub-mesh materials and its far impostor. Not recursive.
 */
function collectInstancedModelTextureIds(n: any, set: Set<string>): void {
  const proto = n?.instancedModel?.prototype
  if (proto && typeof proto === 'object') collectFoliageRuleTextureIds([proto], set)
}

/** Material asset ids referenced by any placed node (__materialId), a camera's screen-space pass
 *  list (__screenMaterialIds), or listed by a mesh asset. */
export function collectReferencedMaterialIds(scene: Scene | null | undefined, models: ModelAsset[]): Set<string> {
  const set = collectSceneMaterialIds(scene)
  // Every library model's materials, placed or not. Deliberately wide — an orphan badge and the save-time
  // asset hashes both want "used anywhere". NOT what a scene's own reference list should contain.
  for (const m of models) for (const id of (m.materialIds || [])) set.add(id)
  return set
}

/**
 * Material asset ids the SCENE ITSELF names, through its placed nodes.
 *
 * The scene half of {@link collectReferencedMaterialIds}. A scene's reference list must use THIS one: with
 * the library tail included, a project with 200 imported models had every one of their materials recorded
 * as referenced by every scene, whether or not anything was placed.
 */
export function collectSceneMaterialIds(scene: Scene | null | undefined): Set<string> {
  const set = new Set<string>()
  if (scene) {
    for (const node of scene.nodes) {
      // Every submesh's link: a merged model's second material is referenced by nothing else, and the
      // scalar link covers slot 0 only.
      for (const id of getMaterialIdsOf(node)) if (id) set.add(id)
      if (node instanceof CameraNode)   // a Camera 2D has passes too
        for (const sid of getScreenMaterialIds(node)) set.add(sid)
    }
    // A weather volume draws its snow with a copy of a Material asset.
    for (const w of scene.weatherVolumes ?? [])
      if (typeof w.snowMaterialId === 'string' && w.snowMaterialId) set.add(w.snowMaterialId)
    // An Element Model draws an element type with a copy of a Material asset.
    for (const node of scene.nodes) for (const id of elementTypeMaterialIds(node)) set.add(id)
    // A landscape material's slots take their surfaces from Material assets, and the landscape embeds
    // those landscape materials: a material used only as a rock slot is still used by this scene.
    for (const ln of scene.landscapes) {
      const terrain: any = (ln as any).terrain
      for (const layer of terrain?.layers ?? []) {
        // The ground (slot 0) can be taken from a Material asset too.
        const ground = layer?.material?.surfaceMaterialId
        if (typeof ground === 'string' && ground) set.add(ground)
        for (const slot of layer?.material?.slots ?? [])
          if (typeof slot?.surfaceMaterialId === 'string' && slot.surfaceMaterialId) set.add(slot.surfaceMaterialId)
      }
    }
    // A script field's material (`skin: Material`).
    collectFieldAssetIds(scene, 'material', set)
  }
  return set
}

/**
 * Model asset ids named by a terrain's FOLIAGE rules — the scatter prototypes a landscape plants.
 *
 * Nothing collected this before: `collectFoliageRuleTextureIds` harvests a rule's billboard and impostor
 * textures, but the `modelId` naming the mesh it scatters had no scene-side collector at all, so a model
 * used only as foliage looked unreferenced.
 */
export function collectSceneFoliageModelIds(scene: Scene | null | undefined): Set<string> {
  const set = new Set<string>()
  const addRules = (rules: any) => {
    if (!Array.isArray(rules)) return
    // Both spellings are live: `meshId` is the pre-rename form and still present in stored terrains.
    for (const r of rules) { const id = r?.modelId ?? r?.meshId; if (id) set.add(id) }
  }
  for (const ln of scene?.landscapes ?? []) {
    const terrain: any = (ln as any).terrain
    if (!terrain) continue
    for (const layer of terrain.layers ?? []) addRules(allTerrainFoliageRules(layer?.material))
    addRules(terrain.foliage)
  }
  return set
}

/** Template asset ids referenced by any placed instance (__templateId). */
export function collectReferencedTemplateIds(scene: Scene | null | undefined): Set<string> {
  const set = new Set<string>()
  if (scene) {
    for (const node of scene.nodes) {
      const id = node.getVariable(TEMPLATE_ID_VAR)
      if (id) set.add(id)
    }
  }
  return set
}

/**
 * Template asset ids the scene's Start Points make their players from. NOT placed templates: kept out of
 * {@link collectReferencedTemplateIds}, which decides what the shader warm-up skips as already drawn.
 */
export function collectStartPointTemplateIds(scene: Scene | null | undefined): Set<string> {
  const set = new Set<string>()
  if (scene) {
    for (const node of scene.nodes) {
      const id = node.nodeType === 'startPoint' ? (node as unknown as { templateId?: string | null }).templateId : null
      if (id) set.add(id)
    }
  }
  return set
}

/** Model asset ids referenced by any placed instance (__modelId) or drawn by an Instanced Model. */
export function collectReferencedModelIds(scene: Scene | null | undefined): Set<string> {
  const set = new Set<string>()
  if (scene) {
    for (const node of scene.nodes) {
      // The legacy spelling must be read too: "unreferenced" is what the explorer uses to flag an asset
      // as safe to delete.
      const id = node.getVariable(MODEL_ID_VAR) ?? node.getVariable(LEGACY_MODEL_ID_VAR)
      if (id) set.add(id)
    }
    // An Instanced Model keeps its link to the Model asset it draws on itself (`modelId`), not in the
    // `__modelId` variable a placed copy of the model carries, so the walk above never sees it. A model only
    // ever drawn through one is still used: deleting it would cut the node off from edits to it.
    for (const im of scene.instancedModels ?? []) if (im.modelId) set.add(im.modelId)
  }
  return set
}

/** Script asset ids referenced by any node (__scriptId). */
export function collectReferencedScriptIds(scene: Scene | null | undefined): Set<string> {
  const set = new Set<string>()
  if (scene) {
    for (const node of scene.nodes) {
      const id = node.getVariable(SCRIPT_ID_VAR)
      if (id) set.add(id)
    }
  }
  return set
}

/**
 * AI BRAIN asset ids a scene references.
 *
 * Like the animation field below, the link is engine data rather than a node variable — `brainId` on
 * the ControllerNode. The controller also holds a full embedded copy of the brain, which is what
 * actually runs; this set is only about which library entries the scene still points at.
 */
export function collectReferencedAiBrainIds(scene: Scene | null | undefined): Set<string> {
  const set = new Set<string>()
  for (const controller of scene?.controllers ?? []) {
    if (controller.brainId) set.add(controller.brainId)
  }
  return set
}

/** SPRITE ANIMATION asset ids a scene's Animated Sprites link (each embeds a copy of the set; this is about the links). */
export function collectReferencedSpriteAnimIds(scene: Scene | null | undefined): Set<string> {
  const set = new Set<string>()
  for (const node of scene?.sprites ?? []) {
    const id = (node as { animationSetId?: string | null }).animationSetId
    if (typeof id === 'string' && id) set.add(id)
  }
  return set
}

/** LANDSCAPE GEOMETRY asset ids a scene's landscapes follow (each keeps its own heights; this is about the links). */
export function collectReferencedLandscapeGeometryIds(scene: Scene | null | undefined): Set<string> {
  const set = new Set<string>()
  for (const node of scene?.landscapes ?? []) {
    const id = (node as any).terrain?.geometryLink?.geometryId
    if (typeof id === 'string' && id) set.add(id)
  }
  return set
}

/**
 * POINT CLOUD asset ids a scene's Point Cloud nodes show. A node names its asset by id and copies nothing of it (the
 * payload is read from the scan store as the camera needs it), so the link is the whole relationship.
 */
export function collectReferencedPointCloudIds(scene: Scene | null | undefined): Set<string> {
  const set = new Set<string>()
  for (const node of scene?.pointClouds ?? []) if (node.pointCloudId && !node.isEditorOwned) set.add(node.pointCloudId)
  return set
}

/** GAUSSIAN SPLATS asset ids a scene's Gaussian Splats nodes show (linked by id, like a point cloud). */
export function collectReferencedSplatIds(scene: Scene | null | undefined): Set<string> {
  const set = new Set<string>()
  for (const node of scene?.splatNodes ?? []) if (node.splatsId && !node.isEditorOwned) set.add(node.splatsId)
  return set
}

/** VOLUME SCAN asset ids a scene's Volume Scan nodes show (linked by id, like a point cloud), their sequences' too. */
export function collectReferencedVolumeScanIds(scene: Scene | null | undefined): Set<string> {
  const set = new Set<string>()
  for (const node of scene?.volumeScanNodes ?? []) {
    if (node.isEditorOwned) continue
    if (node.volumeId) set.add(node.volumeId)
    for (const id of node.volumeSequence) if (id) set.add(id)
  }
  return set
}

/**
 * VIDEO asset ids a scene plays or shows: its Video and UI Video nodes' videos, and every video a material slot (or any
 * other texture slot the scene reads) names as its texture, `video:<id>`. Linked by id: nothing of the video is copied.
 */
export function collectReferencedVideoIds(scene: Scene | null | undefined): Set<string> {
  const set = new Set<string>()
  if (!scene) return set
  for (const node of scene.nodes) {
    if (node.isEditorOwned || node.nodeType !== 'video') continue
    const id = (node as unknown as { videoId?: string | null }).videoId
    if (id) set.add(id)
  }
  for (const node of scene.uiNodes) {
    if (node.nodeType !== 'uiVideo') continue
    const id = (node as unknown as { videoId?: string | null }).videoId
    if (id) set.add(id)
  }
  for (const textureId of collectSceneTextureIds(scene)) {
    const id = videoIdOfTexture(textureId)
    if (id) set.add(id)
  }
  return set
}

/** DIALOGUE asset ids a scene's Dialogue nodes link (each embeds a copy; this is about the links). */
export function collectReferencedDialogueIds(scene: Scene | null | undefined): Set<string> {
  const set = new Set<string>()
  for (const node of scene?.dialogues ?? []) if (node.dialogueId) set.add(node.dialogueId)
  return set
}

/** MUSIC asset ids a scene's Music nodes link (each embeds a copy of the music; this is about the links). */
export function collectReferencedMusicIds(scene: Scene | null | undefined): Set<string> {
  const set = new Set<string>()
  for (const node of scene?.musics ?? []) if (node.musicId) set.add(node.musicId)
  return set
}

/**
 * SOUND SURFACE asset ids a scene names: what its colliders, water and Footsteps nodes are made of, and its
 * landscapes' surfaces. Named by id, never copied: the application resolves them through the surface library.
 */
export function collectReferencedSurfaceIds(scene: Scene | null | undefined): Set<string> {
  const set = new Set<string>()
  if (!scene) return set
  for (const node of scene.nodes) {
    const n = node as unknown as { surface?: unknown; soundSurface?: unknown; fallbackSurface?: unknown }
    for (const v of [n.surface, n.soundSurface, n.fallbackSurface]) if (typeof v === 'string' && v) set.add(v)
  }
  for (const ln of scene.landscapes) {
    const terrain = (ln as any).terrain
    for (const id of terrain?.soundSurfaceIds?.() ?? []) set.add(id)
  }
  return set
}

/**
 * FACE asset ids a scene names: the face each placed model's morphs follow (`faceAsset` on its root) and the one each
 * Face node uses. Named by id, never copied: the application resolves them through the face library.
 */
export function collectReferencedFaceIds(scene: Scene | null | undefined): Set<string> {
  const set = new Set<string>()
  if (!scene) return set
  for (const node of scene.nodes) {
    const n = node as unknown as { nodeType?: string; faceAsset?: unknown; asset?: unknown }
    if (typeof n.faceAsset === 'string' && n.faceAsset) set.add(n.faceAsset)
    if (n.nodeType === 'face' && typeof n.asset === 'string' && n.asset) set.add(n.asset)
  }
  return set
}

/**
 * PARTICLE SYSTEM asset ids a scene references.
 *
 * The brain arrangement exactly: the link is `particleSystemId` on the ParticleSystemNode, beside a full
 * embedded copy of the effect, which is what actually plays. This set is only about which library
 * entries the scene still points at. Editor-owned nodes are skipped — the particle tab's preview node is
 * never linked, but nothing Studio put in a scene may count as the scene using an asset.
 */
export function collectReferencedSpriteEffectIds(scene: Scene | null | undefined): Set<string> {
  const set = new Set<string>()
  for (const node of scene?.particleSystems ?? [])
    if (node instanceof SpriteEffectNode && node.spriteEffectId && !node.isEditorOwned) set.add(node.spriteEffectId)
  return set
}

/** PARTICLE SYSTEM asset ids a scene references (see the note above {@link collectReferencedSpriteEffectIds}'s twin). */
export function collectReferencedParticleSystemIds(scene: Scene | null | undefined): Set<string> {
  const set = new Set<string>()
  for (const node of scene?.particleSystems ?? []) {
    if (node.particleSystemId && !node.isEditorOwned) set.add(node.particleSystemId)
  }
  return set
}

/**
 * SEQUENCE asset ids a scene references: `sequenceId` on its Sequence nodes, beside the embedded copy that
 * actually plays. The Sequencer's own preview node is editor-owned and never linked; skipped all the same.
 */
export function collectReferencedSequenceIds(scene: Scene | null | undefined): Set<string> {
  const set = new Set<string>()
  for (const node of scene?.sequences ?? []) {
    if (node.sequenceId && !node.isEditorOwned) set.add(node.sequenceId)
  }
  return set
}

/**
 * Animation Field asset ids referenced by any node's animation state machine.
 * The link is NOT a node variable: it is `state.fieldId` inside the machine, which lives on the animator.
 */
export function collectReferencedAnimationFieldIds(scene: Scene | null | undefined): Set<string> {
  const set = new Set<string>()
  if (scene) {
    for (const node of scene.nodes) {
      const animator = (node as any).animator
      for (const state of animator?.getStateMachine?.()?.states ?? []) {
        if (state?.fieldId) set.add(state.fieldId)
      }
    }
  }
  return set
}

/** Every node's live animation state machine in a scene, for the machine-link collectors below. */
function sceneMachines(scene: Scene | null | undefined): any[] {
  const out: any[] = []
  for (const node of scene?.nodes ?? []) {
    const sm = (node as any).animator?.getStateMachine?.()
    if (sm) out.push(sm)
  }
  return out
}

/**
 * Animation CONTROLLER asset ids a scene references: `controllerId` on a node's machine, which is the
 * resolved embedded copy that actually plays (see animationControllers.ts).
 */
export function collectReferencedAnimControllerIds(scene: Scene | null | undefined): Set<string> {
  const set = new Set<string>()
  for (const sm of sceneMachines(scene)) if (sm.controllerId) set.add(sm.controllerId)
  return set
}

/** BONE MASK asset ids a scene references: `maskId` on any machine layer or slot. */
export function collectReferencedBoneMaskIds(scene: Scene | null | undefined): Set<string> {
  const set = new Set<string>()
  for (const sm of sceneMachines(scene)) {
    for (const layer of sm.layers ?? []) if (layer?.maskId) set.add(layer.maskId)
    for (const slot of sm.slots ?? []) if (slot?.maskId) set.add(slot.maskId)
  }
  return set
}

/**
 * POSE asset ids a scene references: `poseRef.assetId` on any state, base machine and layers alike, and on
 * every pose sample of the blend spaces they play.
 */
export function collectReferencedPoseAssetIds(scene: Scene | null | undefined): Set<string> {
  const set = new Set<string>()
  for (const sm of sceneMachines(scene)) {
    for (const layer of [sm, ...(sm.layers ?? [])]) {
      for (const state of layer?.states ?? []) {
        if (state?.poseRef?.assetId) set.add(state.poseRef.assetId)
        for (const s of state?.field?.samples ?? []) if (s?.poseRef?.assetId) set.add(s.poseRef.assetId)
      }
    }
  }
  return set
}

/**
 * Shared animation asset ids referenced by any MODEL asset in the library.
 * The link is `animationIds` on the model's SKELETON, never on a node or a scene, so this takes the
 * library rather than a Scene.
 */
export function collectReferencedAnimationIds(
  models: { rigId?: string }[],
  rigs: { id: string; animationIds?: string[] }[] = [],
): Set<string> {
  const set = new Set<string>()
  const byRig = new Map(rigs.map(r => [r.id, r.animationIds ?? []]))
  for (const m of models) {
    // TWO hops: a scene places a MODEL, the model names a RIG, and the rig owns the clips.
    if (m.rigId) for (const id of byRig.get(m.rigId) ?? []) set.add(id)
  }
  return set
}

/** Tileset asset ids referenced by any live tilemap layer, sprite or weather volume's sprite sheet. */
export function collectReferencedTilesetIds(scene: Scene | null | undefined): Set<string> {
  const set = new Set<string>()
  if (scene) {
    for (const tn of scene.tilemaps) {
      for (const layer of tn.tilemap.layers) {
        if (layer.cfg.tilesetId) set.add(layer.cfg.tilesetId)
      }
    }
    // Inline tilesets have no library asset behind them and must not be reported as references to one.
    for (const sn of scene.sprites) {
      const id = sn.tileset?.id
      if (id && !isInlineTilesetId(id)) set.add(id)
    }
    // A weather volume's rain or snow sprite sheet, when it was cut from a tileset.
    for (const w of scene.weatherVolumes ?? []) {
      const id = w.precipitationSprite?.tilesetId
      if (id) set.add(id)
    }
    // A script field's tileset (`tiles: Tileset`).
    collectFieldAssetIds(scene, 'tileset', set)
  }
  return set
}

/**
 * Sample ids referenced by a SERIALIZED node tree, walked recursively into `set`.
 *
 * The publish twin of `collectReferencedSoundIds`, which walks LIVE nodes: by the time a build is packed
 * the scenes are JSON, and a template's nodes were never live at all. A SoundNode's payload carries the
 * reference as `sound.sampleId`, and nothing else in a scene names a sample.
 */
export function collectPublishedSoundIds(node: any, set: Set<string>): void {
  if (!node || typeof node !== 'object') return
  // A script field's sound (`hit: Sound`) as well as a Sound node's sample, the whole tree's at once.
  forEachFieldAssetRef(node, ref => { if (ref.$asset === 'sound') set.add(ref.id) })
  const walk = (n: any) => {
    const id = n?.sound?.sampleId
    if (typeof id === 'string' && id) set.add(id)
    // A Music node's embedded music: its stems and stingers.
    const music = n?.music?.music
    for (const part of [...(music?.stems ?? []), ...(music?.stingers ?? [])]) if (typeof part?.sampleId === 'string' && part.sampleId) set.add(part.sampleId)
    // A Dialogue node's embedded lines: their voices.
    for (const line of n?.dialogue?.dialogue?.lines ?? []) if (typeof line?.sampleId === 'string' && line.sampleId) set.add(line.sampleId)
    for (const child of (n?.children ?? [])) walk(child)
  }
  walk(node)
}

/**
 * GI Volume bake ids named by a SERIALIZED node tree (`giVolume.bakeId`), walked recursively into `set`:
 * the bakes a published application carries.
 */
export function collectGiBakeIds(node: any, set: Set<string>): void {
  if (!node || typeof node !== 'object') return
  // Water nodes' flow bakes live in the same registry and travel the same way, and so does a GI Volume's
  // baked occlusion maps (a `.cgao` of their own).
  const id = node.giVolume?.bakeId ?? node.waterVolume?.bakeId
  if (typeof id === 'string' && id) set.add(id)
  const occlusion = node.giVolume?.occlusion?.bakeId
  if (typeof occlusion === 'string' && occlusion) set.add(occlusion)
  for (const child of (node.children ?? [])) collectGiBakeIds(child, set)
}

/**
 * Sound-sample asset ids played by any live Sound node.
 *
 * A sample has exactly one kind of referrer, unlike a texture — nothing embeds one, and no asset holds a
 * copy — so this is a single walk rather than the layered scan `collectReferencedTextureIds` needs.
 */
export function collectReferencedSoundIds(scene: Scene | null | undefined): Set<string> {
  const set = new Set<string>()
  if (scene) {
    for (const sn of scene.sounds) {
      if (sn.sampleId) set.add(sn.sampleId)
    }
    // A script field's sound (`hit: Sound`).
    collectFieldAssetIds(scene, 'sound', set)
  }
  return set
}

/**
 * Audio-source asset ids reachable from a set of sound samples.
 *
 * The indirection matters for publish and for the orphan badge: a Sound node references a SAMPLE, and the
 * sample is what names the file. Asking "is this .wav used?" without following that hop would report
 * every audio source in the project as an orphan.
 */
export function collectReferencedAudioIds(
  samples: { id: string; source: { kind: string; audioId?: string } }[],
  sampleIds?: Set<string>,
): Set<string> {
  const set = new Set<string>()
  for (const sample of samples) {
    if (sampleIds && !sampleIds.has(sample.id)) continue
    if (sample.source?.kind === 'audio' && sample.source.audioId) set.add(sample.source.audioId)
  }
  return set
}

/** Terrain-material asset ids referenced by any live terrain paint layer. */
export function collectReferencedTerrainMaterialIds(scene: Scene | null | undefined): Set<string> {
  const set = new Set<string>()
  if (scene) {
    for (const ln of scene.landscapes) {
      const terrain: any = (ln as any).terrain
      for (const layer of terrain?.layers ?? []) {
        if (layer?.materialId) set.add(layer.materialId)
      }
    }
  }
  return set
}

/**
 * The ids of `kind` the script fields of a LIVE scene's nodes hold (`skin: Material` stores `{ $asset, id }` as
 * the node's own property, a list of them too). Added to each kind's scene collector, so a material that only
 * a script field names is used, not orphaned, and the scene's reference list says so.
 */
export function collectFieldAssetIds(scene: Scene | null | undefined, kind: AssetFieldKind, set: Set<string> = new Set()): Set<string> {
  if (!scene) return set
  const add = (v: unknown) => { if (isAssetRef(v) && v.$asset === kind) set.add(v.id) }
  for (const node of scene.nodes) {
    const n = node as any
    for (const key of Object.keys(n)) {
      const v = n[key]
      if (!v || typeof v !== 'object') continue
      if (Array.isArray(v)) { if (v.length && isAssetRef(v[0])) v.forEach(add) }
      else add(v)
    }
  }
  return set
}

// ---------------------------------------------------------------------------------------------------
// A scene's own reference list.
// ---------------------------------------------------------------------------------------------------

/**
 * Bump when {@link buildSceneRefs} changes what it records. A stored `refs` from an older version is still
 * READ — it is all a closed scene has — but the reference viewer marks it partial rather than implying the
 * scene genuinely uses none of whatever the old build did not collect.
 */
// 2: particle system links (`particleSystemIds`).
// 3: a weather volume's rain or snow sprite sheet (its texture, and the tileset it was cut from).
// 4: sequence links (`sequenceIds`).
// 5: the assets script fields hold (`skin: Material`, `icon: Texture`, `hit: Sound`, `tiles: Tileset`).
// 6: the templates Start Points make (`playerSpawnTemplateIds`).
// 7: sound surface links (`surfaceIds`).
// 8: music links (`musicIds`).
// 9: dialogue links (`dialogueIds`).
// 10: sprite animation links (`spriteAnimIds`).
// 11: landscape links to Landscape Geometry (`landscapeGeometryIds`).
// 12: face links (`faceIds`): placed models' faces and Face nodes' assets.
// 13: sprite effect links (`spriteEffectIds`).
// 14: scan links (`pointCloudIds`, `splatIds`): what Point Cloud and Gaussian Splats nodes show.
// 15: volume scan links (`volumeScanIds`).
// 16: video links (`videoIds`): Video and UI Video nodes, and `video:<id>` texture slots, which `textureIds` leaves out.
export const SCENE_REFS_VERSION = 16

/**
 * Everything a scene DIRECTLY references: what its placed nodes, terrain layers, tilemaps, sounds and
 * render settings literally name.
 *
 * Direct, not transitive, and that is the whole point. The textures a scene shows are reached through the
 * materials its nodes wear, and those materials name them — so recording them here as well made every
 * scene edge to almost every asset in the project, and the reference graph read as a flat star.
 * Transitive reachability is the graph's job; this is the scene's own list.
 *
 * ONE function for both callers: the save path writes it to `SceneMeta.refs`, and the graph re-derives it
 * live for the open scene. Two implementations would let one scene disagree with itself depending on
 * whether it happened to be open.
 */
export function buildSceneRefs(
  scene: Scene | null | undefined,
  settings?: { colorGradingLut?: string | null; lensDirtTexture?: string | null } | null,
  soundSamples: { id: string; source: { kind: string; audioId?: string } }[] = [],
  models: { id: string; rigId?: string }[] = [],
  rigs: { id: string; animationIds?: string[] }[] = [],
): SceneRefsShape {
  const modelIds = collectReferencedModelIds(scene)
  const soundSampleIds = collectReferencedSoundIds(scene)
  return {
    version: SCENE_REFS_VERSION,
    materialIds: [...collectSceneMaterialIds(scene)],
    modelIds: [...modelIds],
    templateIds: [...collectReferencedTemplateIds(scene)],
    playerSpawnTemplateIds: [...collectStartPointTemplateIds(scene)],
    terrainMaterialIds: [...collectReferencedTerrainMaterialIds(scene)],
    tilesetIds: [...collectReferencedTilesetIds(scene)],
    aiBrainIds: [...collectReferencedAiBrainIds(scene)],
    particleSystemIds: [...collectReferencedParticleSystemIds(scene)],
    spriteEffectIds: [...collectReferencedSpriteEffectIds(scene)],
    sequenceIds: [...collectReferencedSequenceIds(scene)],
    surfaceIds: [...collectReferencedSurfaceIds(scene)],
    faceIds: [...collectReferencedFaceIds(scene)],
    musicIds: [...collectReferencedMusicIds(scene)],
    dialogueIds: [...collectReferencedDialogueIds(scene)],
    spriteAnimIds: [...collectReferencedSpriteAnimIds(scene)],
    landscapeGeometryIds: [...collectReferencedLandscapeGeometryIds(scene)],
    pointCloudIds: [...collectReferencedPointCloudIds(scene)],
    splatIds: [...collectReferencedSplatIds(scene)],
    volumeScanIds: [...collectReferencedVolumeScanIds(scene)],
    videoIds: [...collectReferencedVideoIds(scene)],
    scriptIds: [...collectReferencedScriptIds(scene)],
    animationFieldIds: [...collectReferencedAnimationFieldIds(scene)],
    animControllerIds: [...collectReferencedAnimControllerIds(scene)],
    boneMaskIds: [...collectReferencedBoneMaskIds(scene)],
    poseAssetIds: [...collectReferencedPoseAssetIds(scene)],
    // The LUT and the lens-dirt mask live in RenderSettings, where no node walk can reach them. They were
    // never recorded at save time before, so a scene's grading LUT looked orphaned once the scene closed.
    // A slot showing a video names `video:<id>`, a texture with no bytes of its own: the video is in `videoIds`.
    textureIds: [...collectSceneTextureIds(scene, [settings?.colorGradingLut, settings?.lensDirtTexture])].filter(id => !isVideoTextureId(id)),
    // Kept separate from `modelIds` so the viewer can say WHY a model is referenced — placed as a node, or
    // scattered as foliage. They are genuinely different relationships.
    foliageModelIds: [...collectSceneFoliageModelIds(scene)],
    soundSampleIds: [...soundSampleIds],
    // Two hops, and unavoidable: a Sound node names a SAMPLE, and only the sample names the file.
    audioSourceIds: [...collectReferencedAudioIds(soundSamples, soundSampleIds)],
    // Two hops, for the same reason: a scene places a MODEL, whose skeleton lists its clips. Kept
    // because a scene's animations are otherwise invisible until you walk out through every model.
    animationIds: [...collectReferencedAnimationIds(models.filter(m => modelIds.has(m.id)), rigs)],
  }
}

/** The shape {@link buildSceneRefs} produces. `SceneRefs` in sceneStorage.ts satisfies it. */
export type SceneRefsShape = {
  version: number
  materialIds: string[]
  modelIds: string[]
  templateIds: string[]
  playerSpawnTemplateIds: string[]
  terrainMaterialIds: string[]
  tilesetIds: string[]
  aiBrainIds: string[]
  particleSystemIds: string[]
  /** Absent in refs from before sprite effects (version < 13). */
  spriteEffectIds?: string[]
  sequenceIds: string[]
  surfaceIds: string[]
  faceIds: string[]
  musicIds: string[]
  dialogueIds: string[]
  spriteAnimIds: string[]
  landscapeGeometryIds: string[]
  /** Absent in refs from before scans (version < 14). */
  pointCloudIds?: string[]
  splatIds?: string[]
  /** Absent in refs from before volume scans (version < 15). */
  volumeScanIds?: string[]
  /** Absent in refs from before videos (version < 16). */
  videoIds?: string[]
  textureIds: string[]
  scriptIds: string[]
  animationFieldIds: string[]
  animControllerIds: string[]
  boneMaskIds: string[]
  poseAssetIds: string[]
  animationIds: string[]
  soundSampleIds: string[]
  audioSourceIds: string[]
  foliageModelIds: string[]
}

/** What an Element Model node draws its element types with (its own copies), or nothing for any other node. */
function elementTypeMaterials(node: unknown): Material[] {
  const model = node as { nodeType?: string; typeMaterialTypes?: string[]; typeMaterial?: (t: string) => Material | null }
  if (model?.nodeType !== 'elementModel' || !Array.isArray(model.typeMaterialTypes) || !model.typeMaterial) return []
  return model.typeMaterialTypes.map(t => model.typeMaterial!(t)).filter((m): m is Material => !!m)
}

/** The Material assets an Element Model node's element types are drawn with copies of. */
function elementTypeMaterialIds(node: unknown): string[] {
  const model = node as { nodeType?: string; typeMaterialTypes?: string[]; typeMaterialAssetId?: (t: string) => string | null }
  if (model?.nodeType !== 'elementModel' || !Array.isArray(model.typeMaterialTypes) || !model.typeMaterialAssetId) return []
  return model.typeMaterialTypes.map(t => model.typeMaterialAssetId!(t)).filter((id): id is string => !!id)
}
