// What a BINARY .fbx says about its materials' textures — read straight from the file's node records, in
// milliseconds, without assimp.
//
// The .fbx route converts to glTF2 with assimp, and that exporter keeps the base colour and drops the
// rest (normal, specular, ambient maps). They used to be recovered with a SECOND full assimp pass to
// assjson: on a 120 MB Mixamo character that was ~45 s — most of it assimpjs copying the file into WASM
// one byte at a time — and a JSON string big enough to run the WASM heap out of memory. And it only
// returned the maps' FILE NAMES, which the importer then looked for among the uploaded files, so
// textures that were embedded in the .fbx all along were reported as "missing, link them manually".
//
// The FBX binary layout is simple and stable (a tree of node records with typed properties), and the
// three things needed live in two subtrees:
//
//   Objects/Video      an embedded image: `RelativeFilename`, and `Content` (the file's raw bytes)
//   Objects/Texture    a texture slot's image: `RelativeFilename` / `FileName`
//   Objects/Material   a material, by id and name
//   Connections/C      "OP" texture -> material, property "DiffuseColor" | "NormalMap" | ...;
//                      "OO" video -> texture
//
// Never throws on a malformed or ASCII file: it returns null and the caller falls back.

import type { GltfParseResult } from './gltfLoader';
import type { AssimpTextureSlots } from './assimpLoader';
import type { MaterialSource } from './importMaterialRules';

export interface FbxEmbeddedImage {
    /** Basename of the image as the authoring tool named it (`Ch05_1001_Normal.png`). */
    name: string;
    bytes: Uint8Array;
    mime: string;
}

export interface FbxMaterialTextures {
    /** The material's name as written in the file (assimp keeps it, so it names the glTF material too). */
    name: string;
    /** FBX property name (`DiffuseColor`, `NormalMap`, `Bump`, `SpecularColor`, ...) -> image basename. */
    slots: Record<string, string>;
    /**
     * Its `Properties70`, by property name: the numbers (a colour is three). Where the transparency lives
     * (`TransparencyFactor`, `TransparentColor`, `Opacity`) and, from 3ds Max / Maya / Arnold, the transmission.
     */
    props?: Record<string, number | number[]>;
}

export interface FbxTextureInfo {
    embedded: FbxEmbeddedImage[];
    materials: FbxMaterialTextures[];
    /** The application that wrote it (`SceneInfo` `Original|ApplicationName`): Maya's opacity maps run inverted. */
    application?: string;
}

export interface FbxNode {
    name: string;
    props: (number | bigint | string | Uint8Array | FbxArrayProp | null)[];
    children: FbxNode[];
}

/**
 * An array property (`f d l i b`), kept undecoded: its element type and count, whether it is deflated
 * (`encoding` 1), and a view of its bytes. Decoded on demand by {@link decodeFbxArray}. Only produced when a
 * reader asks for arrays (fbxBlendShapes.ts); the texture reader skips them.
 */
export interface FbxArrayProp {
    kind: 'array';
    type: 'f' | 'd' | 'l' | 'i' | 'b';
    count: number;
    encoding: number;
    data: Uint8Array;
}

/** An array property's values: floats and doubles as numbers, int64 times as numbers too (they fit). */
export async function decodeFbxArray(prop: FbxArrayProp): Promise<number[]> {
    let bytes = prop.data;
    if (prop.encoding === 1) bytes = await inflateZlib(bytes);
    const size = prop.type === 'd' || prop.type === 'l' ? 8 : prop.type === 'b' ? 1 : 4;
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const count = Math.min(prop.count, Math.floor(bytes.byteLength / size));
    const out = new Array<number>(count);
    for (let i = 0; i < count; i++) {
        const o = i * size;
        switch (prop.type) {
            case 'f': out[i] = view.getFloat32(o, true); break;
            case 'd': out[i] = view.getFloat64(o, true); break;
            case 'l': out[i] = Number(view.getBigInt64(o, true)); break;
            case 'i': out[i] = view.getInt32(o, true); break;
            case 'b': out[i] = bytes[o]; break;
        }
    }
    return out;
}

