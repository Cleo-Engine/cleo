// The Creator sync: mirrors the shared Creator library (app-kit creatorLibrary) into the open project.
//
// On start it applies every asset the project is behind on; after that it follows the library's channel,
// so an edit in the Creator window reaches this project's /Creator folder within a second or two.
//
// Only what the project RECEIVES: it must be linked to the Creator (its Settings, or Options ▸ Project ▸ General),
// and on the asset's list when the asset has one (app-kit creatorLibrary/links.ts). An asset it no longer receives
// is frozen -- neither updated nor removed, still read-only (creatorPins.ts) -- and its record stays, so linking
// the project again brings it up to date (deletes included) through the same plan a start makes. What
// each Creator asset becomes:
//
//   foliage  a model with its LOD levels embedded, a material per mesh part (the Creator's, read-only in /Creator)
//            and the model's own instance of each (a project asset in /Material Instances, which the model wears
//            and the user edits: a re-sync updates the parent and keeps the instance's overrides), and -- for a
//            tree -- the Creator's octahedral impostor, which a foliage rule made from the model starts with;
//   fx       the flipbook atlases as textures, and a particle system drawing the flipbook -- lit by its six-way
//            lightmaps when the bake made them, and from the views nearest the camera when it baked several; for
//            a liquid with a floor decal, two decal materials too: the settled pool, and its animated atlases;
//   world    a Landscape Geometry (its heights and each surface's paint mask) painted with a landscape material of
//            its surfaces (creatorWorld.ts), so it drops into a scene as a landscape; and the heightmap and the masks
//            as textures. Import world still reads the splat and weight maps from the library.
//   character  a rigged model uploaded to the Creator: one `.anim` per clip it keeps (renamed there), on
//            its skeleton's rig. The model itself is not imported -- Studio imports models with + Add --
//            but any model on the same skeleton plays the clips. A character RIGGED in the Creator (its model
//            came in static) also brings its model: the skinned .glb the Creator wrote, on that same rig, wearing
//            its own instance of each of its materials as a foliage model does.
//   motion   an `.anim` asset: the baked clip in the source skeleton's space, on the rig that skeleton
//            already is in the project (the mannequin's) or a new one, linked to it -- so every character
//            built on or retargeted from that rig can play it.
//   pose     a Pose asset holding the one pose, on its skeleton's rig, under fixed ids -- an animator state
//            holds a pose by id, so a re-sync must land on the same one.
//
// Clips are the Creator's except for their EVENTS: the Creator does not author events, Studio places
// them on the clip, so a re-sync keeps each clip's events (keepClipEvents) and replaces everything else.
//
// Editor ids are derived from the Creator id (creatorLinks.ts), so a re-sync replaces in place: placed
// models, foliage rules and particle nodes follow through the same propagation a save uses. An asset
// deleted in the Creator is removed from the project, unless the project uses it -- then it stays, in
// /Creator/Removed.
//
// The work is serial, one asset at a time, and a newer revision of an asset replaces any queued one.

import { Logger, Material, ModelNode, parseFaceWrinkles, STANDARD_FACE_ID, TextureManager, type FaceDef, type Node } from 'cleo'
import {
  creatorChannel, getCreatorAsset, getCreatorFiles, getCreatorLinks, isAssetMessage, isProjectLinked, listCreatorAssets, receives,
  type CreatorAssetMeta, type CreatorFile, type CreatorLinkSettings, type CreatorMessage,
} from '@cleo/app-kit/creatorLibrary'
import { idbGet, idbSet } from '@cleo/app-kit/utils/idb'
import { activeProjectId, scoped } from '../../utils/projectScope'
import { parseBundleToRoot } from '../../utils/modelImport'
import { awaitSubtreeTexturesReady, impostorTextureId } from '../../utils/modelThumbnails'
import { octahedralNormalTextureId } from '../../utils/octahedralImpostorBake'
import { applyMaterialAsset, buildMaterialAsset, materialAssetTextureIds, type MaterialAsset } from '../../utils/materials'
import { deterministicInstanceId, isMaterialInstance, rematerialize, type MaterialInstanceOwner } from '../../utils/materialInstances'
import { MATERIAL_INSTANCES_FOLDER } from '../../utils/vfs'
import { buildModelAsset, type ModelAsset, type ModelLodDef } from '../../utils/models'
import { flattenModelAsset } from '../../utils/modelClips'
import type { ParticleSystemAsset } from '../../utils/particleSystems'
import type { SpriteEffectAsset } from '../../utils/spriteEffects'
import { mergeCreatorEffect, spriteEffectFromBake } from './creatorFx'
import { parseViews } from 'cleo/particles/particleSystemAsset'
import { deleteTextures } from '../../utils/textureStore'
import type { AssetKind } from '../../utils/vfs'
import type { AnimationAsset, StoredClip, StoredSkin } from '../../utils/animationAssets'
import type { RigAsset } from '../../utils/rigAssets'
import type { PoseAsset } from '../../utils/poseAssets'
import {
  creatorFolder, creatorIds, folderSafe, isLinkCurrent, isWorldImportData, isWorldSurfaceMap, keepClipEvents, planCreatorSync, REMOVED_FOLDER,
  syncVersionOf, WORLD_MATERIAL_FILE,
  type CreatorLink, type CreatorLinks,
} from './creatorLinks'
import { pinKey, setCreatorPins } from './creatorPins'
import { worldProducts } from './creatorWorld'
import { readLandscapeMaterialFile } from '@cleo/app-kit/landscape/landscapeMaterial'
import { entriesFromBlobs, loadWorld } from '../landscape/worldSources'
import type { LandscapeGeometryAsset } from '../../utils/landscapeGeometry'
import type { TerrainMaterialAsset } from '../../utils/terrainMaterials'
import { trackProjectWrite } from '../../utils/projectLifecycle'
import { placeAssetsIn, relocateAssets } from '../../utils/vfsPlacements'
import { CREATOR_LINKS_KEY as LINKS_KEY, ensureCreatorLinks, scheduleProjectDirectory } from './creatorProjects'

/** The part of an FX sidecar's `outputs.decal` the sync reads: the files of each map. */
/** What the character's face sync reads of its sidecar: the wrinkles (file names) and the Creator materials it wears. */
interface CharacterSidecarFace {
  face?: { wrinkles?: unknown }
  materials?: Record<string, string>
}

interface DecalSidecar {
  atlas?: { color: string; normal: string; orm: string };
  still?: { color: string; normal: string; orm: string };
}

