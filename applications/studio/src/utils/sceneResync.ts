import { Scene, Node, CameraNode, AnimatedSpriteNode, isInlineTilesetId, rewriteLiveNodeRefs } from 'cleo'
import { refreshInstancedPrototypes } from '../features/instancedModels/instancedModelOps'
import { parseMusic } from 'cleo'
import { linkMusicToNode } from './musicAssets'
import { linkDialogueToNode } from './dialogueAssets'
import { rebaseLinkedLandscapes } from './landscapeGeometry'
import { parseDialogue } from 'cleo'
import { getMaterialIdsOf, applyMaterialAsset, unlinkMaterialAt, MaterialAsset } from './materials'
import { getScreenMaterialIds, setScreenMaterialIds, applyScreenMaterials } from './screenMaterials'
import { MODEL_ID_VAR, instantiateModelAsset, assetIkRig, assetSockets, assetRagdollProfile, assetReactionSets, applyModelTransformDelta, readModelBaseTrs, modelAssetHasLodBehavior, modelInstanceShape, lodLevelMaterialLinks } from './models'
import { detachForeignChildren, reattachForeignChildren, type ShapeNode } from './foreignChildren'
import { TEMPLATE_ID_VAR, instantiateTemplate, isWithinTemplateInstance, templateInstanceRootOf } from './templates'
import { applyOverrides, pathOf, OVERRIDES_VAR } from './templateOverrides'
import { captureCopyMaterials, replayCopyMaterials } from './copyMaterials'
import { applyTerrainMaterialToLayer } from './terrainMaterials'

import { refreshSpriteTileset, refreshTilemapTileset, toRuntimeTileset } from './tilesets'
import { embeddedSpriteAnimSet, linkSpriteAnimToNode } from './spriteAnimAssets'
import { getScriptIdOf, seedScriptFields, unlinkScript } from './scripts'
import { hashAsset, assetHashKey, AssetLibs, hashesComparable } from './assetHash'
import { captureAnimationState, restoreAnimationState, applyIkRig, applySockets, applyRagdollProfile, applyReactionSets, captureFaceHeld, restoreFaceHeld } from './placedAnimation'
import { disposeModelSubtree, ModelNode } from 'cleo'
import { reembedMachine } from './animationControllers'
import { reembedParticleSystems } from './particleSystems'
import { reembedSpriteEffects, spriteEffectIdsInScene, detachSpriteEffect } from './spriteEffects'
import { reembedSequences, sequenceNodesOf } from './sequenceAssets'

// Pull-based cross-scene propagation: re-resolves every asset link a stored scene carries (__materialId /
// __modelId / __templateId, terrain layer.materialId, foliage rule.modelId) against the CURRENT libraries,
// so a scene the user never had open still reflects the latest assets. The same pass runs at publish time
// on each non-open scene.
//
// Gated by the per-asset content hashes captured at the last save: an unchanged hash is left alone so
// models and templates, which are re-instantiated rather than patched, do not churn node ids on every
// open. A missing saved-hash map means "resync everything".
//
// Pass ORDER matters: template/mesh instances are rebuilt wholesale from their stored subtree, so they
// must run first — anything rebuilt after the material/script passes would never be visited by them.

export type ResyncMaps = {
  scripts: Map<string, string>
}

function collectSubtreeIds(node: Node, out: string[] = []): string[] {
  out.push(node.id)
  node.children.forEach((c: Node) => collectSubtreeIds(c, out))
  return out
}

/** Every node of a subtree by its name path from the root (`''` is the root; namesakes get `#k`). */
function idsByPath(node: Node, path = '', out = new Map<string, string>()): Map<string, string> {
  out.set(path, node.id)
  const seen = new Map<string, number>()
  for (const c of node.children as Node[]) {
    const k = seen.get(c.name) ?? 0
    seen.set(c.name, k + 1)
    idsByPath(c, `${path}/${c.name}${k ? '#' + k : ''}`, out)
  }
  return out
}

/**
 * Point every node reference in `scene` that names an id in `map` at its replacement (every field the engine's
 * nodeRefs.ts lists: rig pins, controllers, UI anchors, focus, hitches, river surfaces, sockets, sequence bindings,
 * animator variable bindings).
 *
 * A rebuild from an asset mints fresh ids for the whole subtree. References from INSIDE a rebuilt template
 * are remapped by the instantiation itself, but a reference from outside the rebuilt subtree — the Player's
 * camera rig following the model nested inside it, which the mesh pass rebuilds on its own — kept the old
 * id and dangled: the rig logged "follows a node that no longer exists" and stopped following.
 */
