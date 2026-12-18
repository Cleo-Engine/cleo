// An IFC file as the reader takes it: the bytes of a `.ifc`, or of the `.ifc` inside an `.ifczip` (an IFC file
// compressed in a ZIP archive, as BIM tools export them). Told apart by their first bytes, not the name. The ZIP reader
// is loaded only for an archive.

/** Whether `bytes` start a ZIP archive (`PK\x03\x04`). */
export function isZip(bytes: Uint8Array): boolean {
  return bytes.byteLength >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04
}

/**
 * The IFC file's bytes: `bytes` themselves, or the largest `.ifc` in the archive they are. Throws when an archive holds
 * no `.ifc`. `onNote` hears of an archive holding several (the largest is read).
 */
export async function ifcFileBytes(bytes: Uint8Array, onNote: (message: string) => void = () => {}): Promise<Uint8Array> {
  if (!isZip(bytes)) return bytes
  const { default: JSZip } = await import('jszip')
  const archive = await JSZip.loadAsync(bytes)
  const entries = Object.values(archive.files).filter(f => !f.dir && /\.ifc$/i.test(f.name))
  if (!entries.length) throw new Error('the archive holds no .ifc file')
  const sized = await Promise.all(entries.map(async f => ({ f, bytes: await f.async('uint8array') })))
  sized.sort((a, b) => b.bytes.byteLength - a.bytes.byteLength)
  if (sized.length > 1) onNote(`The archive holds ${sized.length} IFC files; ${sized[0].f.name}, the largest, is read.`)
  return sized[0].bytes
}
