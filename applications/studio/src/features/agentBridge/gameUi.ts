import * as cleo from 'cleo'
import type { Scene, UINode } from 'cleo'
import { ready, readScene, refIn, sleep, throwIfAborted, type CommandResult, type GetHost } from './bridgeHost'
import { formatLogs, logCursor, readLogs } from './agentLogs'
import { nodePath } from './nodeRefs'
import { InputDriver } from './play'
import { planInput, planEnd, type AgentInput } from './playInput'
import { UIPointerRouter, UI_ELEMENT, domHitAt, domPointerEmit, type PointerEl } from './uiPointer'
import { isUINode, uiLine, uiOutline, uiRef, uiStateLines, uiValueText } from './uiOutline'

// ui (MCP tool): the application's menus and HUD as an agent meets them. tree reads them (what each element shows,
// where it is, what can be clicked or focused, which screens are open); press clicks one through the page, as a
// player's mouse would, so a screen covering it takes the click instead; navigate plays the UI map's keys (Navigate,
// Submit, Cancel) and says where the focus went. A test of a menu is a few calls, with no pixel guessing.

/** A navigate step: a Navigate direction, or Submit or Cancel. */
const STEP_ACTIONS: Record<string, string> = {
  up: 'Navigate.up', down: 'Navigate.down', left: 'Navigate.left', right: 'Navigate.right', submit: 'Submit', cancel: 'Cancel',
}

/** Seconds between navigate steps: past one frame and the first-frame skip, short of the key repeat (0.4 s). */
const STEP_EVERY = 0.2

function playingScene(getHost: GetHost, what: string): Scene {
  const h = ready(getHost)
  if (!h.engine.isPlayMode) throw new Error(`Nothing is running: ${what} needs the application in play. Start it with play_control {"action":"play"}.`)
  if (h.engine.isSimulating) throw new Error(`Simulate controls no player and its application input is off: ${what} needs play_control {"action":"play"}.`)
  return h.engine.instance!.scene
}

function uiNodeAt(getHost: GetHost, scene: Scene, ref: unknown): UINode {
  if (typeof ref !== 'string' || !ref) throw new Error('Give node: the UI element, e.g. "/Pause Menu/Resume".')
  const node = refIn(getHost(), scene, ref)
  if (!isUINode(node)) throw new Error(`${nodePath(node, scene.root)} is a ${node.nodeType}, not UI.`)
  return node
}

function state(scene: Scene): string[] {
  return uiStateLines(scene, cleo.UI.screens.list, cleo.UI.focused)
}

/** New log lines since `cursor`, when there are any. */
function logsSince(cursor: number): string[] {
  const entries = readLogs({ since: cursor, limit: 200 })
  return entries.length ? [`${entries.length} new log entr${entries.length === 1 ? 'y' : 'ies'}:`, formatLogs(entries, { maxLines: 30 })] : []
}

/** The element the UI layer drew for a node, when it is on the page with a size. */
function elementOf(node: UINode): HTMLElement | null {
  for (const el of Array.from(document.querySelectorAll<HTMLElement>(`[data-ui-id="${CSS.escape(node.id)}"]`))) {
    const r = el.getBoundingClientRect()
    if (r.width > 0 && r.height > 0) return el
  }
  return null
}

/** Where to click on an element, in client pixels: its centre, or for a slider the point that sets `value`. */
function clickPoint(node: UINode, el: HTMLElement, value: unknown): { x: number; y: number } {
  const r = el.getBoundingClientRect()
  if (value === undefined) return { x: r.left + r.width / 2, y: r.top + r.height / 2 }
  if (!(node instanceof cleo.UISliderNode)) throw new Error('value is for a slider (a number) or a text input (a string).')
  if (typeof value !== 'number') throw new Error(`value for a slider is a number from ${node.min} to ${node.max}.`)
  const span = node.max - node.min
  const f = span > 0 ? Math.min(1, Math.max(0, (value - node.min) / span)) : 0
  // Half a pixel inside, so the ends of the track land on it.
  return node.vertical
    ? { x: r.left + r.width / 2, y: Math.min(r.bottom - 0.5, Math.max(r.top + 0.5, r.bottom - f * r.height)) }
    : { x: Math.min(r.right - 0.5, Math.max(r.left + 0.5, r.left + f * r.width)), y: r.top + r.height / 2 }
}

/** What the UI node whose element is at a point is, for an answer that says what took a click. */
function describeHit(scene: Scene, hit: PointerEl | null): string {
  const id = (hit?.closest(UI_ELEMENT) as unknown as Element | null)?.getAttribute('data-ui-id')
  const node = id ? scene.getNodeById(id) : null
  return isUINode(node) ? uiRef(node, scene) : 'something that is not UI (Studio\'s own panels, or nothing)'
}

/** Type into a text input as the page does: the native value, then the input event React listens for. */
function typeInto(input: HTMLInputElement, text: string): void {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
  if (setter) setter.call(input, text); else input.value = text
  input.dispatchEvent(new Event('input', { bubbles: true }))
}

