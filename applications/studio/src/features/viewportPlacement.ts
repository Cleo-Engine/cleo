import { ElementModelNode, FaceNode, LightNode, Logger, Model, ModelNode, Skybox, SkyboxNode, Vec, isUINodeType, type Node, type Scene } from 'cleo'
import type { CubemapFaces } from 'cleo/graphics/texture'
import type EventEmitter from '@cleo/app-kit/utils/eventEmitter'
import { instantiateModelAsset, adoptModelMaterial, type ModelAsset } from '../utils/models'
import { canLinkMaterial, type MaterialAsset } from '../utils/materials'
import type { AnimationAsset } from '../utils/animationAssets'
import { removeExistingSky } from './sceneInspector/addCatalog'
import type { EditorMode } from './engineContextTypes'
import { isLockedInCopy } from '../utils/copyEditing'
import { faceHolderFor, isFaceBearing } from './face/faceAssets'
import { otherElementModels } from './elements/otherElementModels'

// Putting assets into the scene where something was dropped: a model asset at a point, a material on the surface
// under the cursor, an HDRI as the scene's sky. Shared by the viewport's own drops (EngineViewport) and an asset
// source's (features/assetSources), which place what a download made once it is in the library.

/** Move `node` to a world point; setPosition is parent-local, and a template drop parent can have a transform. */
export function placeAt(node: Node, worldPoint: ArrayLike<number>, parent: Node): void {
  const p = Vec.vec3.fromValues(worldPoint[0], worldPoint[1], worldPoint[2])
  const toLocal = Vec.mat4.invert(Vec.mat4.create(), parent.worldTransform)
  const local = toLocal ? Vec.vec3.transformMat4(Vec.vec3.create(), p, toLocal) : p
  node.setPosition([local[0], local[1], local[2]])
}

/**
 * {@link placeAt} for a node an Add just made: a light made for a 2D view keeps its Height in front of the plane it
 * lands on (addCatalog `lightFor` raised it), where placeAt alone would sink it into the art.
 */
export function placeNewAt(node: Node, worldPoint: ArrayLike<number>, parent: Node): void {
  const light = node instanceof LightNode && node.type !== 'directional' && node.scene?.dimension === '2D' ? node : null
  const lift = light?.height2D ?? 0
  placeAt(node, worldPoint, parent)
  if (light && lift) light.height2D += lift
}

// Where a node added with nothing selected lands: the middle of the view, where its drop would land (on a surface, the
// ground, or in 2D the grid's map plane, snapped). EngineViewport says where that is while it is mounted.
let viewCentre: (() => ArrayLike<number> | null) | null = null

/** Let `source` answer {@link placeAtViewCentre}; the returned function stops it. */
export function setViewCentreSource(source: () => ArrayLike<number> | null): () => void {
  viewCentre = source
  return () => { if (viewCentre === source) viewCentre = null }
}

/** The middle of the view, as {@link placeAtViewCentre} reads it (null while no viewport is mounted). */
export function viewCentrePoint(): ArrayLike<number> | null {
  return viewCentre?.() ?? null
}

/**
 * Put `node`, just added under the document's root (`parent`) by an Add with nothing selected, at the middle of the
 * view: a new node goes where you are looking. A child of a selected node keeps its parent's origin instead, and a
 * sky (not `placeable`) or a UI element has no place in the world to go to.
 */
export function placeAtViewCentre(node: Node, parent: Node, item: { placeable?: boolean }): void {
  if (item.placeable === false || isUINodeType(node.nodeType) || node.parent !== parent) return
  const point = viewCentre?.()
  if (!point) return
  placeNewAt(node, point, parent)
}

export interface PlaceModelContext {
  editorScene: Scene
  editorMode: EditorMode
  eventEmitter: EventEmitter
  materials: readonly MaterialAsset[]
  models: readonly ModelAsset[]
  animations: readonly AnimationAsset[]
  adoptRigController: (modelId: string, onlyRoot?: Node | null) => number
  /** The skeletons, for a model that follows its skeleton's face. */
  rigs?: readonly { id: string; face?: unknown }[]
  /** The template being edited, whose root is the character's: where a Face node for its parts goes. */
  templateRoot?: Node | null
}

/**
 * Instance a model asset under `parent` at `point` (the cursor's drop point), the way a drop from the Assets explorer
 * does. Returns the new root's id, or null when the drop is refused (said in the log). Selection is the caller's.
 */
