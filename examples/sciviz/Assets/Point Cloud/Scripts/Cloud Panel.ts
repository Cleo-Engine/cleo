import { PointCloudNode, UIRootNode, UISliderNode, UITextNode, UIToggleNode, type Node, type NodeName } from 'cleo'
import { attribute, child, eventListener } from 'cleo/decorators'
import { ViewerEvents } from '@/Prefabs/Common Controls/Core/Scripts/Viewer Events'
import { CLOUDS, showDataset, type Dataset } from '@/Viewer/Scripts/Datasets'
import { formatCount, fractionOf, markChoice, setSlider, setText, setToggle, valueAt } from '@/Viewer/Scripts/Panel Kit'

const COLOURS: Record<string, 'rgb' | 'intensity' | 'elevation' | 'classification'> = {
  'RGB': 'rgb', 'Intensity': 'intensity', 'Elevation': 'elevation', 'Class': 'classification',
}
/** The class toggles, by name: the LAS class codes each shows or hides. */
const CLASSES: Record<string, number[]> = {
  'Ground': [2], 'Vegetation': [3, 4, 5], 'Buildings': [6], 'Unclassified': [0, 1], 'Water': [9], 'Noise': [7, 18],
}
const SIZE = [0.5, 8]
const BUDGET = [250_000, 8_000_000]

/**
 * The point cloud scene's panel: which lidar scan shows (each read from its address and built in the browser), how its
 * points are coloured and sized, how many are drawn, the eye-dome shading that brings out their shape, which classes
 * show, and a cut that takes away everything above a height.
 */
export default class CloudPanelNode extends UIRootNode {
  /** The Point Cloud node the panel drives. */
  @attribute('Panel') cloudNode: NodeName = 'Lidar'

  @child('Credit', UITextNode) private creditText: UITextNode | null = null
  @child('Budget Text', UITextNode) private budgetText: UITextNode | null = null
  @child('Cut Text', UITextNode) private cutText: UITextNode | null = null

  private _cloud: PointCloudNode | null = null
  private _cloudDataset: Dataset | null = null
  private _cloudCut = 1
  /** The cloud last shown (its stream's asset): another one is framed as it arrives. */
  private _cloudShownOf = ''
  private _cloudSince = 1

  onStart() {
    const node = this.scene?.findNode(this.cloudNode)
    this._cloud = node instanceof PointCloudNode ? node : null
    this.refresh()
  }

  /** The cloud the panel drives. */
  get cloud(): PointCloudNode | null { return this._cloud }
  /** The dataset showing (or loading). */
  get dataset(): Dataset | null { return this._cloudDataset }

  /** Show dataset `name` (one of CLOUDS). */
  show(name: string): void {
    const dataset = CLOUDS.find(d => d.name === name)
    if (!dataset || dataset === this._cloudDataset) return
    this._cloudDataset = dataset
    showDataset(dataset)
    this.refresh()
  }

  onUpdate(delta: number) {
    // The first dataset, once every node has started (its binding is listening by then).
    if (!this._cloudDataset && CLOUDS.length) this.show(CLOUDS[0].name)
    // The first cloud is framed by the camera as it arrives; another one picked later, by fitting the view to it.
    const c = this._cloud
    if (c?.stream.header && c.stream.assetId !== this._cloudShownOf) {
      const another = !!this._cloudShownOf
      this._cloudShownOf = c.stream.assetId
      if (c.cropEnabled) this.applyCut()
      if (another) ViewerEvents.fit()
    }
    this._cloudSince += delta
    if (this._cloudSince >= 0.5) { this._cloudSince = 0; this.refresh() }
  }

  @eventListener('ui:Pressed') private _cloudPressed(button: Node) {
    const c = this._cloud
    const row = button.parent?.name ?? ''
    if (row === 'Dataset') this.show(button.name)
    else if (!c) return
    else if (row === 'Colour' && COLOURS[button.name]) c.colorMode = COLOURS[button.name]
    else if (row === 'Size Mode') c.sizeMode = button.name === 'Fixed' ? 'fixed' : 'adaptive'
    else return
    this.refresh()
  }

  @eventListener('ui:ValueChanged') private _cloudChanged(widget: Node, value: number | boolean) {
    const c = this._cloud
    if (!c) return
    if (CLASSES[widget.name]) {
      const codes = CLASSES[widget.name]
      const hidden = new Set(c.hiddenClasses)
      for (const code of codes) value ? hidden.delete(code) : hidden.add(code)
      c.hiddenClasses = [...hidden].sort((a, b) => a - b)
    } else switch (widget.name) {
      case 'Point Size': c.pointSize = valueAt(Number(value), SIZE[0], SIZE[1]); break
      case 'Budget': c.pointBudget = Math.round(BUDGET[0] * Math.pow(BUDGET[1] / BUDGET[0], Number(value))); break
      case 'Eye Dome': c.edlStrength = Number(value); break
      case 'Brightness': c.brightness = valueAt(Number(value), 0.25, 2.5); break
      case 'Cut': this._cloudCut = Number(value); this.applyCut(); break
      case 'Cut On': c.cropEnabled = !!value; this.applyCut(); break
      default: return
    }
    this.refresh()
  }

  /** Take away what is above the cut (0: everything, 1: nothing), over the cloud's own height. */
  private applyCut(): void {
    const c = this._cloud
    if (!c || !c.stream.header) return
    // The cloud's own box (its bounding box is what the crop leaves).
    const box = c.stream.header.bounds
    const pad = 1
    c.cropMin = [box.min[0] - pad, box.min[1] - pad, box.min[2] - pad]
    c.cropMax = [box.max[0] + pad, valueAt(this._cloudCut, box.min[1], box.max[1]), box.max[2] + pad]
  }

  private refresh(): void {
    markChoice(this.find('Dataset') ?? null, this._cloudDataset?.name ?? '')
    setText(this.creditText, this._cloudDataset ? `${this._cloudDataset.name}, ${this._cloudDataset.megabytes} MB. ${this._cloudDataset.credit}` : '')
    const c = this._cloud
    if (!c) return
    markChoice(this.find('Colour') ?? null, Object.keys(COLOURS).find(k => COLOURS[k] === c.colorMode) ?? '')
    markChoice(this.find('Size Mode') ?? null, c.sizeMode === 'fixed' ? 'Fixed' : 'Adaptive')
    setSlider(this.find('Point Size', UISliderNode) ?? null, fractionOf(c.pointSize, SIZE[0], SIZE[1]))
    setSlider(this.find('Budget', UISliderNode) ?? null, Math.log(c.pointBudget / BUDGET[0]) / Math.log(BUDGET[1] / BUDGET[0]))
    setText(this.budgetText, `Up to ${formatCount(c.pointBudget)} points`)
    setSlider(this.find('Eye Dome', UISliderNode) ?? null, c.edlStrength)
    setSlider(this.find('Brightness', UISliderNode) ?? null, fractionOf(c.brightness, 0.25, 2.5))
    for (const [name, codes] of Object.entries(CLASSES)) setToggle(this.find(name, UIToggleNode) ?? null, !codes.every(code => c.hiddenClasses.includes(code)))
    setToggle(this.find('Cut On', UIToggleNode) ?? null, c.cropEnabled)
    setSlider(this.find('Cut', UISliderNode) ?? null, this._cloudCut)
    if (c.cropEnabled && c.stream.header) {
      const box = c.stream.header.bounds
      setText(this.cutText, `Above ${Math.round(c.cropMax[1] - box.min[1])} m from the lowest point is cut away`)
    } else setText(this.cutText, 'Cut away everything above a height')
  }
}