/** What the sync needs from Studio: its libraries (current, not a render behind) and its commits. */
export interface CreatorSyncHost {
  models(): ModelAsset[]
  materials(): MaterialAsset[]
  particleSystems(): ParticleSystemAsset[]
  spriteEffects(): SpriteEffectAsset[]
  /** Add or replace a material. */
  putMaterial(asset: MaterialAsset): void
  /**
   * The instance of `parent` under the fixed `id`, made (in `folder`) when it is not there yet; the existing record,
   * overrides and all, when it is. Null when `parent` is itself an instance.
   */
  ensureMaterialInstance(parent: MaterialAsset, opts: { id: string; owner: MaterialInstanceOwner; name: string; folder: string }): MaterialAsset | null
  /** Add or replace a model and carry it to placed copies, foliage rules and its thumbnail (as a save does). */
  commitModel(asset: ModelAsset): void
  /** Add or replace a particle system and re-embed it in the particle nodes that use it. */
  commitParticleSystem(asset: ParticleSystemAsset): void
  removeModel(id: string): void
  removeMaterial(id: string): void
  removeParticleSystem(id: string): void
  /** Add or replace a sprite effect and re-embed it in the Sprite Effect nodes that use it. */
  commitSpriteEffect(asset: SpriteEffectAsset): void
  removeSpriteEffect(id: string): void
  animations(): AnimationAsset[]
  /** Add or replace an animation asset. */
  putAnimation(asset: AnimationAsset): void
  removeAnimation(id: string): void
  /** The project's rig for this skeleton, reusing an equivalent one or adding it. */
  ensureRig(skin: StoredSkin, name: string): RigAsset | null
  /** List the animation on the rig, so models on (or retargeted from) it play it. */
  linkAnimationToRig(rigId: string, animationId: string): void
  /** Remove a rig (one a character's earlier skeleton made, that nothing uses any more). */
  removeRig?(id: string): void
  /** Add or replace a pose asset. */
  putPoseAsset(asset: PoseAsset): void
  /** Add or replace a face asset. */
  putFace?(face: FaceDef): void
  /** Remove a face asset (what named it falls back to Automatic). */
  removeFace?(id: string): void
  /**
   * Make `faceId` the default face of the rig's skeleton (null: none), unless it already has another: a face the
   * project chose stays. `was`: the face this sync set before, replaced as if unset.
   */
  setRigFace?(rigId: string, faceId: string | null, was?: string): void
  removePoseAsset(id: string): void
  landscapeGeometries(): LandscapeGeometryAsset[]
  /** Add or replace a Landscape Geometry and rebase the landscapes that follow it. */
  commitLandscapeGeometry(asset: LandscapeGeometryAsset): void
  removeLandscapeGeometry(id: string): void
  terrainMaterials(): TerrainMaterialAsset[]
  /** Add or replace a landscape material and re-apply it to every live landscape painted with it. */
  putTerrainMaterial(asset: TerrainMaterialAsset): void
  removeTerrainMaterial(id: string): void
  /** Whether a scene or another asset uses this one; `ignore` names referrers that do not count (`kind:id`). */
  isUsed(kind: AssetKind, id: string, ignore?: ReadonlySet<string>): boolean
  /** Every texture the libraries reference, leaving out the assets named (the ones being replaced). */
  referencedTextures(except: ReadonlySet<string>): Set<string>
  texturesChanged(): void
  /** Name the explorer's records of these textures (id -> readable name). */
  nameTextures(names: ReadonlyMap<string, string>): void
  /** Drop the explorer's records of textures that are gone. */
  forgetTextures(ids: string[]): void
}

/** A file of the asset as a File, which the importers take. */
const asFile = (f: CreatorFile) => new File([f.blob], f.name, { type: f.mime })

/**
 * The queue's entry for "read the link settings again and catch up". Queued like an asset, so it runs in the order
 * the messages came: an edit announced after an unlink is judged by the settings after it.
 */
const RELINK = '\u0000links'

/** A PNG's width, from its header (the impostor atlas size a re-bake would use). */
async function pngWidth(blob: Blob): Promise<number> {
  const head = new DataView(await blob.slice(16, 20).arrayBuffer())
  return head.byteLength === 4 ? head.getUint32(0) : 0
}

/** The host's writes that make an asset the explorer indexes, and the kind it is indexed as. */
const PLACED_WRITES: Partial<Record<keyof CreatorSyncHost, AssetKind>> = {
  putMaterial: 'material', commitModel: 'model', commitParticleSystem: 'particleSystem', putAnimation: 'animation',
  putPoseAsset: 'pose', putTerrainMaterial: 'terrainMaterial', commitLandscapeGeometry: 'landscapeGeometry',
}

/**
 * The host, with every write that makes an asset first telling the explorer where that asset goes (vfsPlacements
 * placeAssetsIn): the asset's /Creator folder, while one is being applied (`folder()`). An upsert writes, then awaits
 * (a texture's bytes, a model's build) before it publishes the pins; the explorer indexes what is new on the next
 * render, and without a placement filed it in the landing folder, where a pinned entry outside /Creator then stays
 * (as one the user moved out would).
 */
function placingHost(host: CreatorSyncHost, folder: () => string | null): CreatorSyncHost {
  return new Proxy(host, {
    get(target, key, receiver) {
      const value = Reflect.get(target, key, receiver)
      const kind = PLACED_WRITES[key as keyof CreatorSyncHost]
      if (!kind || typeof value !== 'function') return value
      return (asset: { id?: string } | undefined, ...rest: unknown[]) => {
        const at = folder()
        if (at && asset?.id) placeAssetsIn(at, kind, [asset.id])
        return (value as (...a: unknown[]) => unknown).call(target, asset, ...rest)
      }
    },
  })
}

const SLOT_LABEL: Record<string, string> = {
  baseColorTexture: 'Base Color', normalMap: 'Normal', metallicRoughnessTexture: 'ARM', occlusionMap: 'ARM',
  roughnessMap: 'Roughness', metallicMap: 'Metallic', emissiveMap: 'Emissive',
}

export class CreatorSync {
  private links: CreatorLinks = {}
  private queue = new Map<string, number>()
  private running = false
  private unsubscribe: (() => void) | null = null
  private disposed = false
  /** Texture id -> readable name, for the explorer. */
  private names = new Map<string, string>()
  /** Which projects receive what (links.ts); null until read: nothing is applied before. */
  private settings: CreatorLinkSettings | null = null
  /** The project this sync writes into (one sync per open project). */
  private projectId = ''
  /** The /Creator folder of the asset being applied: where what it makes is filed from its first index. */
  private applyingFolder: string | null = null
  private host: CreatorSyncHost

  constructor(host: CreatorSyncHost) {
    this.host = placingHost(host, () => this.applyingFolder)
  }

  async start(): Promise<void> {
    this.projectId = activeProjectId()
    try {
      this.links = (await idbGet<CreatorLinks>(scoped(LINKS_KEY))) ?? {}
    } catch { this.links = {} }
    this.publishPins()
    this.unsubscribe = creatorChannel().subscribe(msg => this.onMessage(msg))
    // A sync that dies here (no IndexedDB, a corrupt record) must not take Studio with it.
    try {
      await ensureCreatorLinks()
      scheduleProjectDirectory()
    } catch (e) {
      Logger.warn(`Cleo Creator library unavailable: ${e}`, 'Creator')
    }
    // Anything announced before the settings are read is skipped, and caught up by this plan.
    this.enqueue(RELINK, 0)
  }

  private onMessage(msg: CreatorMessage): void {
    if (isAssetMessage(msg)) this.enqueue(msg.id, msg.revision)
    // Linked, unlinked, an asset's list changed: catch up on whatever this project receives now.
    else if (msg?.type === 'links') this.enqueue(RELINK, 0)
  }

  /** Read the link settings, then queue every asset this project receives and is behind on. */
  private async replan(): Promise<void> {
    this.settings = await getCreatorLinks()
    this.publishPins()
    const plan = planCreatorSync(await listCreatorAssets(), this.links)
    for (const a of plan.upsert) if (this.receiving(a.id)) this.enqueue(a.id, a.revision)
    for (const id of plan.retire) if (this.receiving(id)) this.enqueue(id, Number.MAX_SAFE_INTEGER)
  }

  /** Whether this project receives the asset: linked, and on the asset's list if it has one. */
  private receiving(id: string): boolean {
    return receives(this.settings, this.projectId, id)
  }

  dispose(): void {
    this.disposed = true
    this.unsubscribe?.()
    this.queue.clear()
  }

  private enqueue(id: string, revision: number): void {
    if (this.disposed) return
    this.queue.set(id, Math.max(revision, this.queue.get(id) ?? 0))
    // Tracked: a project switch waits for an apply under way, which writes the open project's keys.
    void trackProjectWrite(this.drain())
  }

  private async drain(): Promise<void> {
    if (this.running) return
    this.running = true
    try {
      while (!this.disposed && this.queue.size) {
        const [id] = this.queue.keys()
        this.queue.delete(id)
        if (id === RELINK) {
          try { await this.replan() }
          catch (e) { Logger.warn(`Cleo Creator library unavailable: ${e}`, 'Creator') }
          continue
        }
        try { await this.apply(id) }
        catch (e) { Logger.error(`Could not sync Creator asset ${id}: ${e}`, 'Creator') }
      }
    } finally {
      this.running = false
    }
  }