/** zlib (RFC 1950) inflate, what FBX's encoding 1 is: the platform's DecompressionStream, no library. */
async function inflateZlib(bytes: Uint8Array): Promise<Uint8Array> {
    const stream = new Blob([bytes as BlobPart]).stream().pipeThrough(new DecompressionStream('deflate'));
    return new Uint8Array(await new Response(stream).arrayBuffer());
}

/**
 * The top-level records of a binary FBX named in `names` (children decoded), with array properties kept
 * (undecoded) when `arrays`. Null when the bytes are not a binary FBX or are damaged.
 */
export function readFbxRecords(bytes: Uint8Array, names: readonly string[], arrays = false): FbxNode[] | null {
    try {
        if (!isBinaryFbx(bytes)) return null;
        const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
        const wide = view.getUint32(23, true) >= 7500;
        return readChildren(bytes, view, 27, bytes.length, wide, name => names.includes(name), arrays);
    } catch {
        return null;
    }
}

const MAGIC = 'Kaydara FBX Binary  \u0000';

/** True when the bytes are a binary FBX. */
export function isBinaryFbx(bytes: Uint8Array): boolean {
    if (bytes.length < 27) return false;
    for (let i = 0; i < MAGIC.length; i++) if (bytes[i] !== MAGIC.charCodeAt(i)) return false;
    return true;
}

/** The basename of an authoring path (`..\..\tmp\skins.fbm\Ch05_1001_Normal.png` -> `Ch05_1001_Normal.png`). */
export function fbxBaseName(path: string): string {
    return path.split(/[\\/]/).pop() ?? path;
}

/**
 * Read the embedded images and the material -> texture slots of a binary FBX, or null when the bytes
 * are not one (or are damaged). Only the `Objects` and `Connections` subtrees are decoded; geometry
 * arrays are skipped over by their byte length and never read.
 */
export function readFbxTextures(bytes: Uint8Array): FbxTextureInfo | null {
    try {
        if (!isBinaryFbx(bytes)) return null;
        const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
        const version = view.getUint32(23, true);
        const wide = version >= 7500;
        const top = readChildren(bytes, view, 27, bytes.length, wide,
                                 name => name === 'Objects' || name === 'Connections' || name === 'FBXHeaderExtension');
        const objects = top.find(n => n.name === 'Objects');
        const connections = top.find(n => n.name === 'Connections');
        if (!objects) return null;
        const info = assemble(objects, connections);
        const sceneInfo = top.find(n => n.name === 'FBXHeaderExtension')?.children.find(c => c.name === 'SceneInfo');
        const application = sceneInfo ? propertiesOf(sceneInfo)['Original|ApplicationName'] : undefined;
        if (typeof application === 'string' && application) info.application = application;
        return info;
    } catch {
        return null;
    }
}

// ---------------------------------------------------------------------------------------------------
// Records

/**
 * Node records from `offset` up to `end`. A record's children are only decoded when `descend(name)`
 * says so (at the top level); below that, everything is decoded — the Objects subtree's leaves are small
 * except Content and geometry arrays, and arrays are skipped without inflating.
 */
function readChildren(bytes: Uint8Array, view: DataView, offset: number, end: number, wide: boolean,
                      descend?: (name: string) => boolean, arrays = false): FbxNode[] {
    const out: FbxNode[] = [];
    const headerLen = wide ? 25 : 13;
    while (offset + headerLen <= end) {
        const endOffset = wide ? Number(view.getBigUint64(offset, true)) : view.getUint32(offset, true);
        const numProps = wide ? Number(view.getBigUint64(offset + 8, true)) : view.getUint32(offset + 4, true);
        const propLen = wide ? Number(view.getBigUint64(offset + 16, true)) : view.getUint32(offset + 8, true);
        const nameLen = bytes[offset + (wide ? 24 : 12)];
        if (endOffset === 0) break;                                // the null record that closes a list
        if (endOffset > bytes.length || endOffset <= offset) throw new Error('bad FBX record');
        const nameStart = offset + headerLen;
        const name = ascii(bytes, nameStart, nameLen);
        const propsStart = nameStart + nameLen;
        const childrenStart = propsStart + propLen;

        const wanted = !descend || descend(name);
        const node: FbxNode = { name, props: wanted ? readProps(bytes, view, propsStart, numProps, arrays) : [], children: [] };
        if (wanted && childrenStart < endOffset)
            node.children = readChildren(bytes, view, childrenStart, endOffset, wide, undefined, arrays);
        out.push(node);
        offset = endOffset;
    }
    return out;
}

