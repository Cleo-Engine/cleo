// Reading a scan file a window at a time. Scans run to gigabytes, so a reader never asks for the whole file: it
// walks it in windows (sequential reading) or asks for a range (a header, a record table). The two exceptions, a
// gzip-packed SPZ and a LAZ, say why where they read theirs (spz.ts, laz.ts).

/** Bytes a window reads. Large enough that a read's own cost is lost in the parsing, small enough to stay out of the way. */
export const WINDOW_BYTES = 8 * 1024 * 1024

/** A file (or any Blob) read by range or a window at a time. */
export class FileWindow {
  readonly size: number

  constructor(readonly file: Blob, readonly windowBytes = WINDOW_BYTES) {
    this.size = file.size
  }

  /** `l` bytes at `o`: only that range is brought into memory. */
  async readRange(o: number, l: number): Promise<Uint8Array> {
    if (o < 0 || l < 0 || o + l > this.size) throw new Error(`Bytes ${o}..${o + l} are past the end of the file (${this.size})`)
    if (l === 0) return new Uint8Array(0)
    return new Uint8Array(await this.file.slice(o, o + l).arrayBuffer())
  }

  /**
   * The bytes from `start` to `end`, a window at a time. Each window but the last is a multiple of `align` bytes,
   * so fixed-size records never straddle two windows.
   */
  async *windows(start = 0, end = this.size, align = 1): AsyncGenerator<{ offset: number; bytes: Uint8Array }> {
    const step = Math.max(align, Math.floor(this.windowBytes / align) * align)
    for (let o = start; o < end; o += step) {
      const l = Math.min(step, end - o)
      yield { offset: o, bytes: await this.readRange(o, l) }
    }
  }
}

/**
 * Sequential reading with look-ahead, for records whose size is only known as they are read (a PLY list, an
 * element after one). `ensure(n)` makes sure `n` bytes are buffered from `pos`; the buffer is always a fresh
 * allocation, so `bytes.byteOffset` is 0 and `view` covers it.
 */
export class ByteCursor {
  bytes: Uint8Array = new Uint8Array(0)
  view: DataView = new DataView(this.bytes.buffer)
  /** The read position in `bytes`. */
  pos = 0
  /** The file offset just past what `bytes` holds. */
  private next: number

  constructor(private readonly win: FileWindow, start: number, private readonly end = win.size) {
    this.next = start
  }

  /** The file offset of `pos`. */
  get offset(): number {
    return this.next - (this.bytes.length - this.pos)
  }

  /** Bytes buffered from `pos`. */
  get available(): number {
    return this.bytes.length - this.pos
  }

  /** Bytes left from `pos` to the end of the range. */
  get remaining(): number {
    return this.end - this.offset
  }

  /** Buffer at least `n` bytes from `pos` (reading a window or more). False when the range ends first. */
  async ensure(n: number): Promise<boolean> {
    if (this.available >= n) return true
    const want = Math.min(Math.max(n - this.available, this.win.windowBytes), this.end - this.next)
    if (want <= 0) return false
    const more = await this.win.readRange(this.next, want)
    const merged = new Uint8Array(this.available + more.length)
    merged.set(this.bytes.subarray(this.pos), 0)
    merged.set(more, this.available)
    this.bytes = merged
    this.view = new DataView(merged.buffer)
    this.pos = 0
    this.next += more.length
    return this.available >= n
  }

  /** Move `n` bytes on; past the buffer, the next `ensure` reads from there. */
  skip(n: number): void {
    if (n <= this.available) { this.pos += n; return }
    const target = this.offset + n
    this.bytes = new Uint8Array(0)
    this.view = new DataView(this.bytes.buffer)
    this.pos = 0
    this.next = Math.min(target, this.end)
  }
}
