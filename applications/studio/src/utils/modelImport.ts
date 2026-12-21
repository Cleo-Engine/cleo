import { Logger, Node, ModelNode, Model, AnimatedModel, Loader, eulerFromQuatDeg, type ImportNote } from 'cleo'
import { quat, vec3 } from 'gl-matrix'
import { parseModelFiles, parseGltfFiles, parseModelAsGltfFiles, ImportCancelled } from '../workers/importClient'
import { yieldToPaint as nextPaint } from '@cleo/app-kit/feedback/loadingStore'
import { clipNameFromFile } from './clipNaming';

/** Reports parse progress (0..1) and the current stage. See importClient for why this exists. */
export type ImportProgress = (fraction: number, stage: string) => void

/**
 * Texture references the loaders could not resolve. Mirrors the engine's `TextureLoadReport`, declared
 * locally for the same reason as ImportedTransform below.
 *  - `missingFiles` names images that were not in the upload; picking them and re-parsing fixes it.
 *  - `unloadable` covers references no file can repair — bytes the browser cannot decode.
 *  - `from` names the material and slot that asked, so a bare filename can be explained.
 */
export type UnresolvedTexture = { name: string; from: string }
/** One change the engine's import rules made to a material, and why (graphics/utils/importMaterialRules.ts). */
export type MaterialImportNote = ImportNote
export type TextureLoadReport = { missingFiles: UnresolvedTexture[]; unloadable: UnresolvedTexture[]; materials?: MaterialImportNote[] }

// World TRS of the glTF scene node an entry came from. Mirrors the engine's ImportTransform shape,
// declared locally so this file does not depend on a freshly rebuilt dist d.ts.
type ImportedTransform = {
  translation: [number, number, number]
  rotation: [number, number, number, number]
  scale: [number, number, number]
}

type ParsedEntry = { name: string; model: Model | AnimatedModel; transform?: ImportedTransform; materialName?: string }

// Quaternion → euler DEGREES for setRotation (Node.serialize saves only the eulers). The engine's
// eulerFromQuatDeg, not a local copy of the textbook formula: that one reads the two outer angles as
// atan2(~0, ~0) at a quarter turn about Y (yaw ±90°, the pole of quat.fromEuler's order), so a part
// turned a quarter turn came out with an arbitrary tilt — a downloaded city's buildings leaning by 15°,
// 90°, anything. eulerFromQuatDeg pins roll to 0 there and folds the rest into pitch.
function quatToEulerDeg([x, y, z, w]: [number, number, number, number]): [number, number, number] {
  const e = eulerFromQuatDeg(vec3.create(), quat.fromValues(x, y, z, w))
  return [e[0], e[1], e[2]]
}

// Parse a bundle's files into an in-memory subtree: a parent Node holding one ModelNode per sub-mesh.
// Textures referenced by the files land in TextureManager during parse. Used for the initial import parse
// and for the on-Accept re-parse after the user uploads previously-missing textures.
//
// `textures` must be derived from the PARSE, not from a second read of the source files: an FBX carries
// its texture references in binary, where nothing outside the loader can see them.
//
// Three routes, tried in order, each falling through to the next if it yields nothing:
//   .gltf/.glb the engine's own reader, directly. A .glb is already glTF2: converting it through assimp
//              copied the whole file into the 32-bit WASM heap and back out as base64 JSON, which fails
//              outright (`export_error`) on large scenes.
//   .fbx       assimp converts to glTF2 first, then that same reader. The detour is what gives FBX
//              SKINNING, node transforms, PBR slots and data-URI embedded textures — the assjson
//              path has no channel for bones. The trade is that its materials become PBR, not Blinn-Phong.
//              Also the second try for a .glb the reader refused (e.g. Draco-compressed).
//   anything   the assjson path, and the route for .obj, which cannot be rigged.
/**
 * A file that parsed to nothing to draw: no mesh at all. An animation-only file (a motion downloaded without its skin,
 * an exported clip) reads so, and the model import hands it on to the animation import (`importAnimationFiles`),
 * which matches its clips to a skeleton and asks first, instead of failing it.
 */
export class NoMeshError extends Error {
  constructor(name: string) { super(`No models parsed from "${name}"`); this.name = 'NoMeshError' }
}

