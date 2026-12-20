import { Events, Input, PointCloudNode, UIPanelNode, UIRootNode, UITextNode, VolumeScanNode, className, type Node } from 'cleo'
import { attribute, child, onEvent } from 'cleo/decorators'
import { keepMouseFree } from '@/Prefabs/Common Controls/Core/Scripts/Viewer Events'
import { pickData, type DataHit } from '@/Viewer/Scripts/Data Pick'
import { formatNumber, setText, shown } from '@/Viewer/Scripts/Panel Kit'

/** What the probe found under the pointer: a title and a line for each value. */
export interface ProbeReading {
  title: string
  lines: string[]
}

/**
 * The probe: the tool a scene starts with. Point at the data and a card beside the pointer says what is there.
 *
 * - A volume scan: the scan's value at the point the view stops at (where the tissue turns half opaque, the surface,
 *   or a slice), its label, and where that is in the scan, in millimetres from its middle.
 * - A point cloud: the point's class, intensity and colour, and where it is.
 * - A Gaussian splat capture: where the pointer meets it.
 *
 * It is off while another tool (Measure, Label) takes the clicks. `probe:Reading` is sent with each new reading.
 */
export default class ProbeNode extends UIRootNode {
  /** Seconds between two readings while the pointer moves. */
  @attribute('Probe', { min: 0, max: 0.5, step: 0.01 }) interval = 0.05
  /** Decimal places of a position. */
  @attribute('Probe', { min: 0, max: 4 }) decimals = 1

  @child('Readout', UIPanelNode) private readout: UIPanelNode | null = null
  @child('Readout Title', UITextNode) private readoutTitle: UITextNode | null = null
  @child('Readout Text', UITextNode) private readoutText: UITextNode | null = null

  private _probeOn = true
  private _probeSince = 1
  private _probeXY: [number, number] = [-1, -1]
  private _probeReading: ProbeReading | null = null

  onStart() { shown(this.readout, false) }

  /** The last reading, or null when the pointer is over nothing. */
  get reading(): ProbeReading | null { return this._probeReading }

  @onEvent('viewer:Tool') private _probeOnTool(name: string) {
    this._probeOn = !name || name === 'probe'
    if (!this._probeOn) this.show(null)
  }

  onUpdate(delta: number) {
    if (!this._probeOn) return
    // The probe reads where the pointer is: the mouse stays free (unless a camera holds it for a drag).
    keepMouseFree()
    const mouse = Input.mouse
    this._probeSince += delta
    const moved = mouse.x !== this._probeXY[0] || mouse.y !== this._probeXY[1]
    if (!moved || this._probeSince < this.interval) return
    this._probeSince = 0
    this._probeXY = [mouse.x, mouse.y]
    const busy = mouse.down('left') || mouse.down('right') || mouse.down('middle')
    this.show(busy ? null : pickData())
  }

  /** What the data says at `hit`. */
  read(hit: DataHit): ProbeReading {
    const node = hit.node
    const at = (p: ArrayLike<number>, scale: number, unit: string) =>
      `${formatNumber(p[0] * scale, this.decimals)}, ${formatNumber(p[1] * scale, this.decimals)}, ${formatNumber(p[2] * scale, this.decimals)} ${unit}`
    if (node instanceof VolumeScanNode) {
      const sample = node.sampleAt(hit.point)
      const centre = node.worldPosition
      const local = [hit.point[0] - centre[0], hit.point[1] - centre[1], hit.point[2] - centre[2]]
      const lines = sample
        ? [`Value   ${formatNumber(sample.value, 0)}${sample.unit ? ' ' + sample.unit : ''}`, `Label   ${sample.labelName || 'none'}`]
        : ['Reading the scan']
      lines.push(`At   ${at(local, 1000, 'mm')}`)
      return { title: node.name, lines }
    }
    if (node instanceof PointCloudNode && hit.instance !== undefined) {
      const point = node.pointInfo(hit.instance)
      if (point) return {
        title: className(point.classification),
        lines: [
          `Intensity   ${formatNumber(point.intensity, 0)}`,
          `Colour   ${point.color.join(', ')}`,
          `At   ${at(point.world, 1, 'm')}`,
        ],
      }
    }
    return { title: node.name, lines: [`At   ${at(hit.point, 1, 'm')}`, `${formatNumber(hit.distance, 2)} m away`] }
  }

  private show(hit: DataHit | null): void {
    this._probeReading = hit ? this.read(hit) : null
    const card = this.readout
    if (!card) return
    if (!this._probeReading) { shown(card, false); return }
    setText(this.readoutTitle, this._probeReading.title)
    setText(this.readoutText, this._probeReading.lines.join('\n'))
    this.place(card)
    shown(card, true)
    Events.emit('probe:Reading', this._probeReading, hit!.node as Node)
  }

  /** The card beside the pointer, kept on the screen. */
  private place(card: UIPanelNode): void {
    const scale = this.rect.width / Math.max(1, this.screenRect.width)
    const w = Math.max(card.rect.width, 10), h = Math.max(card.rect.height, 10)
    let x = (Input.mouse.x + 18) * scale
    let y = (Input.mouse.y + 18) * scale
    if (x + w > this.rect.width - 8) x = Math.max(8, x - w - 36 * scale)
    if (y + h > this.rect.height - 8) y = Math.max(8, y - h - 36 * scale)
    card.setAnchor(0, 0).setRect(x, y, w, h)
  }
}
