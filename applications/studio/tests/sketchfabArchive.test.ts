import { describe, it, expect, vi } from 'vitest'
import JSZip from 'jszip'
import { ArchiveError, safeArchivePath, sharedTopFolder } from '../src/features/assetSources/archive'
import { unzipModelArchive } from '../src/addons/sketchfab/archive'
import { capModelTextures, cappedSize, imageSize, type ImageCodec } from '../src/features/assetSources/textureCap'
import { downloadedFile } from '../src/features/assetSources/download'
import { groupImportFiles } from '../src/utils/importGrouping'

// A Sketchfab download is a ZIP from a server: every path is checked before it is used, only the model's files are
// kept, under a folder named for the model; then its textures are capped at the size picked.

const zipOf = async (files: Record<string, string | Uint8Array>) => {
  const zip = new JSZip()
  for (const [name, data] of Object.entries(files)) zip.file(name, data)
  return new Blob([await zip.generateAsync({ type: 'uint8array' }) as BlobPart])
}

const relativePath = (f: File) => (f as File & { relativePath?: string }).relativePath

/** A PNG's signature and IHDR, which is all imageSize reads. */
const pngHeader = (w: number, h: number) => {
  const b = new Uint8Array(33)
  b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52])
  new DataView(b.buffer).setUint32(16, w)
  new DataView(b.buffer).setUint32(20, h)
  return b
}

/** A JPEG with an APP0 segment before its start-of-frame. */
const jpegHeader = (w: number, h: number) => new Uint8Array([
  0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00,
  0xff, 0xc0, 0x00, 0x11, 0x08, h >> 8, h & 0xff, w >> 8, w & 0xff, 0x03, 0x01, 0x22, 0x00,
])

describe('archive paths', () => {
  it('takes plain relative paths and refuses everything else', () => {
    expect(safeArchivePath('scene.gltf')).toBe('scene.gltf')
    expect(safeArchivePath('textures/Material_baseColor.png')).toBe('textures/Material_baseColor.png')
    for (const bad of ['', '/etc/passwd', '../x.png', 'a/../../x.png', 'a/./b.png', 'a//b.png', 'C:/x.png', 'C:x.png',
      'a\\b.png', 'file:///x', 'http://h/x', 'x\0.png', 'textures/', 'a /b.png', 'a./b.png']) {
      expect(safeArchivePath(bad), bad).toBeNull()
    }
  })

  it('finds the one folder every file is in, if there is one', () => {
    expect(sharedTopFolder(['m/scene.gltf', 'm/textures/a.png'])).toBe('m/')
    expect(sharedTopFolder(['scene.gltf', 'textures/a.png'])).toBe('')
    expect(sharedTopFolder(['a/x.gltf', 'b/y.png'])).toBe('')
    expect(sharedTopFolder([])).toBe('')
  })
})

describe('unpacking a download', () => {
  it("keeps the model's files under the model's folder, which the importer bundles into one model", async () => {
    const blob = await zipOf({
      'scene.gltf': '{}', 'scene.bin': new Uint8Array(4), 'textures/wood_baseColor.png': pngHeader(8, 8),
      'license.txt': 'CC BY', 'readme.md': 'x',
    })
    const files = await unzipModelArchive(blob, { root: 'f49ef941f78b47d4b401a4191d0d7fdc' })
    expect(files.map(relativePath).sort()).toEqual([
      'f49ef941f78b47d4b401a4191d0d7fdc/scene.bin',
      'f49ef941f78b47d4b401a4191d0d7fdc/scene.gltf',
      'f49ef941f78b47d4b401a4191d0d7fdc/textures/wood_baseColor.png',
    ])
    expect(files.find(f => f.name === 'wood_baseColor.png')?.type).toBe('image/png')
    const bundles = groupImportFiles(files)
    expect(bundles).toHaveLength(1)
    expect(bundles[0].files).toHaveLength(3)
  })

  it('drops the one folder a ZIP wraps everything in', async () => {
    const files = await unzipModelArchive(await zipOf({ 'chair/scene.gltf': '{}', 'chair/textures/a.jpg': 'x' }), { root: 'uid' })
    expect(files.map(relativePath).sort()).toEqual(['uid/scene.gltf', 'uid/textures/a.jpg'])
  })

  it('refuses a ZIP with an unsafe path, no model, too many bytes, or that is not a ZIP', async () => {
    await expect(unzipModelArchive(await zipOf({ 'scene.gltf': '{}', 'a/../../evil.png': 'x' }), { root: 'u' })).rejects.toThrow(ArchiveError)
    await expect(unzipModelArchive(await zipOf({ 'textures/a.png': 'x' }), { root: 'u' })).rejects.toThrow(/no glTF/)
    await expect(unzipModelArchive(await zipOf({ 'scene.gltf': '{}', 'scene.bin': new Uint8Array(2048) }), { root: 'u', maxBytes: 1024 })).rejects.toThrow(/more than/)
    await expect(unzipModelArchive(await zipOf({ 'scene.gltf': '{}', 'b.bin': 'x', 'c.bin': 'x' }), { root: 'u', maxEntries: 2 })).rejects.toThrow(/more than 2 files/)
    await expect(unzipModelArchive(new Blob(['not a zip']), { root: 'u' })).rejects.toThrow(/not a ZIP/)
  })
})

describe('capping textures', () => {
  it("reads an image's size from its header", () => {
    expect(imageSize(pngHeader(4096, 2048))).toEqual({ width: 4096, height: 2048 })
    expect(imageSize(jpegHeader(8192, 4096))).toEqual({ width: 8192, height: 4096 })
    expect(imageSize(new Uint8Array([1, 2, 3]))).toBeNull()
  })

  it('scales the longer side to the cap, keeping the shape', () => {
    expect(cappedSize(8192, 4096, 2048)).toEqual({ width: 2048, height: 1024 })
    expect(cappedSize(2048, 2048, 2048)).toBeNull()
    expect(cappedSize(1000, 3000, 1024)).toEqual({ width: 341, height: 1024 })
  })

  it('re-encodes only the images over the cap, under their own names and paths', async () => {
    const codec: ImageCodec = { resize: vi.fn(async (_img, w, h, type) => new Blob([`${w}x${h}`], { type })) }
    const files = [
      downloadedFile(new Blob(['{}']), 'scene.gltf', 'u/scene.gltf'),
      downloadedFile(new Blob([pngHeader(4096, 4096) as BlobPart]), 'a_baseColor.png', 'u/textures/a_baseColor.png'),
      downloadedFile(new Blob([jpegHeader(1024, 1024) as BlobPart]), 'a_normal.jpeg', 'u/textures/a_normal.jpeg'),
    ]
    const { files: out, changed } = await capModelTextures(files, 2048, codec)
    expect(changed).toBe(1)
    expect(codec.resize).toHaveBeenCalledTimes(1)
    expect(codec.resize).toHaveBeenCalledWith(files[1], 2048, 2048, 'image/png')
    expect(out[0]).toBe(files[0])
    expect(out[2]).toBe(files[2])
    expect(out[1].name).toBe('a_baseColor.png')
    expect(relativePath(out[1])).toBe('u/textures/a_baseColor.png')
    expect(await out[1].text()).toBe('2048x2048')
  })
})