function readProps(bytes: Uint8Array, view: DataView, offset: number, count: number, arrays = false): FbxNode['props'] {
    const props: FbxNode['props'] = [];
    for (let i = 0; i < count; i++) {
        const type = String.fromCharCode(bytes[offset++]);
        switch (type) {
            case 'Y': props.push(view.getInt16(offset, true)); offset += 2; break;
            case 'C': props.push(bytes[offset]); offset += 1; break;
            case 'I': props.push(view.getInt32(offset, true)); offset += 4; break;
            case 'F': props.push(view.getFloat32(offset, true)); offset += 4; break;
            case 'D': props.push(view.getFloat64(offset, true)); offset += 8; break;
            case 'L': props.push(view.getBigInt64(offset, true)); offset += 8; break;
            case 'S': {
                const len = view.getUint32(offset, true);
                props.push(utf8(bytes, offset + 4, len));
                offset += 4 + len;
                break;
            }
            case 'R': {
                const len = view.getUint32(offset, true);
                // A copy, not a view: the result is transferred out of the worker on its own buffer.
                props.push(bytes.slice(offset + 4, offset + 4 + len));
                offset += 4 + len;
                break;
            }
            case 'f': case 'd': case 'l': case 'i': case 'b': {
                // Arrays (geometry, weights): skipped by length, never inflated here; kept as a view when asked.
                const length = view.getUint32(offset, true);
                const encoding = view.getUint32(offset + 4, true);
                const compressedLen = view.getUint32(offset + 8, true);
                props.push(arrays ? { kind: 'array', type, count: length, encoding, data: bytes.subarray(offset + 12, offset + 12 + compressedLen) } : null);
                offset += 12 + compressedLen;
                break;
            }
            default:
                throw new Error(`unknown FBX property type ${type}`);
        }
    }
    return props;
}

const ascii = (b: Uint8Array, start: number, len: number) => {
    let s = '';
    for (let i = 0; i < len; i++) s += String.fromCharCode(b[start + i]);
    return s;
};
const decoder = typeof TextDecoder !== 'undefined' ? new TextDecoder() : null;
const utf8 = (b: Uint8Array, start: number, len: number) =>
    decoder ? decoder.decode(b.subarray(start, start + len)) : ascii(b, start, len);

// ---------------------------------------------------------------------------------------------------
// Objects + Connections -> images and material slots

/** "Name\x00\x01Class" -> "Name": the binary format's name/class separator. */
export const objectName = (raw: unknown) => String(raw ?? '').split('\u0000\u0001')[0];
export const idOf = (raw: unknown) => (typeof raw === 'bigint' ? raw.toString() : String(raw));
export const child = (node: FbxNode, name: string) => node.children.find(c => c.name === name);
const stringChild = (node: FbxNode, ...names: string[]) => {
    for (const n of names) {
        const v = child(node, n)?.props[0];
        if (typeof v === 'string' && v) return v;
    }
    return '';
};

/**
 * A node's `Properties70`: each `P` record's value by its name -- one number, a colour's three, or a string. The
 * record is `P: name, type, label, flags, value...`.
 */
export function propertiesOf(node: FbxNode): Record<string, number | number[] | string> {
    const out: Record<string, number | number[] | string> = {};
    const p70 = child(node, 'Properties70');
    for (const p of p70?.children ?? []) {
        if (p.name !== 'P' || typeof p.props[0] !== 'string') continue;
        const values = p.props.slice(4).map(v => typeof v === 'bigint' ? Number(v) : v);
        const numbers = values.filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
        if (numbers.length === values.length && numbers.length > 0) out[p.props[0]] = numbers.length === 1 ? numbers[0] : numbers;
        else if (values.length === 1 && typeof values[0] === 'string') out[p.props[0]] = values[0];
    }
    return out;
}

function mimeOf(bytes: Uint8Array, name: string): string | null {
    if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return 'image/png';
    if (bytes[0] === 0xff && bytes[1] === 0xd8) return 'image/jpeg';
    const ext = name.toLowerCase().split('.').pop();
    if (ext === 'png') return 'image/png';
    if (ext === 'jpg' || ext === 'jpeg') return 'image/jpeg';
    if (ext === 'webp') return 'image/webp';
    return null;   // TGA, DDS, PSD: the browser cannot decode them
}

