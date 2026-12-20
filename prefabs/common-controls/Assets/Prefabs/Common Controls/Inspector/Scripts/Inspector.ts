import { Events, Input, UIButtonNode, UIPanelNode, UIRootNode, UITextNode, type ActionName, type Color, type Node } from 'cleo'
import { attribute, child, eventListener, onEvent } from 'cleo/decorators'
import { PointerGesture } from '@/Prefabs/Common Controls/Core/Scripts/Pointer Gesture'
import { drawsSomething } from '@/Prefabs/Common Controls/Core/Scripts/Framing'
import { ViewerEvents, keepMouseFree, liveViewerCamera } from '@/Prefabs/Common Controls/Core/Scripts/Viewer Events'
import { detailsOf, kindOf } from '@/Prefabs/Common Controls/Inspector/Scripts/Node Facts'

/** The event it sends when what is selected changes: the node, or null. */
export const INSPECTOR_SELECTED = 'inspector:Selected'

/**
 * Point at something in the view to see what it is: it is outlined, and after a moment a tooltip names it. Click it
 * (or tap it) to select it: the outline holds and a card shows its name, its type, where it sits and its public
 * variables, with buttons to frame it, hide it, show it alone, or show everything again. Escape lets it go.
 *
 * What a click selects is the whole object: the nearest template copy the surface belongs to (a chair, a pump), or the
 * surface's own node when it is in none. `inspector:Selected` tells the application's scripts what was selected.
 */
export default class InspectorNode extends UIRootNode {
  /** Seconds the pointer rests on something before the tooltip names it. */
  @attribute('Inspect', { min: 0, max: 5, step: 0.1 }) hoverDelay = 0.5
  /** Name what the pointer rests on in a tooltip. */
  @attribute('Inspect') showTooltip = true
  /** Outline what the pointer is over. */
  @attribute('Inspect') outlineHover = true
  /** A click selects the whole template copy a surface belongs to; off, the surface's own node. */
  @attribute('Inspect') selectWhole = true
  /** Only nodes in this group (or under one in it) can be picked. Empty: anything drawn. */
  @attribute('Inspect') onlyGroup = ''
  /** Nodes in this group (or under one in it) are never picked: a floor, a sky dome. */
  @attribute('Inspect') skipGroup = 'not inspectable'
  /** The outline's colour. */
  @attribute('Inspect') outlineColor: Color = [0.04, 0.35, 1]
  /** Show the node's public variables on the card. */
  @attribute('Card') showVariables = true
  /** The most variables the card lists. */
  @attribute('Card', { min: 0, max: 40 }) maxVariables = 12

  /** A tap selects. */
  @attribute('Input') tapAction: ActionName = 'View Select'
  /** Lets the selection go. */
  @attribute('Input') cancelAction: ActionName = 'Cancel'

  @child('Tooltip', UIPanelNode) private tooltip: UIPanelNode | null = null
  @child('Tooltip Text', UITextNode) private tooltipText: UITextNode | null = null
  @child('Card', UIPanelNode) private card: UIPanelNode | null = null
  @child('Title', UITextNode) private cardTitle: UITextNode | null = null
  @child('Kind', UITextNode) private cardKind: UITextNode | null = null
  @child('Details', UITextNode) private cardDetails: UITextNode | null = null
  @child('Isolate', UIButtonNode) private isolateButton: UIButtonNode | null = null

  private _inspPointer: PointerGesture | null = null
  private _inspSelected: Node | null = null
  private _inspHovered: Node | null = null
  private _inspRested = 0
  private _inspLastXY: [number, number] = [-1, -1]
  private _inspSinceProbe = 0
  private _inspOn = true
  /** What Hide and Isolate hid, so Show all brings back exactly that. */
  private _inspHidden: Node[] = []
  private _inspIsolated = false

