// Ready-made starting points for an Animator: the New Animator dialog's templates, and a character's "Set up
// animation".
//
// A template is DATA: the clip slots it needs (each recognised by name), and a builder that turns the clips the user
// confirmed into a state machine — plus, for movement, the blend space that mixes walk, run and sprint by speed.
// Every parameter that describes movement is LINKED to a measured built-in (planarSpeed, isGrounded, airTime,
// verticalSpeed) on the character, so it animates with no script at all. One-shots (an attack, a
// dodge, a hit) are states of a full-body Actions layer, each entered by its own trigger, fired by name: the script
// says when, the graph says how (the clip, its blends, its way back).
//
// General on purpose: movement and one-shots are what every character application shares. Nothing here is named after a
// genre. Engine-free apart from types, so it is unit-testable.

import type {
  AnimationStateMachine, AnimationParameter, AnimationState, AnimationTransition, AnimationConditionGroup, AnimationLayer,
} from 'cleo'
import { buildAnimationFieldAsset, type AnimationFieldAsset } from './animationFields'
import { tidyLayout } from '../features/animation/tidyLayout'

/**
 * Lay a layer's states out in columns the way its lines run (the graph's Tidy), compactly, so a new animator opens
 * readable at the graph's fitted zoom instead of spread over a canvas the size of the template's sketch.
 */
function tidied(states: AnimationState[], transitions: AnimationTransition[]): void {
  const entry = states.find(s => s.isEntry)?.name
  const pos = tidyLayout(states.map(s => ({ id: s.name, w: 156, h: 52 })), transitions.map(t => ({ from: t.from, to: t.to })),
    { roots: entry ? [entry] : [], gapX: 90, gapY: 36 })
  for (const s of states) { const p = pos[s.name]; if (p) { s.x = p.x; s.y = p.y } }
}

export type TemplateId = 'empty' | 'movement' | 'movementActions'

export type TemplateSlot = {
  key: string
  label: string
  required?: boolean
  /** What the slot is for, shown beside its picker. */
  hint: string
  /** Name patterns, best first. A clip matching an earlier pattern wins over a later one. */
  match: RegExp[]
  /** A clip whose name matches any of these is never guessed for this slot. */
  avoid?: RegExp[]
  /** A one-shot: a state of the Actions layer, entered by this trigger. */
  trigger?: string
}

export type AnimatorTemplate = {
  id: TemplateId
  name: string
  description: string
  slots: TemplateSlot[]
}

const S = {
  idle: { key: 'idle', label: 'Idle', required: true, hint: 'Standing still', match: [/^idle$/i, /idle/i, /stand/i, /breath/i], avoid: [/turn|crouch|aim|pistol|rifle|shotgun/i] },
  walk: { key: 'walk', label: 'Walk', hint: 'Slow forward movement', match: [/^walk$/i, /^walk.?f(wd|orward)?$/i, /walk/i], avoid: [/back|left|right|strafe|crouch|stop|start|stairs?|[^a-z]b$|[^a-z][lr]$/i] },
  run: { key: 'run', label: 'Run', hint: 'Fast forward movement', match: [/^run$/i, /^jog.?f(wd|orward)?$/i, /^run.?f(wd|orward)?$/i, /jog/i, /run/i], avoid: [/back|left|right|strafe|stop|start|turn|jump|land|[^a-z]b$|[^a-z][lr]$|^jog[lrb]|^run[lrb]/i] },
  sprint: { key: 'sprint', label: 'Sprint', hint: 'The fastest gait (optional: the run is sped up without it)', match: [/^sprint.?f?$/i, /sprint/i], avoid: [/stop|start|turn/i] },
  jump: { key: 'jump', label: 'Jump', hint: 'Taking off: plays while rising', match: [/jump.*(start|up|begin|takeoff)/i, /^jump$/i, /jump.?air/i, /jump/i], avoid: [/land|fall|loop|down/i] },
  fall: { key: 'fall', label: 'Fall', hint: 'In the air', match: [/^fall/i, /fall/i, /jump.*loop/i, /in.?air/i, /air/i], avoid: [/land|death|dying|down|over/i] },
  land: { key: 'land', label: 'Land', hint: 'Touching down', match: [/^land$/i, /land.?soft/i, /land/i, /jump.*(end|down)/i], avoid: [/roll|hard/i] },
  attack: { key: 'attack', label: 'Attack', hint: 'A one-shot: fire the Attack trigger', trigger: 'Attack', match: [/attack/i, /slash/i, /swing/i, /punch/i, /strike/i] },
  dodge: { key: 'dodge', label: 'Dodge', hint: 'A one-shot: fire the Dodge trigger', trigger: 'Dodge', match: [/dodge/i, /roll/i, /evade/i], avoid: [/land/i] },
  hit: { key: 'hit', label: 'Hit', hint: 'A one-shot: fire the Hit trigger when it is hurt', trigger: 'Hit', match: [/^hit/i, /hit.?react/i, /impact/i, /flinch/i, /stagger/i] },
  death: { key: 'death', label: 'Death', hint: 'Fire the Died trigger; Revive brings it back', match: [/death/i, /dying/i, /die\b/i, /dead/i] },
} satisfies Record<string, TemplateSlot>