export function placeModelAsset(ctx: PlaceModelContext, asset: ModelAsset, parent: Node, point: ArrayLike<number> | null): string | null {
  const { editorScene, editorMode, eventEmitter } = ctx
  // A LOD-bearing asset instantiates as a LodGroupNode; nesting one inside a model being edited would bake a
  // renderer-driven group into the asset. Keep model assets LodGroup-free inside.
  if (editorMode === 'model' && (asset.lods?.length || (asset.cullDistance ?? 0) > 0)) {
    Logger.warn('Models with LOD levels or a cull distance cannot be added as parts of another model', 'Studio')
    return null
  }
  const newId = instantiateModelAsset(asset, parent, [...ctx.materials], [...ctx.models], [...ctx.animations])
  const node = editorScene.getNodeById(newId)
  if (node && point) placeAt(node, point, parent)
  // A BIM model joins the ones already in the scene where their files put it (a building's structure under its
  // architecture), not where it was dropped.
  if (node instanceof ElementModelNode && node.elementCount > 0 && editorMode !== 'model') {
    const anchor = otherElementModels(node)[0]
    const alignment = anchor ? node.alignTo(anchor) : null
    if (anchor && alignment) Logger.info(`"${node.name}" placed with "${anchor.name}" by ${alignment.basis === 'map' ? 'the map both files are on' : 'the project coordinates their files share'}`, 'Studio')
  }
  // A dropped character has no state machine of its own; give it its rig's controller, or it stands in its bind
  // pose when it walks.
  if (node && editorMode !== 'model') ctx.adoptRigController(asset.id, node)
  // A face-bearing model where no Face node drives it yet gets one at its character's root, so it blinks and answers
  // face calls with no setup (one Face drives every part under it: a head dropped into a character joins its face).
  if (node && editorMode !== 'model' && isFaceBearing(asset, ctx.rigs ?? [])) {
    const holder = faceHolderFor(node, parent, ctx.templateRoot ?? null)
    if (holder) holder.addChild(new FaceNode('Face'))
  }
  // A model is one Geometry + one Material, and the renderer draws in material batches, so every part of a model
  // must share its material for the whole asset to batch as one. In the model editor the edited model's material
  // therefore wins: the dropped part adopts it.
  if (editorMode === 'model' && node) {
    const adopted = adoptModelMaterial(node, parent, [...ctx.materials])
    if (adopted) Logger.info(`"${asset.name}" adopted the model's material ("${adopted}") so the model stays a single material batch`, 'Studio')
  }
  eventEmitter.emit('TEXTURES_CHANGED')
  eventEmitter.emit('SCENE_CHANGED')
  return newId
}

/**
 * The mesh a material dropped at a raycast hit goes on, and which of its submeshes, or null when the hit is not one
 * a drop may change: not a model, a part of a template instance (its template owns its materials), or an
 * editor-owned helper.
 */
export function materialDropTarget(node: Node | null | undefined, triangle: number | undefined): { node: ModelNode; submesh: number } | null {
  if (!(node instanceof ModelNode) || node.isEditorOwned || isLockedInCopy(node)) return null
  const model = node.model
  if (!model) return null
  // A skinned model is picked by its bounds, with no triangle: its first slot.
  return { node, submesh: triangle !== undefined && model instanceof Model ? model.submeshOfTriangle(triangle) : 0 }
}

/**
 * Link `asset` to the submesh a drop hit, through `link` (EngineContext linkMaterialToNode: a model gets an instance of
 * a plain material of its own). Returns what was linked, or null, said in the log, when the node cannot take it.
 */
export function applyDroppedMaterial(target: { node: ModelNode; submesh: number }, asset: MaterialAsset, eventEmitter: EventEmitter,
  link: (node: ModelNode, asset: MaterialAsset, submesh: number) => MaterialAsset | null): MaterialAsset | null {
  if (!canLinkMaterial(target.node, asset)) {
    Logger.warn(`'${target.node.name}' can only take a PBR material; '${asset.name}' is not one.`, 'Studio')
    return null
  }
  const linked = link(target.node, asset, target.submesh)
  if (!linked) return null
  eventEmitter.emit('TEXTURES_CHANGED')
  eventEmitter.emit('SCENE_CHANGED')
  eventEmitter.emit('SELECT_NODE', target.node.id)
  return linked
}

/**
 * Make six faces the scene's sky: a new Skybox in place of the user's sky (a Skybox or a Sky Atmosphere; the asset
 * tabs' own preview sky is editor-owned and stays), lighting the scene's reflections too, as Scene ▸ Use skybox does.
 */
export function setSceneSky(ctx: { editorScene: Scene; eventEmitter: EventEmitter }, name: string, faces: CubemapFaces): SkyboxNode {
  // `removeExistingSky(ctx, kind)` removes the OTHER kind, to make room for `kind`: both, to replace either.
  removeExistingSky(ctx, 'skybox')
  removeExistingSky(ctx, 'skyAtmosphere')
  const node = new SkyboxNode(name, new Skybox(faces))
  ctx.editorScene.root.addChild(node)
  ctx.editorScene.environmentMap = node.skybox.texture
  ctx.eventEmitter.emit('SCENE_CHANGED')
  ctx.eventEmitter.emit('SELECT_NODE', node.id)
  return node
}
