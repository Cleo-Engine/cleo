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

  it('checks an animator\'s transitions against its states, and its conditions against its parameters', () => {
    const anim = CODECS.animController
    const example = (anim.example(engine) as any).machine
    const machine = { ...example, states: example.states.filter((s: any) => !s.fieldId).concat({ name: 'Run', clipName: 'Run', loop: true, speed: 1 }) }
    machine.transitions = machine.transitions.map((t: any) => ({ ...t, from: t.from === 'Move' ? 'Run' : t.from, to: t.to === 'Move' ? 'Run' : t.to }))
    const ok = anim.build(engine, 'Hero', { machine })
    expect((ok as any).machine.states.map((s: any) => s.name)).toEqual(['Idle', 'Run'])
    expect(() => anim.build(engine, 'Bad', { machine: { states: [{ name: 'Idle', clipName: 'Idle' }], transitions: [{ from: 'Idle', to: 'Jump', conditions: [] }] } }))
      .toThrow(/goes to "Jump", which is no state/)
    // The shape an older example taught never fired: it is refused, and so is a parameter the machine lacks.
    const old = { ...machine, transitions: [{ from: 'Idle', to: 'Run', conditions: [{ parameter: 'speed', mode: 'greater', threshold: 0.1 }] }] }
    expect(() => anim.build(engine, 'Old', { machine: old })).toThrow(/a condition is \{param, op, value\}/)
    const typo = { ...machine, transitions: [{ from: 'Idle', to: 'Run', conditions: [{ param: 'sped', op: 'gt', value: 0.1 }] }] }
    expect(() => anim.build(engine, 'Typo', { machine: typo })).toThrow(/"sped", which is no parameter: speed/)
    const op = { ...machine, transitions: [{ from: 'Idle', to: 'Run', conditions: [{ param: 'speed', op: 'greater', value: 0.1 }] }] }
    expect(() => anim.build(engine, 'Op', { machine: op })).toThrow(/op "greater" is none of gt, lt/)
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

describe('blend spaces', () => {
  // A rig with three clips, as the libraries hold it: the rig lists its animations, each holds its clips by name.
  const rigged = () => ({
    ...engine,
    rigs: [{ id: 'rig-1', name: 'Mannequin', animationIds: ['a-walk', 'a-jog', 'a-sprint'] }, { id: 'rig-2', name: 'Wolf', animationIds: [] }],
    animations: ['Walk', 'Jog', 'Sprint'].map(n => ({ id: `a-${n.toLowerCase()}`, name: n, rigId: 'rig-1', clips: [{ name: n }] })),
    animationFields: [] as any[],
    poseAssets: [],
  }) as any

  it('builds one from its example on the rig named, and reads back what it wrote', () => {
    const e = rigged()
    const field = CODECS.animationField
    const data = { ...(field.example(e) as object), rig: 'Mannequin' }
    const made = field.build(e, 'Locomotion', data) as any
    expect(made.rigId).toBe('rig-1')
    expect(made.samples.map((s: any) => s.clipName)).toEqual(['Walk', 'Jog', 'Sprint'])
    expect(droppedFields(data, field.data(e, made))).toEqual([])
    expect((field.data(e, made) as any).rig).toBe('Mannequin')
    // A 2D one gives every sample a y; a change by path keeps the rest.
    const turned = field.with(e, made, applySet(field.data(e, made), { mode: '2d', 'samples.0.y': 90, 'samples.1.rateScale': 0.8 })) as any
    expect(turned.samples.map((s: any) => s.y)).toEqual([90, 0, 0])
    expect(turned.samples[1].rateScale).toBe(0.8)
    // Its axes stay as they were when a change leaves them out (the y axis still wraps)...
    expect(turned.yAxis.wrap).toBe(true)
    // ...but an axis given is taken whole: one that does not say it wraps does not.
    const strafe = field.build(e, 'Strafe', { rig: 'Mannequin', mode: '2d', xAxis: { name: 'Left', min: -2, max: 2 }, yAxis: { name: 'Forward', min: -2, max: 2 }, samples: [{ clipName: 'Walk', x: 0, y: 1 }] }) as any
    expect(strafe.yAxis).toEqual({ name: 'Forward', min: -2, max: 2 })
  })

  it('refuses a clip the rig does not have, a rig there is not, axes the wrong way round and fields it does not have', () => {
    const e = rigged()
    const field = CODECS.animationField
    const base = { rig: 'Mannequin', mode: '1d', xAxis: { name: 'Speed', min: 0, max: 8 }, samples: [{ clipName: 'Walk', x: 1 }] }
    expect(() => field.build(e, 'A', { ...base, samples: [{ clipName: 'Wlak', x: 1 }] })).toThrow(/no clip "Wlak" \(did you mean Walk/)
    expect(() => field.build(e, 'B', { ...base, rig: 'Horse' })).toThrow(/Horse/)
    expect(() => field.build(e, 'C', { ...base, rig: undefined })).toThrow(/blends one rig's clips/)
    expect(() => field.build(e, 'D', { ...base, xAxis: { name: 'Speed', min: 5, max: 1 } })).toThrow(/max \(1\) must be above min \(5\)/)
    expect(() => field.build(e, 'E', { ...base, samples: [{ clipName: 'Walk', x: 1 }, { clipName: 'Walk', x: 1 }] })).toThrow(/repeats another sample/)
    const typo = { ...base, samples: [{ clipName: 'Walk', x: 1, rate: 2 }] }
    expect(droppedFields(typo, field.data(e, field.build(e, 'F', typo)))[0]).toMatch(/^samples\.0\.rate\b/)
  })

  it('is played by an animator state that names it, on its own rig, its axes moved by parameters', () => {
    const e = rigged()
    const loco = CODECS.animationField.build(e, 'Locomotion', { rig: 'Mannequin', mode: '1d', xAxis: { name: 'Speed', min: 0, max: 8 }, samples: [{ clipName: 'Walk', x: 1.5 }, { clipName: 'Jog', x: 4 }] }) as any
    e.animationFields.push(loco)
    const anim = CODECS.animController
    const machine = (anim.example(e) as any).machine
    const named = { ...machine, states: machine.states.map((s: any) => (s.fieldId ? { ...s, fieldId: 'Locomotion' } : s)) }
    const hero = anim.build(e, 'Hero', { rig: 'Mannequin', machine: named }) as any
    // Stored by id, read back by name.
    expect(hero.machine.states[1].fieldId).toBe(loco.id)
    expect((anim.data(e, hero) as any).machine.states[1].fieldId).toBe('Locomotion')
    const noInput = { ...named, states: named.states.map((s: any) => (s.fieldId ? { ...s, fieldInputs: {} } : s)) }
    expect(() => anim.build(e, 'X', { machine: noInput })).toThrow(/name the parameter that moves it along X \(Speed\)/)
    expect(() => anim.build(e, 'Y', { rig: 'Wolf', machine: named })).toThrow(/blends rig "Mannequin"'s clips, and this animator is for rig "Wolf"/)
    expect(() => anim.build(e, 'Z', { machine: { ...named, states: named.states.map((s: any) => (s.fieldId ? { ...s, fieldId: 'Nope' } : s)) } })).toThrow(/Nope/)
  })
})

describe('animator styles', () => {
  it('keeps styles whose conditions name parameters, and says what is wrong with one that does not', () => {
    const anim = CODECS.animController
    const machine = { parameters: [{ name: 'Injured', type: 'bool', default: false }], states: [{ name: 'Idle', clipName: 'Idle', loop: true, speed: 1 }], transitions: [], events: [] }
    const withStyle = (st: any) => ({ ...machine, styles: [st] })
    const hurt = { name: 'Hurt', conditions: [{ param: 'Injured', op: 'true' }], tags: { walk: ['hurt-walk'] }, clips: { Idle: 'Hurt Idle' } }
    const out = anim.build(engine, 'Hero', { machine: withStyle(hurt) }) as any
    expect(out.machine.styles).toEqual([hurt])
    expect(() => anim.build(engine, 'X', { machine: withStyle({ ...hurt, conditions: [{ param: 'Hurt', op: 'true' }] }) })).toThrow(/condition on "Hurt", which is no parameter/)
    expect(() => anim.build(engine, 'Y', { machine: withStyle({ name: 'Hurt', conditions: [] }) })).toThrow(/does nothing/)
    // A row that only names what to search is something.
    expect(() => anim.build(engine, 'Y', { machine: withStyle({ name: 'Stand', conditions: [], searchTags: ['idle'] }) })).not.toThrow()
    expect(() => anim.build(engine, 'Y', { machine: withStyle({ name: 'Stand', conditions: [], searchTags: 'idle' }) })).toThrow(/list of names/)
    expect(() => anim.build(engine, 'Z', { machine: withStyle({ ...hurt, tags: { walk: 'hurt-walk' } }) })).toThrow(/tags.walk is the list/)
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

describe('motion databases', () => {
  const e = {
    ...engine, motionDatabases: [],
    rigs: [{ id: 'rig-1', name: 'Mannequin', animationIds: ['a-take'] }],
    animations: [{ id: 'a-take', name: 'Take', rigId: 'rig-1', clips: [{ name: 'Take' }] }],
  } as any
  const db = CODECS.motionDatabase

  it('keeps a take\'s stretch tags, and says what is wrong with one', () => {
    const made = db.build(e, 'Moves', { rig: 'Mannequin', entries: [{ clip: 'Take', tags: ['take'], tagSpans: { walk: [[0, 2]], crouch: [[2, 5]], none: [] } }] }) as any
    expect(made.database.entries[0].tagSpans).toEqual({ walk: [[0, 2]], crouch: [[2, 5]] })
    expect(() => db.build(e, 'X', { rig: 'Mannequin', entries: [{ clip: 'Take', tagSpans: { walk: [[2, 1]] } }] })).toThrow(/tagSpans\.walk\.0: the end comes after the start/)
  })

  it('refuses more tags than a frame can carry', () => {
    const entries = Array.from({ length: cleo.MAX_MOTION_TAGS + 1 }, (_, i) => ({ clip: 'Take', tagSpans: { [`t${i}`]: [[0, 1]] } }))
    expect(() => db.build(e, 'Many', { rig: 'Mannequin', entries })).toThrow(new RegExp(`at most ${cleo.MAX_MOTION_TAGS} tags.*Past the limit: t${cleo.MAX_MOTION_TAGS}`))
    expect(() => db.build(e, 'Enough', { rig: 'Mannequin', entries: entries.slice(0, cleo.MAX_MOTION_TAGS) })).not.toThrow()
  })
})