export function retargetNodeRefs(scene: Scene, map: ReadonlyMap<string, string>): void {
  if (map.size === 0) return
  for (const node of scene.nodes) rewriteLiveNodeRefs(node, id => map.get(id) ?? id)
}

/**
 * Re-instantiate a placed instance subtree in place, preserving its transform (mesh/template shared).
 * Returns the rebuilt node, so callers keep working on the live one rather than the detached original.
 *
 * THE one rebuild: the template-save propagation in EngineContext goes through it as well, so what a
 * placement keeps (transform, spawn flag, variables, animation state, template overrides) cannot differ
 * between "the template was edited while the scene was open" and "the scene was opened later".
 *
 * `make` builds the new copy under `parent` with `rootId` as its root's id: the copy keeps its id, and the nodes
 * below it get back the ids their places give them (copyIds.ts), so undo steps, the selection and references from
 * elsewhere still find them.
 */
export function reinstantiate(
  scene: Scene,
  inst: Node,
  maps: ResyncMaps,
  make: (parent: Node, rootId: string) => string,
  /** Runs once the rebuilt node has its transform, spawn flag and variables back. `prev` is the detached
   *  original, still readable — where a per-instance baseline like MODEL_BASE_TRS_VAR lives. */
  onRebuilt?: (rebuilt: Node, prev: Node) => void,
  /**
   * For a MODEL rebuild: the tree the asset instantiates as (`modelInstanceShape`). Nodes the user added
   * inside the old copy that the asset does not produce are carried over to the rebuilt one instead of
   * being discarded with it — see foreignChildren.ts. A template rebuild passes nothing: its instances are
   * read-only, and everything in them comes from the template.
   */
  assetShape?: ShapeNode,
  /**
   * The copy is rebuilt from its LINK (copyCapture.ts): `make` lays what it changed over the template, so the old
   * override record (templateOverrides.ts, which only copies saved before links carry) is neither kept nor replayed:
   * it could only put back values the copy has since changed.
   */
  fromLink = false,
): Node | null {
  const parent = inst.parent
  if (!parent) return null
  const pos = Array.from(inst.position) as [number, number, number]
  const rot = Array.from(inst.rotation) as [number, number, number]
  const scl = Array.from(inst.scale) as [number, number, number]
  // Per-instance node state the rebuild would otherwise drop: the subtree comes back from the ASSET, which
  // knows nothing about how this placement was configured.
  const spawnOnStart = inst.spawnOnStart
  // Saved (the Save card): a placement's choice, which the asset's copy knows nothing about.
  const saved = inst.saved
  const animation = captureAnimationState(inst)
  // The face slots the placement holds: the asset's face knows nothing of them.
  const faceHeld = captureFaceHeld(inst)
  // `instantiateModelAsset` overwrites the clone's `variables` wholesale, taking the placement's
  // `__scriptId`, `__templateId` and every authored variable with it.
  const variables = new Map(inst.variables)
  // The placement's own name and place among its siblings. A model copy comes back named after the root of
  // the asset's tree ('Pistol', where the copy was placed and found by scripts as 'Pistol Viewmodel'), and
  // last among its siblings. A template's name is the template's unless the placement overrides it, which
  // `applyOverrides` restores, so only a MODEL rebuild keeps the old name here.
  const name = inst.name
  const index = parent.children.indexOf(inst)
  // Where every node of the old copy sat, so references to it from elsewhere can follow the rebuild.
  const oldIds = idsByPath(inst)
  // A placement's own collider is not rebuilt: a model asset carries no physics, so a placed copy that
  // collides (the Valley's houses: walls and roof boxes) stands in a Collider, which is outside `inst`.
  // A Trigger the user put inside the copy is a foreign child, and is carried over below.
  // Out of the old tree BEFORE its map entries are dropped and its GPU buffers freed: these survive.
  const foreign = assetShape ? detachForeignChildren(inst, assetShape) : []
  // Drop the old subtree's out-of-band data so map entries do not leak.
  for (const id of collectSubtreeIds(inst)) maps.scripts.delete(id)
  // removeChild detaches synchronously; Node.remove() only marks and its deferred sweep mis-splices.
  parent.removeChild(inst)
  // …and free the GPU buffers behind it. removeChild only detaches, so a resync that rebuilt every
  // placed copy used to orphan a full mesh set per instance — per LEVEL, for a LOD-bearing asset.
  disposeModelSubtree(inst)
  const newId = make(parent, inst.id)
  const newNode = scene.getNodeById(newId)
  if (newNode) {
    if (assetShape) newNode.name = name
    if (index >= 0) parent.moveChildTo(newNode, index)
    newNode.setPosition(pos).setRotation(rot).setScale(scl)
    newNode.spawnOnStart = spawnOnStart
    newNode.saved = saved
    // Only what the rebuild did NOT already set: the freshly stamped `__modelId`/`__templateId` must win.
    for (const [name, v] of variables) {
      if (newNode.variables.has(name) || (fromLink && name === OVERRIDES_VAR)) continue
      newNode.setVariable(name, v.value, v.type, v.access)
    }
    restoreAnimationState(newNode, animation)
    restoreFaceHeld(newNode, faceHeld)
    reattachForeignChildren(newNode, foreign)
    // Same path, new id: anything outside that pointed into the old copy points into the new one.
    const moved = new Map<string, string>()
    for (const [path, id] of idsByPath(newNode)) {
      const old = oldIds.get(path)
      if (old && old !== id) moved.set(old, id)
    }
    retargetNodeRefs(scene, moved)
    // The placement's own name and script values, recorded as overrides (templateOverrides.ts). The
    // variable restore above has just put the record back; this puts the values back.
    if (!fromLink) applyOverrides(newNode)
    onRebuilt?.(newNode, inst)
  }
  return newNode ?? null
}

