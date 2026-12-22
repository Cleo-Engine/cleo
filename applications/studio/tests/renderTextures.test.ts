import { describe, expect, it } from 'vitest'
import { Camera, CameraNode, Scene } from 'cleo'
import { CODECS } from '../src/features/agentBridge/assetCodecs'
import { packDataBinForPlay } from '../src/features/publish/pack'
import { bufferSource } from '../src/player/dataBinSource'
import { readDataHeader } from '../src/player/unpack'
import { bundleToFolder, folderToBundle } from '../src/utils/folder/projectCodec'
import { buildRenderTextureAsset, freeTextureId, isRenderTexture, renderTextureSide } from '../src/utils/renderTextures'
import { collectSceneTextureIds } from '../src/utils/references'

// Render Textures (utils/renderTextures.ts): texture records with a size and no image, from the agent tools to a publish.

const engine = { textures: [], textureImages: [] } as any

describe('a Render Texture\'s record', () => {
  it('has a size within what a camera can draw, clamps at its edges, and names no image', () => {
    const asset = buildRenderTextureAsset('cam', 'Cam', 99999, 3)
    expect(asset.source).toEqual({ kind: 'renderTarget', width: 4096, height: 16 })
    expect(isRenderTexture(asset)).toBe(true)
    expect(asset.settings.wrapU).toBe('clamp')
    expect(renderTextureSide(NaN)).toBe(512)
  })

  it('takes a readable id, numbered when it is taken', () => {
    const taken = new Set(['Feed', 'Feed 2'])
    expect(freeTextureId('Feed', id => taken.has(id))).toBe('Feed 3')
    expect(freeTextureId('Map', id => taken.has(id))).toBe('Map')
  })

  it('is made by the agent tools from its size, which reads back', () => {
    const made = CODECS.texture.build(engine, 'Monitor', { renderTexture: [640, 360] }) as any
    expect(made.source).toEqual({ kind: 'renderTarget', width: 640, height: 360 })
    expect((CODECS.texture.data(engine, made) as any).renderTexture).toEqual([640, 360])
    const wider = CODECS.texture.with(engine, made, { renderTexture: [1024, 360] }) as any
    expect(wider.source.width).toBe(1024)
    expect(() => CODECS.texture.build(engine, 'Photo', {})).toThrow(/comes from an image/)
  })
})

describe('a project folder', () => {
  it('writes the record and reads it back, with no image beside it', async () => {
    const asset = buildRenderTextureAsset('cam', 'Cam', 320, 180)
    const { snapshot } = await bundleToFolder({
      manifest: { formatVersion: 2, kind: 'project', createdAt: 0, projectName: 'T', sceneMetas: [] },
      scenes: {},
      libraries: { materials: [], terrainMaterials: [], templates: [], models: [], scripts: [], animationFields: [], animations: [], tilesets: [], images: [], textures: [asset] } as any,
      vfs: { version: 1, folders: [], entries: [{ path: '/Cam.tex', kind: 'texture', assetId: 'cam', created: 3 }] },
      textures: [],
    } as any, { uid: 'u' })
    const files = new Map([...snapshot.files].map(([k, v]) => [k, typeof v === 'string' ? new TextEncoder().encode(v) : v]))
    const { bundle } = await folderToBundle({ ...snapshot, files } as any)
    const back = bundle.libraries.textures.find(t => t.id === 'cam')!
    expect(back.source).toEqual(asset.source)
    expect(back.settings).toEqual(asset.settings)
    expect(bundle.libraries.images).toEqual([])
  })
})

describe('publishing one', () => {
  it('writes its size and sampling, and no bytes', async () => {
    const renderTextures = [{ id: 'cam', width: 320, height: 180, config: { wrapping: 'clamp' } }]
    const { buffer } = await packDataBinForPlay({ scenes: {}, renderTextures } as any)
    const header = await readDataHeader(bufferSource(buffer))
    expect(header.manifest.renderTextures).toEqual(renderTextures)
    expect(header.manifest.textures).toEqual([])
  })
})

describe('what uses one', () => {
  it('counts the camera that draws into it, so it is not offered for deletion as unused', () => {
    const scene = new Scene()
    const node = new CameraNode('cam', new Camera())
    node.output = 'cam'
    scene.addNode(node)
    expect([...collectSceneTextureIds(scene)]).toEqual(['cam'])
  })
})