  /** Bring one Creator asset up to date in this project. One it does not receive stays as it is (frozen). */
  private async apply(id: string): Promise<void> {
    if (!this.receiving(id)) return
    const meta = await getCreatorAsset(id)
    const link = this.links[id]
    if (!meta || meta.deleted) { if (link && !link.removed) await this.retire(id, link); return }
    if (!meta.fileNames.length || meta.draft) return
    if (isLinkCurrent(link, meta)) return
    const files = await getCreatorFiles(id)
    let next: CreatorLink | null
    this.applyingFolder = creatorFolder(meta.kind, meta.name)
    try {
      switch (meta.kind) {
        case 'foliage': next = await this.upsertFoliage(meta, files, link); break
        case 'fx': next = await this.upsertFx(meta, files, link); break
        case 'motion': next = await this.upsertMotion(meta, files); break
        case 'character': next = await this.upsertCharacter(meta, files, link); break
        case 'pose': next = await this.upsertPose(meta, files); break
        case 'material': next = await this.upsertMaterial(meta, files, link); break
        case 'world': next = await this.upsertWorld(meta, files, link); break
        // A Motion Creator reference video stays in the Creator (it has no files to import, so it never gets here).
        case 'video': return
        // A kind from a newer Creator: skipped, rather than built as something it is not.
        default: Logger.warn(`Cleo Creator asset "${meta.name}" is of a kind this Studio does not know (${meta.kind})`, 'Creator'); return
      }
    } finally {
      this.applyingFolder = null
    }
    if (!next) return
    next = { ...next, syncVersion: syncVersionOf(meta.kind) }
    this.links = { ...this.links, [id]: next }
    await this.saveLinks()
    // The Creator's Settings show how many assets each project holds. (`link` is the record from before: the
    // upserts write the new one into this.links themselves.)
    if (!link || link.removed) scheduleProjectDirectory()
    Logger.info(`Synced "${meta.name}" from Cleo Creator (revision ${meta.revision})`, 'Creator')
  }

  // --- foliage ------------------------------------------------------------------------------------

  private async upsertFoliage(meta: CreatorAssetMeta, files: CreatorFile[], prev: CreatorLink | undefined): Promise<CreatorLink | null> {
    const output = (meta.sidecar?.output ?? {}) as {
      lods?: { file: string; distance: number }[]; cullDistance?: number
      impostor?: { distance: number; albedo: string; normal: string; info?: unknown } | null
      materials?: FoliageSidecarMaterial[]
    }
    const levels = (output.lods ?? []).map(l => ({ ...l, file: files.find(f => f.name === l.file) })).filter(l => l.file)
    if (!levels.length) return null
    const folder = creatorFolder('foliage', meta.name)
    const modelId = creatorIds.model(meta.id)
    const tm = TextureManager.Instance
    const before = new Set(tm.textures.keys())

    // Every level, parsed through the importer the Import button uses (no review: the Creator wrote these).
    const roots: Node[] = []
    for (const level of levels) {
      const { root } = await parseBundleToRoot([asFile(level.file!)], meta.name)
      this.fileParsedTextures(before)
      await awaitSubtreeTexturesReady(root)
      roots.push(root)
    }

    // One material per mesh part, by the part's name ("Bark", "Leaves", "Blades"...): the first level that
    // has the part defines it, every level links it, so all of them share one set of textures.
    const { materials, worn, instanceIds } = this.wearCreatorMaterials(meta, roots, modelId, node => node.name || 'Part',
      (mat, part) => withMapFallbacks(mat, sidecarMaterialOf(output.materials, part)))

    const lods: ModelLodDef[] = []
    for (let i = 1; i < roots.length; i++) lods.push({ distance: levels[i].distance, nodeJson: await roots[i].serialize(), generated: true })
    const existing = this.host.models().find(m => m.id === modelId) ?? null
    const asset = flattenModelAsset(await buildModelAsset(roots[0], [...worn.values()].map(m => m.id), existing?.thumbnail ?? '',
                                                          modelId, lods, output.cullDistance, existing))
    asset.name = meta.name

    // The impostor: fixed ids, so a foliage rule that already draws it keeps pointing at it.
    const textureIds = new Set<string>([...materials.values()].flatMap(m => materialAssetTextureIds(m)))
    const imp = output.impostor
    const albedo = imp && files.find(f => f.name === imp.albedo)
    const normal = imp && files.find(f => f.name === imp.normal)
    if (imp && albedo && normal) {
      const textureId = impostorTextureId(modelId), normalId = octahedralNormalTextureId(modelId)
      await this.putTexture(textureId, albedo, { mipMap: true }, `${meta.name} Impostor`)
      await this.putTexture(normalId, normal, { mipMap: true }, `${meta.name} Impostor Normals`)
      asset.impostor = { distance: imp.distance, textureId, normalId, octahedral: imp.info, size: await pngWidth(albedo.blob) }
      textureIds.add(textureId); textureIds.add(normalId)
    } else delete asset.impostor

    // Textures this pass registered that nothing kept (the later levels' own copies), and the previous
    // revision's that nothing references any more.
    const stillUsed = this.host.referencedTextures(new Set([modelId, ...[...materials.values()].map(m => m.id), ...instanceIds]))
    const strays = [...tm.textures.keys()].filter(id => !before.has(id) && !textureIds.has(id) && !stillUsed.has(id))
    const old = (prev?.textureIds ?? []).filter(id => !textureIds.has(id) && !stillUsed.has(id))
    await this.dropTextures([...strays, ...old])

    const link: CreatorLink = {
      kind: 'foliage', name: meta.name, revision: meta.revision, folder, modelId,
      materialIds: [...materials.values()].map(m => m.id), instanceIds, textureIds: [...textureIds],
    }
    this.links = { ...this.links, [meta.id]: link }
    this.publishPins()
    this.host.commitModel(asset)

    // Materials the previous revision had and this one does not (a tree that lost its leaves), with the model's
    // instance of each -- after the commit, so the placed copies rebuilt from the new model no longer hold them.
    this.retireDroppedMaterials(prev, materials, modelId)
    this.host.texturesChanged()
    return link
  }

  /**
   * One Creator material per part of the roots' models (the part as `partOf` names it; the first node met defines
   * it), each prepared (`prepare`) and put; the model's own instance of each (the parent is replaced by every re-sync,
   * the instance keeps what the user changed on it, rematerialized over the new parent), worn by the nodes.
   */
  private wearCreatorMaterials(meta: CreatorAssetMeta, roots: Node[], modelId: string, partOf: (node: ModelNode) => string,
                               prepare?: (mat: Material, part: string) => void, label: (part: string) => string = p => p,
                               /** Parts that wear a Creator material asset (upsertMaterial) as their parent, not one made here. */
                               given: ReadonlyMap<string, MaterialAsset> = new Map()) {
    const materials = new Map<string, MaterialAsset>()
    for (const root of roots) {
      for (const node of modelNodesOf(root)) {
        const part = partOf(node)
        if (materials.has(part)) continue
        const own = given.get(part)
        if (own) { materials.set(part, own); continue }
        const mat = (node.model as any)?.material
        if (!mat) continue
        prepare?.(mat, part)
        const asset = buildMaterialAsset(mat, `${meta.name} ${label(part)}`, this.host.materials().find(m => m.id === creatorIds.material(meta.id, part))?.thumbnail ?? '',
                                         creatorIds.material(meta.id, part))
        materials.set(part, asset)
        for (const [slot, texId] of Object.entries(asset.material?.textures ?? {}))
          if (typeof texId === 'string' && texId) this.names.set(texId, `${meta.name} ${label(part)} ${SLOT_LABEL[slot] ?? slot}`)
      }
    }
    for (const [part, m] of materials) if (!given.has(part)) this.host.putMaterial(m)
    const owner: MaterialInstanceOwner = { kind: 'model', id: modelId, name: meta.name }
    const instanceFolder = `${MATERIAL_INSTANCES_FOLDER}/${folderSafe(meta.name)}`
    const worn = new Map<string, MaterialAsset>()
    for (const [part, parent] of materials) {
      let inst = this.host.ensureMaterialInstance(parent, {
        id: creatorIds.instance(meta.id, part), owner, name: `${parent.name} Instance`, folder: instanceFolder,
      })
      if (inst && isMaterialInstance(inst)) inst = rematerialize(inst, parent)
      worn.set(part, inst ?? parent)
    }
    for (const root of roots)
      for (const node of modelNodesOf(root)) {
        const asset = worn.get(partOf(node))
        if (asset) applyMaterialAsset(node, asset)
      }
    const instanceIds = [...worn.values()].filter(m => isMaterialInstance(m)).map(m => m.id)
    return { materials, worn, instanceIds }
  }

