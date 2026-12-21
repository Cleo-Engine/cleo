import { Logger, parseInputMap, parseAudioProjectSettings } from 'cleo'
import { idbGet, idbSet, idbDelete, idbKeysByPrefix } from '@cleo/app-kit/utils/idb'
import { readModelLibrary, replaceModelLibrary, appendModelLibrary } from './modelStore'
import { readAnimationLibrary, replaceAnimationLibrary, appendAnimationLibrary } from './animationStore'
import { VfsIndex, EMPTY_VFS, withAncestors, repairVfs } from './vfs'
import { ProjectMeta } from './sceneStorage'
import { audioSettingsKey, inputMapKey, libKey, metaKey, projectSettingsKey, sceneKey, scenePrefix, vfsKey } from './storageKeys'
import { parseProjectSettings } from '../features/options/projectSettings'
import { getAllTextures, putTextures, deleteTextures, StoredTexture } from './textureStore'
import { getAllAudio, putAudio, deleteAudio, StoredAudio } from './audioStore'
import { deleteGiBakes, getAllGiBakes, putGiBake } from './giBakeStore'
import { deleteScans, listScans, putScan } from './scanStore'
import { planMerge, LocalState } from './bundleMerge'
import { createProject } from './projects'
import { activeProjectId } from './projectScope'
import { confirmDiscard } from '../features/unloadGuard'
import type { BundleData, BundleScan } from './bundle'
import { currentOrNoop } from '../features/loading/bootLoad'
import { reopenProject, switchProject } from '../features/projects/projectSwitch'

// Applies an imported bundle to local storage, then opens the project it went into. Both modes write
// straight to IndexedDB and let the project's load rebuild React/engine state: reconciling live state instead
// lets the debounced library-persistence resurrect pre-import data. A bundle written over (or merged into)
// the open project is written once that project is closed (projectSwitch's reopenProject), so nothing of it
// is still running to write over the import.
//
// Progress goes to the load on screen (features/loading), into the steps listed in IMPORT_WRITE_STEPS
// when the caller declared them; with no load, it goes nowhere. The project's load carries on from it.

/** The write steps a caller adds to its load before applying a bundle. */
export const IMPORT_WRITE_STEPS = [
  { id: 'libraries', label: 'Writing asset libraries', weight: 2 },
  { id: 'models', label: 'Writing models', weight: 3 },
  { id: 'scenes', label: 'Writing scenes', weight: 2 },
  { id: 'textures', label: 'Writing textures', weight: 3 },
  { id: 'audio', label: 'Writing audio', weight: 1 },
]

function audioToRecords(audio: BundleData['audio']): StoredAudio[] {
  return (audio ?? []).map(a => ({
    id: a.id,
    blob: new Blob([a.bytes], { type: a.mime }),
    mime: a.mime,
  }))
}

/**
 * A scan's payload as the scan store keeps it: the Blob it came as, or one over the bytes read back. A video's is typed
 * as its record says (`types`, by asset id): the bytes read back from a bundle have lost the type they were stored with.
 */
const scanBlob = (s: BundleScan, types?: ReadonlyMap<string, string>): Blob =>
  (s.bytes instanceof Blob ? s.bytes : new Blob([s.bytes], s.kind === 'video' && types?.get(s.id) ? { type: types.get(s.id) } : undefined))

/** Each video record's MIME type, by asset id. */
const videoTypes = (videos: readonly { id: string; source?: { format?: string } }[] | undefined): Map<string, string> =>
  new Map((videos ?? []).flatMap(v => (v.source?.format ? [[v.id, v.source.format] as [string, string]] : [])))

function texturesToRecords(textures: BundleData['textures']): StoredTexture[] {
  return textures.map(t => ({
    id: t.id,
    blob: new Blob([t.bytes], { type: t.mime }),
    mime: t.mime,
    config: t.config,
  }))
}

