// An Element Model's data (elementData.ts) from batches made by place (batchElements.ts) and an element table: what
// the IFC import makes, in Studio and when a bound element model reads an IFC file at runtime. Each batch a model of
// its own, in a plain PBR material of its first piece's colour (a see-through batch with its glass's opacity); each
// element's own colour rides with its range.

import { Material } from '../graphics/material';
import { parseGeometry } from '../graphics/model';
import { decodeRanges, decodeWords, encodeRanges, encodeWords, type ElementModelData, type ElementTable } from './elementData';
import { packColor, type ElementBatch } from './batchElements';

export function elementModelDataFromBatches(batches: readonly ElementBatch[], elements: ElementTable,
                                            origin: [number, number, number], source?: ElementModelData['source']): ElementModelData {
    return {
        models: batches.map(b => {
            const [r, g, bl, a] = b.color;
            const material = Material.PBR({ baseColor: [r, g, bl], roughness: 0.85, metallic: 0, opacity: a }, { side: 'double', ...(a < 0.99 ? { transparent: true } : {}) });
            return {
                // No texture coordinates: an Element Model draws its materials projected by position (uvProjection
                // 'box'), and its batches are drawn with none (ElementModelNode). Data saved before has zeros there.
                geometry: { positions: b.positions, normals: b.normals, indices: b.indices },
                material: material.serialize(),
            };
        }),
        ranges: batches.map(b => encodeRanges(b.ranges)),
        colors: batches.map(b => encodeWords(b.colors)),
        elements,
        origin,
        ...(source ? { source } : {}),
    };
}

/**
 * The batches of Element Model data again (what an element file is written from: Studio's Export element file): each
 * model's geometry, its ranges, and each range's colour — its own, or its batch material's for data made by colour.
 */
export function batchesOfElementData(data: ElementModelData): ElementBatch[] {
    const out: ElementBatch[] = [];
    data.models.forEach((model: any, i: number) => {
        if (!model?.geometry) return;
        const geometry = parseGeometry({ ...model.geometry, noTangents: true });
        const positions = new Float32Array(geometry.positions), normals = new Float32Array(geometry.normals);
        const ranges = decodeRanges(data.ranges[i]);
        const material = model.material ? Material.parse(model.material) : null;
        const base = (material?.properties.get('baseColor') ?? material?.properties.get('color') ?? [0.8, 0.8, 0.8]) as number[];
        const opacity = (material?.properties.get('opacity') as number | undefined) ?? 1;
        const color: [number, number, number, number] = [base[0], base[1], base[2], material?.config.transparent ? opacity : 1];
        const own = decodeWords(data.colors?.[i]);
        const colors = new Uint32Array(ranges.length / 3);
        for (let k = 0; k < colors.length; k++) colors[k] = k < own.length ? own[k] : packColor(color);
        const min: [number, number, number] = [Infinity, Infinity, Infinity], max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
        for (let j = 0; j < positions.length; j++) {
            const a = j % 3;
            if (positions[j] < min[a]) min[a] = positions[j];
            if (positions[j] > max[a]) max[a] = positions[j];
        }
        out.push({ color, positions, normals, indices: new Uint32Array(geometry.indices), ranges: new Uint32Array(ranges), colors, min, max });
    });
    return out;
}