function assemble(objects: FbxNode, connections: FbxNode | undefined): FbxTextureInfo {
    const videos = new Map<string, { name: string; content: Uint8Array | null }>();
    const textures = new Map<string, string>();         // texture id -> image basename
    const materials = new Map<string, FbxMaterialTextures>();
    const materialOrder: string[] = [];

    for (const o of objects.children) {
        const id = idOf(o.props[0]);
        if (o.name === 'Video') {
            const file = stringChild(o, 'RelativeFilename', 'Filename', 'FileName');
            const content = child(o, 'Content')?.props[0];
            videos.set(id, { name: fbxBaseName(file || objectName(o.props[1])), content: content instanceof Uint8Array && content.length ? content : null });
        } else if (o.name === 'Texture') {
            const file = stringChild(o, 'RelativeFilename', 'FileName', 'Filename');
            if (file) textures.set(id, fbxBaseName(file));
        } else if (o.name === 'Material') {
            const props: Record<string, number | number[]> = {};
            for (const [key, value] of Object.entries(propertiesOf(o)))
                if (typeof value === 'number' || Array.isArray(value)) props[key] = value;
            materials.set(id, { name: objectName(o.props[1]), slots: {}, props });
            materialOrder.push(id);
        }
    }

    for (const c of connections?.children ?? []) {
        if (c.name !== 'C') continue;
        const kind = c.props[0], src = idOf(c.props[1]), dst = idOf(c.props[2]);
        if (kind === 'OP' && textures.has(src) && materials.has(dst)) {
            const property = String(c.props[3] ?? '');
            if (property) materials.get(dst)!.slots[property] = textures.get(src)!;
        } else if (kind === 'OO' && videos.has(src) && textures.has(dst)) {
            // A texture whose file name is empty takes its video's.
            if (!textures.get(dst)) textures.set(dst, videos.get(src)!.name);
        }
    }

    // One image per basename: the same file is commonly embedded once per texture that uses it.
    const embedded: FbxEmbeddedImage[] = [];
    const seen = new Set<string>();
    for (const v of videos.values()) {
        if (!v.content || seen.has(v.name.toLowerCase())) continue;
        const mime = mimeOf(v.content, v.name);
        if (!mime) continue;
        seen.add(v.name.toLowerCase());
        embedded.push({ name: v.name, bytes: v.content, mime });
    }

    return { embedded, materials: materialOrder.map(id => materials.get(id)!) };
}

// ---------------------------------------------------------------------------------------------------
// Stripping the embedded images out before assimp sees the file

/**
 * A copy of a binary FBX with every `Video/Content` blob emptied, or null when the bytes are not a
 * binary FBX (or stripping would change nothing).
 *
 * Why: assimpjs copies its input into WASM ONE BYTE AT A TIME (its `AddFile` binding goes through
 * `vecFromJSArray`), which measured 43 s for a 120 MB Mixamo character — and 110 MB of that file was
 * its own embedded PNGs, which the importer reads with {@link readFbxTextures} anyway. Without them
 * assimp gets a 10 MB file, writes the textures as plain file references, and the assembler resolves
 * those names against the embedded images.
 *
 * Every record is re-serialised with its end offset recomputed (they are absolute file positions, so
 * removing bytes anywhere shifts every later record); property bytes, the null-record terminators and
 * the footer are copied verbatim.
 */