/**
 * Replace mode. A project bundle overwrites everything (scenes, libraries, VFS, textures, meta). An
 * asset pack keeps the local scenes/meta but overwrites the asset libraries + textures, and swaps the
 * asset portion of the VFS while preserving local scene entries/folders.
 */
export async function applyBundleReplace(bundle: BundleData, targetProjectId?: string): Promise<boolean> {
  // Into a project that is NOT open: written now, then opened.
  if (targetProjectId) {
    await writeBundleReplace(bundle, targetProjectId)
    return switchProject({ to: targetProjectId, confirm: null })
  }
  // Over the open project: written once it is closed, then opened again. No unsaved-work question here:
  // ImportBundleModal already asked the one that matters (Replace discards the project).
  return reopenProject({ prepare: () => writeBundleReplace(bundle, activeProjectId()) })
}

/** Write a bundle into project `pid`'s storage, replacing what it held. */
async function writeBundleReplace(bundle: BundleData, pid: string): Promise<void> {
  const isProject = bundle.manifest.kind === 'project'
  // The id is threaded through the key helpers explicitly: this may run while no project is open.
  const load = currentOrNoop()

  // Libraries + VFS. Both audio halves travel as RECORDS, unlike images/textures — a sample's settings
  // cannot be re-derived from a .wav, so without these a round trip would reset every sound to defaults.
  const libs = bundle.libraries
  const libraryWrites: [string, unknown][] = [
    ['materials', libs.materials], ['terrainMaterials', libs.terrainMaterials], ['templates', libs.templates],
    ['scripts', libs.scripts ?? []], ['animationFields', libs.animationFields ?? []],
    ['rigs', libs.rigs ?? []], ['tilesets', libs.tilesets ?? []], ['aiBrains', libs.aiBrains ?? []],
    ['particleSystems', libs.particleSystems ?? []], ['spriteEffects', libs.spriteEffects ?? []], ['motionDatabases', libs.motionDatabases ?? []], ['sequences', libs.sequences ?? []], ['surfaces', libs.surfaces ?? []], ['faces', libs.faces ?? []], ['musicAssets', libs.musicAssets ?? []], ['dialogueAssets', libs.dialogueAssets ?? []], ['spriteAnimAssets', libs.spriteAnimAssets ?? []], ['landscapeGeometries', libs.landscapeGeometries ?? []], ['animControllers', libs.animControllers ?? []],
    ['boneMasks', libs.boneMasks ?? []], ['poseAssets', libs.poseAssets ?? []],
    ['audioSources', libs.audioSources ?? []], ['soundSamples', libs.soundSamples ?? []],
    ['pointClouds', libs.pointClouds ?? []], ['splatAssets', libs.splatAssets ?? []],
    ['volumeScanAssets', libs.volumeScanAssets ?? []],
    ['videoAssets', libs.videoAssets ?? []],
  ]
  const libStep = load.step('libraries').start()
  for (let i = 0; i < libraryWrites.length; i++) {
    const [name, value] = libraryWrites[i]
    await idbSet(libKey(name as any, pid), value)
    libStep.progress(i + 1, libraryWrites.length)
  }
  libStep.done()
  const modelStep = load.step('models').start()
  // One record per asset — see modelStore. Animations the same way (animationStore), under the libraries' step.
  await replaceModelLibrary(libs.models, pid, (done, total) => modelStep.progress(done, total))
  if (libs.models.length) modelStep.done(); else modelStep.skip('none')
  await replaceAnimationLibrary(libs.animations ?? [], pid)

  if (isProject) {
    // Drop every existing scene blob, then write the bundle's. Must stay scoped: an unscoped scan wipes
    // every other project's scenes too.
    const stale = await idbKeysByPrefix(scenePrefix(pid))
    for (const key of stale) await idbDelete(key)
    const scenes = Object.entries(bundle.scenes)
    const sceneStep = load.step('scenes').start()
    for (let i = 0; i < scenes.length; i++) {
      await idbSet(sceneKey(scenes[i][0], pid), scenes[i][1])
      sceneStep.progress(i + 1, scenes.length)
    }
    sceneStep.done()

    const metas = bundle.manifest.sceneMetas ?? Object.keys(bundle.scenes).map(id => ({ id, name: id, updatedAt: Date.now() }))
    const meta: ProjectMeta = {
      version: 2,
      mainSceneId: bundle.manifest.mainSceneId ?? metas[0]?.id ?? '',
      openSceneId: bundle.manifest.openSceneId ?? bundle.manifest.mainSceneId ?? metas[0]?.id ?? '',
      scenes: metas,
      prefs: bundle.manifest.prefs,
    }
    await idbSet(metaKey(pid), meta)
    // A bundle is untrusted input; repairVfs guarantees the index Studio boots into is well-formed.
    await idbSet(vfsKey(pid), repairVfs(bundle.vfs).next)
    // Bindings are project-wide, so only a PROJECT bundle carries them. Absent means the exporting
    // project ran on the default map — and a replace must not leave the previous project's custom
    // bindings behind, so the stored map is cleared rather than kept. Through the tolerant reader: a
    // bundle is untrusted input.
    if (bundle.libraries.inputMap) await idbSet(inputMapKey(pid), parseInputMap(bundle.libraries.inputMap))
    else await idbDelete(inputMapKey(pid))
    // Engine/publish options: same rule (a replace must not inherit the previous project's options).
    if (bundle.libraries.projectSettings) await idbSet(projectSettingsKey(pid), parseProjectSettings(bundle.libraries.projectSettings))
    else await idbDelete(projectSettingsKey(pid))
    // The mixer and audio options: same rule.
    if (bundle.libraries.audioSettings) await idbSet(audioSettingsKey(pid), parseAudioProjectSettings(bundle.libraries.audioSettings))
    else await idbDelete(audioSettingsKey(pid))
  } else {
    // Asset pack: keep local scenes/meta; swap the asset entries of the VFS, keep local scene entries.
    const localVfs = (await idbGet<VfsIndex>(vfsKey(pid))) ?? EMPTY_VFS
    const merged: VfsIndex = {
      version: 1,
      folders: withAncestors([...localVfs.folders, ...bundle.vfs.folders]),
      entries: [...localVfs.entries.filter(e => e.kind === 'scene'), ...bundle.vfs.entries.filter(e => e.kind !== 'scene')],
    }
    await idbSet(vfsKey(pid), repairVfs(merged).next)
    load.step('scenes').skip('asset pack')
  }

  // Textures: wipe and rewrite from the bundle (within this project only).
  const texStep = load.step('textures').start(`${bundle.textures.length}`)
  const existing = (await getAllTextures(pid)).map(t => t.id)
  await deleteTextures(existing, pid)
  await putTextures(texturesToRecords(bundle.textures), pid)
  texStep.done(`${bundle.textures.length} written`)

  // Audio: same wipe-and-rewrite, scoped to this project.
  const audioStep = load.step('audio').start()
  const existingAudio = (await getAllAudio(pid)).map(a => a.id)
  await deleteAudio(existingAudio, pid)
  await putAudio(audioToRecords(bundle.audio), pid)
  if (bundle.audio?.length) audioStep.done(`${bundle.audio.length} written`); else audioStep.skip('none')

  // GI Volume bakes: the same wipe-and-rewrite. The boot after this import registers them.
  const existingBakes = (await getAllGiBakes(pid)).map(b => b.id)
  await deleteGiBakes(existingBakes, pid)
  for (const g of bundle.giBakes ?? []) await putGiBake(g.id, new Uint8Array(g.bytes), pid)

  // Scan payloads: the same wipe-and-rewrite, one at a time (each may be hundreds of megabytes).
  await deleteScans((await listScans(pid)).map(s => s.id), pid)
  const types = videoTypes(libs.videoAssets)
  for (const s of bundle.scans ?? []) await putScan(s.id, s.kind, scanBlob(s, types), pid)

  Logger.info(`Imported ${isProject ? 'project' : 'asset pack'} (replace)`, 'Studio')
}