/**
 * A model rebuilt from its asset inside a template copy, given back the materials it wore (`ids`, one per submesh, as
 * `getMaterialIdsOf` read them before the rebuild): the template's (a variant's own colour), not the asset's. A slot
 * whose material is gone keeps the asset's.
 */
export function keepOwnMaterials(rebuilt: Node, ids: readonly (string | undefined)[], materials: ReadonlyMap<string, MaterialAsset> | readonly MaterialAsset[]): void {
  const byId = materials instanceof Map ? materials : new Map((materials as readonly MaterialAsset[]).map(m => [m.id, m]))
  const now = getMaterialIdsOf(rebuilt)
  ids.forEach((id, slot) => {
    const asset = id ? byId.get(id) : undefined
    if (asset && now[slot] !== id) applyMaterialAsset(rebuilt, asset, slot)
  })
}

/**
 * Bring what a rig authors and a skin carries (the IK rig, the sockets, the ragdoll profile, the reaction sets) up
 * to the model asset on every placed model under `root`, by its `__modelId`: what resyncScene does for a scene's
 * copies, for a template's own (a template bakes its own copy of the skin, and a rig edit made after it was made
 * reaches it nowhere else). Returns how many models it touched.
 */
export function applyModelRigData(root: Node, models: readonly { id: string }[]): number {
  const byId = new Map(models.map(m => [m.id, m]))
  let count = 0
  const walk = (node: Node) => {
    const id = node.getVariable(MODEL_ID_VAR)
    const asset = id ? byId.get(id) as any : undefined
    if (asset && (node as any).model?.skin) {
      applyIkRig(node as any, assetIkRig(asset))
      applySockets(node as any, assetSockets(asset))
      applyRagdollProfile(node as any, assetRagdollProfile(asset))
      applyReactionSets(node as any, assetReactionSets(asset))
      count++
    }
    for (const child of node.children) walk(child)
  }
  walk(root)
  return count
}

/**
 * Re-resolve every asset link in `scene` against the current libraries. Returns true if anything
 * changed (the caller emits TEXTURES_CHANGED / SCENE_CHANGED once). `savedHashes` gates re-application;
 * pass undefined to resync unconditionally (legacy scenes with no captured hashes).
 */