  /** The materials (and the model's instances of them) a previous revision had and this one dropped, unless used. */
  private retireDroppedMaterials(prev: CreatorLink | undefined, materials: Map<string, MaterialAsset>, modelId: string): void {
    const model = new Set([`model:${modelId}`])
    for (const id of prev?.materialIds ?? []) {
      if ([...materials.values()].some(m => m.id === id)) continue
      const inst = deterministicInstanceId('model', modelId, id)
      if (this.host.materials().some(m => m.id === inst) && !this.host.isUsed('material', inst, model)) this.host.removeMaterial(inst)
      if (!this.host.isUsed('material', id, new Set([...model, `material:${inst}`]))) this.host.removeMaterial(id)
    }
  }

  // --- material -----------------------------------------------------------------------------------

  /**
   * A Creator Material asset: `<stem>.material.json` = `{ version, material (serialized, texture slots empty), textures:
   * { slot: { file, config } } }` beside its images. One read-only material at a fixed id (creatorIds.material(cid,
   * 'mat')), its maps at creatorIds.texture(cid, file); a character that maps it wears this one (upsertCharacterModel).
   */
  private async upsertMaterial(meta: CreatorAssetMeta, files: CreatorFile[], prev: CreatorLink | undefined): Promise<CreatorLink | null> {
    // A material the Creator made from THIS project's model (a character taken from it) is already here as it was.
    if ((meta.sidecar?.output as { studioProject?: string } | undefined)?.studioProject === this.projectId) {
      await this.dropTextures(prev?.textureIds ?? [])
      return { kind: 'material', name: meta.name, revision: meta.revision, folder: creatorFolder('material', meta.name), materialIds: [], textureIds: [] }
    }
    const jsonFile = files.find(f => f.name.endsWith('.material.json'))
    if (!jsonFile) return null
    let doc: { material?: Record<string, unknown>; textures?: Record<string, { file: string; config?: Record<string, unknown> }> }
    try { doc = JSON.parse(await jsonFile.blob.text()) }
    catch (e) { Logger.warn(`Cleo Creator material "${meta.name}" could not be read: ${e}`, 'Creator'); return null }
    if (!doc.material) return null
    const slots: Record<string, string> = {}
    const textureIds: string[] = []
    for (const [slot, ref] of Object.entries(doc.textures ?? {})) {
      const file = files.find(f => f.name === ref.file)
      if (!file) continue
      const id = creatorIds.texture(meta.id, ref.file)
      if (!textureIds.includes(id)) {
        await this.putTexture(id, file, { wrapping: 'repeat', ...(ref.config ?? {}) }, `${meta.name} ${ref.file.replace(/\.[a-z0-9]+$/i, '')}`)
        textureIds.push(id)
      }
      slots[slot] = id
    }
    const material = Material.parse({ ...doc.material, textures: { ...((doc.material.textures as object) ?? {}), ...slots } } as any)
    const id = creatorIds.material(meta.id, 'mat')
    const existing = this.host.materials().find(m => m.id === id)
    this.host.putMaterial(buildMaterialAsset(material, meta.name, existing?.thumbnail ?? '', id))
    const stillUsed = this.host.referencedTextures(new Set([id]))
    await this.dropTextures((prev?.textureIds ?? []).filter(t => !textureIds.includes(t) && !stillUsed.has(t)))
    this.host.texturesChanged()
    return { kind: 'material', name: meta.name, revision: meta.revision, folder: creatorFolder('material', meta.name), materialIds: [id], textureIds }
  }

  /**
   * The project's copy of a Creator Material asset a character maps, synced now if it is not here yet (the two are
   * separate assets, applied in any order); null when it is gone or this project does not receive it.
   */
  private async ensureCreatorMaterial(assetId: string): Promise<MaterialAsset | null> {
    const id = creatorIds.material(assetId, 'mat')
    const have = this.host.materials().find(m => m.id === id)
    const link = this.links[assetId]
    const meta = await getCreatorAsset(assetId)
    if (!meta || meta.deleted || meta.kind !== 'material' || !this.receiving(assetId)) return have ?? null
    if (have && isLinkCurrent(link, meta)) return have
    const folder = this.applyingFolder
    this.applyingFolder = creatorFolder('material', meta.name)
    try {
      const next = await this.upsertMaterial(meta, await getCreatorFiles(assetId), link)
      if (!next) return have ?? null
      this.links = { ...this.links, [assetId]: { ...next, syncVersion: syncVersionOf('material') } }
      await this.saveLinks()
    } finally {
      this.applyingFolder = folder
    }
    return this.host.materials().find(m => m.id === id) ?? null
  }

  // --- fx -----------------------------------------------------------------------------------------

  /**
   * A liquid's floor decal as two PBR decal materials, over textures the PNG pass registered: the settled
   * pool (`decal`), usable on any decal as it is, and the animated atlases (`decal_anim`), for a decal
   * given the sidecar's flipbook. Each map is base colour + coverage, the relief normal, and ORM.
   */
  private putDecalMaterials(meta: CreatorAssetMeta, decal: DecalSidecar | undefined): string[] {
    if (!decal?.still || !decal.atlas) return []
    const ids: string[] = []
    for (const [part, label, files] of [['decal', 'Decal', decal.still], ['decal_anim', 'Decal (animated)', decal.atlas]] as const) {
      const tex = (file: string) => creatorIds.texture(meta.id, file)
      const id = creatorIds.material(meta.id, part)
      const material = Material.PBR({
        baseColor: [1, 1, 1], roughness: 1, metallic: 0,
        textures: { baseColorTexture: tex(files.color), normalMap: tex(files.normal), roughnessMap: tex(files.orm), metallicMap: tex(files.orm), occlusionMap: tex(files.orm) },
      })
      const existing = this.host.materials().find(m => m.id === id)
      this.host.putMaterial(buildMaterialAsset(material, `${meta.name} ${label}`, existing?.thumbnail ?? '', id))
      ids.push(id)
    }
    return ids
  }

