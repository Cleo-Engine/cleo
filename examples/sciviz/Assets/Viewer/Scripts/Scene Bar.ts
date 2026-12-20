import { App, PointCloudNode, SplatNode, UIProgressBarNode, UIRootNode, UITextNode, VolumeScanNode, type Node, type SceneName } from 'cleo'
import { attribute, child, eventListener } from 'cleo/decorators'
import { dataNodes } from '@/Viewer/Scripts/Data Pick'
import { formatCount, formatNumber, setText, shown } from '@/Viewer/Scripts/Panel Kit'

/** Where the scene's data is: loading (with how far), ready (with what it holds), or failed (with why). */
export interface DataStatus {
  phase: 'none' | 'loading' | 'ready' | 'failed'
  progress: number
  text: string
}

/**
 * The bar at the top left of a data scene: the way back to the start, the scene's title and what it shows, and how
 * its data is loading. A scan of the project is read from the application's own files a part at a time; a capture or
 * a cloud at an address downloads first, and is built in the browser while the bar fills.
 */
export default class SceneBarNode extends UIRootNode {
  @attribute('Bar') title = 'Dataset'
  @attribute('Bar') subtitle = ''
  /** The scene Back goes to. */
  @attribute('Bar') backTo: SceneName = 'Start'

  @child('Title', UITextNode) private titleText: UITextNode | null = null
  @child('Subtitle', UITextNode) private subtitleText: UITextNode | null = null
  @child('Status', UITextNode) private statusText: UITextNode | null = null
  @child('Progress', UIProgressBarNode) private progressBar: UIProgressBarNode | null = null

  private _barSince = 1
  private _barStatus: DataStatus = { phase: 'none', progress: 0, text: '' }

  onStart() {
    setText(this.titleText, this.title)
    setText(this.subtitleText, this.subtitle)
    this.refresh()
  }

  /** Where the scene's data is now. */
  get status(): DataStatus { return this._barStatus }

  onUpdate(delta: number) {
    this._barSince += delta
    if (this._barSince < 0.2) return
    this._barSince = 0
    this.refresh()
  }

  @eventListener('ui:Pressed', { where: { name: 'Back' } }) private _barBack() {
    void App.loadScene(this.backTo)
  }

  private refresh(): void {
    const nodes = dataNodes(this.scene?.root ?? null)
    this._barStatus = nodes.length ? statusOf(nodes[0]) : { phase: 'none', progress: 0, text: '' }
    const s = this._barStatus
    setText(this.statusText, s.text)
    const bar = this.progressBar
    shown(bar, s.phase === 'loading')
    if (bar && s.phase === 'loading' && Math.abs(bar.value - s.progress) > 1e-3) bar.value = s.progress
  }
}

/** Where `node`'s data is. */
export function statusOf(node: Node): DataStatus {
  const bound = (node as any).boundAssetState as { phase: string; progress: number; message: string | null; asset: string } | null
  if (bound?.phase === 'loading') return { phase: 'loading', progress: bound.progress, text: `Loading ${fileOf(bound.asset)}... ${Math.round(bound.progress * 100)}%` }
  if (bound?.phase === 'failed') return { phase: 'failed', progress: 0, text: `Could not load ${fileOf(bound.asset)}: ${bound.message ?? 'unknown error'}` }

  if (node instanceof VolumeScanNode) {
    const stream = node.stream
    if (stream.status === 'missing' || stream.status === 'error') return { phase: 'failed', progress: 0, text: 'The scan could not be read' }
    const header = node.header
    if (!header || stream.progress < 1) return { phase: 'loading', progress: stream.readProgress, text: `Reading the scan... ${Math.round(stream.readProgress * 100)}%` }
    const [x, y, z] = header.dims
    const mm = header.spacing.map(v => formatNumber(v, 2)).join(' x ')
    return { phase: 'ready', progress: 1, text: `${x} x ${y} x ${z} voxels of ${mm} mm${header.labels.length ? `, ${header.labels.map(l => l.name).join(', ')} labelled` : ''}` }
  }
  if (node instanceof PointCloudNode) {
    const header = node.stream.header
    if (!header) return bound ? { phase: 'loading', progress: 0, text: 'Opening the cloud...' } : { phase: 'none', progress: 0, text: 'Pick a dataset' }
    return { phase: 'ready', progress: 1, text: `${formatCount(header.count)} points, ${formatCount(node.drawnPoints)} drawn` }
  }
  if (node instanceof SplatNode) {
    const header = node.stream.header
    if (!header) return bound ? { phase: 'loading', progress: 0, text: 'Opening the capture...' } : { phase: 'none', progress: 0, text: 'Pick a capture' }
    return { phase: 'ready', progress: 1, text: `${formatCount(header.count)} splats, ${formatCount(node.drawnSplats)} drawn` }
  }
  return { phase: 'none', progress: 0, text: '' }
}

/** The file name at the end of an address. */
function fileOf(address: string): string {
  const name = address.split(/[?#]/)[0].split('/').pop()
  return name ? decodeURIComponent(name) : address
}
