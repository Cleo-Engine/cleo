import { describe, expect, it } from 'vitest'
import { readerSlot } from '../src/utils/ifcReaders'

// An IFC reader kept between files (utils/ifcReaders.ts): one that failed to start, or failed while reading a file,
// is never handed to the next file.

describe('the IFC reader slot', () => {
  it('keeps one reader for files that read well', async () => {
    let made = 0
    const slot = readerSlot(async () => ({ id: ++made }))
    expect(await slot.run(async r => r.id)).toBe(1)
    expect(await slot.run(async r => r.id)).toBe(1)
    expect(slot.starts).toBe(1)
  })

  it('starts a new reader after one failed on a file', async () => {
    let made = 0
    const slot = readerSlot(async () => ({ id: ++made }))
    await expect(slot.run(async () => { throw new WebAssembly.RuntimeError('memory access out of bounds') })).rejects.toThrow('out of bounds')
    expect(await slot.run(async r => r.id)).toBe(2)
    expect(slot.starts).toBe(2)
  })

  it('tries to start again after a start that failed', async () => {
    let attempts = 0
    const slot = readerSlot(async () => { if (++attempts === 1) throw new Error('no WebAssembly'); return { id: attempts } })
    await expect(slot.run(async r => r.id)).rejects.toThrow('no WebAssembly')
    expect(await slot.run(async r => r.id)).toBe(2)
  })

  it('lets a file that is reading keep its reader when another fails', async () => {
    let made = 0
    const slot = readerSlot(async () => ({ id: ++made }))
    let release!: () => void
    const slow = slot.run(r => new Promise<number>(resolve => { release = () => resolve(r.id) }))
    await Promise.resolve()
    await expect(slot.run(async () => { throw new Error('bad file') })).rejects.toThrow('bad file')
    release()
    expect(await slow).toBe(1)
    expect(await slot.run(async r => r.id)).toBe(2)
  })
})
