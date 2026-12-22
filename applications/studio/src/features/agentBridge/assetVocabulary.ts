import * as cleo from 'cleo'
import type { EmitterDef, ParticleSystemDef } from 'cleo'
import { EMITTER_PRESETS } from '../particles/emitterPresets'
import { nearestNames } from './inspect'

// What a brain and a particle system are written with, said with their examples (asset_read example): the goals a
// state may have, the senses a parameter may read, the emitter presets and the module catalogue. Read from the
// engine's own tables, so the list is always what its parsers take. And the checks those parsers are too tolerant to
// make: they turn an unknown goal into "idle" and drop a transition to a state there is not, without a word.

const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '')
const list = (v: unknown): any[] => (Array.isArray(v) ? v : [])
const near = (name: string, all: readonly string[]) => {
  const found = nearestNames(name, [...all], 3)
  return found.length ? `did you mean ${found.join(', ')}?` : `there are: ${all.join(', ') || 'none'}`
}

const when = (param: string, op: cleo.ConditionOp, value?: number): cleo.ConditionGroup =>
  ({ op: 'and', children: [value === undefined ? { param, op } : { param, op, value }] })

/** A guard: walks its route, chases what it sees, looks where it last saw it, and goes back to its route. */
export function exampleMachine(): cleo.BehaviorMachine {
  return cleo.parseBehaviorMachine({
    parameters: [
      { name: 'In Sight', type: 'boolean', default: false, source: { kind: 'sense', name: 'targetInSight' } },
      { name: 'Since Seen', type: 'number', default: 0, source: { kind: 'sense', name: 'timeSinceSeen' } },
      { name: 'State Time', type: 'number', default: 0, source: { kind: 'sense', name: 'stateTime' } },
    ],
    states: [
      { name: 'Patrol', goal: 'patrol', speedScale: 0.4, isEntry: true, x: 40, y: 160 },
      { name: 'Chase', goal: 'path', targetKey: 'target', x: 280, y: 60 },
      { name: 'Search', goal: 'investigate', speedScale: 0.7, x: 280, y: 260 },
    ],
    transitions: [
      { from: 'Patrol', to: 'Chase', condition: when('In Sight', 'true') },
      { from: 'Chase', to: 'Search', condition: when('Since Seen', 'gt', 1.5), minDwell: 0.5 },
      { from: 'Search', to: 'Chase', condition: when('In Sight', 'true') },
      { from: 'Search', to: 'Patrol', condition: when('State Time', 'gt', 6) },
    ],
  })
}

const GOALS_SAID: Record<cleo.AiGoal, string> = {
  idle: 'stands', seek: 'straight at the target', flee: 'away from it', arrive: 'to it, slowing to a stop',
  follow: 'behind it, matching its speed', wander: 'about', path: 'to it round obstacles (navmesh)',
  patrol: 'the navmesh route the controller\'s routeName gives', investigate: 'to where it was last seen',
  flock: 'with the agents near', strafe: 'sideways round it, facing it',
  script: 'nothing steers: a script does, for an attack or a pause, not for moving',
}

/** The words a behaviour machine is written with. */
export function brainVocabulary(): string {
  return [
    'A guard, as a working machine. What it is written with:',
    `goal: ${cleo.AI_GOALS.map(g => `${g} (${GOALS_SAID[g]})`).join('; ')}.`,
    'targetKey: the blackboard entry with the target\'s node id. "target" is the player a controller sees by itself (autoAcquire: characters only); a script sets any other: controller.setBlackboard("target", node.id). "point" goes to controller.goalPoint.',
    `parameter source: {"kind":"sense","name":...} of ${cleo.BEHAVIOR_SENSES.join(', ')}; {"kind":"builtin","name":...} a measure of the character (planarSpeed, isGrounded) or a field of its script; {"kind":"variable","varName":...}; {"kind":"blackboard","key":...}; {"kind":"const","value":...}; fuzzy, reaction, layerTime, layerState.`,
    `condition: {"op":"and"|"or","children":[{"param","op":${cleo.CONDITION_OPS.join('|')},"value","hysteresis"}]}. from "*" is any state; minDwell in seconds.`,
  ].join('\n')
}

