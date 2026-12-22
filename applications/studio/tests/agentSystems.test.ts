import { readFileSync, readdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { ModelNode, Node, Scene } from 'cleo'
import * as cleo from 'cleo'
import { brainSystemEffects, copiesEffects, reinvented, scriptSystemEffects } from '../src/features/agentBridge/effects/systemEffects'
import { brainVocabulary, checkMachine, exampleMachine, particlePreset, particleVocabulary } from '../src/features/agentBridge/assetVocabulary'
import { CODECS, applySet } from '../src/features/agentBridge/assetCodecs'
import { EMITTER_PRESETS } from '../src/features/particles/emitterPresets'

// An agent that writes by hand what the engine has a system for is told so, and one that writes the rules of its
// application is not: the scripts of the cookbook and of the examples stay silent.

const root = resolve(__dirname, '../../..')
const read = (p: string) => readFileSync(join(root, p), 'utf8')
const made = (name: string) => read(`applications/studio/tests/fixtures/reinvented/${name}.ts.txt`)
const scripts = (dir: string): string[] => readdirSync(join(root, dir), { recursive: true, encoding: 'utf8' })
  .filter(f => f.endsWith('.ts') && !f.includes('node_modules')).map(f => join(dir, f))

describe('a script that does an engine system\'s work', () => {
  it('is told of the particle system, the brain, the camera rig and the collider', () => {
    expect(reinvented(made('CameraFX'), 'CameraFX')).toEqual(['particles', 'shake'])
    // The camera under another name.
    expect(reinvented('class J extends Node { onUpdate() { const c = this.scene.activeCamera; c.setPosition([Math.random() * 0.2, 0, 0]) } }')).toEqual(['shake'])
    expect(reinvented('class J extends Node { onUpdate() { const c = this.scene.root; c.setPosition([Math.random() * 0.2, 0, 0]) } }')).toEqual([])
    expect(reinvented(made('Bat'), 'Bat')).toEqual(['steering'])
    expect(reinvented(read('examples/flux/Assets/Flux/Scripts/Bat.ts'), 'Bat')).toEqual(['steering'])
    expect(reinvented(read('examples/flux/Assets/Flux/Scripts/Rally.ts'), 'Rally')).toEqual(['physics'])
    expect(scriptSystemEffects({ name: 'Bat', source: made('Bat') })[0].text).toMatch(/controlSource "ai"/)
  })

  it('stays silent on the cookbook and the examples', () => {
    const cookbook = [...read('docs/scripting/cookbook.md').matchAll(/```ts\r?\n([\s\S]*?)```/g)].map((m, i) => [`cookbook ${i}: ${m[1].split('\n')[0]}`, m[1]])
    const files = [...scripts('examples').filter(f => !/[\\/]flux[\\/]/.test(f)), ...scripts('prefabs')].map(f => [f, read(f)])
    expect(cookbook.length).toBeGreaterThan(10)
    expect(files.length).toBeGreaterThan(10)
    const told = [...cookbook, ...files].map(([name, source]) => [name, reinvented(source).join()]).filter(([, found]) => found)
    expect(told).toEqual([])
  })
})

describe('many copies of a mesh', () => {
  const pool = (n: number, visible: boolean) => {
    const scene = new Scene()
    const parent = new Node('Sparks')
    scene.addNode(parent)
    const made: Node[] = []
    for (let i = 0; i < n; i++) {
      const c = Object.assign(Object.create(ModelNode.prototype), new Node(i ? `Ember ${i + 1}` : 'Ember')) as Node
      Object.defineProperty(c, 'nodeType', { value: 'model' })
      Object.defineProperty(c, 'visible', { value: visible })
      made.push(c)
      parent.addChild(c)
    }
    return copiesEffects(made, x => `/${x.name}`)
  }
  it('is a particle system when they hide, an Instanced Model when they are many', () => {
    expect(pool(42, false)[0].text).toMatch(/42 hidden copies of "Ember" under \/Sparks: .*particle system/)
    expect(pool(60, true)[0].text).toMatch(/instancedModel/)
    expect(pool(20, true)).toEqual([])
  })
})

describe('a brain', () => {
  it('that steers nothing is told, a guard is not', () => {
    const machine = (goals: string[]) => ({ name: 'B', kind: 'behavior' as const, machine: { parameters: [], transitions: [], states: goals.map((goal, i) => ({ name: `S${i}`, goal: goal as cleo.AiGoal })) } })
    expect(brainSystemEffects(machine(['script', 'script']))[0].text).toMatch(/arrive/)
    expect(brainSystemEffects(machine(['script', 'arrive']))).toEqual([])
    expect(brainSystemEffects(machine(['idle']))).toEqual([])
  })

  it('has an example that works, and names what the engine would drop', () => {
    const example = exampleMachine()
    expect(() => checkMachine(example)).not.toThrow()
    expect(cleo.parseBehaviorMachine(example)).toEqual(example)
    expect(example.states.map(s => s.goal)).toEqual(['patrol', 'path', 'investigate'])
    const brain = CODECS.aiBrain.example({} as any)
    for (const [set, wrong] of [
      [{ 'machine.states.1.goal': 'persue' }, /no goal "persue"/],
      [{ 'machine.transitions.0.to': 'Chaze' }, /no state "Chaze".*Chase/],
      [{ 'machine.transitions.0.condition.children.0.param': 'Seen' }, /no parameter "Seen"/],
      [{ 'machine.parameters.0.source.name': 'inSight' }, /no sense "inSight"/],
      [{ 'machine.transitions.0.condition.children.0.op': '>' }, /no operator ">"/],
    ] as const) expect(() => CODECS.aiBrain.build({} as any, 'B', applySet(brain, set)), JSON.stringify(set)).toThrow(wrong)
    for (const word of [...cleo.AI_GOALS, ...cleo.BEHAVIOR_SENSES, ...cleo.CONDITION_OPS]) expect(brainVocabulary()).toContain(word)
  })

  it('of the examples passes the check', () => {
    for (const f of ['examples/duskwell/Assets/Characters/Bat/Bat Brain.brain', 'examples/duskwell/Assets/Characters/Ruin Guard/Guard Brain.brain'])
      expect(() => checkMachine(JSON.parse(read(f)).machine), f).not.toThrow()
  })
})

describe('particle presets', () => {
  it('build a system, changed by path as the systems card says', () => {
    for (const p of EMITTER_PRESETS) expect(particlePreset(p.id).emitters).toHaveLength(1)
    expect(() => particlePreset('sparkle')).toThrow(/sparks/)
    const once = CODECS.particleSystem.build({} as any, 'Hit', applySet(particlePreset('sparks'), {
      'emitters.0.looping': false, 'emitters.0.spawn.1.params.bursts.0.cycles': 1, 'emitters.0.init.4.params.colorA': [1, 1, 1, 1],
    })) as any
    expect(once.system.emitters[0].looping).toBe(false)
    expect(once.system.emitters[0].spawn[1].params.bursts[0].cycles).toBe(1)
    expect(once.system.emitters[0].init[4]).toMatchObject({ type: 'color', params: { colorA: [1, 1, 1, 1] } })
    for (const m of cleo.MODULES) expect(particleVocabulary()).toContain(`${m.type}: `)
  })
})