  onStart() {
    this._inspPointer = new PointerGesture()
    // A Color field is linear; the outline is drawn as it shows on screen.
    const shown = (c: number) => Math.pow(Math.max(0, Math.min(1, c)), 1 / 2.2)
    if (this.scene) this.scene.highlightColor = [shown(this.outlineColor[0]), shown(this.outlineColor[1]), shown(this.outlineColor[2])]
    this.showCard(null)
    this.hideTooltip()
  }

  onUpdate(delta: number) {
    const pointer = this._inspPointer!
    pointer.update()
    if (!this._inspOn) return
    // Clicks select: the mouse stays free, a click never captures it (every frame: the host may arm it again).
    keepMouseFree()

    // Hover: a pick when the pointer moved (at most every 50 ms), the outline at once, the tooltip once it rests.
    this._inspSinceProbe += delta
    const mouse = Input.mouse
    const moved = mouse.x !== this._inspLastXY[0] || mouse.y !== this._inspLastXY[1]
    if (moved) this._inspRested = 0
    else this._inspRested += delta
    if (moved && this._inspSinceProbe >= 0.05) {
      this._inspSinceProbe = 0
      this._inspLastXY = [mouse.x, mouse.y]
      const busy = mouse.overUI || !mouse.overCanvas || pointer.busyWithUI || pointer.held('left') || pointer.held('right')
      this.setHovered(busy ? null : this.pickTarget())
    }
    if (this._inspHovered && this.showTooltip && this._inspRested >= this.hoverDelay) this.placeTooltip(this._inspHovered)
    else this.hideTooltip()

    // Select: a click that did not drag, or a tap. A click on the floor while walking is the walk's.
    if (pointer.clicked === 'left' || Input.started(this.tapAction)) {
      if (!mouse.overUI && !this.floorWhileWalking()) this.select(this.pickTarget())
    }
    if (this._inspSelected && Input.started(this.cancelAction)) this.select(null)
    // A selected node that left the scene is let go.
    if (this._inspSelected && !this._inspSelected.scene) this.select(null)
  }

  /** Select `node` (null: nothing): its outline holds and its card shows. */
  select(node: Node | null): void {
    if ((node?.id ?? null) === (this._inspSelected?.id ?? null)) return
    this._inspSelected = node
    this.applyOutline()
    this.showCard(node)
    Events.emit(INSPECTOR_SELECTED, node)
  }

  /** The node selected now, or null. */
  get selectedNode(): Node | null { return this._inspSelected }

  @onEvent('viewer:Tool') private _inspOnTool(name: string) {
    this._inspOn = !name || name === 'inspect'
    if (!this._inspOn) { this.setHovered(null); this.hideTooltip() }
  }

  @eventListener('ui:Pressed', { where: { name: 'Focus' } }) private _inspFocus() {
    if (this._inspSelected) ViewerEvents.fit([this._inspSelected])
  }
  @eventListener('ui:Pressed', { where: { name: 'Hide' } }) private _inspHide() {
    const node = this._inspSelected
    if (!node) return
    node.visible = false
    this._inspHidden.push(node)
    this.select(null)
  }
  @eventListener('ui:Pressed', { where: { name: 'Isolate' } }) private _inspIsolate() {
    if (this._inspIsolated) { this.showAll(); return }
    const keep = this._inspSelected
    if (!keep || !this.scene) return
    const walk = (n: Node) => {
      if (n.id === keep.id) return
      if (drawsSomething(n) && n.visible && !this.isAncestorOf(n, keep)) { n.visible = false; this._inspHidden.push(n); return }
      for (const c of n.children) walk(c)
    }
    walk(this.scene.root)
    this._inspIsolated = true
    if (this.isolateButton) this.isolateButton.label = 'Show all'
  }
  @eventListener('ui:Pressed', { where: { name: 'Show All' } }) private _inspShowAll() { this.showAll() }
  @eventListener('ui:Pressed', { where: { name: 'Close' } }) private _inspClose() { this.select(null) }

  /** Show again everything Hide and Isolate hid. */
  showAll(): void {
    for (const n of this._inspHidden) if (n.scene) n.visible = true
    this._inspHidden = []
    this._inspIsolated = false
    if (this.isolateButton) this.isolateButton.label = 'Isolate'
  }

