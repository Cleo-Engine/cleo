import { Input, type MouseButton } from 'cleo'

/** One mouse button's press: where and when it went down, and whether it began over UI. */
interface Press { x: number; y: number; at: number; overUI: boolean; moved: boolean }

/**
 * The mouse as a viewer reads it: a press that comes up where it went down is a CLICK, one that travels is a DRAG,
 * and two clicks close together are a DOUBLE CLICK. A press that began over UI (a button, a panel) belongs to the
 * UI: it is neither a click nor a drag in the view, however it ends. The cameras and the tools share one rule, so a
 * drag that orbits never also selects.
 *
 * Call `update()` once a frame before reading; each reading is about this frame. Touch is read through input actions
 * instead (a tap, a double tap, a drag), which already tell a tap from a drag.
 */
export class PointerGesture {
  /** How far the pointer may travel between press and release, in pixels, and still click. */
  clickPixels = 5
  /** The most time between two clicks of a double click, in seconds. */
  doubleClickSeconds = 0.35

  /** The button clicked this frame (released without travelling), or null. */
  clicked: MouseButton | null = null
  /** The button double-clicked this frame, or null. Its second click is also `clicked`. */
  doubleClicked: MouseButton | null = null

  private readonly presses = new Map<MouseButton, Press>()
  private lastClick: { button: MouseButton; x: number; y: number; at: number } | null = null

  update(now: number = performance.now() / 1000): void {
    const mouse = Input.mouse
    this.clicked = null
    this.doubleClicked = null
    for (const button of ['left', 'middle', 'right'] as MouseButton[]) {
      if (mouse.pressed(button)) this.presses.set(button, { x: mouse.x, y: mouse.y, at: now, overUI: mouse.overUI, moved: false })
      const press = this.presses.get(button)
      if (press && !press.moved && Math.hypot(mouse.x - press.x, mouse.y - press.y) > this.clickPixels) press.moved = true
      if (!mouse.released(button)) continue
      this.presses.delete(button)
      if (!press || press.moved || press.overUI) continue
      this.clicked = button
      const last = this.lastClick
      if (last && last.button === button && now - last.at <= this.doubleClickSeconds
          && Math.hypot(mouse.x - last.x, mouse.y - last.y) <= this.clickPixels * 2) {
        this.doubleClicked = button
        this.lastClick = null
      } else {
        this.lastClick = { button, x: mouse.x, y: mouse.y, at: now }
      }
    }
  }

  /** Whether `button` is held in a press that began in the view (not over UI). */
  held(button: MouseButton): boolean {
    const press = this.presses.get(button)
    return !!press && !press.overUI && Input.mouse.down(button)
  }

  /** Whether `button` is held in a press that began in the view and has travelled: a drag. */
  dragging(button: MouseButton): boolean {
    return this.held(button) && !!this.presses.get(button)?.moved
  }

  /** Whether any press now held began over UI: what moves then is the UI's (a slider dragged), not the view's. */
  get busyWithUI(): boolean {
    for (const [button, press] of this.presses) if (press.overUI && Input.mouse.down(button)) return true
    return false
  }

  /** Forget every press, as after the view changes camera. */
  reset(): void {
    this.presses.clear()
    this.lastClick = null
    this.clicked = null
    this.doubleClicked = null
  }
}