export function stripFbxEmbeddedContent(bytes: Uint8Array): Uint8Array | null {
    try {
        if (!isBinaryFbx(bytes)) return null;
        const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
        const wide = view.getUint32(23, true) >= 7500;
        const headerLen = wide ? 25 : 13;
        const out = new ByteSink(bytes.length);
        out.write(bytes.subarray(0, 27));
        let stripped = 0;

        // Serialise the records from `offset` until a null record or `end`; returns where reading stopped.
        const writeList = (offset: number, end: number, parent: string): number => {
            while (offset + headerLen <= end) {
                const endOffset = wide ? Number(view.getBigUint64(offset, true)) : view.getUint32(offset, true);
                if (endOffset === 0) return offset;
                const numProps = wide ? Number(view.getBigUint64(offset + 8, true)) : view.getUint32(offset + 4, true);
                const propLen = wide ? Number(view.getBigUint64(offset + 16, true)) : view.getUint32(offset + 8, true);
                const nameLen = bytes[offset + headerLen - 1];
                const nameStart = offset + headerLen;
                const name = ascii(bytes, nameStart, nameLen);
                const propsStart = nameStart + nameLen, childrenStart = propsStart + propLen;

                const recordStart = out.length;
                out.write(bytes.subarray(offset, nameStart + nameLen));      // header (patched below) + name
                let newPropLen = propLen;
                if (parent === 'Video' && name === 'Content' && numProps === 1 && bytes[propsStart] === 0x52 /* R */) {
                    const len = view.getUint32(propsStart + 1, true);
                    out.write(new Uint8Array([0x52, 0, 0, 0, 0]));
                    newPropLen = 5;
                    stripped += len;
                } else {
                    out.write(bytes.subarray(propsStart, childrenStart));
                }
                // Children, then whatever closes the record (its null-record terminator) verbatim.
                const stop = childrenStart < endOffset ? writeList(childrenStart, endOffset, name) : childrenStart;
                out.write(bytes.subarray(stop, endOffset));
                out.patchHeader(recordStart, wide, out.length, numProps, newPropLen);
                offset = endOffset;
            }
            return offset;
        };
        const stop = writeList(27, bytes.length, '');
        out.write(bytes.subarray(stop));                                    // top-level terminator + footer
        return stripped > 0 ? out.result() : null;
    } catch {
        return null;
    }
}

/** A growable byte buffer with in-place header patching. */
class ByteSink {
    private _buf: Uint8Array;
    public length = 0;
    constructor(capacity: number) { this._buf = new Uint8Array(Math.max(1024, capacity)); }
    write(chunk: Uint8Array): void {
        if (this.length + chunk.length > this._buf.length) {
            const next = new Uint8Array(Math.max(this._buf.length * 2, this.length + chunk.length));
            next.set(this._buf.subarray(0, this.length));
            this._buf = next;
        }
        this._buf.set(chunk, this.length);
        this.length += chunk.length;
    }
    patchHeader(at: number, wide: boolean, endOffset: number, numProps: number, propLen: number): void {
        const v = new DataView(this._buf.buffer, this._buf.byteOffset + at, wide ? 24 : 12);
        if (wide) {
            v.setBigUint64(0, BigInt(endOffset), true);
            v.setBigUint64(8, BigInt(numProps), true);
            v.setBigUint64(16, BigInt(propLen), true);
        } else {
            v.setUint32(0, endOffset, true);
            v.setUint32(4, numProps, true);
            v.setUint32(8, propLen, true);
        }
    }
    result(): Uint8Array { return this._buf.slice(0, this.length); }
}

// --- Importing an FBX through its glTF2 conversion ----------------------------------------------------
// Shared by Studio's import worker and Cleo Creator's rigged import: worker-safe (no DOM, no GL).

/**
 * The first binary .fbx among `files`: its texture info, and a copy without its embedded images for
 * assimp (null when it had none to strip). Null for no .fbx, an ASCII one, or one that cannot be read.
 */
export async function readFbxSource(files: File[]): Promise<{ file: File; bytes: Uint8Array; info: FbxTextureInfo; stripped: Uint8Array | null } | null> {
  const file = files.find(f => f.name.toLowerCase().endsWith('.fbx'))
  if (!file) return null
  const bytes = new Uint8Array(await file.arrayBuffer())
  if (!isBinaryFbx(bytes)) return null
  const info = readFbxTextures(bytes)
  if (!info) return null
  // `bytes` too: the blend-shape reader (fbxBlendShapes.ts) reads the same file, and reading it twice costs a copy.
  return { file, bytes, info, stripped: info.embedded.length ? stripFbxEmbeddedContent(bytes) : null }
}

/**
 * Point the glTF's own image references at the embedded images. With the images stripped before
 * conversion, assimp writes each one as a file reference (the authoring path), which the reader could
 * not find among the uploads; the bytes are right here, by the same file name.
 */
