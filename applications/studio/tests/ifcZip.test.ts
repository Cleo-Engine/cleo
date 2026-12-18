import { describe, expect, it } from 'vitest'
import JSZip from 'jszip'
import { IfcAPI } from 'web-ifc'
import { readIfcFile } from '../src/utils/ifcRead'
import { ifcFileBytes, isZip } from '../src/utils/ifc/ifcZip'
import { isIfcFile } from '../src/features/assets/uploadRouter'
import { IfcFixture } from './helpers/ifcFixtures'

// An .ifczip, the IFC file compressed in a ZIP archive as BIM tools export it, read like the file itself
// (utils/ifc/ifcZip.ts).

const zip = async (files: Record<string, Uint8Array | string>) => {
  const archive = new JSZip()
  for (const [name, data] of Object.entries(files)) archive.file(name, data)
  return archive.generateAsync({ type: 'uint8array', compression: 'DEFLATE' })
}

describe('an .ifczip', () => {
  const f = new IfcFixture()
  f.box(f.storey('L1'), { name: 'Wall' })
  const ifc = f.bytes()

  it('is told apart by its first bytes, and imported by its name', async () => {
    expect(isZip(await zip({ 'a.ifc': ifc }))).toBe(true)
    expect(isZip(ifc)).toBe(false)
    expect(isIfcFile(new File([], 'Tower.IFCZIP'))).toBe(true)
    expect(isIfcFile(new File([], 'tower.zip'))).toBe(false)
  })

  it('reads the IFC file inside, the largest of several, and says so', async () => {
    const small = new IfcFixture().bytes()
    const notes: string[] = []
    const bytes = await ifcFileBytes(await zip({ 'readme.txt': 'hi', 'linked/small.ifc': small, 'Model.IFC': ifc }), n => notes.push(n))
    expect(bytes).toEqual(ifc)
    expect(notes[0]).toMatch(/2 IFC files; Model\.IFC/)
    await expect(ifcFileBytes(await zip({ 'readme.txt': 'hi' }))).rejects.toThrow('no .ifc')
  })

  it('reads into the same model as the file itself, its notes in the report', async () => {
    const api = new IfcAPI()
    await api.Init(undefined, true)
    const read = await readIfcFile(api as any, await zip({ 'a.ifc': ifc, 'b.ifc': new IfcFixture().bytes() }))
    expect(read.elements.names).toEqual(['Wall'])
    expect(read.report.issues.find(i => i.code === 'archive')).toBeTruthy()
    expect((await readIfcFile(api as any, ifc)).elements.names).toEqual(['Wall'])
  })
})