  private async upsertFx(meta: CreatorAssetMeta, files: CreatorFile[], prev: CreatorLink | undefined): Promise<CreatorLink | null> {
    const output = (meta.sidecar?.output ?? {}) as {
      particleFlipbook?: Record<string, unknown>; outputs?: Record<string, unknown>; medium?: string
      views?: { ring?: number; ring45?: boolean; top?: boolean; yaw?: number }
    }
    // The colour atlas: `<name>_flipbook.png`, not one of the other atlases that share the suffix.
    const atlas = files.find(f => /_flipbook\.png$/i.test(f.name) && !/_(albedo|normal|orm|decal|decal_normal|decal_orm)_flipbook\.png$/i.test(f.name))
    if (!atlas || !output.particleFlipbook) return null
    const folder = creatorFolder('fx', meta.name)
    const flipId = creatorIds.texture(meta.id, 'flipbook')
    const textureIds: string[] = []
    // Every atlas: the flipbook, and the six-way, motion, surface and decal maps when the bake wrote them.
    for (const f of files.filter(x => x.mime === 'image/png')) {
      const id = f === atlas ? flipId : creatorIds.texture(meta.id, f.name)
      const label = f === atlas ? 'Flipbook' : f.name.replace(/^.*?_/, '').replace(/\.png$/i, '').replace(/_/g, ' ')
      await this.putTexture(id, f, { mipMap: true }, `${meta.name} ${label}`)
      textureIds.push(id)
    }
    await this.dropTextures((prev?.textureIds ?? []).filter(id => !textureIds.includes(id) && !this.host.isUsed('texture', id)))

    // The bake as a sprite effect: what plays it in a scene (creatorFx.ts). Look fields the user changed stay theirs.
    const sfxId = creatorIds.spriteEffect(meta.id)
    const effect = mergeCreatorEffect(spriteEffectFromBake(meta.id, meta.sidecar as any), this.host.spriteEffects().find(e => e.id === sfxId), sfxId, meta.name)

    // A particle system an earlier sync made for this bake keeps following it; none is made any more.
    const psId = creatorIds.particleSystem(meta.id)
    const existing = this.host.particleSystems().find(p => p.id === psId)
    const flipbook = output.particleFlipbook as any
    // Surface maps: the emitter draws the unlit base colour, lit by the scene, with the normal and ORM
    // maps, their factors at 1 so the maps' roughness and metallic land as baked.
    const surface = output.outputs?.surface as { albedo?: string; normal?: string; orm?: string } | undefined
    const mapId = (file?: string) => (file ? creatorIds.texture(meta.id, file) : null)
    const albedoId = mapId(surface?.albedo), normalId = mapId(surface?.normal), ormId = mapId(surface?.orm)
    const surfaced = !!(albedoId && normalId && ormId)
    // Six-way lightmaps: the emitter is lit by them (smoke that glows on the side facing the light).
    const sixWay = output.outputs?.sixWay as { positive?: string; negative?: string } | undefined
    const posId = mapId(sixWay?.positive), negId = mapId(sixWay?.negative)
    // Several views baked (a plume from the side and from above): the camera-facing billboard draws the nearest.
    const views = parseViews({ ...(output.views ?? {}), randomYaw: 0 })
    const tw = Number((output as { tileWidth?: unknown }).tileWidth), th = Number((output as { tileHeight?: unknown }).tileHeight)
    const tileAspect = tw > 0 && th > 0 ? Math.round((tw / th) * 1e4) / 1e4 : 1
    const ours = new Set([flipId, ...textureIds, ...(prev?.textureIds ?? [])])
    const draw = (render: ParticleSystemAsset['system']['emitters'][number]['render'], fresh: boolean) => {
      const wasSurfaced = !!render.ormTextureId && render.textureId !== flipId
      render.textureId = surfaced ? albedoId : flipId
      render.normalTextureId = surfaced ? normalId : null
      render.ormTextureId = surfaced ? ormId : null
      if (surfaced) { render.lit = true; render.roughness = 1; render.metallic = 1 }
      else if (wasSurfaced) { render.roughness = 1; render.metallic = 0 }
      render.flipbook = { ...render.flipbook, ...flipbook }
      // The lightmaps the sync set last time (its own textures), so a bake without them can take them back.
      const hadSixWay = !!render.sixWayPositiveTextureId && ours.has(render.sixWayPositiveTextureId)
      if (posId && negId) {
        render.sixWayPositiveTextureId = posId
        render.sixWayNegativeTextureId = negId
        // Lit by them on the first bake that has them; a later one keeps what was chosen in Studio since.
        if (fresh || !hadSixWay) { render.lit = true; render.shading = 'sixWay' }
      } else if (hadSixWay) {
        delete render.sixWayPositiveTextureId
        delete render.sixWayNegativeTextureId
        if (render.shading === 'sixWay') delete render.shading
      }
      // Each particle turns the views by a random yaw, so a cloud of plumes is not one plume repeated: kept as set.
      if (views) render.views = { ...views, randomYaw: render.views?.randomYaw ?? DEFAULT_VIEW_RANDOM_YAW }
      else delete render.views
      // A tall or wide tile draws as a tall or wide card (the size its longer side), not squashed square.
      if (tileAspect !== 1 && !views) render.aspect = tileAspect
      else delete render.aspect
    }
    let asset: ParticleSystemAsset | null = null
    if (existing) {
      // Only what the Creator owns changes: the atlases on the emitters drawing one of its textures.
      // Anything set here (spawn rate, colour over life, more emitters) survives the next bake.
      asset = structuredClone(existing)
      asset.name = meta.name
      for (const e of asset.system.emitters) if (e.render.textureId && ours.has(e.render.textureId)) draw(e.render, false)
    }

    const materialIds = this.putDecalMaterials(meta, output.outputs?.decal as DecalSidecar | undefined)
    for (const id of prev?.materialIds ?? [])
      if (!materialIds.includes(id) && !this.host.isUsed('material', id)) this.host.removeMaterial(id)

    const link: CreatorLink = {
      kind: 'fx', name: meta.name, revision: meta.revision, folder, spriteEffectId: sfxId,
      ...(asset ? { particleSystemId: psId } : {}), materialIds, textureIds,
    }
    this.links = { ...this.links, [meta.id]: link }
    this.publishPins()
    this.host.commitSpriteEffect(effect)
    if (asset) this.host.commitParticleSystem(asset)
    this.host.texturesChanged()
    return link
  }

  // --- world --------------------------------------------------------------------------------------

  private async upsertWorld(meta: CreatorAssetMeta, files: CreatorFile[], prev: CreatorLink | undefined): Promise<CreatorLink | null> {
    // The splat and weight maps are not textures anyone draws with: Import world reads them straight
    // from the library into a landscape's paint masks. Registered, they would be 4-16 more large images
    // in every project, each re-uploaded on every re-sync.
    const images = files.filter(f => /^image\/(png|jpeg|webp)$/.test(f.mime) && !isWorldImportData(f.name))
    if (!images.length) return null
    const folder = creatorFolder('world', meta.name)
    const textureIds: string[] = []
    for (const f of images) {
      const id = creatorIds.texture(meta.id, f.name)
      const label = f.name.replace(/^.*?_/, '').replace(/\.(png|jpe?g|webp)$/i, '').replace(/_/g, ' ')
      // A surface's maps repeat over the ground; the heightmap and the data masks cover it once.
      const wrapping = isWorldSurfaceMap(f.name) ? 'repeat' : 'clamp'
      await this.putTexture(id, f, { mipMap: true, wrapping }, `${meta.name} ${label}`)
      textureIds.push(id)
    }
    await this.dropTextures((prev?.textureIds ?? []).filter(id => !textureIds.includes(id) && !this.host.isUsed('texture', id)))

    // The world as a landscape: its shape, the landscape material of its surfaces, a material per surface.
    let made: { landscapeGeometryId?: string; terrainMaterialId?: string; materialIds: string[] } = { materialIds: [] }
    try {
      const world = await loadWorld(entriesFromBlobs(files), { name: meta.name, sidecar: meta.sidecar })
      const exportHash = (meta.sidecar?.output as { exportHash?: unknown } | undefined)?.exportHash
      const lookFile = files.find(f => f.name === WORLD_MATERIAL_FILE)
      const material = lookFile ? readLandscapeMaterialFile(JSON.parse(await lookFile.blob.text())) : null
      const synced = new Set(images.map(f => f.name))
      const products = worldProducts(meta, world, {
        geometry: this.host.landscapeGeometries().find(g => g.id === creatorIds.landscapeGeometry(meta.id)),
        terrainMaterial: this.host.terrainMaterials().find(t => t.id === creatorIds.terrainMaterial(meta.id)),
        materials: this.host.materials(), exportHash: typeof exportHash === 'string' ? exportHash : undefined,
      }, { material, textureOf: file => (synced.has(file) ? creatorIds.texture(meta.id, file) : null) })
      // Surfaces first, the landscape material over them, then the shape, which rebases the landscapes following it.
      for (const m of products.materials) this.host.putMaterial(m)
      this.host.putTerrainMaterial(products.terrainMaterial)
      this.host.commitLandscapeGeometry(products.geometry)
      made = { landscapeGeometryId: products.geometry.id, terrainMaterialId: products.terrainMaterial.id, materialIds: products.materials.map(m => m.id) }
    } catch (e) {
      Logger.warn(`"${meta.name}": its heights could not be read as a landscape (${e instanceof Error ? e.message : e})`, 'Creator')
    }
    // Surfaces the previous revision had and this one does not.
    for (const id of prev?.materialIds ?? [])
      if (!made.materialIds.includes(id) && !this.host.isUsed('material', id, new Set(made.terrainMaterialId ? [`terrainMaterial:${made.terrainMaterialId}`] : []))) this.host.removeMaterial(id)
    const link: CreatorLink = {
      kind: 'world', name: meta.name, revision: meta.revision, folder, materialIds: made.materialIds, textureIds,
      ...(made.landscapeGeometryId ? { landscapeGeometryId: made.landscapeGeometryId } : {}),
      ...(made.terrainMaterialId ? { terrainMaterialId: made.terrainMaterialId } : {}),
    }
    this.links = { ...this.links, [meta.id]: link }
    this.publishPins()
    this.host.texturesChanged()
    return link
  }

