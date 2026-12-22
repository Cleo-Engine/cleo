import type { Node } from 'cleo'
import type { AiBrainAsset } from '../../../utils/aiBrains'
import { userChildren } from '../nodeRefs'
import { warn, note, type Effect } from './effects'
import { withoutComments } from './scriptFacts'

// Work the engine has a system for, done by hand: a pool of meshes moved as particles, an opponent steered with
// setPosition, a camera shaken with Math.random(). Said in the Effects of the change that adds it, with the call that
// makes the engine's own, while replacing it is still one step. Read from the text and the nodes, so a guess: every
// line says what was seen, none blocks, and each looks for two signs together rather than one word.

const MOVES = /(?:\.(?:setPosition|setX|setY|setZ|setWorldPosition|addX|addY|addZ|translate\w*|moveForward|moveRight)\s*\(|\.position\s*(?:\[\d\]\s*)?[-+]?=(?!=))/

/** The text from `open` (the index of a bracket) to its match, brackets left out. */
function inside(s: string, open: number): string {
  const pair: Record<string, string> = { '(': ')', '{': '}', '[': ']' }
  const a = s[open], b = pair[a]
  let depth = 0
  for (let i = open; i < s.length; i++) {
    if (s[i] === a) depth++
    else if (s[i] === b && --depth === 0) return s.slice(open + 1, i)
  }
  return s.slice(open + 1)
}

/** The bodies of the loops over a list: `for (const x of ...) {}` and `.forEach(x => {})`. */
function listLoops(s: string): string[] {
  const out: string[] = []
  for (const m of s.matchAll(/\bfor\s*\(/g)) {
    const at = m.index! + m[0].length - 1
    const head = inside(s, at)
    if (!/\bof\b/.test(head) && !/\.length\b/.test(head)) continue
    const rest = at + head.length + 2
    const brace = /^\s*\{/.exec(s.slice(rest))
    out.push(brace ? inside(s, rest + brace[0].length - 1) : s.slice(rest, s.indexOf('\n', rest) + 1 || undefined))
  }
  for (const m of s.matchAll(/\.forEach\s*\(/g)) out.push(inside(s, m.index! + m[0].length - 1))
  return out
}

/** The arguments of every call that places a node. */
const placings = (s: string) => [...s.matchAll(/\.(?:setPosition|setX|setY|setZ|setWorldPosition)\s*\(/g)].map(m => inside(s, m.index! + m[0].length - 1))

/** The words in a script's names, so "thinkTimer" says "think" and "CPUBat" says "cpu". */
const wordsOf = (s: string) => new Set(s.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2').toLowerCase().split(/[^a-z]+/))

const AGENT_WORDS = ['cpu', 'ai', 'enemy', 'enemies', 'opponent', 'rival', 'bot', 'npc', 'chase', 'chasing', 'patrol', 'think', 'guard', 'monster']

export type SystemFound = 'particles' | 'shake' | 'steering' | 'physics'

/** The engine systems a script does by hand, as far as its text shows. */
export function reinvented(source: string, name = ''): SystemFound[] {
  const s = withoutComments(source)
  const out: SystemFound[] = []
  if (!MOVES.test(s)) return out
  const steps = [...s.matchAll(/\b(?:onUpdate|onFixedUpdate|onLateUpdate|onThink)\s*\(\s*(\w+)/g)].map(m => m[1])
  const dt = `(?:${[...new Set([...steps, 'dt', 'delta', 'deltaTime'])].join('|')})`
  const hasDt = new RegExp(`\\b${dt}\\b`)
  const base = /\bclass\s+\w+\s+extends\s+(\w+)/.exec(s)?.[1] ?? ''
  const camera = /Camera/.test(base)
  const said = wordsOf(`${name} ${s}`)

  // Particles: a list moved each frame, its entries with a life that runs out.
  if (steps.length && listLoops(s).some(body => MOVES.test(body) && hasDt.test(body)
    && /\b(?:\w+\.)?(?:life|lifetime|lifespan|ttl|age)\b/i.test(body)
    && /(?:\*\s*\w*(?:dt|delta)|\b(?:vel|velocity|vx|vy|vz)\b)/i.test(body))) out.push('particles')

  // A camera shaken: random numbers in where it is put.
  // A camera is told by its name, or by what a local or a field of that name holds.
  const held = [...s.matchAll(/(?:\b(?:const|let)\s+|@attribute\s+(?:public\s+)?)(\w+)[!?]?\s*(?::\s*\w*Camera\w*|=[^;\n]*\b\w*[cC]amera\w*\b[^;\n(]*(?=[;\n]))/g)].map(m => m[1])
  const lens = new RegExp(`\\b(?:\\w*(?:[cC]amera|[lL]ens)\\w*${held.map(h => `|${h}`).join('')})\\.(?:setPosition|setX|setY|setZ)\\s*\\(`, 'g')
  const engineShake = /\.shake(?:Sustained)?\s*\(/.test(s)
  if (!engineShake && /Math\.random\s*\(/.test(s) && (camera
    ? placings(s).some(a => /Math\.random/.test(a)) || ['shake', 'trauma', 'rumble'].some(w => said.has(w))
    : [...s.matchAll(lens)].some(m => /Math\.random/.test(inside(s, m.index! + m[0].length - 1))))) out.push('shake')

  // Physics: a velocity added up on two axes and turned round at an edge.
  const integrated = [...s.matchAll(new RegExp(`[\\w.\\]\\[]+\\s*\\+=\\s*[^;\\n]*\\*[^;\\n]*\\b${dt}\\b`, 'g'))].length
  const turned = /([\w.]+(?:\[\d\])?)\s*(?:\*=\s*-|=\s*-\s*(?:\1\b|Math\.abs\(\s*\1))/.test(s)
  if (integrated >= 2 && turned && !/\.velocity\b/.test(s)) out.push('physics')

  // Steering: a Controller that places its character, or an opponent stepped toward something at a top speed.
  if (base === 'ControllerNode') { if (steps.length) out.push('steering') }
  else if (!camera && steps.length && AGENT_WORDS.some(w => said.has(w))) {
    const clamped = [...s.matchAll(/Math\.(?:min|max)\s*\(/g)].some(m => {
      const args = inside(s, m.index! + m[0].length - 1)
      return hasDt.test(args) && /Math\.(?:min|max)\s*\(/.test(args) && /\s*-\s*/.test(args)
    })
    const headed = /\b(?:normalize|Math\.hypot|Math\.atan2|distance)\s*\(/.test(s) && /\b(?:target|player|goal|ball)\w*\.(?:worldPosition|position)\b/i.test(s)
      && new RegExp(`\\*\\s*(?:this\\.)?\\w*\\s*\\*?\\s*${dt}\\b`).test(s)
    if (clamped || headed || /\bmoveTowards?\s*\(/.test(s)) out.push('steering')
  }
  return out
}

const SAID: Record<SystemFound, (script: string) => string> = {
  particles: s => `${s} moves a pool of nodes as particles. The engine has particle systems: asset_write {"kind":"particleSystem","name":"Sparks","preset":"sparks","assignTo":[...]}, and the script only places the node and calls restart() (engine_systems {"system":"particles"}).`,
  shake: s => `${s} shakes a camera with random offsets. A Camera Rig does it: scene_edit create cameraRig (it comes with its camera), then rig.shake(0.5) (engine_systems {"system":"camera"}).`,
  physics: s => `${s} adds up a velocity and turns it round at the edges by hand. A Collider does both: mass, restitution 1, friction 0, static walls, and the script sets its velocity and hears onCollision (engine_systems {"system":"physics"}).`,
  steering: s => `${s} moves an AI or a character by setting its position. An AI brain steers it: a Character under a Collider, a Controller with controlSource "ai", states with goals (arrive, path, patrol, follow...); the script only says what to go for (engine_systems {"system":"ai"}).`,
}

/** For script_write: what a script does that the engine has a system for. */
export function scriptSystemEffects(asset: { name: string; source: string }): Effect[] {
  return reinvented(asset.source, asset.name).map(f => warn(SAID[f](asset.name)))
}

/** For asset_write: a brain that leaves all its moving to a script. */
export function brainSystemEffects(brain: Pick<AiBrainAsset, 'name' | 'kind' | 'machine'>): Effect[] {
  if (brain.kind !== 'behavior') return []
  const states = brain.machine.states
  if (!states.some(s => s.goal === 'script') || states.some(s => s.goal !== 'script' && s.goal !== 'idle')) return []
  return [warn(`No state of ${brain.name} steers: every goal is "script" or "idle", so a script still does all the moving. Give the states that move a goal (arrive, path, patrol, follow, flee, strafe...) and a targetKey; "script" is for an attack or a pause.`)]
}

/** Hidden copies that make a pool, and copies enough to draw as one. */
const POOL_MIN = 12
const COPIES_MIN = 60

/** For scene_edit: many copies of one mesh under a parent the call touched. */
export function copiesEffects(touched: readonly Node[], path: (n: Node) => string): Effect[] {
  const parents = new Set<Node>()
  for (const n of touched) if (n.nodeType === 'model' && n.parent) parents.add(n.parent)
  const out: Effect[] = []
  for (const parent of parents) {
    const same = new Map<string, Node[]>()
    for (const c of userChildren(parent)) {
      if (c.nodeType !== 'model' || userChildren(c).length) continue
      // Copies are told by their name without its number, as create's `at` and Studio's Duplicate give them.
      const key = c.name.replace(/[\s_.-]*\(?\d+\)?$/, '')
      const list = same.get(key)
      if (list) list.push(c); else same.set(key, [c])
    }
    for (const [name, list] of same) {
      const hidden = list.filter(c => c.visible === false).length
      if (hidden >= POOL_MIN) out.push(warn(`${hidden} hidden copies of "${name}" under ${path(parent)}: a pool for sparks or debris is a particle system's job (asset_write {"kind":"particleSystem","preset":"sparks",...}, a particleSystem node; engine_systems {"system":"particles"}).`))
      else if (list.length >= COPIES_MIN) out.push(note(`${list.length} copies of "${name}" under ${path(parent)}, a node and a draw each: an instancedModel draws them as one (engine_systems {"system":"landscape"}).`))
    }
  }
  return out
}