export function bindEmbeddedImages(parsed: GltfParseResult, info: FbxTextureInfo): void {
  const byName = new Map(info.embedded.map(e => [e.name.toLowerCase(), e]))
  parsed.images = parsed.images.map(image => {
    const ref = image.kind === 'missing' || image.kind === 'path' ? image.uri : image.kind === 'file' ? image.fileName : undefined
    const hit = ref ? byName.get(fbxBaseName(decodeURIComponent(ref)).toLowerCase()) : undefined
    return hit ? { kind: 'bytes', bytes: hit.bytes, mime: hit.mime } : image
  })
}

/**
 * The FBX material slots as the assembler's recovered slots, aligned to the glTF materials BY NAME (assimp
 * keeps the names; the glTF reader renumbers materials by first use, so position is not reliable). Falls
 * back to position only when the names do not line up at all.
 */
export function slotsFromFbx(fbx: FbxTextureInfo, parsed: GltfParseResult): AssimpTextureSlots[] {
  const byName = new Map(fbx.materials.map(m => [m.name, m]))
  const named = parsed.materials.some(d => d.name && byName.has(d.name))
  return parsed.materials.map((d, i) => {
    const m = named ? (d.name ? byName.get(d.name) : undefined) : fbx.materials[i]
    if (!m) return {}
    const s = m.slots
    return {
      baseColorTexture: s.DiffuseColor,
      normalMap: s.NormalMap ?? s.Bump,
      occlusionMap: s.AmbientColor,
      // A Phong specular map is a specular LEVEL (Material.PBR `specularMap`), as Unreal's FBX import reads it --
      // not a metallic/roughness map, which made a bright specular read as metal.
      specularMap: s.SpecularColor ?? s.SpecularFactor,
    }
  })
}

/**
 * The opacity of an FBX material, by Blender's importer's rule (which follows Unity's): 1 - TransparencyFactor; when
 * that says fully opaque or fully clear -- what most exporters write whatever the truth -- the `Opacity` property,
 * else 1 - TransparentColor's red. `source` names the property it came from.
 */
export function fbxOpacityOf(props: { transparencyFactor?: number; opacity?: number; transparentColor?: number[] }):
        { alpha: number; source: 'TransparencyFactor' | 'Opacity' | 'TransparentColor' | 'none' } {
  const clamp = (v: number) => Math.min(1, Math.max(0, v))
  if (typeof props.transparencyFactor === 'number' && Number.isFinite(props.transparencyFactor)) {
    const alpha = clamp(1 - props.transparencyFactor)
    if (alpha > 0 && alpha < 1) return { alpha, source: 'TransparencyFactor' }
  }
  if (typeof props.opacity === 'number' && Number.isFinite(props.opacity)) return { alpha: clamp(props.opacity), source: 'Opacity' }
  const red = props.transparentColor?.[0]
  if (typeof red === 'number' && Number.isFinite(red) && props.transparencyFactor !== undefined) {
    // TransparentColor scales the factor: an exporter that writes factor 1 with a black colour means opaque.
    const alpha = clamp(1 - red * props.transparencyFactor)
    return { alpha, source: 'TransparentColor' }
  }
  return { alpha: 1, source: 'none' }
}

/** The transmission an FBX material's 3ds Max Physical / Maya Standard Surface / Arnold properties describe. */
export function fbxTransmissionOf(props: Record<string, number | number[]>): { weight: number; color?: [number, number, number]; ior?: number } | null {
  let weight: number | undefined, color: [number, number, number] | undefined, ior: number | undefined
  for (const [name, value] of Object.entries(props)) {
    const key = name.toLowerCase()
    if (/(^|\|)(transmission|trans_weight|transmission_weight|transmissionweight)$/.test(key) && typeof value === 'number') weight = value
    else if (/(transmission_?color|trans_color|transmissioncolor)$/.test(key) && Array.isArray(value) && value.length >= 3)
      color = [value[0], value[1], value[2]]
    else if (/(^|\|)(trans_ior|specular_?ior|specularior|ior)$/.test(key) && typeof value === 'number' && value >= 1) ior = value
  }
  // 3ds Max's Physical material calls its transmission weight `transparency`.
  if (weight === undefined) {
    const max = Object.entries(props).find(([name]) => /3dsmax\|parameters\|transparency$/i.test(name))?.[1]
    if (typeof max === 'number') weight = max
  }
  if (weight === undefined || !(weight > 0)) return null
  return { weight: Math.min(1, weight), ...(color ? { color } : {}), ...(ior !== undefined ? { ior } : {}) }
}

