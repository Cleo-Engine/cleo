import { Input, UIPanelNode, UIRootNode, UITextNode, type ActionName } from 'cleo'
import { attribute, child, eventListener, onEvent } from 'cleo/decorators'
import { ViewerEvents } from '@/Prefabs/Common Controls/Core/Scripts/Viewer Events'
import { HOTSPOT_GROUP } from '@/Prefabs/Common Controls/Hotspots/Scripts/Hotspot'
import type HotspotNode from '@/Prefabs/Common Controls/Hotspots/Scripts/Hotspot'

/**
 * The card a hotspot opens: its title and text, with Previous and Next to step through every hotspot in the scene in
 * order (the arrow keys too), each flying the view to it. It numbers the pins. Close (or Escape) puts it away.
 */
export default class HotspotTourNode extends UIRootNode {
  /** Fly the view to a hotspot as it opens. */
  @attribute flyToHotspot = true
  /** The words before the count: "2 of 5". */
  @attribute('Words') countWords = '{n} of {total}'

  /** The next hotspot. */
  @attribute('Input') nextAction: ActionName = 'Hotspot Next'
  /** The one before. */
  @attribute('Input') previousAction: ActionName = 'Hotspot Previous'
  /** Puts the card away. */
  @attribute('Input') cancelAction: ActionName = 'Cancel'

  @child('Card', UIPanelNode) private card: UIPanelNode | null = null
  @child('Title', UITextNode) private titleText: UITextNode | null = null
  @child('Text', UITextNode) private bodyText: UITextNode | null = null
  @child('Count', UITextNode) private countText: UITextNode | null = null

  private _tourList: HotspotNode[] = []
  private _tourIndex = -1
  private _tourSince = 1

  onStart() {
    if (this.card) this.card.visible = false
  }

  onUpdate(delta: number) {
    this._tourSince += delta
    if (this._tourSince >= 0.5) { this._tourSince = 0; this.collect() }
    if (this._tourIndex < 0) return
    if (Input.started(this.nextAction)) this.step(1)
    else if (Input.started(this.previousAction)) this.step(-1)
    else if (Input.started(this.cancelAction)) this.close()
  }

  /** Every hotspot in the scene, in tour order, each numbered. */
  private collect(): void {
    const scene = this.scene
    if (!scene) return
    const all = (scene.nodesInGroup(HOTSPOT_GROUP) as unknown as HotspotNode[]).filter(h => typeof h.open === 'function')
    const ordered = all.map((h, i) => ({ h, i, key: h.order > 0 ? h.order : 1e6 + i })).sort((a, b) => a.key - b.key).map(e => e.h)
    this._tourList = ordered
    ordered.forEach((h, i) => h.setNumber(h.order > 0 ? h.order : i + 1))
    const open = this._tourIndex >= 0 ? this._tourList[this._tourIndex] : null
    if (this._tourIndex >= 0 && !open) this.close()
  }

  @onEvent('hotspot:Open') private _tourOnOpen(hotspot: HotspotNode) {
    this.collect()
    const index = this._tourList.findIndex(h => h.id === hotspot.id)
    if (index >= 0) this.show(index)
  }

  @eventListener('ui:Pressed', { where: { name: 'Next' } }) private _tourNext() { this.step(1) }
  @eventListener('ui:Pressed', { where: { name: 'Previous' } }) private _tourPrevious() { this.step(-1) }
  @eventListener('ui:Pressed', { where: { name: 'Close' } }) private _tourClose() { this.close() }

  /** Show hotspot `index` and fly to it. */
  show(index: number): void {
    const hotspot = this._tourList[index]
    if (!hotspot) return
    this._tourIndex = index
    if (this.card) this.card.visible = true
    if (this.titleText) this.titleText.text = hotspot.title
    if (this.bodyText) this.bodyText.text = hotspot.text
    if (this.countText) this.countText.text = this.countWords.replace('{n}', String(index + 1)).replace('{total}', String(this._tourList.length))
    if (this.flyToHotspot) {
      const eye = this.scene?.activeCamera?.worldPosition ?? [0, 0, 0]
      const view = hotspot.viewOf([eye[0], eye[1], eye[2]])
      ViewerEvents.flyTo(view.eye, view.target, hotspot.seconds)
    }
  }

  /** The next (1) or the one before (-1), round the ends. */
  step(by: number): void {
    const n = this._tourList.length
    if (!n) return
    this.show(((this._tourIndex < 0 ? 0 : this._tourIndex + by) % n + n) % n)
  }

  /** Put the card away. */
  close(): void {
    this._tourIndex = -1
    if (this.card) this.card.visible = false
  }
}
