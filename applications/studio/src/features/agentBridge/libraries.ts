import { BASE_CLASS } from '../../utils/scripts'
import { formatBytes, formatCount, type ScanAsset } from '../../utils/scanAssets'
import { videoSummaryLine } from '../../utils/videoAssets'
import { openVideoDetails } from '../video/videoDetailsStore'
import type { BridgeHost } from './bridgeHost'

// The project's asset libraries by the kind names the tools use (applications/mcp/src/catalog.mjs
// ASSET_KINDS, which the Studio suite checks against this list): what asset_list lists and what workspace
// openAsset opens.

export interface LibraryItem { id: string; name: string; note?: string }

type Engine = BridgeHost['engine']

/** A scan's line: how many points or splats, and how big its payload is. */
const scanNote = (a: ScanAsset, unit: string) => `${formatCount(a.summary.count)} ${unit}, ${formatBytes(a.bytes)}`

/** A scan has no tab: it is seen through a node showing it, which is what opening one says. */
const noTab = (label: string, type: string, field: string) => () => {
  throw new Error(`A ${label} has no tab of its own: a ${type} node shows it (its ${field} is the asset's id; asset_list {"kind":"${type}","ids":true} lists them).`)
}

/** Open the skeleton (or, for face poses, the face) an asset is edited on. */
function openOnRig(e: Engine, kind: 'boneMask' | 'pose', label: string, asset: { id: string; name: string; rigId?: string; faceId?: string } | undefined) {
  if (asset?.rigId) {
    e.enterRigEditor(asset.rigId, undefined, 'skeleton')
    e.eventEmitter.emit('FOCUS_RIG_ASSET', { kind, id: asset.id })
  }
  else if (asset?.faceId) e.enterFaceEditor(asset.faceId)
  else throw new Error(`The ${label} "${asset?.name ?? ''}" names no skeleton to open it on.`)
}

export const LIBRARIES: Record<string, (e: Engine) => LibraryItem[]> = {
  template: e => e.templates.map(t => ({ id: t.id, name: t.name, note: t.variant ? 'variant' : undefined })),
  model: e => e.models.map(m => ({ id: m.id, name: m.name, note: m.rigId ? 'rigged' : undefined })),
  material: e => e.materials.map(m => ({ id: m.id, name: m.name, note: m.material?.type === 'basic' ? 'unlit' : m.material?.type })),
  terrainMaterial: e => e.terrainMaterials.map(m => ({ id: m.id, name: m.name })),
  script: e => e.scriptAssets.map(s => ({ id: s.id, name: s.name, note: s.kind === 'module' ? 'module' : `extends ${BASE_CLASS[s.baseType] ?? s.baseType}` })),
  animation: e => e.animations.map(a => ({ id: a.id, name: a.name })),
  animationField: e => e.animationFields.map(f => ({ id: f.id, name: f.name })),
  motionDatabase: e => e.motionDatabases.map(d => ({ id: d.id, name: d.name, note: `${d.database.entries.length} clip${d.database.entries.length === 1 ? '' : 's'}` })),
  animController: e => e.animControllers.map(c => ({ id: c.id, name: c.name })),
  rig: e => e.rigs.map(r => ({ id: r.id, name: r.name })),
  boneMask: e => e.boneMasks.map(m => ({ id: m.id, name: m.name, note: `${Object.keys(m.weights).length} bones${m.rigId ? ` of ${e.rigs.find(r => r.id === m.rigId)?.name ?? m.rigId}` : ''}` })),
  pose: e => e.poseAssets.map(p => ({ id: p.id, name: p.name, note: `${p.poses.length} pose${p.poses.length === 1 ? '' : 's'}: ${p.poses.slice(0, 6).map(x => x.name).join(', ')}` })),
  aiBrain: e => e.aiBrains.map(b => ({ id: b.id, name: b.name, note: b.kind })),
  particleSystem: e => e.particleSystems.map(s => ({ id: s.id, name: s.name })),
  spriteEffect: e => e.spriteEffects.map(s => ({ id: s.id, name: s.name, note: [s.effect.lighting === 'sixWay' ? 'six-way lit' : s.effect.lighting, s.effect.loop ? 'loops' : 'once', s.effect.stain && 'stain', s.creatorDefaults && 'from Cleo Creator'].filter(Boolean).join(', ') })),
  sequence: e => e.sequences.map(s => ({ id: s.id, name: s.name, note: `${s.sequence.duration.toFixed(1)} s` })),
  surface: e => e.surfaces.map(s => ({ id: s.id, name: s.name, note: [s.footsteps && 'footsteps', s.impacts && 'impacts'].filter(Boolean).join(', ') || 'silent' })),
  music: e => e.musicAssets.map(m => ({ id: m.id, name: m.name, note: `${m.music.tempo} bpm, ${m.music.sections.length} section${m.music.sections.length === 1 ? '' : 's'}` })),
  dialogue: e => e.dialogueAssets.map(d => ({ id: d.id, name: d.name, note: `${d.dialogue.lines.length} line${d.dialogue.lines.length === 1 ? '' : 's'}${d.dialogue.mode === 'random' ? ', barks' : ''}` })),
  sound: e => e.soundSamples.map(s => ({ id: s.id, name: s.name })),
  texture: e => e.textures.map(t => ({ id: t.id, name: t.name })),
  tileset: e => e.tilesets.map(t => ({ id: t.id, name: t.name })),
  face: e => e.faces.map(f => {
    const n = Object.keys(f.controls).length
    return { id: f.id, name: f.name, note: `${n} control${n === 1 ? '' : 's'}${f.extends ? `, extends ${e.faces.find(x => x.id === f.extends)?.name ?? f.extends}` : ''}` }
  }),
  pointCloud: e => e.pointClouds.map(a => ({ id: a.id, name: a.name, note: scanNote(a, 'points') })),
  splats: e => e.splatAssets.map(a => ({ id: a.id, name: a.name, note: scanNote(a, 'splats') })),
  volumeScan: e => e.volumeScanAssets.map(a => ({ id: a.id, name: a.name, note: `${a.summary.volume?.dims.join(' x ') ?? formatCount(a.summary.count)} voxels${a.summary.volume?.labels ? `, ${a.summary.volume.labels} labels` : ''}, ${formatBytes(a.bytes)}` })),
  video: e => e.videoAssets.map(a => ({ id: a.id, name: a.name, note: `${videoSummaryLine(a.summary)}${a.captions ? ', captions' : ''}, ${formatBytes(a.bytes)}` })),
  spriteAnim: e => e.spriteAnimAssets.map(a => ({ id: a.id, name: a.name, note: `${a.set.clips.length} clip${a.set.clips.length === 1 ? '' : 's'}${a.set.machine ? `, ${a.set.machine.states.length} states` : ''}` })),
}

