// Where an agent's mouse lands when UI is under it. The UI layer sits over the render canvas, so a player's
// press on a button reaches the button, and the application's own mouse actions never hear it: an agent's press must go
// the same way, or play_control could never click a menu and every click on one would also fire the application's Fire.
// The router works on what `elementFromPoint` finds, which honours pointer-events, so a screen that blocks what is
// below takes the click exactly as it would from a player. Pure over `emit`, so it is tested with fake elements;
// play.ts and gameUi.ts give it the page.

/** The part of an Element the router reads. */
export interface PointerEl {
  closest(selector: string): PointerEl | null
  contains(other: PointerEl | null): boolean
  readonly parentElement: PointerEl | null
}

/** What one emitted event carries, in client pixels. */
export interface PointerInit {
  clientX: number
  clientY: number
  /** The button that changed; -1 for a move. */
  button: number
  /** Every button held after the event, as a bit mask. */
  buttons: number
  relatedTarget?: PointerEl | null
}

export type PointerEmit = (target: PointerEl, type: string, init: PointerInit) => void

/** Every element of the UI layer carries its node's id. */
export const UI_ELEMENT = '[data-ui-id]'

export class UIPointerRouter {
  /** The UI element under the cursor (the innermost one hit), or null over the application. */
  private over: PointerEl | null = null
  /** The UI element each held button was pressed on: it hears the moves and the release, as pointer capture would. */
  private pressed = new Map<number, PointerEl>()
  private x = 0
  private y = 0

  /**
   * @param hitAt the element at a client point (`document.elementFromPoint`), null when there is none
   * @param application the render canvas: what is under the cursor when no UI is
   */
  constructor(private hitAt: (x: number, y: number) => PointerEl | null, private game: PointerEl, private emit: PointerEmit) {}

  /** The UI element at a client point, or null when the application (or anything else) is there. */
  uiAt(x: number, y: number): PointerEl | null {
    const hit = this.hitAt(x, y)
    return hit && hit !== this.game && hit.closest(UI_ELEMENT) ? hit : null
  }

  /** Whether a press of `button` is held on UI. */
  holds(button: number): boolean {
    return this.pressed.has(button)
  }

  private mask(): number {
    let m = 0
    for (const b of this.pressed.keys()) m |= 1 << b
    return m
  }

  private init(button: number, relatedTarget?: PointerEl | null): PointerInit {
    return { clientX: this.x, clientY: this.y, button, buttons: this.mask(), ...(relatedTarget !== undefined ? { relatedTarget } : {}) }
  }

  /** Put the cursor at a client point: leave what it left and enter what it reached. */
  private cross(x: number, y: number): void {
    this.x = x
    this.y = y
    const now = this.uiAt(x, y)
    if (now === this.over) return
    const from = this.over ?? this.game
    const to = now ?? this.game
    this.emit(from, 'pointerout', this.init(-1, to))
    this.emit(to, 'pointerover', this.init(-1, from))
    this.over = now
  }

  /** The cursor moved to a client point. Over UI, or while a press on UI is held, the UI hears the move. */
  move(x: number, y: number): void {
    this.cross(x, y)
    const target = this.pressed.values().next().value ?? this.over
    if (target) this.emit(target, 'pointermove', this.init(-1))
  }

  /** A button went down at a client point. True when UI took it: the application must not hear it. */
  down(x: number, y: number, button: number): boolean {
    this.cross(x, y)
    const target = this.over
    if (!target) return false
    this.pressed.set(button, target)
    this.emit(target, 'pointerdown', this.init(button))
    this.emit(target, 'mousedown', this.init(button))
    return true
  }

  /**
   * A button went up at a client point. True when its press was on UI: the release goes to what was pressed, and a
   * left click lands on the innermost element holding both where it went down and where it came up, as a browser's.
   */
  up(x: number, y: number, button: number): boolean {
    const from = this.pressed.get(button)
    if (!from) return false
    this.pressed.delete(button)
    this.cross(x, y)
    this.emit(from, 'pointerup', this.init(button))
    this.emit(this.over ?? this.game, 'mouseup', this.init(button))
    if (button === 0 && this.over) {
      const common = commonAncestor(from, this.over)
      if (common?.closest(UI_ELEMENT)) this.emit(common, 'click', this.init(button))
    }
    return true
  }

  /** Let go of every button held on UI (no click) and leave the UI: the end of a run. */
  reset(): void {
    for (const [button, el] of [...this.pressed]) {
      this.pressed.delete(button)
      this.emit(el, 'pointerup', this.init(button))
      this.emit(el, 'mouseup', this.init(button))
    }
    if (this.over) {
      const from = this.over
      this.over = null
      this.emit(from, 'pointerout', this.init(-1, this.game))
      this.emit(this.game, 'pointerover', this.init(-1, from))
    }
  }
}

function commonAncestor(a: PointerEl, b: PointerEl): PointerEl | null {
  for (let n: PointerEl | null = a; n; n = n.parentElement) if (n === b || n.contains(b)) return n
  return null
}

/**
 * The page's side of the router: events as the browser would make them, on real elements. Every one bubbles, so
 * React's handlers on the UI layer and the input sampler's on the window hear them as they hear a player's.
 */
export function domPointerEmit(target: PointerEl, type: string, init: PointerInit): void {
  const common = {
    bubbles: true, cancelable: true, composed: true,
    clientX: init.clientX, clientY: init.clientY, buttons: init.buttons,
    relatedTarget: (init.relatedTarget ?? null) as EventTarget | null,
  }
  // A pointer event's button is -1 when none changed (a move); a mouse event's is 0.
  const event = type.startsWith('pointer')
    ? new PointerEvent(type, { ...common, button: init.button, pointerId: 1, pointerType: 'mouse', isPrimary: true })
    : new MouseEvent(type, { ...common, button: Math.max(0, init.button) })
  ;(target as unknown as Element).dispatchEvent(event)
}

/** The page's `elementFromPoint`, or nothing while the mouse is captured: then every press goes to the application. */
export function domHitAt(x: number, y: number): PointerEl | null {
  if (document.pointerLockElement) return null
  return document.elementFromPoint(x, y) as unknown as PointerEl | null
}
