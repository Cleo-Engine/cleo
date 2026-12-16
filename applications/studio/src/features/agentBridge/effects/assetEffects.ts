import { count, note, type Effect } from './effects'

// What changing a data asset or a material does to the application, for asset_write's and material_write's Effects:
// which scenes use it (their saved references), so the agent knows how far the change reaches before it plays any of
// them.

/** The scene reference list each asset kind is recorded in (utils/sceneStorage.ts SceneRefs). */
const REFS_KEY: Readonly<Record<string, string>> = {
  material: 'materialIds', terrainMaterial: 'terrainMaterialIds', tileset: 'tilesetIds', aiBrain: 'aiBrainIds',
  music: 'musicIds', dialogue: 'dialogueIds', particleSystem: 'particleSystemIds', sequence: 'sequenceIds',
  surface: 'surfaceIds', spriteAnim: 'spriteAnimIds', face: 'faceIds', spriteEffect: 'spriteEffectIds',
  animationField: 'animationFieldIds', template: 'templateIds',
}

export function assetUseEffects(
  kind: string, id: string, existed: boolean,
  scenes: readonly { name: string; refs?: Record<string, unknown> }[],
): Effect[] {
  const key = REFS_KEY[kind]
  if (!key || !existed) return []
  const using = scenes.filter(s => Array.isArray(s.refs?.[key]) && (s.refs![key] as string[]).includes(id)).map(s => s.name)
  if (!using.length) return [note('No saved scene uses it yet.')]
  return [note(`Used in ${count(using.length, 'scene')} (${using.slice(0, 5).join(', ')}${using.length > 5 ? '…' : ''}): each shows this version.`)]
}