  // --- motion -------------------------------------------------------------------------------------

  private async upsertMotion(meta: CreatorAssetMeta, files: CreatorFile[]): Promise<CreatorLink | null> {
    const output = (meta.sidecar?.output ?? {}) as { anim?: string; rig?: string }
    const file = files.find(f => f.name === output.anim) ?? files.find(f => f.name.endsWith('.anim.json'))
    if (!file) return null
    const data = JSON.parse(await file.blob.text()) as { clips?: StoredClip[]; sourceSkin?: StoredSkin; rigName?: string }
    if (!data.clips?.length || !data.sourceSkin) return null
    const id = creatorIds.animation(meta.id)
    const rig = this.host.ensureRig(data.sourceSkin, data.rigName ?? output.rig ?? 'Rig')
    const existing = this.host.animations().find(a => a.id === id)
    // The clip is the Creator's, all but its events; anything else on the asset (its thumbnail) survives
    // the next bake too.
    const asset: AnimationAsset = {
      ...(existing ?? {}), id, name: meta.name,
      // The motion's clip takes the motion's name; another (its face clip, `<name> face`) keeps its own.
      clips: keepClipEvents(data.clips.map((c, i) => (i === 0 ? { ...c, name: meta.name } : c)), existing?.clips),
      sourceSkin: data.sourceSkin, rigId: rig?.id, sourceFile: file.name,
    }
    this.host.putAnimation(asset)
    if (rig) this.host.linkAnimationToRig(rig.id, id)
    const link: CreatorLink = { kind: 'motion', name: meta.name, revision: meta.revision, folder: creatorFolder('motion', meta.name), animationId: id, materialIds: [], textureIds: [] }
    this.links = { ...this.links, [meta.id]: link }
    this.publishPins()
    return link
  }

  // --- character ----------------------------------------------------------------------------------

  private async upsertCharacter(meta: CreatorAssetMeta, files: CreatorFile[], prev: CreatorLink | undefined): Promise<CreatorLink | null> {
    const output = (meta.sidecar?.output ?? {}) as { anim?: string; poses?: string }
    const animFile = files.find(f => f.name === output.anim) ?? files.find(f => f.name.endsWith('.anim.json'))
    if (!animFile) return null
    const data = JSON.parse(await animFile.blob.text()) as { clips?: StoredClip[]; sourceSkin?: StoredSkin; rigName?: string }
    if (!data.sourceSkin) return null
    const rig = this.host.ensureRig(data.sourceSkin, data.rigName ?? meta.name)
    const animationIds: string[] = []
    for (const clip of data.clips ?? []) {
      const id = creatorIds.characterClip(meta.id, clip.name)
      if (animationIds.includes(id)) continue
      const existing = this.host.animations().find(a => a.id === id)
      this.host.putAnimation({
        ...(existing ?? {}), id, name: clip.name, clips: keepClipEvents([clip], existing?.clips),
        sourceSkin: data.sourceSkin, rigId: rig?.id, sourceFile: `${meta.name} (Creator)`,
      })
      if (rig) this.host.linkAnimationToRig(rig.id, id)
      animationIds.push(id)
    }
    // Clips the previous revision had and this one dropped (deleted or hidden in the Creator).
    for (const id of prev?.animationIds ?? [])
      if (!animationIds.includes(id) && !this.host.isUsed('animation', id)) this.host.removeAnimation(id)

    // Older Creator revisions exported the character's poses as one pose library beside its clips. Poses are
    // Pose assets of their own now, so a revision without the file retires the library -- unless a state
    // still holds one of its poses: then it is kept, and checked again on the next revision.
    let poseAssetId: string | undefined
    const posesFile = files.find(f => f.name === output.poses) ?? files.find(f => f.name.endsWith('.poses.json'))
    if (posesFile) {
      const p = JSON.parse(await posesFile.blob.text()) as { name?: string; poses?: PoseAsset['poses'] }
      poseAssetId = creatorIds.poseAsset(meta.id)
      this.host.putPoseAsset({ id: poseAssetId, name: p.name ?? `${meta.name} Poses`, ...(rig ? { rigId: rig.id } : {}), poses: p.poses ?? [] })
    } else if (prev?.poseAssetId) {
      if (this.host.isUsed('pose', prev.poseAssetId)) poseAssetId = prev.poseAssetId
      else this.host.removePoseAsset(prev.poseAssetId)
    }

    // The character's model, on the clips' rig: the skinned .glb a character rigged in the Creator wrote, or the
    // files an uploaded one came as (kept by the Creator, named by the sidecar), imported as Studio's Import does.
    // Its parts wear the Creator materials the character maps (upsertMaterial), else ones made from the file.
    const out = (meta.sidecar?.output ?? {}) as { model?: string; source?: string[]; materials?: Record<string, string>; studioSource?: { projectId?: string } }
    // A character the Creator made from one of THIS project's models brings its clips back, never the model again.
    const fromHere = out.studioSource?.projectId === this.projectId
    const modelFile = !fromHere && out.model ? files.find(f => f.name === out.model) : undefined
    const sourceFiles = !fromHere && !modelFile && out.source?.length ? await getCreatorFiles(meta.id, out.source) : []
    const bundle = modelFile ? [modelFile] : sourceFiles
    const modelKey = JSON.stringify([bundle.map(f => `${f.name}:${f.blob.size}`), out.materials ?? {}])
    const keepModel = !!prev?.modelId && prev.modelKey === modelKey && (prev.syncVersion ?? 1) >= syncVersionOf('character')
      && this.host.models().some(m => m.id === prev.modelId)
    const model = bundle.length && rig && !keepModel ? await this.upsertCharacterModel(meta, bundle, rig.id, prev, out.materials ?? {}) : null

    // Its wrinkles (the Creator's Face tab): the maps as textures, a face that is the Standard one with them, made the
    // skeleton's default face (unless the project gave it another).
    const face = await this.syncCharacterFace(meta, out as CharacterSidecarFace, rig?.id ?? null, prev)

    const modelTextures = model?.textureIds ?? (keepModel ? (prev?.textureIds ?? []).filter(t => !prev?.faceTextureIds?.includes(t)) : [])
    const link: CreatorLink = {
      kind: 'character', name: meta.name, revision: meta.revision, folder: creatorFolder('character', meta.name),
      animationIds, ...(poseAssetId ? { poseAssetId } : {}),
      ...(face.faceId ? { faceId: face.faceId, faceTextureIds: face.textureIds } : {}),
      ...(model ? { modelId: model.modelId, instanceIds: model.instanceIds, modelKey }
        : keepModel && prev ? { modelId: prev.modelId, instanceIds: prev.instanceIds, modelKey } : {}),
      ...(rig ? { rigId: rig.id } : {}),
      materialIds: model?.materialIds ?? (keepModel ? prev?.materialIds ?? [] : []),
      textureIds: [...new Set([...modelTextures, ...face.textureIds])],
    }
    this.links = { ...this.links, [meta.id]: link }
    this.publishPins()
    if (model) {
      this.host.commitModel(model.asset)
      this.retireDroppedMaterials(prev, model.materials, model.modelId)
      this.host.texturesChanged()
    }
    // A skeleton edited in the Creator is another rig: the one the previous revision made goes when nothing uses it.
    if (prev?.rigId && rig && prev.rigId !== rig.id && this.host.removeRig && !this.host.isUsed('rig', prev.rigId)) this.host.removeRig(prev.rigId)
    return link
  }

