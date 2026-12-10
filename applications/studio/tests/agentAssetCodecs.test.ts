import { describe, expect, it } from 'vitest'
import * as cleo from 'cleo'
import { CODECS, LINKS, applySet, droppedFields } from '../src/features/agentBridge/assetCodecs'
import { DEFAULT_FOLDERS, folderFor } from '../src/features/agentBridge/placement'
import { expandCopies } from '../src/features/agentBridge/sceneEdit'

// asset_write's data side, pure: each data-backed kind built and changed through the engine's own parser, the
// `set` path grammar, the check that names a field the parser dropped, and where what the agent makes is filed.

/** Just enough of Studio's context for the kinds that read no library. */
const engine = { musicAssets: [], dialogueAssets: [], surfaces: [], particleSystems: [], sequences: [], aiBrains: [], tilesets: [], textures: [], rigs: [] } as any

describe('asset data through the engine\'s parsers', () => {
  it('builds a piece of music from data, keeps what the format has, and changes it by path', () => {
    const music = CODECS.music
    const piece = music.build(engine, 'Battle', { ...music.example(engine) as object, tempo: 140 })
    expect(piece.name).toBe('Battle')
    expect((music.data(engine, piece) as any).tempo).toBe(140)
    const next = music.with(engine, piece, applySet(music.data(engine, piece), { tempo: 96, 'sections.0.bars': 16 }))
    expect((next as any).music.tempo).toBe(96)
    expect((next as any).music.sections[0].bars).toBe(16)
    expect(next.id).toBe(piece.id)
  })

  it('names a field the parser dropped, with the nearest it has, and lets blank or normalized values be', () => {
    const music = CODECS.music
    const base = music.example(engine) as any
    const typo = { ...base, tempoo: 120, sections: base.sections.map((s: any) => ({ ...s, loops: true })) }
    const kept = music.data(engine, music.build(engine, 'X', typo))
    const dropped = droppedFields(typo, kept)
    expect(dropped.some(d => d.startsWith('tempoo') && /did you mean tempo/.test(d))).toBe(true)
    expect(dropped.some(d => d.startsWith('sections.0.loops') && /loop/.test(d))).toBe(true)
    // A clamped value and a blank one are not complaints.
    const fine = { ...base, tempo: 9999, eventTracks: [] }
    expect(droppedFields(fine, music.data(engine, music.build(engine, 'Y', fine)))).toEqual([])
  })

  it('makes dialogue, a surface, a particle effect and a sequence from their examples', () => {
    for (const kind of ['dialogue', 'surface', 'particleSystem', 'sequence', 'aiBrain'] as const) {
      const codec = CODECS[kind]
      const made = codec.build(engine, `A ${kind}`, codec.example(engine))
      expect(made.name, kind).toBe(`A ${kind}`)
      expect(droppedFields(codec.example(engine), codec.data(engine, made)), kind).toEqual([])
    }
  })

  it('keeps an AI brain\'s kind, and builds a goal graph when asked', () => {
    const brain = CODECS.aiBrain
    const goals = brain.build(engine, 'Planner', { kind: 'goals' }) as any
    expect(goals.kind).toBe('goals')
    expect((brain.data(engine, goals) as any).graph).toBeTruthy()
    expect(() => brain.build(engine, 'Bad', { kind: 'dream' })).toThrow(/behavior.*goals/)
  })

  it('checks an animator\'s transitions against its states', () => {
    const anim = CODECS.animController
    const ok = anim.build(engine, 'Hero', { machine: (anim.example(engine) as any).machine })
    expect((ok as any).machine.states.map((s: any) => s.name)).toEqual(['Idle', 'Run'])
    expect(() => anim.build(engine, 'Bad', { machine: { states: [{ name: 'Idle', clipName: 'Idle' }], transitions: [{ from: 'Idle', to: 'Jump', conditions: [] }] } }))
      .toThrow(/goes to "Jump", which is no state/)
  })

  it('edits a texture\'s settings and refuses one a texture does not have', () => {
    const tex = CODECS.texture
    const asset = { id: 't', name: 'Hero', version: 1, source: { kind: 'image', imageId: 't' }, settings: tex.example(engine), textureIds: ['t'], imageIds: ['t'] } as any
    const sharp = tex.with(engine, asset, { magFilter: 'nearest', minFilter: 'nearest' }) as any
    expect(sharp.settings.magFilter).toBe('nearest')
    expect(() => tex.with(engine, asset, { sharpness: 2 })).toThrow(/"sharpness" is not a texture setting/)
    expect(() => tex.build(engine, 'New', {})).toThrow(/asset_import/)
  })
})

