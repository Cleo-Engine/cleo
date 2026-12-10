import { defaultDialogue, dialogueSampleIds, parseDialogue } from 'cleo'
import type { DialogueData, DialogueNode, Scene } from 'cleo'
import { cryptoRandomId } from './ids'

/**
 * A conversation or a set of barks as Studio keeps it: one `.dialogue` asset each (engine: src/audio/dialogue). A
 * Dialogue node EMBEDS a copy of what it plays and records `dialogueId` as the link, as a Music node does its music:
 * re-embedded into the nodes that link it when the asset is saved.
 */
export type DialogueAsset = { id: string; name: string; dialogue: DialogueData }

/** The drag payload a dialogue carries from the Assets panel onto a Dialogue node's slot. */
export const DIALOGUE_DRAG_MIME = 'text/cleo-dialogue'

export function buildDialogueAsset(name = 'Dialogue', id?: string): DialogueAsset {
  return { id: id ?? cryptoRandomId(), name, dialogue: defaultDialogue() }
}

export function readDialogueAsset(raw: any): DialogueAsset | null {
  if (!raw || typeof raw.id !== 'string') return null
  return { id: raw.id, name: typeof raw.name === 'string' && raw.name ? raw.name : 'Dialogue', dialogue: parseDialogue(raw.dialogue) }
}

export function dialogueAssetsSampleIds(list: readonly DialogueAsset[]): string[] {
  const out = new Set<string>()
  for (const d of list) for (const id of dialogueSampleIds(d.dialogue)) out.add(id)
  return [...out]
}

/** Copy a library dialogue onto a node and record the link (null unlinks, keeping the copy). */
export function linkDialogueToNode(node: DialogueNode, asset: DialogueAsset | null): void {
  node.dialogueId = asset ? asset.id : null
  if (asset) { node.dialogue = structuredClone(asset.dialogue); node.dialogueName = asset.name }
}

/** Push a saved dialogue into every Dialogue node of `scene` that links it. Returns how many took it. */
export function reembedDialogue(scene: Scene | null | undefined, asset: DialogueAsset): number {
  let n = 0
  for (const node of scene?.dialogues ?? []) {
    if (node.dialogueId !== asset.id) continue
    linkDialogueToNode(node, asset)
    n++
  }
  return n
}

/** Unlink every Dialogue node of `scene` from a deleted dialogue (each keeps the copy it plays). */
export function detachDialogue(scene: Scene | null | undefined, id: string): boolean {
  let changed = false
  for (const node of scene?.dialogues ?? []) if (node.dialogueId === id) { node.dialogueId = null; changed = true }
  return changed
}