  /**
   * A character's wrinkles as Studio runs them: the wrinkle map and region mask the sidecar names (files of the
   * character, public or kept with its upload) as textures, the face `creatorIds.face` = the Standard face plus them,
   * over the normal map of the Creator material its `base` names. No wrinkles (or no skeleton): the face goes.
   */
  private async syncCharacterFace(meta: CreatorAssetMeta, out: CharacterSidecarFace, rigId: string | null, prev: CreatorLink | undefined):
      Promise<{ faceId?: string; textureIds: string[] }> {
    const w = parseFaceWrinkles(out.face?.wrinkles)
    const faceId = creatorIds.face(meta.id)
    const dropFace = async () => {
      if (!prev?.faceId) return
      if (prev.rigId) this.host.setRigFace?.(prev.rigId, null, prev.faceId)
      this.host.removeFace?.(prev.faceId)
      const stillUsed = this.host.referencedTextures(new Set())
      await this.dropTextures((prev.faceTextureIds ?? []).filter(t => !stillUsed.has(t)))
    }
    if (!w || !rigId || !this.host.putFace) { await dropFace(); return { textureIds: [] } }
    const ids = new Map<string, string>()
    for (const f of await getCreatorFiles(meta.id, [w.normal, ...(w.mask ? [w.mask] : [])])) {
      const id = creatorIds.texture(meta.id, `face_${f.name}`)
      await this.putTexture(id, f, { colorSpace: 'linear', wrapping: 'repeat' }, `${meta.name} ${f.name === w.normal ? 'Wrinkles' : 'Wrinkle Regions'}`)
      ids.set(f.name, id)
    }
    const normal = ids.get(w.normal)
    if (!normal) { await dropFace(); return { textureIds: [] } }
    const matId = w.base ? out.materials?.[w.base] : undefined
    const worn = matId ? this.host.materials().find(m => m.id === creatorIds.material(matId, 'mat')) : undefined
    const base = worn?.material?.textures?.normalMap as string | undefined
    const mask = w.mask ? ids.get(w.mask) : undefined
    this.host.putFace({
      version: 2, id: faceId, name: `${meta.name} Face`, extends: STANDARD_FACE_ID, controls: {},
      wrinkles: { normal, ...(mask ? { mask } : {}), ...(base ? { base } : {}), regions: w.regions, ...(w.strength !== undefined ? { strength: w.strength } : {}) },
    })
    if (prev?.rigId && prev.faceId && prev.rigId !== rigId) this.host.setRigFace?.(prev.rigId, null, prev.faceId)
    this.host.setRigFace?.(rigId, faceId, faceId)
    const textureIds = [...ids.values()]
    const stillUsed = this.host.referencedTextures(new Set())
    await this.dropTextures((prev?.faceTextureIds ?? []).filter(t => !textureIds.includes(t) && !stillUsed.has(t)))
    this.host.texturesChanged()
    return { faceId, textureIds }
  }

  /**
   * The model of a character rigged in the Creator: its .glb through the importer the Import button uses, a material
   * per material it names (each worn through the model's own instance), on `rigId`. The asset to commit, and its ids.
   */
  private async upsertCharacterModel(meta: CreatorAssetMeta, bundle: CreatorFile[], rigId: string, prev: CreatorLink | undefined,
                                     mapped: Record<string, string> = {}) {
    const modelId = creatorIds.model(meta.id)
    const tm = TextureManager.Instance
    const before = new Set(tm.textures.keys())
    const { root, materialNames } = await parseBundleToRoot(bundle.map(asFile), meta.name)
    this.fileParsedTextures(before)
    await awaitSubtreeTexturesReady(root)
    // The Creator materials the character maps, synced first (they are assets of their own, in any order).
    const creatorMaterials = new Map<string, MaterialAsset>()
    for (const [name, assetId] of Object.entries(mapped)) {
      const mat = await this.ensureCreatorMaterial(assetId)
      if (mat) creatorMaterials.set(`mat_${name}`, mat)
    }
    // Material ids carry a `mat_` part: a character's clips are `cr_<cid>_<clip>` too.
    const { materials, worn, instanceIds } = this.wearCreatorMaterials(meta, [root], modelId,
      node => `mat_${materialNames?.get(node) ?? node.name ?? 'Part'}`, undefined, part => part.replace(/^mat_/, ''), creatorMaterials)
    const existing = this.host.models().find(m => m.id === modelId) ?? null
    const asset = flattenModelAsset(await buildModelAsset(root, [...worn.values()].map(m => m.id), existing?.thumbnail ?? '', modelId, [], undefined, existing))
    asset.name = meta.name
    asset.rigId = rigId
    const textureIds = new Set<string>([...materials.values()].flatMap(m => materialAssetTextureIds(m)))
    const stillUsed = this.host.referencedTextures(new Set([modelId, ...[...materials.values()].map(m => m.id), ...instanceIds]))
    const strays = [...tm.textures.keys()].filter(id => !before.has(id) && !textureIds.has(id) && !stillUsed.has(id))
    const old = (prev?.textureIds ?? []).filter(id => !textureIds.has(id) && !stillUsed.has(id))
    await this.dropTextures([...strays, ...old])
    return { asset, modelId, materials, instanceIds, materialIds: [...materials.values()].map(m => m.id), textureIds: [...textureIds] }
  }

  // --- pose ---------------------------------------------------------------------------------------

  /**
   * A Creator Pose asset: `<stem>.pose.json` = `{ name, rigName, sourceSkin, poses: [{ id, name, bones }] }`,
   * bones already in Studio's pose convention (deltas from rest, by bone name). It becomes a pose asset
   * holding that one pose, on the rig its skeleton already is in the project (or a new one).
   *
   * Both ids are fixed (creatorIds.pose / poseEntry): an animator state holds `{ assetId, poseId }`, so a
   * re-sync -- and the Creator renaming the pose -- must land on the same pair.
   */
  private async upsertPose(meta: CreatorAssetMeta, files: CreatorFile[]): Promise<CreatorLink | null> {
    const output = (meta.sidecar?.output ?? {}) as { pose?: string }
    const file = files.find(f => f.name === output.pose) ?? files.find(f => f.name.endsWith('.pose.json'))
    if (!file) return null
    const data = JSON.parse(await file.blob.text()) as { name?: string; rigName?: string; sourceSkin?: StoredSkin; poses?: PoseAsset['poses'] }
    const pose = data.poses?.[0]
    if (!pose) return null
    const rig = data.sourceSkin ? this.host.ensureRig(data.sourceSkin, data.rigName ?? meta.name) : null
    const poseAssetId = creatorIds.pose(meta.id)
    this.host.putPoseAsset({
      id: poseAssetId, name: meta.name, ...(rig ? { rigId: rig.id } : {}),
      poses: [{ ...pose, id: creatorIds.poseEntry(meta.id), name: meta.name, bones: pose.bones ?? [] }],
    })
    const link: CreatorLink = {
      kind: 'pose', name: meta.name, revision: meta.revision, folder: creatorFolder('pose', meta.name),
      poseAssetId, materialIds: [], textureIds: [],
    }
    this.links = { ...this.links, [meta.id]: link }
    this.publishPins()
    return link
  }

  // --- deletion -----------------------------------------------------------------------------------

