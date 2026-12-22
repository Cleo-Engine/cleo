import { committedVfs } from '../assets/VfsContext'
import { normalizeFolder, placeAssetsIn, relocateAssets } from '../../utils/vfsPlacements'
import { createRefusal } from '../../utils/assetRoots'
import { sleep } from './bridgeHost'
import type { AssetKind } from '../../utils/vfs'

// Where what the agent makes is filed in the Assets explorer. Every tool that creates an asset takes a `folder`
// ("/Characters/Player/Scripts"); without one the asset goes to its kind's folder below, never the project root:
// an application an agent builds must be as findable as one a person filed by hand. The placement is recorded BEFORE
// the asset joins its library (utils/vfsPlacements.ts), so the explorer's next reconcile indexes it straight into the
// folder, which it creates on the way.

/** The tool kinds (catalog.mjs) whose explorer kind is named otherwise. */
const EXPLORER_KIND: Record<string, AssetKind> = { sound: 'soundSample' }

/** Where an asset of each kind goes when the call names no folder. */
export const DEFAULT_FOLDERS: Record<string, string> = {
  script: '/Scripts',
  scene: '/Scenes',
  material: '/Materials',
  template: '/Templates',
  model: '/Models',
  texture: '/Textures',
  sound: '/Audio/Sounds',
  music: '/Audio/Music',
  dialogue: '/Audio/Dialogue',
  surface: '/Audio/Surfaces',
  aiBrain: '/AI',
  particleSystem: '/Effects',
  spriteEffect: '/Effects',
  sequence: '/Cinematics',
  spriteAnim: '/Sprites/Animations',
  tileset: '/Sprites/Tilesets',
  terrainMaterial: '/Landscape',
  animController: '/Animation',
  animationField: '/Animation',
  motionDatabase: '/Animation',
  animation: '/Animation',
  boneMask: '/Animation',
  pose: '/Animation',
  face: '/Animation/Faces',
  pointCloud: '/Scans',
  splats: '/Scans',
  volumeScan: '/Scans',
  video: '/Video',
}

export function explorerKind(kind: string): AssetKind {
  return (EXPLORER_KIND[kind] ?? kind) as AssetKind
}

/**
 * The folder a new asset goes to: the one asked for, else its kind's. The root itself is refused: what the
 * agent makes always has a folder.
 */
export function folderFor(kind: string, folder?: string | null): string {
  if (folder === undefined || folder === null || folder.trim() === '') return DEFAULT_FOLDERS[kind] ?? `/${kind}`
  const target = normalizeFolder(folder)
  if (target === '/')
    throw new Error(`Put the ${kind} in a folder, not the project root: e.g. "${DEFAULT_FOLDERS[kind] ?? '/Assets'}", or a feature's own folder such as "/Characters/Player".`)
  // Asset-source downloads and Cleo Creator's assets have roots of their own, which nothing new goes into.
  const refusal = createRefusal(target, committedVfs()?.externalRoots ?? [])
  if (refusal) throw new Error(refusal)
  return target
}

/** File a NEW asset (not yet in its library) in `folder`; returns the folder used. */
export function placeNew(kind: string, id: string, folder?: string | null): string {
  const target = folderFor(kind, folder)
  placeAssetsIn(target, explorerKind(kind), [id])
  return target
}

/** Move an asset that is in its library already to `folder` (once, on the explorer's next reconcile). */
export function moveTo(kind: string, id: string, folder: string): string {
  const target = folderFor(kind, folder)
  relocateAssets(target, explorerKind(kind), [id])
  return target
}

/** The explorer path of an asset, once its reconcile has indexed it (a few frames after it joins its library). */
export async function pathOf(kind: string, id: string, waitMs = 1500): Promise<string | undefined> {
  const k = explorerKind(kind)
  const end = Date.now() + waitMs
  for (;;) {
    const entry = committedVfs()?.vfs.entries.find(e => e.kind === k && e.assetId === id)
    if (entry) return entry.path
    if (Date.now() > end) return undefined
    await sleep(50)
  }
}

/** "filed in /X/Y.ext" for an answer, or a note that the explorer has not indexed it yet. */
export async function filedNote(kind: string, id: string): Promise<string> {
  const p = await pathOf(kind, id)
  return p ? `filed as ${p}` : 'filed (the explorer indexes it in a moment)'
}