  // --- Picking -----------------------------------------------------------------------------------------------

  /** What a click would select under the pointer, or null. */
  private pickTarget(): Node | null {
    const hit = Input.mouse.pick({ filter: (n: Node) => drawsSomething(n) && n.visible && !this.skipped(n) })
    if (!hit) return null
    // A hit on the engine's own part of a node (an Element Model's batch, a part a Model loaded) is a hit on that node.
    let node = hit.node
    while (node.name.startsWith('__') && node.parent) node = node.parent
    return this.selectWhole ? this.objectOf(node) : node
  }

  /** Whether a node may not be picked: in the skip group, or not in the only group. */
  private skipped(node: Node): boolean {
    let inOnly = !this.onlyGroup
    for (let n: Node | null = node; n; n = n.parent) {
      if (this.skipGroup && n.isInGroup(this.skipGroup)) return true
      if (this.onlyGroup && n.isInGroup(this.onlyGroup)) inOnly = true
    }
    return !inOnly
  }

  /** The whole object a surface belongs to: the nearest template copy round it, else the surface itself. */
  private objectOf(node: Node): Node {
    for (let n: Node | null = node; n && n.parent; n = n.parent) if (n.variables?.has('__templateId')) return n
    return node
  }

  /** Whether the live camera is a walk and the pointer is on the floor: that click walks rather than selects. */
  private floorWhileWalking(): boolean {
    if (liveViewerCamera(this.scene)?.viewerKind !== 'walk') return false
    // The walker's own capsule (it is in the player group) is not the floor: the eye is inside it.
    const hit = Input.mouse.pickPhysics({ reject: owner => !!owner && (owner.isInGroup('player') || !!owner.parent?.isInGroup('player')) })
    return !!hit && hit.normal[1] > 0.75
  }

  private isAncestorOf(a: Node, b: Node): boolean {
    for (let n: Node | null = b.parent; n; n = n.parent) if (n.id === a.id) return true
    return false
  }

  // --- Showing -----------------------------------------------------------------------------------------------

  private setHovered(node: Node | null): void {
    if ((node?.id ?? null) === (this._inspHovered?.id ?? null)) return
    this._inspHovered = node
    this._inspRested = 0
    this.applyOutline()
  }

  private applyOutline(): void {
    const scene = this.scene
    if (!scene) return
    const hovered = this.outlineHover && this._inspHovered && this._inspHovered.id !== this._inspSelected?.id ? this._inspHovered : null
    scene.setHighlight(this._inspSelected ? [this._inspSelected] : [], hovered)
  }

  private placeTooltip(node: Node): void {
    const tip = this.tooltip
    if (!tip) return
    if (this.tooltipText) this.tooltipText.text = `${node.name}  ·  ${kindOf(node)}`
    // Mouse pixels into the canvas's reference units.
    const scale = this.rect.width / Math.max(1, this.screenRect.width)
    let x = (Input.mouse.x + 16) * scale
    let y = (Input.mouse.y + 18) * scale
    const w = tip.rect.width, h = tip.rect.height
    if (x + w > this.rect.width - 8) x = Math.max(8, x - w - 32 * scale)
    if (y + h > this.rect.height - 8) y = Math.max(8, y - h - 36 * scale)
    tip.setAnchor(0, 0).setRect(x, y, Math.max(w, 10), Math.max(h, 10))
    if (!tip.visible) tip.visible = true
  }

  private hideTooltip(): void {
    if (this.tooltip?.visible) this.tooltip.visible = false
  }

  private showCard(node: Node | null): void {
    if (this.card && this.card.visible !== !!node) this.card.visible = !!node
    if (!node) return
    if (this.cardTitle) this.cardTitle.text = node.name
    if (this.cardKind) this.cardKind.text = kindOf(node)
    if (this.cardDetails) this.cardDetails.text = detailsOf(node, this.showVariables ? this.maxVariables : 0)
  }
}
