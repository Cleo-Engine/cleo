import { describe, it, expect } from 'vitest'
import {
  ACTION_BLEND, ANIMATOR_TEMPLATES, GAIT_SPEEDS, buildFromTemplate, guessClipSlots, missingRequired, templateById,
} from '../src/utils/animatorTemplates'

// The New Animator dialog must turn a pile of clips into a working Animator with no hand-wiring. These pin the name
// guessing (Mixamo's names and the Sandbox mannequin's short ones) and the soundness of every generated machine.

const MIXAMO = [
  'Idle', 'Breathing Idle', 'Walking', 'Running', 'Fast Run', 'Sprint', 'Jumping Up', 'Falling Idle',
  'Falling To Landing', 'Dying', 'Sword And Shield Slash', 'Stand To Roll', 'Hit Reaction', 'Left Strafe Walk',
]
const MANNEQUIN = ['Idle', 'WalkF', 'WalkL', 'WalkR', 'WalkB', 'JogF', 'JogL', 'JogBR', 'SprintF', 'RunTurnR', 'JumpAir', 'Fall', 'LandSoft', 'LandHard', 'Turn90L']

const leafParams = (c: any): string[] => !c ? [] : c.children ? c.children.flatMap(leafParams) : [c.param]

function assertSound(machine: ReturnType<typeof buildFromTemplate>['machine']) {
  const params = new Set(machine.parameters.map(p => p.name))
  expect(params.size).toBe(machine.parameters.length)
  for (const layer of [machine, ...(machine.layers ?? [])]) {
    const names = new Set(layer.states.map(s => s.name))
    expect(names.size).toBe(layer.states.length)
    if (layer.states.length) expect(layer.states.filter(s => s.isEntry)).toHaveLength(1)
    for (const t of layer.transitions) {
      expect(names.has(t.from)).toBe(true)
      expect(names.has(t.to)).toBe(true)
      for (const p of leafParams(t.condition)) expect(params.has(p)).toBe(true)
    }
    for (const s of layer.states) for (const tr of s.triggers ?? []) expect(params.has(tr.trigger)).toBe(true)
  }
  // Every parameter is linked to a measured value, or a trigger a script fires: nothing a script must keep setting.
  for (const p of machine.parameters) expect(['variable', 'trigger']).toContain(p.type)
  for (const p of machine.parameters.filter(p => p.type === 'variable')) {
    expect(p.variable).toMatchObject({ nodeRef: 'parent', source: 'builtin' })
  }
}

describe('guessClipSlots', () => {
  it('finds the plain clip for each slot and never reuses one', () => {
    const g = guessClipSlots(templateById('movementActions'), MIXAMO)
    expect(g).toMatchObject({
      idle: 'Idle', walk: 'Walking', run: 'Running', sprint: 'Sprint', jump: 'Jumping Up', fall: 'Falling Idle',
      land: 'Falling To Landing', attack: 'Sword And Shield Slash', dodge: 'Stand To Roll', hit: 'Hit Reaction', death: 'Dying',
    })
    const used = Object.values(g).filter(Boolean)
    expect(new Set(used).size).toBe(used.length)
  })

  it('reads the forward clip of a directional set', () => {
    expect(guessClipSlots(templateById('movement'), MANNEQUIN)).toMatchObject({
      idle: 'Idle', walk: 'WalkF', run: 'JogF', sprint: 'SprintF', jump: 'JumpAir', fall: 'Fall', land: 'LandSoft',
    })
  })

  it('does not take a strafe for the walk', () => {
    expect(guessClipSlots(templateById('movement'), ['Left Strafe Walk', 'Idle']).walk).toBeUndefined()
  })

  it('reports a missing required slot', () => {
    const t = templateById('movement')
    expect(missingRequired(t, guessClipSlots(t, ['Walking'])).map(s => s.key)).toEqual(['idle'])
  })
})