describe('set: dotted paths into data', () => {
  it('sets, appends, reaches into lists and deletes', () => {
    const data = { a: 1, list: [{ x: 1 }, { x: 2 }], nested: { keep: true, drop: 1 } }
    const out = applySet(data, { a: 2, 'list.1.x': 5, 'list.-': { x: 9 }, 'nested.drop': null, 'made.deep': 'yes', 'items.-': 'first' }) as any
    expect(out).toEqual({ a: 2, list: [{ x: 1 }, { x: 5 }, { x: 9 }], nested: { keep: true }, made: { deep: 'yes' }, items: ['first'] })
    expect(data.a).toBe(1)
    expect(applySet({ list: [1, 2, 3] }, { 'list.0': null })).toEqual({ list: [2, 3] })
    expect(() => applySet({ list: [1] }, { 'list.x': 1 })).toThrow(/is a number/)
    expect(() => applySet({ a: 1 }, { 'a.b': 1 })).toThrow(/cannot reach into it/)
  })
})

describe('links', () => {
  it('fit only the nodes Studio\'s slots take them on', () => {
    expect(LINKS.music.fits(new cleo.MusicNode('M'))).toBe(true)
    expect(LINKS.music.fits(new cleo.Node('N'))).toBe(false)
    expect(LINKS.aiBrain.fits(new cleo.ControllerNode('C'))).toBe(true)
    expect(LINKS.surface.fits(new cleo.ColliderNode('Floor'))).toBe(true)
    expect(LINKS.surface.fits(new cleo.Node('N'))).toBe(false)
  })
})

describe('scene_edit copies', () => {
  it('spread a create over its positions, numbered, and suggest a template for repeated plain nodes', () => {
    const notes: string[] = []
    const ops = expandCopies([{ op: 'create', template: 'Tree', name: 'Tree', as: '$t', at: [[0, 0, 0], [5, 0, 0]] }, { op: 'select', node: '$t2' }], notes)
    expect(ops).toEqual([
      { op: 'create', template: 'Tree', name: 'Tree 1', as: '$t1', position: [0, 0, 0] },
      { op: 'create', template: 'Tree', name: 'Tree 2', as: '$t2', position: [5, 0, 0] },
      { op: 'select', node: '$t2' },
    ])
    expect(notes).toEqual([])
    // Without a name, a template's copies are numbered after it.
    expect(expandCopies([{ op: 'create', template: 'Crystal', at: [[0, 0, 0], [1, 0, 0]] }], []).map(o => o.name)).toEqual(['Crystal 1', 'Crystal 2'])
    expandCopies([{ op: 'create', type: 'cube', at: [[0, 0, 0], [1, 0, 0], [2, 0, 0]] }], notes)
    expect(notes[0]).toMatch(/make the first a template/)
    expect(() => expandCopies([{ op: 'create', type: 'cube', at: [[0, 0]] }], [])).toThrow(/\[\[x, y, z\]/)
    expect(() => expandCopies([{ op: 'create', type: 'cube', position: [0, 0, 0], at: [[1, 1, 1]] }], [])).toThrow(/not both/)
  })
})

describe('where what the agent makes is filed', () => {
  it('in the folder asked for, else its kind\'s, never the root', () => {
    expect(folderFor('script', '/Characters/Player/Scripts/')).toBe('/Characters/Player/Scripts')
    expect(folderFor('script', 'Characters/Player')).toBe('/Characters/Player')
    expect(folderFor('music')).toBe(DEFAULT_FOLDERS.music)
    expect(folderFor('material', '')).toBe('/Materials')
    expect(() => folderFor('script', '/')).toThrow(/not the project root/)
    for (const k of Object.keys(CODECS)) expect(DEFAULT_FOLDERS[k], k).toMatch(/^\/[A-Z]/)
  })
})
