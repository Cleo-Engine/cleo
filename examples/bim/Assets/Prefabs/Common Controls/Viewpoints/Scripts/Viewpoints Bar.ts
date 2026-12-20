import { App, UIButtonNode, UIImageNode, UIListNode, UIRootNode, UITextNode, type Node } from 'cleo'
import { attribute, child, eventListener, onEvent } from 'cleo/decorators'
import { ViewerEvents, liveViewerCamera, viewerCameras, type ViewerCameraLike } from '@/Prefabs/Common Controls/Core/Scripts/Viewer Events'
import { VIEWPOINT_GROUP } from '@/Prefabs/Common Controls/Viewpoints/Scripts/Viewpoint'
import type ViewpointNode from '@/Prefabs/Common Controls/Viewpoints/Scripts/Viewpoint'

/** The group a Measure Tool joins: the bar shows its button only when the scene has one. */
const MEASURE_GROUP = 'measure tool'

/** The icon under the Icons panel each kind of viewer camera shows. */
const KIND_ICONS: Record<string, string> = { orbit: 'Orbit', fly: 'Fly', map: 'Map', walk: 'Walk' }

/**
 * The viewer's bar, along the bottom of the view: Home and Fit, a button for each Viewpoint in the scene (it flies the
 * view there), a button for each viewer camera (the view switches to it), perspective or orthographic, Measure when
 * the scene has a Measure Tool, and fullscreen. Each button names itself above the bar while the pointer is on it.
 *
 * The icons are the images under its hidden Icons panel (Orbit, Fly, Map, Walk, Perspective, Orthographic,
 * Fullscreen, Leave Fullscreen): give one another picture there and every button showing it follows.
 */
export default class ViewpointsBarNode extends UIRootNode {
  /** List the scene's viewpoints. */
  @attribute('Bar') showViewpoints = true
  /** A button for each viewer camera, when there are two or more. */
  @attribute('Bar') showCameras = true
  /** The perspective or orthographic button. */
  @attribute('Bar') showProjection = true
  /** The Measure button, when the scene has a Measure Tool (off: a toolbar of the scene's own turns it on). */
  @attribute('Bar') showMeasure = true
  /** The fullscreen button. */
  @attribute('Bar') showFullscreen = true

  @attribute('Words') homeHint = 'Home'
  @attribute('Words') fitHint = 'Fit everything in view'
  @attribute('Words') perspectiveHint = 'Perspective: click for orthographic'
  @attribute('Words') orthographicHint = 'Orthographic: click for perspective'
  @attribute('Words') measureHint = 'Measure (M)'
  @attribute('Words') fullscreenHint = 'Fullscreen'
  @attribute('Words') leaveFullscreenHint = 'Leave fullscreen'
  @attribute('Words') cameraHint = 'Look with the {name} camera'

  @child('Views', UIListNode) private viewList: UIListNode | null = null
  @child('Cameras', UIListNode) private cameraList: UIListNode | null = null
  @child('Hint', UITextNode) private hintText: UITextNode | null = null
  @child('Projection', UIButtonNode) private projectionButton: UIButtonNode | null = null
  @child('Measure', UIButtonNode) private measureButton: UIButtonNode | null = null
  @child('Fullscreen', UIButtonNode) private fullscreenButton: UIButtonNode | null = null

  private _barViews: ViewpointNode[] = []
  private _barCameras: ViewerCameraLike[] = []
  private _barKey = ''
  private _barSince = 1
  private _barOrtho = false
  private _barTool = ''

  onUpdate(delta: number) {
    // What is in the scene changes rarely: looked at twice a second.
    this._barSince += delta
    if (this._barSince >= 0.5) { this._barSince = 0; this.refresh() }
    this.updateFixedButtons()
    this.updateHint()
  }

  /** Rebuild the viewpoint and camera buttons when what the scene holds changed. */
  refresh(): void {
    const scene = this.scene
    if (!scene) return
    const views = (scene.nodesInGroup(VIEWPOINT_GROUP) as unknown as ViewpointNode[])
      .filter(v => typeof v.go === 'function')
      .map((v, i) => ({ v, i }))
      .sort((a, b) => (a.v.order - b.v.order) || (a.i - b.i))
      .map(e => e.v)
    const cameras = viewerCameras(scene)
    const live = liveViewerCamera(scene)
    const key = [...views.map(v => `${v.id}:${v.viewLabel}`), '|', ...cameras.map(c => `${c.id}:${c.viewerLabel}`), '|', live?.id ?? ''].join(',')
    if (key === this._barKey) return
    this._barKey = key
    this._barViews = this.showViewpoints ? views : []
    this._barCameras = this.showCameras && cameras.length > 1 ? cameras : []

    if (this.viewList) {
      shown(this.viewList, this._barViews.length > 0)
      this.viewList.setItems(this._barViews, (entry, view) => {
        const button = entry as unknown as UIButtonNode
        button.label = view.viewLabel
      })
      fitListToEntries(this.viewList)
    }
    if (this.cameraList) {
      shown(this.cameraList, this._barCameras.length > 0)
      this.cameraList.setItems(this._barCameras, (entry, cam) => {
        const icon = entry.find('Icon', UIImageNode)
        const id = this.iconId(KIND_ICONS[cam.viewerKind] ?? 'Orbit')
        if (icon && id) icon.textureId = id
        entry.opacity = cam.isLive ? 1 : 0.55
      })
      fitListToEntries(this.cameraList)
    }
  }

