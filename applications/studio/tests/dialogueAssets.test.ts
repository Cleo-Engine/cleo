import { describe, it, expect } from 'vitest'
import { Scene, DialogueNode, parseDialogue } from 'cleo'
import { buildDialogueAsset, linkDialogueToNode, reembedDialogue, detachDialogue, dialogueAssetsSampleIds, readDialogueAsset } from '../src/utils/dialogueAssets'
import { kindOfExt, KIND_EXT } from '../src/utils/vfs'
import { edgesOfAsset } from '../src/utils/assetEdges'
import { collectPublishedSoundIds, collectReferencedDialogueIds } from '../src/utils/references'

/** The `.dialogue` asset kind in Studio: its file kind, its voices, linking into Dialogue nodes, and publishing them. */

const intro = () => {
  const a = buildDialogueAsset('Intro', 'intro')
  a.dialogue = parseDialogue({
    ...a.dialogue,
    lines: [{ id: 'l1', speaker: 'speaker-1', text: 'Over here!', sampleId: 'v1.wav' }, { id: 'l2', text: 'Silent', hold: 1 }],
  })
  return a
}

describe('the dialogue asset kind', () => {
  it('is a .dialogue file, with one speaker when new, and lists its voices', () => {
    expect(KIND_EXT.dialogue).toBe('.dialogue')
    expect(kindOfExt('.dialogue')).toBe('dialogue')
    expect(buildDialogueAsset('New').dialogue.speakers).toHaveLength(1)
    expect(readDialogueAsset({ id: 'x', dialogue: { gap: 1 } })!.dialogue.gap).toBe(1)
    expect(dialogueAssetsSampleIds([intro()])).toEqual(['v1.wav'])
    expect(edgesOfAsset('dialogue', intro()).map(e => e.to.id)).toEqual(['v1.wav'])
  })

  it('links onto a node as a copy, re-embeds on save, unlinks keeping the copy, and ships its voices', async () => {
    const scene = new Scene()
    const node = new DialogueNode('Talk')
    scene.addNode(node)
    const asset = intro()
    linkDialogueToNode(node, asset)
    expect([...collectReferencedDialogueIds(scene)]).toEqual(['intro'])
    asset.dialogue = parseDialogue({ ...asset.dialogue, gap: 1.5 })
    expect(reembedDialogue(scene, asset)).toBe(1)
    expect(node.dialogue.gap).toBe(1.5)
    expect(detachDialogue(scene, 'intro')).toBe(true)
    expect(node.dialogueId).toBeNull()
    const set = new Set<string>()
    collectPublishedSoundIds(await node.serialize(), set)
    expect([...set]).toEqual(['v1.wav'])
  })
})