export function resyncScene(
  scene: Scene,
  maps: ResyncMaps,
  libs: AssetLibs,
  savedHashes: Record<string, string> | undefined,
  savedHashVersion?: number,
  /**
   * The copies the scene stored as links and that were just rebuilt from the current templates
   * (storedScenes.ts): never rebuilt here, which would rebuild them from the template ALONE and drop what each
   * changes.
   */
  current?: ReadonlySet<string>,
): boolean {
  let changed = false

  // Hashes from a DIFFERENT version of hashAsset must not be compared: every one would read as "changed"
  // and rebuild the whole scene, losing per-placement configuration. "I cannot tell" is not "everything
  // changed" — leave the scene alone and let the next save re-record hashes in the current format.
  const comparable = hashesComparable(savedHashes, savedHashVersion)

  const changedSince = (kind: 'material' | 'model' | 'template' | 'terrainMaterial' | 'script' | 'tileset', id: string, current: string): boolean =>
    comparable ? (!savedHashes || savedHashes[assetHashKey(kind, id)] !== current) : false

  /**
   * `hashAsset` memoised for the length of one resync.
   *
   * It was called INSIDE the per-node loops, so a model placed fifty times was hashed fifty times — and
   * hashing a model means walking its whole serialized geometry, tens of milliseconds and megabytes of
   * garbage a go. The asset cannot change while this function runs, so once per asset is exactly right.
   * This is what made resync feel slow in proportion to how much of a model was placed.
   */
  const hashCache = new Map<any, string>()
  const hashOf = (asset: any): string => {
    let h = hashCache.get(asset)
    if (h === undefined) { h = hashAsset(asset); hashCache.set(asset, h) }
    return h
  }

  const materialById = new Map(libs.materials.map(m => [m.id, m]))
  const modelById = new Map(libs.models.map(m => [m.id, m]))
  const templateById = new Map(libs.templates.map(t => [t.id, t]))
  const terrainMatById = new Map(libs.terrainMaterials.map(t => [t.id, t]))
  const scriptById = new Map(libs.scripts.map(s => [s.id, s]))
  const tilesetById = new Map((libs.tilesets ?? []).map(t => [t.id, t]))

  // Template/mesh instances are rebuilt from their stored subtree, so they must run BEFORE the material and
  // script passes: a subtree re-instantiated afterwards would never be visited by them.

  // --- Template instances ---
  for (const node of Array.from(scene.nodes)) {
    const tplId = node.getVariable(TEMPLATE_ID_VAR)
    if (!tplId || current?.has(node.id)) continue
    // A copy stored as its link whose template could not be read stands in for it, empty: it keeps its link to
    // be saved back, and is neither unlinked nor rebuilt (its link holds what it changes; the template, nothing).
    if (node.storedInstance) continue
    const asset = templateById.get(tplId)
    if (!asset) { node.removeVariable(TEMPLATE_ID_VAR); changed = true; continue }
    if (changedSince('template', tplId, hashOf(asset))) {
      reinstantiate(scene, node, maps, (parent, rootId) => instantiateTemplate(asset, parent, maps, libs.materials, { rootId }))
      changed = true
    }
  }

  // --- Mesh instances ---
  for (const node of Array.from(scene.nodes)) {
    const modelId = node.getVariable(MODEL_ID_VAR)
    if (!modelId) continue
    const asset = modelById.get(modelId)
    if (!asset) continue // a placed mesh with no source asset stays as-is (matches delete consequence)

    // A node can carry BOTH links (a template made from a placed model keeps the model's), but a template
    // instance belongs to the pass above: rebuilding it from the model asset would replace the template's
    // subtree with a bare model and drop `__templateId` along with it.
    let live = node
    // A model INSIDE a copy (a character's body, its weapons) is still rebuilt from a changed asset, but it wears
    // what its template gave it: a variant's own material on its body, which the asset's would replace.
    const ownMaterials = isWithinTemplateInstance(node) ? getMaterialIdsOf(node) : null
    // A copy outside templates keeps the slots linked for it alone (copyMaterials.ts: a "New instance" made for
    // just this copy); the rebuild takes every other link from the asset.
    const copyOwn = ownMaterials ? null : captureCopyMaterials(node)
    // A generated LOD level derives its material from the library when it is BUILT, so an edit to one of
    // those materials made while this scene was closed needs the copy rebuilt, just like a model edit.
    const levelMaterialChanged = [...lodLevelMaterialLinks(asset).keys()].some(id => {
      const material = materialById.get(id)
      return !!material && changedSince('material', id, hashOf(material))
    })
    if (!node.getVariable(TEMPLATE_ID_VAR) && (changedSince('model', modelId, hashOf(asset)) || levelMaterialChanged)) {
      // A model inside a template copy is named below that copy, at its place in it; one outside owns its ids.
      const owner = templateInstanceRootOf(node.parent)
      const basePath = owner ? pathOf(owner, node) ?? undefined : undefined
      live = reinstantiate(scene, node, maps,
        (parent, rootId) => instantiateModelAsset(asset, parent, libs.materials, libs.models, libs.animations,
          { rootId, owner: owner && basePath ? owner.id : undefined, basePath }),
        // The rebuild restores this copy's own transform, so a change the MODEL made to its root transform
        // has to go back on top. A LOD-wrapped asset carries that on the wrapper's child and needs no delta.
        (rebuilt, prev) => {
          if (!modelAssetHasLodBehavior(asset)) applyModelTransformDelta(rebuilt, readModelBaseTrs(prev), asset.nodeJson)
        },
        modelInstanceShape(asset, libs.models)) ?? node
      if (ownMaterials) keepOwnMaterials(live, ownMaterials, materialById)
      if (copyOwn?.length) replayCopyMaterials(live, copyOwn, id => materialById.get(id))
      changed = true
    }
    // The ASSET owns the IK rig, so re-apply it whatever the hash says — a template bakes its own copy of
    // the skin and `commitIkRig` cannot reach inside a template blob. `undefined` must be ASSIGNED, not
    // skipped, or a rig the asset no longer has can never be cleared.
    // Applied to `live`, not `node`: after a rebuild `node` is a detached subtree that nothing renders.
    applyIkRig(live, assetIkRig(asset))
    applySockets(live, assetSockets(asset))
    applyRagdollProfile(live, assetRagdollProfile(asset))
    applyReactionSets(live, assetReactionSets(asset))
  }

  // --- Instanced Models ---
  // Each carries its model flattened (its prototype) and a hash of what that was flattened from: a model, a LOD level's
  // model or a material changed while the scene was closed shows as a different hash, and the prototype is re-made.
  // The instances stay where they are.
  if (refreshInstancedPrototypes(scene.root, { models: libs.models, materials: libs.materials }, undefined, hashOf) > 0) changed = true

  // --- Animation controllers, bone masks and poses ---
  // Nodes hold RESOLVED copies of their machines, so an edit to a controller (or a mask or pose one
  // links) made while this scene was closed reaches it here. Only when the libraries came along: a
  // missing mask list would read as every mask deleted, which switches layers off.
  if (libs.animControllers && libs.boneMasks && libs.poseAssets) {
    const machineLibs = {
      controllers: libs.animControllers, boneMasks: libs.boneMasks, poses: libs.poseAssets,
      animationFields: libs.animationFields ?? [],
      ...(libs.motionDatabases ? { motionDatabases: libs.motionDatabases } : {}),
    }
    for (const node of Array.from(scene.nodes)) {
      if (!(node instanceof ModelNode) || !node.animator) continue
      const next = reembedMachine(node.animator.getStateMachine(), machineLibs)
      if (next) { node.animator.setStateMachine(next); changed = true }
    }
  }

  // --- Class scripts on placed nodes ---
  // Re-cache the source into the per-node scripts map and reconcile native fields to the current schema.
  // A deleted script unlinks the node. Patched in place, so node ids never churn.
  for (const node of Array.from(scene.nodes)) {
    const scriptId = getScriptIdOf(node)
    if (!scriptId) continue
    const asset = scriptById.get(scriptId)
    if (!asset) { unlinkScript(node, undefined, maps.scripts); changed = true; continue }
    if (changedSince('script', scriptId, hashOf(asset))) {
      maps.scripts.set(node.id, asset.source)
      seedScriptFields(node, asset, false)
      changed = true
    } else {
      // The per-node source cache is empty on a fresh open even when nothing changed; populate it so the
      // scene serializes and plays with the correct source.
      if (!maps.scripts.has(node.id)) maps.scripts.set(node.id, asset.source)
      // A saved node only carries the fields it was given (`scriptVars`); any other field has no native
      // value until seeded, and the inspector showed it as 0 / empty instead of the script's default. Fill
      // just the missing ones: nothing a node holds is touched, so this is not a change to record.
      seedScriptFields(node, asset, false)
    }
  }

  // --- Materials on placed nodes + camera screen-material passes ---
  for (const node of Array.from(scene.nodes)) {
    // One pass per SUBMESH: a merged model links one asset per index range, and the scalar `__materialId`
    // mirrors slot 0 only.
    const matIds = getMaterialIdsOf(node)
    for (let slot = 0; slot < matIds.length; slot++) {
      const matId = matIds[slot]
      if (!matId) continue
      const asset = materialById.get(matId)
      if (!asset) { unlinkMaterialAt(node, slot); changed = true }
      else if (changedSince('material', matId, hashOf(asset))) { applyMaterialAsset(node, asset, slot); changed = true }
    }
    if (node.nodeType === 'camera') {
      const cam = node as CameraNode
      const ids = getScreenMaterialIds(cam)
      if (ids.length) {
        const kept = ids.filter(id => materialById.has(id))
        const assets = kept.map(id => materialById.get(id)).filter((a): a is MaterialAsset => !!a)
        if (kept.length !== ids.length) { setScreenMaterialIds(cam, kept); changed = true }
        // Re-apply if any referenced material changed, or the list shrank.
        if (kept.length !== ids.length || kept.some(id => changedSince('material', id, hashOf(materialById.get(id)!)))) {
          applyScreenMaterials(cam, assets)
          changed = true
        }
      }
    }
  }

  // --- Terrain paint layers (+ their foliage, via applyTerrainMaterialToLayer) ---
  for (const ln of Array.from(scene.landscapes) as any[]) {
    const terrain = ln.terrain
    if (!terrain) continue
    const layers = terrain.layers ?? []
    for (let i = 0; i < layers.length; i++) {
      const layerMatId = layers[i]?.materialId
      if (!layerMatId) continue
      const asset = terrainMatById.get(layerMatId)
      if (!asset) { terrain.clearLayer(i); changed = true; continue }
      if (changedSince('terrainMaterial', layerMatId, hashOf(asset))) {
        // skipAutoGenerate: keep scattered foliage instances, only swap prototypes/rules.
        applyTerrainMaterialToLayer(terrain, i, asset, { skipAutoGenerate: true })
        changed = true
      }
    }
    // MIGRATION: a landscape is one slot list now. Paint layers saved before that fold into paint-only
    // slots of the ground material, masks and all — after the relink above, so the newest copies fold.
    if (terrain.layerStack?.convertPaintLayersToSlots()) {
      terrain.refreshLayers()
      changed = true
    }
  }

  // --- Landscapes following a Landscape Geometry asset: onto its current revision, their own edits on top, or let go
  //     of it when it is gone (they keep their shape) ---
  if (libs.landscapeGeometries && rebaseLinkedLandscapes([scene], libs.landscapeGeometries).length) changed = true

  // --- Tilemap layers: refresh the embedded tileset copy each layer draws from ---
  // The cells are the user's work: they only move when the tileset was re-sliced since the copy was embedded, each to
  // the number its tile has now (refreshTilemapTileset). A layer whose tileset was deleted is unlinked so it draws
  // nothing rather than stale art.
  for (const tn of Array.from(scene.tilemaps) as any[]) {
    const tilemap = tn.tilemap
    const refreshed = new Set<string>()
    for (const layer of tilemap.layers) {
      const id = layer.cfg.tilesetId
      if (!id) continue
      const asset = tilesetById.get(id)
      if (!asset) { layer.cfg.tilesetId = null; layer.markAllMeshesDirty(); changed = true; continue }
      if (refreshed.has(id)) continue
      refreshed.add(id)
      if (changedSince('tileset', id, hashOf(asset)) && refreshTilemapTileset(tilemap, asset)) changed = true
    }
  }

  // --- Particle systems: refresh the embedded effect each linked node plays ---
  // Pull-side twin of saveParticleSystem's re-embed, which only reaches LIVE scenes: a scene closed while
  // its effect was edited would otherwise reopen playing the old copy. Not hash-gated — the reembed
  // compares by value, and an identical copy is left alone (re-assigning restarts the effect). A link to a
  // deleted asset is dropped, keeping the copy, as removeParticleSystem does for live scenes. Skipped
  // entirely when the caller has no particle library to offer: "not passed" is not "all deleted".
  if (libs.particleSystems) {
    const known = new Set(libs.particleSystems.map(p => p.id))
    for (const node of Array.from(scene.particleSystems ?? [])) {
      if (node.particleSystemId && !known.has(node.particleSystemId)) { node.particleSystemId = null; changed = true }
    }
    if (reembedParticleSystems(scene, libs.particleSystems)) changed = true
  }

  // --- Sprite effects: the same pull-side refresh of each linked Sprite Effect node ---
  if (libs.spriteEffects) {
    const known = new Set(libs.spriteEffects.map(e => e.id))
    for (const id of spriteEffectIdsInScene(scene)) if (!known.has(id) && detachSpriteEffect(scene, id)) changed = true
    if (reembedSpriteEffects(scene, libs.spriteEffects)) changed = true
  }

  // --- Sequences: the same pull-side refresh of each linked Sequence node's timeline ---
  if (libs.sequences) {
    const known = new Set(libs.sequences.map(q => q.id))
    for (const node of sequenceNodesOf(scene)) {
      if (node.sequenceId && !known.has(node.sequenceId)) { node.sequenceId = null; changed = true }
    }
    if (reembedSequences(scene, libs.sequences)) changed = true
  }

  // --- Music: the same pull-side refresh of each linked Music node's music (only where it differs) ---
  if (libs.musicAssets) {
    const byId = new Map(libs.musicAssets.map(m => [m.id, m]))
    for (const node of scene.musics ?? []) {
      if (!node.musicId) continue
      const asset = byId.get(node.musicId)
      if (!asset) { node.musicId = null; changed = true; continue }
      if (JSON.stringify(node.music) !== JSON.stringify(parseMusic(asset.music)) || node.musicName !== asset.name) {
        linkMusicToNode(node, asset)
        changed = true
      }
    }
  }

  // --- Dialogue: the same refresh of each linked Dialogue node's lines (only where they differ) ---
  if (libs.dialogueAssets) {
    const byId = new Map(libs.dialogueAssets.map(d => [d.id, d]))
    for (const node of scene.dialogues ?? []) {
      if (!node.dialogueId) continue
      const asset = byId.get(node.dialogueId)
      if (!asset) { node.dialogueId = null; changed = true; continue }
      if (JSON.stringify(node.dialogue) !== JSON.stringify(parseDialogue(asset.dialogue)) || node.dialogueName !== asset.name) {
        linkDialogueToNode(node, asset)
        changed = true
      }
    }
  }

  // --- Sprite animations: each linked Animated Sprite's clips and machine (only where they differ), taking the
  // set's tileset with it; a link to a deleted set is dropped, keeping the copy the sprite plays. Runs before the
  // tileset refresh below, so a tileset swapped in here is refreshed too.
  if (libs.spriteAnimAssets) {
    const byId = new Map(libs.spriteAnimAssets.map(a => [a.id, a]))
    for (const node of Array.from(scene.sprites) as any[]) {
      if (!(node instanceof AnimatedSpriteNode) || !node.animationSetId) continue
      const asset = byId.get(node.animationSetId)
      if (!asset) { node.animationSetId = null; changed = true; continue }
      const wantTileset = asset.tilesetId && node.tileset?.id !== asset.tilesetId ? tilesetById.get(asset.tilesetId) : undefined
      if (wantTileset || JSON.stringify(node.animationSet) !== JSON.stringify(embeddedSpriteAnimSet(asset))) {
        linkSpriteAnimToNode(node, asset, wantTileset ? toRuntimeTileset(wantTileset) : null)
        changed = true
      }
    }
  }

  // --- Sprites: the same refresh, one embedded tileset each ---
  // Inline tilesets are synthesized and have no library asset, so the "asset is gone -> unlink" branch
  // must skip them.
  for (const sprite of Array.from(scene.sprites) as any[]) {
    const id = sprite.tileset?.id
    if (!id || isInlineTilesetId(id)) continue
    const asset = tilesetById.get(id)
    if (!asset) { sprite.tileset = null; changed = true; continue }
    if (changedSince('tileset', id, hashOf(asset)) && refreshSpriteTileset(sprite, asset)) changed = true
  }

  return changed
}