  @eventListener('ui:Pressed') private _barPressed(button: UIButtonNode) {
    const name = button.name
    if (name === 'Home') ViewerEvents.home()
    else if (name === 'Fit') ViewerEvents.fit()
    else if (name === 'Projection') ViewerEvents.projection('toggle')
    else if (name === 'Measure') ViewerEvents.tool(this._barTool === 'measure' ? '' : 'measure')
    else if (name === 'Fullscreen') void App.toggleFullscreen()
    else {
      const view = this.itemOf(this.viewList, button, this._barViews)
      if (view) { this.flyToView(view); return }
      const cam = this.itemOf(this.cameraList, button, this._barCameras)
      if (cam) ViewerEvents.use(cam)
    }
  }

  @onEvent('viewer:ProjectionChanged') private _barOnProjection(mode: string) { this._barOrtho = mode === 'orthographic' }
  @onEvent('viewer:Tool') private _barOnTool(name: string) { this._barTool = name || '' }
  @onEvent('viewer:CameraChanged') private _barOnCamera() { this._barKey = ''; this._barSince = 1 }

  /** Fly to a viewpoint; from a walk, through a camera that can fly (the first other viewer camera). */
  private flyToView(view: ViewpointNode): void {
    const live = liveViewerCamera(this.scene)
    if (live?.viewerKind === 'walk') {
      const flier = viewerCameras(this.scene).find(c => c.viewerKind !== 'walk')
      if (flier) ViewerEvents.use(flier)
    }
    view.go()
  }

  /** The item a pressed list entry shows, or null when it is in another list. */
  private itemOf<T>(list: UIListNode | null, button: Node, items: readonly T[]): T | null {
    if (!list) return null
    const index = list.entries.findIndex(e => e.id === button.id || this.isUnder(button, e))
    return index >= 0 ? items[index] ?? null : null
  }

  private isUnder(node: Node, ancestor: Node): boolean {
    for (let n: Node | null = node.parent; n; n = n.parent) if (n.id === ancestor.id) return true
    return false
  }

  /** The texture of the icon called `name` under the Icons panel. */
  private iconId(name: string): string | null {
    return this.find(`Icons/${name}`, UIImageNode)?.textureId ?? null
  }

  private updateFixedButtons(): void {
    const proj = this.projectionButton
    if (proj) {
      shown(proj, this.showProjection)
      const icon = proj.find('Icon', UIImageNode)
      const want = this.iconId(this._barOrtho ? 'Orthographic' : 'Perspective')
      if (icon && want && icon.textureId !== want) icon.textureId = want
    }
    const measure = this.measureButton
    if (measure) {
      const has = (this.scene?.nodesInGroup(MEASURE_GROUP).length ?? 0) > 0
      shown(measure, has && this.showMeasure)
      const on = this._barTool === 'measure'
      if (measure.opacity !== (on ? 1 : 0.7)) measure.opacity = on ? 1 : 0.7
    }
    const full = this.fullscreenButton
    if (full) {
      shown(full, this.showFullscreen)
      const icon = full.find('Icon', UIImageNode)
      const want = this.iconId(App.isFullscreen ? 'Leave Fullscreen' : 'Fullscreen')
      if (icon && want && icon.textureId !== want) icon.textureId = want
    }
  }

  /** Name the button under the pointer above the bar. */
  private updateHint(): void {
    const hint = this.hintText
    if (!hint) return
    let text = ''
    const hovered = this.hoveredButton(this)
    if (hovered) {
      const name = hovered.name
      if (name === 'Home') text = this.homeHint
      else if (name === 'Fit') text = this.fitHint
      else if (name === 'Projection') text = this._barOrtho ? this.orthographicHint : this.perspectiveHint
      else if (name === 'Measure') text = this.measureHint
      else if (name === 'Fullscreen') text = App.isFullscreen ? this.leaveFullscreenHint : this.fullscreenHint
      else {
        const view = this.itemOf(this.viewList, hovered, this._barViews)
        const cam = view ? null : this.itemOf(this.cameraList, hovered, this._barCameras)
        text = view ? view.viewLabel : cam ? this.cameraHint.replace('{name}', cam.viewerLabel) : ''
      }
    }
    if (hint.text !== text) hint.text = text
    if (hint.visible !== !!text) hint.visible = !!text
  }

  private hoveredButton(root: Node): UIButtonNode | null {
    for (const c of root.children) {
      if (c instanceof UIButtonNode && c.hovered && c.resolvedVisible) return c
      const deeper = this.hoveredButton(c)
      if (deeper) return deeper
    }
    return null
  }
}

/** Show or hide a piece of the bar: a hidden one leaves no gap (it is out of the row's flow too). */
function shown(node: UIButtonNode | UIListNode, on: boolean): void {
  if (node.visible !== on) node.visible = on
  if (node.ignoreLayout !== !on) node.ignoreLayout = !on
}

/**
 * A list in the bar is as wide as its entries: a list scrolls what does not fit its own width, and in a row it would
 * otherwise keep the width it was given, clipping its buttons.
 */
function fitListToEntries(list: UIListNode): void {
  let width = 0
  for (const entry of list.entries) width += Math.max(0, entry.offsetMax[0] - entry.offsetMin[0])
  width += Math.max(0, list.entries.length - 1) * list.gap
  if (list.basis !== width) list.basis = width
}