/**
 * Import a bundle into a brand-new project, leaving the open one untouched, and switch to it.
 *
 * Asks about unsaved work first, and that is not the same question ImportBundleModal asked. Replace
 * overwrites the open project, so its unsaved edits were doomed either way; this mode leaves that
 * project's stored data alone, so the ONLY thing the switch destroys is what has not been saved yet.
 * Returns false when the user declined — nothing has been created in that case.
 */
export async function applyBundleAsNewProject(
  bundle: BundleData, name?: string, alreadyConfirmed = false,
): Promise<boolean> {
  // `alreadyConfirmed` is for a caller that asked EARLIER for a better reason: the examples gallery
  // asks before it downloads, so a decline does not cost a multi-megabyte fetch first.
  if (!alreadyConfirmed && !(await confirmDiscard('Switching to the imported project'))) return false
  const projectStep = currentOrNoop().step('project').start()
  const record = await createProject(name || bundle.manifest.projectName || 'Imported Project')
  projectStep.done(record.name)
  return applyBundleReplace(bundle, record.id)
}

/** Read the local state a merge needs to detect id/path/name collisions. */
async function readLocalState(): Promise<LocalState> {
  const [materials, terrainMaterials, templates, models, scripts, animationFields, animations, rigs, tilesets, aiBrains, animControllers, boneMasks, poseAssets, vfs, meta, storedTex, audioSources, soundSamples, storedAudio, particleSystems, sequences, surfaces, musicAssets, dialogueAssets, spriteAnimAssets, landscapeGeometries, faces, spriteEffects, motionDatabases, pointClouds, splatAssets, volumeScanAssets, videoAssets] = await Promise.all([
    idbGet<any[]>(libKey('materials')),
    idbGet<any[]>(libKey('terrainMaterials')),
    idbGet<any[]>(libKey('templates')),
    readModelLibrary(),
    idbGet<any[]>(libKey('scripts')),
    idbGet<any[]>(libKey('animationFields')),
    readAnimationLibrary(),
    idbGet<any[]>(libKey('rigs')),
    idbGet<any[]>(libKey('tilesets')),
    idbGet<any[]>(libKey('aiBrains')),
    idbGet<any[]>(libKey('animControllers')),
    idbGet<any[]>(libKey('boneMasks')),
    idbGet<any[]>(libKey('poseAssets')),
    idbGet<VfsIndex>(vfsKey()),
    idbGet<ProjectMeta>(metaKey()),
    getAllTextures(),
    idbGet<any[]>(libKey('audioSources')),
    idbGet<any[]>(libKey('soundSamples')),
    getAllAudio(),
    idbGet<any[]>(libKey('particleSystems')),
    idbGet<any[]>(libKey('sequences')),
    idbGet<any[]>(libKey('surfaces')),
    idbGet<any[]>(libKey('musicAssets')),
    idbGet<any[]>(libKey('dialogueAssets')),
    idbGet<any[]>(libKey('spriteAnimAssets')),
    idbGet<any[]>(libKey('landscapeGeometries')),
    idbGet<any[]>(libKey('faces')),
    idbGet<any[]>(libKey('spriteEffects')),
    idbGet<any[]>(libKey('motionDatabases')),
    idbGet<any[]>(libKey('pointClouds')),
    idbGet<any[]>(libKey('splatAssets')),
    idbGet<any[]>(libKey('volumeScanAssets')),
    idbGet<any[]>(libKey('videoAssets')),
  ])
  const textures = new Map<string, { size: number; mime: string }>()
  for (const t of storedTex) textures.set(t.id, { size: t.blob.size, mime: t.mime })
  const audio = new Map<string, { size: number; mime: string }>()
  for (const a of storedAudio) audio.set(a.id, { size: a.blob.size, mime: a.mime })
  return {
    materialIds: new Set((materials ?? []).map(m => m.id)),
    terrainMaterialIds: new Set((terrainMaterials ?? []).map(m => m.id)),
    templateIds: new Set((templates ?? []).map(t => t.id)),
    modelIds: new Set((models ?? []).map(m => m.id)),
    scriptIds: new Set((scripts ?? []).map(s => s.id)),
    animationFieldIds: new Set((animationFields ?? []).map(f => f.id)),
    animationIds: new Set((animations ?? []).map(a => a.id)),
    rigIds: new Set((rigs ?? []).map(r => r.id)),
    tilesetIds: new Set((tilesets ?? []).map(t => t.id)),
    aiBrainIds: new Set((aiBrains ?? []).map(b => b.id)),
    particleSystemIds: new Set((particleSystems ?? []).map(p => p.id)),
    spriteEffectIds: new Set((spriteEffects ?? []).map(e => e.id)),
    motionDatabaseIds: new Set((motionDatabases ?? []).map(d => d.id)),
    sequenceIds: new Set((sequences ?? []).map(q => q.id)),
    surfaceIds: new Set((surfaces ?? []).map(s => s.id)),
    faceIds: new Set((faces ?? []).map(f => f.id)),
    musicIds: new Set((musicAssets ?? []).map(m => m.id)),
    dialogueIds: new Set((dialogueAssets ?? []).map(d => d.id)),
    spriteAnimIds: new Set((spriteAnimAssets ?? []).map(a => a.id)),
    landscapeGeometryIds: new Set((landscapeGeometries ?? []).map(g => g.id)),
    pointCloudIds: new Set((pointClouds ?? []).map(p => p.id)),
    splatIds: new Set((splatAssets ?? []).map(s => s.id)),
    volumeScanIds: new Set((volumeScanAssets ?? []).map(v => v.id)),
    videoIds: new Set((videoAssets ?? []).map(v => v.id)),
    animControllerIds: new Set((animControllers ?? []).map(c => c.id)),
    boneMaskIds: new Set((boneMasks ?? []).map(m => m.id)),
    poseAssetIds: new Set((poseAssets ?? []).map(p => p.id)),
    sceneIds: new Set((meta?.scenes ?? []).map(s => s.id)),
    sceneNames: new Set((meta?.scenes ?? []).map(s => s.name)),
    textures,
    audio,
    audioSourceIds: new Set((audioSources ?? []).map(a => a.id)),
    soundSampleIds: new Set((soundSamples ?? []).map(s => s.id)),
    vfsPaths: new Set((vfs?.entries ?? []).map(e => e.path)),
    vfsFolders: new Set(vfs?.folders ?? []),
  }
}

