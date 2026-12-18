// Where an IFC reader lives between files: started on first use, kept for the next file, and thrown away when it
// fails. A reader that failed to start is not remembered, so the next file tries again. A reader that failed while
// reading (a WebAssembly trap leaves web-ifc's memory in an unknown state, "memory access out of bounds") is not used
// again either: the next file gets a fresh one rather than every later import failing until the page reloads.
//
// Pure: the caller hands in how a reader starts (startWebIfc.ts, or a fake in a test). Used by Studio's import worker
// (workers/importJobs.ts), the player's IFC part (player/remote/remoteIfc.ts) and tools/elementConvert.ts.

export interface ReaderSlot<R> {
  /** Runs `use` with the slot's reader, starting one if there is none; a reader `use` fails with is let go of. */
  run<T>(use: (reader: R) => Promise<T>): Promise<T>
  /** Lets the current reader go (the next run starts a new one). */
  discard(): void
  /** Readers started so far (diagnosis, and tests). */
  readonly starts: number
}

export function readerSlot<R>(start: () => Promise<R>): ReaderSlot<R> {
  let current: Promise<R> | null = null
  let starts = 0
  const get = (): Promise<R> => {
    if (current) return current
    starts++
    const started = start()
    current = started
    // A start that failed is not remembered, so the next file tries again.
    started.catch(() => { if (current === started) current = null })
    return started
  }
  return {
    async run<T>(use: (reader: R) => Promise<T>): Promise<T> {
      const started = get()
      const reader = await started
      try {
        return await use(reader)
      } catch (error) {
        if (current === started) current = null
        throw error
      }
    },
    discard() { current = null },
    get starts() { return starts },
  }
}