async function press(p: any, getHost: GetHost, signal?: AbortSignal): Promise<CommandResult> {
  const scene = playingScene(getHost, 'press')
  const node = uiNodeAt(getHost, scene, p.node)
  const path = nodePath(node, scene.root)
  if (!node.resolvedVisible) throw new Error(`${path} is hidden, so a player cannot click it.`)
  if (!node.interactive) throw new Error(`${path} is not interactive (its Interactive box is off): a click passes through it to what is below.`)
  const isText = node instanceof cleo.UITextInputNode
  if (p.submit && !isText) throw new Error('submit is for a text input.')
  if (typeof p.value === 'string' && !isText) throw new Error('A string value is for a text input.')
  const el = elementOf(node)
  if (!el) throw new Error(`${path} is not drawn in the viewport (off screen, or no size).`)

  const canvasEl = getHost().engine.instance!.renderer.canvas
  const router = new UIPointerRouter(domHitAt, canvasEl as unknown as PointerEl, domPointerEmit)
  const at = isText ? clickPoint(node, el, undefined) : clickPoint(node, el, p.value)
  const hit = router.uiAt(at.x, at.y)
  if (!hit || !el.contains(hit as unknown as Element))
    throw new Error(`${path} is covered there: a click lands on ${describeHit(scene, domHitAt(at.x, at.y))}. `
      + 'Close what is on top first (an open screen that blocks below takes every click over it).')

  const before = uiValueText(node)
  const cursor = logCursor()
  router.move(at.x, at.y)
  router.down(at.x, at.y, 0)
  await sleep(50)
  router.up(at.x, at.y, 0)
  if (isText) {
    // A real click puts the caret in the field, which a dispatched one does not: focus it, then type and submit.
    const input = el.querySelector('input')
    if (!input) throw new Error(`${path} has no text field on the page.`)
    input.focus()
    if (typeof p.value === 'string') typeInto(input, p.value)
    if (p.submit) input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true, cancelable: true }))
  }
  router.reset()
  // A few frames for the application to answer: a handler, a screen that opens, a focus that moves.
  await sleep(120)
  throwIfAborted(signal)

  const disabled = (node as any).disabled ? ' It is disabled: the press did nothing.' : ''
  const frame = canvasEl.getBoundingClientRect()
  const where = `at canvas pixel (${Math.round(at.x - frame.left)}, ${Math.round(at.y - frame.top)})`
  const after = node.scene ? uiValueText(node) : ''
  const lines = [
    `Clicked ${path} [${node.nodeType}] ${where}.${disabled}`
      + (after && after !== before ? ` Now ${after} (was ${before}).` : node.scene ? '' : ' It has left the scene.'),
    ...state(scene),
    ...logsSince(cursor),
  ]
  return { text: lines.join('\n') }
}

async function navigate(p: any, getHost: GetHost, signal?: AbortSignal): Promise<CommandResult> {
  const scene = playingScene(getHost, 'navigate')
  const h = getHost()
  const steps: string[] = Array.isArray(p.steps) ? p.steps : []
  if (!steps.length) throw new Error('Give steps, e.g. ["down", "down", "submit"].')
  // The UI map's own bindings: an application map may have a Cancel or a Navigate of its own.
  const uiMap = { maps: h.engine.inputMap.maps.filter((m: { name: string }) => m.name === 'UI') } as typeof h.engine.inputMap
  if (!uiMap.maps.length) throw new Error('The project has no UI input map, so nothing navigates menus.')
  const inputs: AgentInput[] = steps.map((s, i) => {
    const action = STEP_ACTIONS[s]
    if (!action) throw new Error(`step ${i + 1}: "${s}" is not one of ${Object.keys(STEP_ACTIONS).join(', ')}.`)
    return { at: 0.05 + i * STEP_EVERY, action }
  })
  const plan = planInput(inputs, uiMap)
  const cursor = logCursor()
  const driver = new InputDriver(plan, h.engine.instance!.renderer.canvas)
  const started = performance.now()
  const end = planEnd(plan) + 0.15
  try {
    for (;;) {
      throwIfAborted(signal)
      const t = (performance.now() - started) / 1000
      driver.advance(t)
      if (t >= end || !getHost().engine.isPlayMode) break
      await sleep(8)
    }
  } finally {
    driver.releaseAll()
  }
  const focused = cleo.UI.focused
  const lines = [
    `Played ${steps.join(', ')} on the UI map.`,
    ...state(scene),
    ...(focused ? [`Focused: ${uiLine(focused)}`] : []),
    ...logsSince(cursor),
  ]
  return { text: lines.join('\n') }
}

function tree(p: any, getHost: GetHost): CommandResult {
  const h = ready(getHost)
  const scene = readScene(h)
  const root = p.root ? uiNodeAt(getHost, scene, p.root) : undefined
  const { text, shown, total } = uiOutline(scene, { root })
  const view = scene.uiViewport
  const header = [
    `UI of ${h.engine.isPlayMode ? 'the running application' : 'the open scene (editing: no screens open, rects as last laid out)'}; `
      + `viewport ${Math.round(view.width)}x${Math.round(view.height)} UI pixels, which are play_control's cursor pixels.`,
    ...(h.engine.isPlayMode ? state(scene) : []),
  ]
  return {
    text: [...header, text || 'No UI in this scene.', ...(shown < total ? [`(${total - shown} more; narrow with root)`] : [])].join('\n'),
  }
}

export async function gameUi(p: any, getHost: GetHost, signal?: AbortSignal): Promise<CommandResult> {
  switch (p.action) {
    case 'tree': return tree(p, getHost)
    case 'press': return press(p, getHost, signal)
    case 'navigate': return navigate(p, getHost, signal)
    default: throw new Error(`Unknown action ${JSON.stringify(p.action)}.`)
  }
}
