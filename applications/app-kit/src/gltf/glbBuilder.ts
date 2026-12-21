// A glTF 2.0 binary (.glb) put together piece by piece: the JSON is built up as plain objects, the data goes
// into one buffer (each view padded to four bytes), and `build` writes the two chunks. What the Creator's Rigger and
// Motion Creator write their characters with (creator motion/rig/skinnedGlb.ts, motion/export/animatedGlb.ts), and
// what Studio exports a model or a scene with (modelGlb.ts, sceneGlb.ts).

const COMPONENT = { f32: 5126, u32: 5125, u16: 5123, u8: 5121 } as const;
type Typed = Float32Array | Uint32Array | Uint16Array | Uint8Array;
const componentOf = (a: Typed) => (a instanceof Float32Array ? COMPONENT.f32 : a instanceof Uint32Array ? COMPONENT.u32 : a instanceof Uint16Array ? COMPONENT.u16 : COMPONENT.u8);
const SIZE = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 } as const;
export type AccessorType = keyof typeof SIZE;

export class GlbBuilder {
  /** The glTF JSON being built; fill its nodes, meshes, materials... directly. */
  readonly json: Record<string, any> = { asset: { version: '2.0', generator: 'Cleo Creator' }, bufferViews: [], accessors: [] };
  private chunks: Uint8Array[] = [];
  private length = 0;

  /** A buffer view holding `bytes`; returns its index. `target`: 34962 vertex data, 34963 indices. */
  view(bytes: Uint8Array, target?: number): number {
    const pad = (4 - (this.length % 4)) % 4;
    if (pad) { this.chunks.push(new Uint8Array(pad)); this.length += pad; }
    const index = this.json.bufferViews.length;
    this.json.bufferViews.push({ buffer: 0, byteOffset: this.length, byteLength: bytes.byteLength, ...(target ? { target } : {}) });
    this.chunks.push(bytes);
    this.length += bytes.byteLength;
    return index;
  }

  /** An accessor over `data` (its own view); returns its index. Positions want `minMax`. */
  accessor(data: Typed, type: AccessorType, opts: { minMax?: boolean; target?: number; normalized?: boolean } = {}): number {
    const n = SIZE[type];
    const count = data.length / n;
    const view = this.view(new Uint8Array(data.buffer, data.byteOffset, data.byteLength).slice(), opts.target);
    const accessor: Record<string, unknown> = { bufferView: view, componentType: componentOf(data), count, type };
    if (opts.normalized) accessor.normalized = true;
    if (opts.minMax) {
      const min = new Array(n).fill(Infinity), max = new Array(n).fill(-Infinity);
      for (let i = 0; i < data.length; i++) { const k = i % n; if (data[i] < min[k]) min[k] = data[i]; if (data[i] > max[k]) max[k] = data[i]; }
      accessor.min = min; accessor.max = max;
    }
    const index = this.json.accessors.length;
    this.json.accessors.push(accessor);
    return index;
  }

  /**
   * A SPARSE float accessor of `count` elements, zero but for the elements at `indices` (ascending), whose values
   * are `values` (one element each): what a morph target that moves a few vertices is written as. `minMax` covers
   * the zeros too.
   */
  sparseAccessor(count: number, type: AccessorType, indices: Uint32Array, values: Float32Array, opts: { minMax?: boolean } = {}): number {
    const n = SIZE[type];
    const accessor: Record<string, unknown> = { componentType: COMPONENT.f32, count, type };
    if (indices.length) {
      const wide = count > 0xffff;
      const at = wide ? Uint32Array.from(indices) : Uint16Array.from(indices);
      accessor.sparse = {
        count: indices.length,
        indices: { bufferView: this.view(new Uint8Array(at.buffer, at.byteOffset, at.byteLength).slice()), componentType: wide ? COMPONENT.u32 : COMPONENT.u16 },
        values: { bufferView: this.view(new Uint8Array(values.buffer, values.byteOffset, values.byteLength).slice()) },
      };
    }
    if (opts.minMax) {
      const zeros = indices.length < count;
      const min = new Array(n).fill(zeros ? 0 : Infinity), max = new Array(n).fill(zeros ? 0 : -Infinity);
      for (let i = 0; i < indices.length * n; i++) { const k = i % n; if (values[i] < min[k]) min[k] = values[i]; if (values[i] > max[k]) max[k] = values[i]; }
      accessor.min = min.map(v => (Number.isFinite(v) ? v : 0)); accessor.max = max.map(v => (Number.isFinite(v) ? v : 0));
    }
    const index = this.json.accessors.length;
    this.json.accessors.push(accessor);
    return index;
  }

  /** An image held in the buffer; returns its index in `images`. */
  image(bytes: Uint8Array, mimeType: string, name?: string): number {
    const view = this.view(bytes);
    const images = (this.json.images ??= []) as unknown[];
    images.push({ bufferView: view, mimeType, ...(name ? { name } : {}) });
    return images.length - 1;
  }

  /** The .glb file. */
  build(): Uint8Array {
    const bin = new Uint8Array(this.length + ((4 - (this.length % 4)) % 4));
    let o = 0;
    for (const c of this.chunks) { bin.set(c, o); o += c.byteLength; }
    this.json.buffers = [{ byteLength: bin.byteLength }];
    let text = new TextEncoder().encode(JSON.stringify(this.json));
    const jsonPad = (4 - (text.byteLength % 4)) % 4;
    if (jsonPad) { const t = new Uint8Array(text.byteLength + jsonPad).fill(0x20); t.set(text); text = t; }
    const total = 12 + 8 + text.byteLength + 8 + bin.byteLength;
    const out = new Uint8Array(total);
    const dv = new DataView(out.buffer);
    dv.setUint32(0, 0x46546c67, true); dv.setUint32(4, 2, true); dv.setUint32(8, total, true);
    dv.setUint32(12, text.byteLength, true); dv.setUint32(16, 0x4e4f534a, true); out.set(text, 20);
    const b = 20 + text.byteLength;
    dv.setUint32(b, bin.byteLength, true); dv.setUint32(b + 4, 0x004e4942, true); out.set(bin, b + 8);
    return out;
  }
}