describe('buildFromTemplate', () => {
  for (const template of ANIMATOR_TEMPLATES) {
    it(`builds a sound machine for "${template.name}" with every clip`, () => {
      const r = buildFromTemplate(template, guessClipSlots(template, MIXAMO), 'rig', { fieldId: 'f' })
      assertSound(r.machine)
    })
  }

  it('builds a lone Idle from only an idle', () => {
    const r = buildFromTemplate(templateById('movement'), { idle: 'Idle' }, 'rig')
    assertSound(r.machine)
    expect(r.machine.states.map(s => s.name)).toEqual(['Idle'])
    expect(r.fields).toEqual([])
  })

  it('builds an empty graph from Empty', () => {
    const r = buildFromTemplate(templateById('empty'), {}, 'rig')
    expect(r.machine.states).toEqual([])
    expect(r.machine.parameters).toEqual([])
  })

  it('blends the gaits by speed, with the run sped up to cover a missing sprint', () => {
    const r = buildFromTemplate(templateById('movement'), { idle: 'Idle', walk: 'Walking', run: 'Running' }, 'rig', { fieldId: 'f' })
    expect(r.fields).toHaveLength(1)
    expect(r.fields[0].rigId).toBe('rig')
    expect(r.fields[0].samples).toEqual([
      { clipName: 'Walking', x: GAIT_SPEEDS.walk },
      { clipName: 'Running', x: GAIT_SPEEDS.run },
      { clipName: 'Running', x: GAIT_SPEEDS.sprint, rateScale: GAIT_SPEEDS.sprint / GAIT_SPEEDS.run },
    ])
    const moving = r.machine.states.find(s => s.name === 'Moving')!
    expect(moving.fieldId).toBe('f')
    expect(moving.fieldInputs).toEqual({ x: 'Speed' })
  })

  it('keeps Idle and Moving apart with a tolerance on Speed', () => {
    const r = buildFromTemplate(templateById('movement'), { idle: 'Idle', walk: 'Walking' }, 'rig')
    const there = r.machine.transitions.find(t => t.from === 'Idle' && t.to === 'Moving')!
    const back = r.machine.transitions.find(t => t.from === 'Moving' && t.to === 'Idle')!
    for (const t of [there, back]) expect((t.condition as any).children[0].hysteresis).toBeGreaterThan(0)
    // A lone walk plays as a plain clip.
    expect(r.fields).toEqual([])
    expect(r.machine.states.find(s => s.name === 'Moving')?.clipName).toBe('Walking')
  })

  it('puts each one-shot in an Actions layer, entered by its trigger and back to rest as its clip ends', () => {
    const t = templateById('movementActions')
    const assigned = guessClipSlots(t, MIXAMO)
    const r = buildFromTemplate(t, assigned, 'rig', { clipLengths: { 'Sword And Shield Slash': 1.5 } })
    assertSound(r.machine)
    expect(r.machine.slots).toBeUndefined()
    const [actions] = r.machine.layers!
    expect(actions.name).toBe('Actions')
    // The empty rest state first, so a way back from anywhere wins a frame a one-shot fires on too.
    expect(actions.states[0]).toMatchObject({ name: 'Off', clipName: '', isEntry: true })
    const attack = actions.states.find(s => s.name === 'Attack')!
    expect(attack.clipName).toBe('Sword And Shield Slash')
    expect(attack.triggers).toEqual([{ trigger: 'Attack', blendTime: ACTION_BLEND }])
    const back = actions.transitions.find(x => x.from === 'Attack' && x.to === 'Off')!
    expect(back).toMatchObject({ hasExitTime: true, blendTime: ACTION_BLEND })
    expect(back.exitTime).toBeCloseTo(1 - ACTION_BLEND / 1.5, 3)
    expect(r.triggers).toEqual(expect.arrayContaining(['Attack', 'Dodge', 'Hit', 'Died', 'Revive']))
    // Death is the base layer's, entered by its trigger from wherever the character is.
    expect(r.machine.states.find(s => s.name === 'Dead')?.triggers?.[0].trigger).toBe('Died')
  })
})
