import { DataBindingNode, Logger, type DataBindingContext, type DataRecord } from 'cleo'
import { attribute } from 'cleo/decorators'

/**
 * A Data Binding that has its parent (a Point Cloud or a Gaussian Splats node) show the file a record names, as it
 * arrives: a thinned preview of what has come down so far while a raw file downloads, then the built cloud or capture.
 * A raw file is built in the browser and kept in its cache, so the next visit reads it from there.
 */
export default class RemoteContentNode extends DataBindingNode {
  /** Show the content as it arrives (off: once it is all in). */
  @attribute progressive = true
  /** The up axis of a raw file: 'auto' takes the one its format implies (Z for lidar). */
  @attribute up: 'auto' | 'y' | 'z' | '-y' = 'auto'

  onRecord(record: DataRecord, binding: DataBindingContext) {
    const url = String(record.values[this.field || 'url'] ?? '')
    if (!url) return
    binding.request({ asset: url, options: { reveal: this.progressive ? 'progressive' : 'ready', up: this.up, centre: true } })
      .catch((e: unknown) => { if (!binding.signal.aborted) Logger.warn(`${url}: ${e instanceof Error ? e.message : String(e)}`, 'Data') })
  }
}