/**
 * Read an FBX's own material properties into the converted glTF's material descriptions (by name, as
 * `slotsFromFbx`): the transparency assimp's conversion reads its own way, the transmission it does not read at all,
 * and the opacity map it drops -- added to `parsed.images` from the embedded images or the uploaded `files`. The
 * import rules (utils/importMaterialRules.ts) then decide from it.
 */
export function applyFbxMaterials(parsed: GltfParseResult, fbx: FbxTextureInfo, files: readonly File[]): void {
  const byName = new Map(fbx.materials.map(m => [m.name, m]))
  const named = parsed.materials.some(d => d.name && byName.has(d.name))
  const embedded = new Map(fbx.embedded.map(e => [e.name.toLowerCase(), e]))
  const maya = /maya/i.test(fbx.application ?? '')
  parsed.materials.forEach((d, i) => {
    const m = named ? (d.name ? byName.get(d.name) : undefined) : fbx.materials[i]
    if (!m || !d.source) return
    const src: MaterialSource = d.source
    const props = m.props ?? {}
    const num = (k: string) => typeof props[k] === 'number' ? props[k] as number : undefined
    const opacity = fbxOpacityOf({ transparencyFactor: num('TransparencyFactor'), opacity: num('Opacity'),
                                   transparentColor: Array.isArray(props.TransparentColor) ? props.TransparentColor : undefined })
    const notes: NonNullable<MaterialSource['notes']> = src.notes ?? []
    if (opacity.alpha < 0.999) {
      src.alphaMode = 'BLEND'
      src.opacityFactor = opacity.alpha
      d.transparent = true
      d.opacity = opacity.alpha
      notes.push({ rule: 'transparency', message: `Opacity ${opacity.alpha.toFixed(2)}, from its ${opacity.source}.` })
    } else if (src.alphaMode === 'BLEND' && src.opacityFactor < 0.999) {
      // The conversion read it see-through where the file says opaque.
      src.alphaMode = 'OPAQUE'
      src.opacityFactor = 1
      d.transparent = false
      d.opacity = 1
    }
    const transmission = fbxTransmissionOf(props)
    if (transmission) {
      src.glass = true
      src.opacityFactor = src.opacityFactor * (1 - transmission.weight)
      if (transmission.color) src.transmissionColor = transmission.color
      if (transmission.ior !== undefined) src.ior = transmission.ior
    }
    const opacityMap = m.slots.TransparentColor ?? m.slots.TransparencyFactor ?? m.slots.Opacity
    if (opacityMap && d.textures.mask === undefined) {
      const inside = embedded.get(opacityMap.toLowerCase())
      const file = inside ? undefined : files.find(f => f.name.toLowerCase() === opacityMap.toLowerCase())
      if (inside || file) {
        d.textures.mask = parsed.images.length
        parsed.images.push(inside ? { kind: 'bytes', bytes: inside.bytes, mime: inside.mime } : { kind: 'file', fileName: file!.name })
        if (parsed.imageNames) parsed.imageNames.push(opacityMap)
        src.opacityMap = true
        if (src.alphaMode === 'OPAQUE') { src.alphaMode = 'BLEND'; d.transparent = true }
        if (maya) notes.push({ rule: 'opacity-map', message: `Its opacity map "${opacityMap}" comes from Maya, which may paint it white-is-clear: if it looks inverted, invert the map.` })
      }
    }
    if (notes.length) src.notes = notes
  })
}

/** Replace base64 `data:` image URIs with decoded bytes, so the main thread receives transferable bytes. */
export function decodeDataUriImages(parsed: GltfParseResult): void {
  parsed.images = parsed.images.map(image => {
    if (image.kind !== 'dataUri') return image
    const match = /^data:([^;,]+);base64,/.exec(image.uri)
    if (!match) return image
    const binary = atob(image.uri.slice(match[0].length))
    const bytes = new Uint8Array(binary.length)
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
    return { kind: 'bytes', bytes, mime: match[1] }
  })
}
