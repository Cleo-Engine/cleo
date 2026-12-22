// What a script's source says about how it plays, read from the text (not compiled): the handlers it runs, the input
// actions it reads, the events it listens for and sends, the node names it looks up. The agent's project brief and the
// Effects of a change use it. Pattern-based, so it reads what a script writes literally and leaves out what it builds
// at run time (an action name in a variable): it informs, it is never a check that blocks.

/** The lifecycle and physics handlers the engine calls on a script, in the order a reader expects them. */
export const HANDLERS = [
  'onStart', 'onUpdate', 'onThink', 'onFixedUpdate', 'onLateUpdate', 'onCollision', 'onCollisionEnd', 'onTriggerEnter', 'onTriggerExit',
  'onSpawn', 'onDespawn', 'onDestroy', 'onEnable', 'onDisable',
] as const

export interface ScriptFacts {
  /** Handlers it defines (HANDLERS order). */
  handlers: string[]
  /** Input actions it reads by name: @onAction / @onHold / @onTap, Input.pressed('X') and the like. */
  actions: string[]
  /** Event channels it listens for: @onEvent / @eventListener / Events.next / Events.on. Namespaced ones ("ui:Pressed") included. */
  listens: string[]
  /** Event channels it sends: Events.emit / @eventDispatch / emit('X'). */
  sends: string[]
  /** Node names it looks up: @find('X'), find('X'). */
  finds: string[]
}

const uniq = (list: Iterable<string>): string[] => [...new Set(list)].filter(Boolean)

/** Every first string argument of the calls `pattern` matches (its first group is the string). */
function strings(source: string, pattern: RegExp): string[] {
  const out: string[] = []
  for (const m of source.matchAll(pattern)) out.push(m[1])
  return out
}

/** Comments out: a name in a comment is not one the script uses. Strings stay (they ARE the names). */
export function withoutComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[^:'"`])\/\/.*$/gm, '$1')
}

const STR = `['"\`]([^'"\`$]+)['"\`]`

export function scriptFacts(source: string): ScriptFacts {
  const s = withoutComments(source)
  const handlers = HANDLERS.filter(h => new RegExp(`(^|\\s|\\b(async|override|public|protected)\\s+)${h}\\s*\\(`, 'm').test(s))
  const actions = uniq([
    ...strings(s, new RegExp(`@on(?:Action|Hold|Tap)\\(\\s*${STR}`, 'g')),
    ...strings(s, new RegExp(`\\bInput\\.(?:pressed|started|released|value|vector|heldSeconds|state|phase)\\(\\s*${STR}`, 'g')),
  ])
  const listens = uniq([
    ...strings(s, new RegExp(`@(?:onEvent|eventListener)\\(\\s*${STR}`, 'g')),
    ...strings(s, new RegExp(`\\bEvents\\.(?:next|on|once|route)\\(\\s*${STR}`, 'g')),
  ])
  const sends = uniq([
    ...strings(s, new RegExp(`\\bEvents\\.emit\\(\\s*${STR}`, 'g')),
    ...strings(s, new RegExp(`@eventDispatch\\(\\s*${STR}`, 'g')),
    ...strings(s, new RegExp(`\\.(?:emit|dispatch)\\(\\s*${STR}`, 'g')),
  ])
  const finds = uniq([
    ...strings(s, new RegExp(`@find\\(\\s*${STR}`, 'g')),
    ...strings(s, new RegExp(`\\bfind(?:<[^>]*>)?\\(\\s*${STR}`, 'g')),
  ]).filter(n => !n.startsWith('/') || n.length > 1)
  return { handlers, actions, listens, sends, finds }
}

/**
 * A channel no script sends that a script listens for: global names only. Namespaced ones ("ui:Pressed",
 * "animation:footstep") and wildcards come from the engine itself, so a script not sending them says nothing.
 */
export function unsentChannels(listens: readonly string[], sentAnywhere: ReadonlySet<string>): string[] {
  return listens.filter(c => !c.includes(':') && !c.includes('*') && !sentAnywhere.has(c))
}

/** The project's input action names, every map. */
export function actionNames(inputMap: { maps?: { actions?: { name: string }[] }[] } | null | undefined): Set<string> {
  return new Set((inputMap?.maps ?? []).flatMap(m => (m.actions ?? []).map(a => a.name)))
}