  /** The Creator deleted the asset: drop it from the project, or keep what the project still uses. */
  private async retire(id: string, link: CreatorLink): Promise<void> {
    // The asset's own parts referring to each other (its model to its materials) are not a use.
    const own = new Set([
      ...(link.modelId ? [`model:${link.modelId}`] : []), ...(link.particleSystemId ? [`particleSystem:${link.particleSystemId}`] : []),
      ...(link.spriteEffectId ? [`spriteEffect:${link.spriteEffectId}`] : []),
      ...link.materialIds.map(m => `material:${m}`), ...(link.instanceIds ?? []).map(m => `material:${m}`),
      ...(link.landscapeGeometryId ? [`landscapeGeometry:${link.landscapeGeometryId}`] : []),
      ...(link.terrainMaterialId ? [`terrainMaterial:${link.terrainMaterialId}`] : []),
    ])
    const used = (link.modelId && this.host.isUsed('model', link.modelId, own))
      || (link.animationId && this.host.isUsed('animation', link.animationId, own))
      || (link.animationIds ?? []).some(a => this.host.isUsed('animation', a, own))
      || (link.poseAssetId && this.host.isUsed('pose', link.poseAssetId, own))
      || (link.particleSystemId && this.host.isUsed('particleSystem', link.particleSystemId, own))
      || (link.spriteEffectId && this.host.isUsed('spriteEffect', link.spriteEffectId, own))
      || link.materialIds.some(m => this.host.isUsed('material', m, own))
      || (link.instanceIds ?? []).some(m => this.host.isUsed('material', m, own))
      || (link.landscapeGeometryId && this.host.isUsed('landscapeGeometry', link.landscapeGeometryId, own))
      || (link.terrainMaterialId && this.host.isUsed('terrainMaterial', link.terrainMaterialId, own))
      || link.textureIds.some(t => this.host.isUsed('texture', t, own))
    if (used) {
      this.links = { ...this.links, [id]: { ...link, removed: true, folder: `${REMOVED_FOLDER}/${link.name}` } }
      Logger.warn(`"${link.name}" was deleted in Cleo Creator; this project still uses it, so it is kept in ${REMOVED_FOLDER}.`, 'Creator')
    } else {
      if (link.modelId) this.host.removeModel(link.modelId)
      if (link.particleSystemId) this.host.removeParticleSystem(link.particleSystemId)
      if (link.spriteEffectId) this.host.removeSpriteEffect(link.spriteEffectId)
      if (link.animationId) this.host.removeAnimation(link.animationId)
      for (const a of link.animationIds ?? []) this.host.removeAnimation(a)
      if (link.poseAssetId) this.host.removePoseAsset(link.poseAssetId)
      if (link.landscapeGeometryId) this.host.removeLandscapeGeometry(link.landscapeGeometryId)
      if (link.terrainMaterialId) this.host.removeTerrainMaterial(link.terrainMaterialId)
      if (link.faceId) { if (link.rigId) this.host.setRigFace?.(link.rigId, null, link.faceId); this.host.removeFace?.(link.faceId) }
      for (const m of link.instanceIds ?? []) this.host.removeMaterial(m)
      for (const m of link.materialIds) this.host.removeMaterial(m)
      await this.dropTextures(link.textureIds)
      const { [id]: _, ...rest } = this.links
      this.links = rest
      Logger.info(`"${link.name}" was deleted in Cleo Creator and removed from this project.`, 'Creator')
    }
    this.publishPins()
    this.host.texturesChanged()
    await this.saveLinks()
    scheduleProjectDirectory()
  }

  // --- helpers ------------------------------------------------------------------------------------

  /** Register (or replace) a texture under a fixed id, from a file of the asset. */
  private async putTexture(id: string, file: CreatorFile, config: Record<string, unknown>, name: string): Promise<void> {
    // The stored record goes first: persistTextures skips an id it already holds, so a replaced texture
    // would otherwise only live in memory until the next reload brought the old one back.
    await deleteTextures([id])
    const tm = TextureManager.Instance
    tm.removeTexture(id)
    if (this.applyingFolder) placeAssetsIn(this.applyingFolder, 'texture', [id])
    tm.addTextureFromFile(asFile(file), config as any, id)
    this.names.set(id, name)
  }

  /**
   * The textures a .glb parse just registered (every id not in `before`), filed in the asset's folder: placed if the
   * explorer has not indexed them yet, moved there once if it already has (a render while the parse awaited).
   */
  private fileParsedTextures(before: ReadonlySet<string>): void {
    if (!this.applyingFolder) return
    const fresh = [...TextureManager.Instance.textures.keys()].filter(id => !before.has(id))
    if (fresh.length) relocateAssets(this.applyingFolder, 'texture', fresh)
  }

  private async dropTextures(ids: string[]): Promise<void> {
    if (!ids.length) return
    await deleteTextures(ids)
    for (const id of ids) { TextureManager.Instance.removeTexture(id); this.names.delete(id) }
    this.host.forgetTextures(ids)
  }

  private async saveLinks(): Promise<void> {
    try { await idbSet(scoped(LINKS_KEY), this.links) }
    catch (e) { Logger.warn(`Could not store the Creator links: ${e}`, 'Creator') }
  }

  /** Tell the explorer where every synced asset lives, what its textures are called, and which are frozen. */
  private publishPins(): void {
    const folders = new Map<string, string>()
    const frozen = new Set<string>()
    const known = this.settings !== null
    for (const [cid, link] of Object.entries(this.links)) {
      const still = !known || link.removed || this.receiving(cid)
      const put = (kind: AssetKind, id: string | undefined) => {
        if (!id) return
        folders.set(pinKey(kind, id), link.folder)
        if (!still) frozen.add(pinKey(kind, id))
      }
      put('model', link.modelId)
      put('particleSystem', link.particleSystemId)
      put('spriteEffect', link.spriteEffectId)
      put('animation', link.animationId)
      for (const a of link.animationIds ?? []) put('animation', a)
      put('pose', link.poseAssetId)
      put('landscapeGeometry', link.landscapeGeometryId)
      put('terrainMaterial', link.terrainMaterialId)
      for (const m of link.materialIds) put('material', m)
      for (const t of link.textureIds) { put('texture', t); put('image', t) }
    }
    setCreatorPins({ folders, names: new Map(this.names), frozen, linked: known ? isProjectLinked(this.settings, this.projectId) : null })
    this.host.nameTextures(this.names)
  }
}

/** The random yaw (± degrees) a multi-view Creator effect's particles start with: every way round. */
export const DEFAULT_VIEW_RANDOM_YAW = 180

/** A foliage sidecar's `output.materials` entry: the parts that wear the material and its own surface values. */
interface FoliageSidecarMaterial { name?: string; parts?: string[]; roughness?: number; metallic?: number }

/** The sidecar entry for mesh part `part`: the one listing it, else (older sidecars, without `parts`) by name. */
export function sidecarMaterialOf(list: readonly FoliageSidecarMaterial[] | undefined, part: string): FoliageSidecarMaterial | undefined {
  return list?.find(m => m.parts?.includes(part)) ?? list?.find(m => m.name === part)
}

/**
 * A Creator material whose roughness and metallic live in its ORM map carries factors of 1 (glTF multiplies them
 * in; the engine reads the map alone). A far LOD level drops that map (lodTextures.ts DISTANT_LOD_SLOTS) and falls
 * back to the factors, which drew the bark as polished metal: so the factors become the surface's own values, from
 * the sidecar -- or, for a sidecar from before it carried them, a dielectric (no Creator plant is metallic by default).
 * The map still decides wherever it is bound.
 */
export function withMapFallbacks(mat: Material, entry: FoliageSidecarMaterial | undefined): void {
  const props = (mat as any).properties as Map<string, unknown> | undefined
  if (!props) return
  if (props.get('hasMetallicMap')) props.set('metallic', typeof entry?.metallic === 'number' ? entry.metallic : 0)
  if (props.get('hasRoughnessMap') && typeof entry?.roughness === 'number') props.set('roughness', entry.roughness)
}

/** Every ModelNode at or below `root`. */
function modelNodesOf(root: Node): ModelNode[] {
  const out: ModelNode[] = []
  const walk = (n: Node) => { if (n instanceof ModelNode) out.push(n); for (const c of n.children) walk(c) }
  walk(root)
  return out
}