/**
 * Merge mode. Colliding ids are re-minted (bundleMerge), imported assets/scenes/textures are appended to
 * the local ones, and the VFS gains the imported folders/entries. Writes to IndexedDB then reloads.
 */
export async function applyBundleMerge(bundle: BundleData, alreadyConfirmed = false): Promise<boolean> {
  // Merge keeps the open project and reloads into it, so unsaved edits are lost and the merged result
  // will not contain them. Asked before the first write: a declined merge must leave nothing behind.
  // `alreadyConfirmed`: the caller asked first, before putting its loading screen over the dialog.
  if (!alreadyConfirmed && !(await confirmDiscard('Merging into this project'))) return false
  // Written once the open project is closed, then it opens again with the merged result.
  return reopenProject({ prepare: () => writeBundleMerge(bundle) })
}

/** Merge a bundle into the open project's storage (it is closed while this runs, and opens after). */
async function writeBundleMerge(bundle: BundleData): Promise<void> {
  const load = currentOrNoop()
  const local = await readLocalState()
  const plan = planMerge(bundle, local)

  const append = async (key: string, incoming: any[]) => {
    const existing = (await idbGet<any[]>(key)) ?? []
    await idbSet(key, [...existing, ...incoming])
  }
  const appends: [string, any[]][] = [
    ['materials', plan.materials], ['terrainMaterials', plan.terrainMaterials], ['templates', plan.templates],
    ['scripts', plan.scripts], ['animationFields', plan.animationFields],
    ['rigs', plan.rigs], ['tilesets', plan.tilesets], ['aiBrains', plan.aiBrains],
    ['particleSystems', plan.particleSystems], ['spriteEffects', plan.spriteEffects], ['motionDatabases', plan.motionDatabases], ['sequences', plan.sequences], ['surfaces', plan.surfaces], ['faces', plan.faces], ['musicAssets', plan.musicAssets], ['dialogueAssets', plan.dialogueAssets], ['spriteAnimAssets', plan.spriteAnimAssets], ['landscapeGeometries', plan.landscapeGeometries], ['animControllers', plan.animControllers],
    ['boneMasks', plan.boneMasks], ['poseAssets', plan.poseAssets],
    ['audioSources', plan.audioSources], ['soundSamples', plan.soundSamples],
    ['pointClouds', plan.pointClouds], ['splatAssets', plan.splatAssets],
    ['volumeScanAssets', plan.volumeScanAssets],
    ['videoAssets', plan.videoAssets],
  ]
  const libStep = load.step('libraries').start()
  for (let i = 0; i < appends.length; i++) {
    await append(libKey(appends[i][0] as any), appends[i][1])
    libStep.progress(i + 1, appends.length)
  }
  libStep.done()
  const modelStep = load.step('models').start()
  await appendModelLibrary(plan.models, undefined, (done, total) => modelStep.progress(done, total))
  if (plan.models.length) modelStep.done(); else modelStep.skip('none')
  await appendAnimationLibrary(plan.animations)

  // Scenes (project bundles): write each blob, append its meta.
  const sceneStep = load.step('scenes').start()
  if (!plan.scenes.length) sceneStep.skip('none')
  if (plan.scenes.length) {
    for (let i = 0; i < plan.scenes.length; i++) {
      await idbSet(sceneKey(plan.scenes[i].meta.id), plan.scenes[i].data)
      sceneStep.progress(i + 1, plan.scenes.length)
    }
    sceneStep.done()
    const meta = (await idbGet<ProjectMeta>(metaKey()))
    if (meta) {
      meta.scenes = [...meta.scenes, ...plan.scenes.map(s => s.meta)]
      await idbSet(metaKey(), meta)
    }
  }

  // Textures: add the imported payloads (reused-identical ones were dropped by the plan).
  const texStep = load.step('textures').start()
  await putTextures(texturesToRecords(plan.textures))
  texStep.done(`${plan.textures.length} written`)
  // Audio payloads: same rule — reused-identical ones were dropped by the plan.
  const audioStep = load.step('audio').start()
  await putAudio(audioToRecords(plan.audio))
  audioStep.done(`${plan.audio.length} written`)
  // Scan payloads, under their records' ids (re-minted where they collided).
  const types = videoTypes(plan.videoAssets)
  for (const s of plan.scans) await putScan(s.id, s.kind, scanBlob(s, types))

  // VFS: union folders, append remapped entries.
  const vfs = (await idbGet<VfsIndex>(vfsKey())) ?? EMPTY_VFS
  const merged: VfsIndex = {
    version: 1,
    folders: withAncestors([...vfs.folders, ...plan.vfsFolders]),
    entries: [...vfs.entries, ...plan.vfsEntries],
  }
  await idbSet(vfsKey(), repairVfs(merged).next)

  Logger.info(`Imported ${bundle.manifest.kind} (merge)`, 'Studio')
}