/** Each kind's tab opener: Studio's own enter*Editor, focusing the tab when it is open already. */
export const OPENERS: Record<string, (e: Engine, id: string) => void> = {
  template: (e, id) => e.enterTemplateEditor(id),
  model: (e, id) => e.enterModelEditor(id),
  material: (e, id) => e.enterMaterialEditor(id),
  terrainMaterial: (e, id) => e.enterTerrainMaterialEditor(id),
  script: (e, id) => e.enterScriptEditor(id),
  animation: (e, id) => e.enterClipEditor(id),
  animationField: (e, id) => e.enterAnimationFieldEditor(id),
  motionDatabase: (e, id) => e.enterMotionDatabaseEditor(id),
  animController: (e, id) => e.openAnimController(id),
  rig: (e, id) => e.enterRigEditor(id),
  // Both are edited in the tab of the skeleton (or face) they are made for.
  boneMask: (e, id) => openOnRig(e, 'boneMask', 'bone mask', e.boneMasks.find(m => m.id === id)),
  pose: (e, id) => openOnRig(e, 'pose', 'pose asset', e.poseAssets.find(p => p.id === id)),
  aiBrain: (e, id) => e.enterAiBrainEditor(id),
  particleSystem: (e, id) => e.enterParticleSystemEditor(id),
  spriteEffect: (e, id) => e.enterSpriteEffectEditor(id),
  sequence: (e, id) => e.enterSequenceEditor(id),
  surface: (e, id) => { e.enterSurfaceEditor(id) },
  music: (e, id) => { e.enterMusicEditor(id) },
  dialogue: (e, id) => { e.enterDialogueEditor(id) },
  sound: (e, id) => e.enterSoundEditor(id),
  texture: (e, id) => e.enterTextureEditor(id),
  tileset: (e, id) => e.enterTilesetEditor(id),
  spriteAnim: (e, id) => { e.enterSpriteAnimEditor(id) },
  face: (e, id) => { e.enterFaceEditor(id) },
  pointCloud: noTab('point cloud', 'pointCloud', 'pointCloudId'),
  splats: noTab('Gaussian splats asset', 'splats', 'splatsId'),
  volumeScan: noTab('volume scan', 'volumeScan', 'volumeId'),
  // No tab: its details window (the video, what the file holds, its captions), as opening it in the Assets panel does.
  video: (_e, id) => openVideoDetails(id),
}