export const ANIMATOR_TEMPLATES: AnimatorTemplate[] = [
  {
    id: 'movement', name: 'Movement',
    description: 'Idle, then walk, run and sprint mixed by how fast it moves; jump, fall and land in the air. Driven by how the character actually moves: no script.',
    slots: [S.idle, S.walk, S.run, S.sprint, S.jump, S.fall, S.land],
  },
  {
    id: 'movementActions', name: 'Movement + one-shots',
    description: 'Movement, plus an Actions layer of one-shots over it (an attack, a dodge, a hit) and a death. A script fires each by its trigger name.',
    slots: [S.idle, S.walk, S.run, S.sprint, S.jump, S.fall, S.land, S.attack, S.dodge, S.hit, S.death],
  },
  {
    id: 'empty', name: 'Empty',
    description: 'A blank graph: add states by dragging clips onto it.',
    slots: [],
  },
]

export function templateById(id: TemplateId): AnimatorTemplate {
  return ANIMATOR_TEMPLATES.find(t => t.id === id)!
}

/** A clip assigned to each slot, guessed from the clip names. Each clip is used at most once. */
export function guessClipSlots(template: AnimatorTemplate, clipNames: string[]): Record<string, string | undefined> {
  const out: Record<string, string | undefined> = {}
  const used = new Set<string>()
  for (const slot of template.slots) {
    const candidates = clipNames.filter(c => !used.has(c) && !slot.avoid?.some(r => r.test(c)))
    let pick: string | undefined
    for (const re of slot.match) {
      // Shortest first among equal matches: "Run" over "Run Forward Loop" is the plainer clip.
      pick = candidates.filter(c => re.test(c)).sort((a, b) => a.length - b.length)[0]
      if (pick) break
    }
    out[slot.key] = pick
    if (pick) used.add(pick)
  }
  return out
}

/** The required slots still empty: the dialog cannot finish while any remain. */
export function missingRequired(template: AnimatorTemplate, assigned: Record<string, string | undefined>): TemplateSlot[] {
  return template.slots.filter(s => s.required && !assigned[s.key])
}

// ---- Building ---------------------------------------------------------------------------------------

/** Ground speeds (m/s) the movement blend space places its gaits at. Tuned afterwards in the blend space. */
export const GAIT_SPEEDS = { walk: 1.5, run: 4, sprint: 6 }
/** The Actions layer's cross-fade, in and out of a one-shot. */
export const ACTION_BLEND = 0.15

/**
 * A parameter linked to a measured built-in on the model's parent (the Character node it sits under, or a holder that
 * moves with it): no script sets it. The parent, not the nearest body ('bodied'): Studio's preview character has no
 * body, and a link to one it cannot find is reported as broken every time the animator is tested.
 */
const builtin = (name: string, varName: string, varType: 'number' | 'boolean' = 'number'): AnimationParameter => ({
  name, type: 'variable', default: varType === 'boolean' ? false : 0,
  variable: { nodeRef: 'parent', varName, varType, source: 'builtin' },
})
const trigger = (name: string): AnimationParameter => ({ name, type: 'trigger', default: false })