export async function parseBundleToRoot(
  files: File[],
  name: string,
  onProgress: ImportProgress = () => {}
): Promise<{ root: Node; children: ModelNode[]; textures: TextureLoadReport;
            /** The source's name for each part's material, where the file names it. */
            materialNames: Map<ModelNode, string> }> {
  const extOf = (f: File) => f.name.slice(f.name.lastIndexOf('.')).toLowerCase()
  const isGltf = files.some(f => extOf(f) === '.gltf' || extOf(f) === '.glb')
  const convertible = !files.some(f => extOf(f) === '.gltf') && files.some(f => extOf(f) === '.fbx' || extOf(f) === '.glb')

  const textures: TextureLoadReport = { missingFiles: [], unloadable: [] }
  // A discarded route must not leave its findings behind, or the review reports missing textures for a
  // parse that no longer counts.
  const forget = () => { textures.missingFiles.length = 0; textures.unloadable.length = 0; delete textures.materials }

  // The renderer picks the skinned shader for ANY AnimatedModel, and a jointless mesh drawn with it
  // throws GL_INVALID_OPERATION — so the gate is joint BINDINGS, not clips. A skin with zero clips is fine.
  /**
   * Auto-smooth angle for the import weld, in degrees.
   *
   * Only the CONVERTED route welds. A .gltf the user authored arrives indexed and smoothed the way its
   * author meant it; assimp's glTF2 exporter runs `MakeVerboseFormat` and hands back a mesh with every
   * triangle owning its own three vertices, which makes both the lighting and the parallax chart
   * faceted no matter what the shader does. 45 keeps genuine creases (a scanned branch measures a 25.6
   * degree median dihedral with an 80.4 degree p90) while smoothing the surface between them.
   */
  const WELD_CREASE_DEG = 45

  const fromGltf = (
    descriptors: Parameters<typeof Loader.assembleGltfModels>[0],
    // Texture slots assimp's glTF2 exporter dropped; only the .fbx/.glb route has any.
    recovered?: Parameters<typeof Loader.assembleGltfModels>[3],
    weldCreaseDeg: number = 0,
  ): ParsedEntry[] =>
    Loader.assembleGltfModels(descriptors, files, textures, recovered, weldCreaseDeg).map(p => ({
      name: p.name,
      model: p.model,
      transform: p.transform as ImportedTransform | undefined,
      materialName: (p as { materialName?: string }).materialName,
    }))

  let parsed: ParsedEntry[] = []
  if (isGltf) {
    try {
      // Parsed off the main thread (descriptors only), assembled here where a GL context exists.
      const descriptors = await parseGltfFiles(files, true, onProgress)
      onProgress(0.95, 'Building meshes')
      parsed = fromGltf(descriptors)
    } catch (e) {
      if (e instanceof ImportCancelled) throw e
      if (convertible) Logger.warn(`Direct glTF parse of "${name}" failed (${e}); trying the assimp conversion`, 'Import')
      parsed = []
      forget()
    }
  }
  if (!parsed.length && convertible) {
    try {
      // Convert and parse both happen in the worker; only the descriptors come back.
      // Welded in the worker too: the weld and its tangent rebuild froze Studio when done here.
      const { parsed: descriptors, recovered } = await parseModelAsGltfFiles(files, true, onProgress, WELD_CREASE_DEG)
      onProgress(0.95, 'Building meshes')
      await nextPaint()   // so the label above is on screen before the synchronous assembly starts
      parsed = fromGltf(descriptors, recovered, 0)
    } catch (e) {
      if (e instanceof ImportCancelled) throw e
      Logger.warn(`glTF2 conversion of "${name}" failed (${e}); falling back to the direct parse`, 'Import')
      parsed = []
      forget()
    }
  }
  if (!parsed.length) {
    // Assimp path (.obj, and anything the routes above could not handle). parseModelFiles runs the WASM
    // conversion off the main thread; assembleAssimpModels creates GL textures and so must stay here.
    // Falls back to the identical parse inline, blocking, when no worker is available.
    forget()
    const descriptors = await parseModelFiles(files, onProgress)
    onProgress(0.95, 'Building meshes')
    const assembled = await Loader.assembleAssimpModels(descriptors, files, textures)
    parsed = assembled.map(a => ({ name: a.name, model: new Model(a.geometry, a.material),
                                   materialName: (a as { materialName?: string }).materialName }))
  }
  if (!parsed.length) throw new NoMeshError(name)

  // A character FBX carries its own clip, and exporters name it after themselves rather than after the
  // motion: every Mixamo download, character included, calls it `mixamo.com`. Left alone that clip is
  // indistinguishable by name from every animation later imported onto the same rig — and it is usually
  // a two-keyframe bind-pose stub, so whatever resolves to it plays as a frozen character. Renaming it
  // after the file makes it identifiable; the animation-import route applies the same rule via its
  // review modal, so both doors agree.
  for (const p of parsed) {
    const model = p.model
    if (!(model instanceof AnimatedModel)) continue
    for (const clip of [...model.animations]) {
      const wanted = clipNameFromFile(clip.name, name)
      if (wanted !== clip.name) model.renameAnimation(clip.name, wanted)
    }
  }

  const root = new Node(name)
  const children: ModelNode[] = []
  const materialNames = new Map<ModelNode, string>()
  for (const p of parsed) {
    const modelNode = new ModelNode(p.name || name, p.model)
    if (p.materialName) materialNames.set(modelNode, p.materialName)
    applyImportExtras(modelNode, (p as { extras?: Record<string, unknown> }).extras)
    // Place the sub-mesh where its glTF scene node put it; an entry with no transform stays at the origin.
    const t = (p as any).transform as ImportedTransform | undefined
    if (t) {
      modelNode.setPosition(t.translation)
      modelNode.setRotation(quatToEulerDeg(t.rotation))
      modelNode.setScale(t.scale)
    }
    root.addChild(modelNode)
    children.push(modelNode)
  }
  return { root, children, textures, materialNames }
}

/**
 * What a file says of a part besides its mesh (its node's glTF `extras`): plain values become the part's variables,
 * so an id a file carries (an asset tag, a sensor's name) can key a Data Binding; `cleoGroups` (what Studio's own
 * glTF export writes) become its groups. Studio's own variables (`__…`) and Cleo's export notes are left out.
 */
export function applyImportExtras(node: Node, extras: Record<string, unknown> | undefined): void {
  if (!extras) return
  for (const [key, value] of Object.entries(extras)) {
    if (key.startsWith('__') || key === 'cleoType' || key === 'targetNames') continue
    if (key === 'cleoGroups') {
      if (Array.isArray(value)) node.setGroups(value.filter((g): g is string => typeof g === 'string'))
      continue
    }
    if (typeof value === 'number' && Number.isFinite(value)) node.setVariable(key, value, 'number')
    else if (typeof value === 'string') node.setVariable(key, value, 'string')
    else if (typeof value === 'boolean') node.setVariable(key, value, 'boolean')
    else if (Array.isArray(value) && value.length === 3 && value.every(v => typeof v === 'number')) node.setVariable(key, [...value], 'vec3')
  }
}