/** Refuse what the engine's parser would drop or turn into something else, naming what there is. */
export function checkMachine(raw: unknown): void {
  const m = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const wrong: string[] = []
  const params = list(m.parameters).map(p => str(p?.name)).filter(Boolean)
  for (const p of list(m.parameters)) {
    const name = str(p?.name)
    if (!name) { wrong.push('a parameter has no name'); continue }
    if (p.type !== undefined && !(cleo.BEHAVIOR_PARAM_TYPES as readonly string[]).includes(p.type)) wrong.push(`parameter "${name}": no type "${p.type}", ${near(String(p.type), cleo.BEHAVIOR_PARAM_TYPES)}`)
    const source = p.source
    if (!source) continue
    const kinds = ['const', 'builtin', 'variable', 'blackboard', 'sense', 'fuzzy', 'reaction', 'layerTime', 'layerState']
    if (!kinds.includes(source.kind)) wrong.push(`parameter "${name}": no source kind "${source.kind}", ${near(String(source.kind), kinds)}`)
    else if (source.kind === 'sense' && !(cleo.BEHAVIOR_SENSES as readonly string[]).includes(source.name)) wrong.push(`parameter "${name}": no sense "${source.name}", ${near(String(source.name), cleo.BEHAVIOR_SENSES)}`)
  }
  const condition = (c: any, at: string) => {
    if (!c || typeof c !== 'object') return
    if ('children' in c) { for (const child of list(c.children)) condition(child, at); return }
    if (!params.includes(str(c.param))) wrong.push(`${at}: no parameter "${c.param}", ${near(String(c.param), params)}`)
    if (!(cleo.CONDITION_OPS as readonly string[]).includes(c.op)) wrong.push(`${at}: no operator "${c.op}", ${near(String(c.op), cleo.CONDITION_OPS)}`)
  }
  const table = (t: any, where: string) => {
    const states = list(t.states).map(s => str(s?.name)).filter(Boolean)
    for (const s of list(t.states)) {
      if (!str(s?.name)) wrong.push(`${where}a state has no name`)
      if (s?.goal !== undefined && !(cleo.AI_GOALS as readonly string[]).includes(s.goal)) wrong.push(`${where}state "${s.name}": no goal "${s.goal}", ${near(String(s.goal), cleo.AI_GOALS)}`)
    }
    for (const tr of list(t.transitions)) {
      const at = `${where}transition ${tr?.from} -> ${tr?.to}`
      if (str(tr?.from) !== '*' && !states.includes(str(tr?.from))) wrong.push(`${at}: no state "${tr?.from}", ${near(String(tr?.from), states)}`)
      if (!states.includes(str(tr?.to))) wrong.push(`${at}: no state "${tr?.to}", ${near(String(tr?.to), states)}`)
      condition(tr?.condition, at)
    }
  }
  table(m, '')
  for (const l of list(m.layers)) table(l ?? {}, `layer "${l?.name}", `)
  if (wrong.length) {
    throw new Error(`Not a behaviour machine that works, so nothing was written: ${wrong.slice(0, 8).join('; ')}${wrong.length > 8 ? `; and ${wrong.length - 8} more` : ''}. `
      + 'asset_read {"kind":"aiBrain","example":true} has a working one, with every goal and sense.')
  }
}

// --- Particles -------------------------------------------------------------------------------------------------

/** A system of one emitter: a preset's, as Studio's "+ Emitter" adds it. */
export function particlePreset(id: string): ParticleSystemDef {
  const preset = EMITTER_PRESETS.find(p => p.id === id.toLowerCase())
  if (!preset) throw new Error(`No emitter preset "${id}": ${EMITTER_PRESETS.map(p => p.id).join(', ')}.`)
  const emitter: EmitterDef = preset.build()
  return cleo.parseParticleSystem({ ...cleo.defaultParticleSystem(), emitters: [emitter] })
}

const paramText = (p: cleo.ParamSpec) => (p.kind === 'enum' ? `${p.key}: ${p.options.map(o => o.value).join('|')}` : `${p.key}: ${p.kind}`)

/** The presets and every module, by the stage it goes in. */
export function particleVocabulary(): string {
  const stages = [...new Set(cleo.MODULES.map(m => m.stage))]
  return [
    'preset (asset_write "preset", with set on top of it): ' + EMITTER_PRESETS.map(p => `${p.id} (${p.description.replace(/\.$/, '')})`).join('; ') + '.',
    'Once, on an event: looping false and each burst\'s cycles 1, the node\'s playOnStart false, and a script calls restart(). A white colour (color module colorA) takes the node\'s tint.',
    'Modules by stage, each {"type","enabled":true,"params":{...}} in the emitter\'s list of that name:',
    ...stages.map(s => `${s}:\n` + cleo.MODULES.filter(m => m.stage === s).map(m => `  ${m.type}: ${m.params.map(paramText).join(', ') || 'no parameters'}`).join('\n')),
  ].join('\n')
}
