// A .glb built in memory and a device nothing is drawn with: what the model-from-address tests load.

/** An object whose every property is a function giving another such object: a device nothing is drawn with. */
export function anything(): any {
    return new Proxy(function () {} as any, {
        get: (_t, key) => (key === 'then' || typeof key === 'symbol' ? undefined : anything()),
        apply: () => anything(),
        construct: () => anything(),
    });
}

/** A .glb of `meshes` triangles, each a mesh of its own on a node of its own (no materials, no images). */
export function glbOf(meshes: number): Uint8Array {
    const positions = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]);
    const indices = new Uint16Array([0, 1, 2, 0]);
    const bin = new Uint8Array(positions.byteLength + indices.byteLength);
    bin.set(new Uint8Array(positions.buffer), 0);
    bin.set(new Uint8Array(indices.buffer), positions.byteLength);
    const json = {
        asset: { version: '2.0' },
        buffers: [{ byteLength: bin.byteLength }],
        bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: 36 }, { buffer: 0, byteOffset: 36, byteLength: 6 }],
        accessors: [
            { bufferView: 0, componentType: 5126, count: 3, type: 'VEC3', min: [0, 0, 0], max: [1, 1, 0] },
            { bufferView: 1, componentType: 5123, count: 3, type: 'SCALAR' },
        ],
        meshes: Array.from({ length: meshes }, (_, i) => ({ name: `tri${i}`, primitives: [{ attributes: { POSITION: 0 }, indices: 1 }] })),
        nodes: Array.from({ length: meshes }, (_, i) => ({ name: `part${i}`, mesh: i, translation: [i * 2, 0, 0] })),
        scenes: [{ nodes: Array.from({ length: meshes }, (_, i) => i) }],
        scene: 0,
    };
    let text = new TextEncoder().encode(JSON.stringify(json));
    const padJson = (4 - text.byteLength % 4) % 4;
    const jsonChunk = new Uint8Array(text.byteLength + padJson).fill(0x20);
    jsonChunk.set(text);
    const total = 12 + 8 + jsonChunk.byteLength + 8 + bin.byteLength;
    const out = new Uint8Array(total);
    const view = new DataView(out.buffer);
    view.setUint32(0, 0x46546c67, true); view.setUint32(4, 2, true); view.setUint32(8, total, true);
    view.setUint32(12, jsonChunk.byteLength, true); view.setUint32(16, 0x4e4f534a, true); out.set(jsonChunk, 20);
    const at = 20 + jsonChunk.byteLength;
    view.setUint32(at, bin.byteLength, true); view.setUint32(at + 4, 0x004e4942, true); out.set(bin, at + 8);
    return out;
}