const all = (...children: AnimationConditionGroup['children']): AnimationConditionGroup => ({ op: 'and', children })
const edge = (from: string, to: string, condition?: AnimationConditionGroup, extra: Partial<AnimationTransition> = {}): AnimationTransition =>
  ({ from, to, conditions: [], ...(condition ? { condition } : {}), ...extra })

export type TemplateResult = {
  machine: AnimationStateMachine
  /** The movement blend space, when two or more gaits were assigned. Add it to the library. */
  fields: AnimationFieldAsset[]
  /** The triggers a script fires, for the summary ("fire these by name"). */
  triggers: string[]
}

/**
 * The Animator for `template` with `assigned` clips, on skeleton `rigId`. `clipLengths` (seconds, by clip name) times
 * each one-shot's way back so its blend-out ends with the clip. `fieldId` fixes the blend space's id (tests).
 */
export function buildFromTemplate(
  template: AnimatorTemplate,
  assigned: Record<string, string | undefined>,
  rigId: string,
  opts: { name?: string; fieldId?: string; clipLengths?: Record<string, number> } = {},
): TemplateResult {
  const has = (k: string) => template.slots.some(s => s.key === k) && !!assigned[k]
  const clip = (k: string) => assigned[k] ?? ''

  const parameters: AnimationParameter[] = []
  const states: AnimationState[] = []
  const transitions: AnimationTransition[] = []
  const fields: AnimationFieldAsset[] = []
  const triggers: string[] = []
  const at = (x: number, y: number) => ({ x, y })

  if (template.id === 'empty') return { machine: { parameters, states, transitions, events: [] }, fields, triggers }

  parameters.push(builtin('Speed', 'planarSpeed'))
  states.push({ name: 'Idle', clipName: clip('idle'), loop: true, speed: 1, isEntry: true, ...at(40, 160) })

  // ---- Moving: a blend space over the gaits present, or the single gait as a plain clip.
  const gaits = (['walk', 'run', 'sprint'] as const).filter(has)
  const moving = gaits.length > 0
  if (gaits.length >= 2 || (gaits.length === 1 && gaits[0] !== 'walk')) {
    const field = buildAnimationFieldAsset(`${opts.name ?? template.name} Movement`, rigId, opts.fieldId)
    field.mode = '1d'
    // The run (sped up) or the sprint covers the top of the range; a walk-only field never gets here.
    field.xAxis = { name: 'Speed', min: 0, max: has('run') || has('sprint') ? GAIT_SPEEDS.sprint : GAIT_SPEEDS.walk }
    field.samples = gaits.map(g => ({ clipName: clip(g), x: GAIT_SPEEDS[g] }))
    // No sprint clip: the run, played faster, covers the sprint speed so the feet do not slide past the edge.
    if (!has('sprint') && has('run')) field.samples.push({ clipName: clip('run'), x: GAIT_SPEEDS.sprint, rateScale: GAIT_SPEEDS.sprint / GAIT_SPEEDS.run })
    fields.push(field)
    states.push({ name: 'Moving', clipName: '', fieldId: field.id, fieldInputs: { x: 'Speed' }, loop: true, speed: 1, ...at(320, 160) })
  } else if (moving) {
    states.push({ name: 'Moving', clipName: clip(gaits[0]), loop: true, speed: 1, ...at(320, 160) })
  }

  if (moving) {
    // A tolerance on each side, so a speed hovering at the threshold does not flip the two every frame.
    const speed = (op: 'gt' | 'lt', value: number) => all({ param: 'Speed', op, value, hysteresis: 0.15 })
    transitions.push(edge('Idle', 'Moving', speed('gt', 0.5), { minDwell: 0.05 }))
    transitions.push(edge('Moving', 'Idle', speed('lt', 0.5), { minDwell: 0.1 }))
  }
  const grounded = ['Idle', ...(moving ? ['Moving'] : [])]

  // ---- Air: jump on take-off, fall once airborne a moment, land on touch-down.
  if (has('jump') || has('fall')) {
    parameters.push(builtin('Grounded', 'isGrounded', 'boolean'), builtin('AirTime', 'airTime'))
    if (has('jump')) {
      parameters.push(builtin('RiseSpeed', 'verticalSpeed'))
      states.push({ name: 'Jump', clipName: clip('jump'), loop: false, speed: 1, ...at(180, 340) })
      for (const g of grounded) transitions.push(edge(g, 'Jump', all({ param: 'RiseSpeed', op: 'gt', value: 1.5 }, { param: 'Grounded', op: 'false' }), { blendTime: 0.1 }))
    }
    if (has('fall')) {
      states.push({ name: 'Fall', clipName: clip('fall'), loop: true, speed: 1, ...at(460, 340) })
      // A short grace: a step down a stair must not read as falling.
      for (const g of grounded) transitions.push(edge(g, 'Fall', all({ param: 'AirTime', op: 'gt', value: 0.25 })))
      if (has('jump')) transitions.push(edge('Jump', 'Fall', undefined, { hasExitTime: true, exitTime: 0.9 }))
    }
    const airborne = [...(has('jump') ? ['Jump'] : []), ...(has('fall') ? ['Fall'] : [])]
    if (has('land')) {
      states.push({ name: 'Land', clipName: clip('land'), loop: false, speed: 1, ...at(320, 500) })
      for (const a of airborne) transitions.push(edge(a, 'Land', all({ param: 'Grounded', op: 'true' }), { blendTime: 0.08 }))
      transitions.push(edge('Land', 'Idle', undefined, { hasExitTime: true, exitTime: 0.8 }))
      if (moving) transitions.push(edge('Land', 'Moving', all({ param: 'Speed', op: 'gt', value: 1 })))
    } else {
      for (const a of airborne) transitions.push(edge(a, 'Idle', all({ param: 'Grounded', op: 'true' }), { blendTime: 0.15 }))
    }
  }

  // ---- Death: a state entered by its trigger from wherever the character is; Revive brings it back.
  if (has('death')) {
    parameters.push(trigger('Died'), trigger('Revive'))
    triggers.push('Died', 'Revive')
    states.push({ name: 'Dead', clipName: clip('death'), loop: false, speed: 1, triggers: [{ trigger: 'Died', blendTime: 0.15, restart: false }], ...at(600, 160) })
    transitions.push(edge('Dead', 'Idle', all({ param: 'Revive', op: 'trigger' })))
  }

  tidied(states, transitions)
  const machine: AnimationStateMachine = { parameters, states, transitions, events: [] }

  // ---- One-shots: a full-body Actions layer resting in an empty state, one state per one-shot entered by its own
  // trigger, back to rest when its clip ends (a little before, so the blend-out ends with the clip).
  const oneShots = template.slots.filter(s => s.trigger && has(s.key))
  if (oneShots.length) {
    const layerStates: AnimationState[] = [{ name: 'Off', clipName: '', loop: true, speed: 1, isEntry: true, ...at(40, 160) }]
    const layerTransitions: AnimationTransition[] = []
    oneShots.forEach((slot, k) => {
      const name = slot.label
      parameters.push(trigger(slot.trigger!))
      triggers.push(slot.trigger!)
      layerStates.push({
        name, clipName: clip(slot.key), loop: false, speed: 1,
        triggers: [{ trigger: slot.trigger!, blendTime: ACTION_BLEND }], ...at(320, 40 + k * 120),
      })
      const length = opts.clipLengths?.[clip(slot.key)] ?? 0
      const exitTime = length > ACTION_BLEND * 2 ? Math.max(0.5, Math.min(1, 1 - ACTION_BLEND / length)) : 1
      layerTransitions.push(edge(name, 'Off', undefined, { hasExitTime: true, exitTime: Number(exitTime.toFixed(3)), blendTime: ACTION_BLEND }))
    })
    tidied(layerStates, layerTransitions)
    const actions: AnimationLayer = { name: 'Actions', blend: 'override', weight: 1, states: layerStates, transitions: layerTransitions }
    machine.layers = [actions]
  }

  return { machine, fields, triggers }
}
