// A synthetic building for Element Model tests, benchmarks and smoke runs (tools/elementBench.ts,
// tools/elementSmoke): storeys of rooms, each room's slab, walls, column, door, window and duct a box of its own, with
// the GlobalIds, types, storeys and property sets an IFC import gives. Repeatable from its seed; nothing downloaded.

import { Material } from '../../src/graphics/material';
import { encodeRanges, type ElementModelData, type ElementProperties } from '../../src/elements/elementData';
import { batchElements, type ElementPiece } from '../../src/elements/batchElements';
import { elementModelDataFromBatches } from '../../src/elements/fromBatches';

/** One element as the generator makes it: a box, its colour, and who it is. */
export interface SyntheticElement {
    min: [number, number, number];
    max: [number, number, number];
    color: [number, number, number, number];
    globalId: string;
    name: string;
    type: string;
    storey: number;
    properties: ElementProperties;
}

export interface SyntheticBuilding {
    elements: SyntheticElement[];
    storeys: string[];
}

/** Rooms a storey side: a storey holds about seven elements a room. */
const ROOMS = 20;
const ROOM = 6;
const STOREY = 3.5;

const TYPES = {
    slab: { type: 'IfcSlab', color: [0.78, 0.77, 0.74, 1] },
    wall: { type: 'IfcWall', color: [0.86, 0.84, 0.8, 1] },
    column: { type: 'IfcColumn', color: [0.6, 0.6, 0.62, 1] },
    door: { type: 'IfcDoor', color: [0.55, 0.38, 0.22, 1] },
    window: { type: 'IfcWindow', color: [0.55, 0.7, 0.85, 0.35] },
    duct: { type: 'IfcDuctSegment', color: [0.7, 0.72, 0.75, 1] },
} as const;

function random(seed: number): () => number {
    let s = seed >>> 0;
    return () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; };
}

/** A building of `count` elements (exactly), from `seed`. `offset` moves it, so several stand side by side. */
export function syntheticBuilding(count: number, seed = 1, offset: [number, number, number] = [0, 0, 0]): SyntheticBuilding {
    const r = random(seed);
    const elements: SyntheticElement[] = [];
    const storeys: string[] = [];
    const half = (ROOMS * ROOM) / 2;
    const add = (kind: keyof typeof TYPES, storey: number, min: number[], max: number[], zone: string) => {
        if (elements.length >= count) return;
        const i = elements.length;
        const t = TYPES[kind];
        elements.push({
            min: [min[0] + offset[0], min[1] + offset[1], min[2] + offset[2]],
            max: [max[0] + offset[0], max[1] + offset[1], max[2] + offset[2]],
            color: [...t.color] as [number, number, number, number],
            globalId: `${seed.toString(36)}_${i.toString(36).padStart(8, '0')}`,
            name: `${t.type.slice(3)} ${i}`,
            type: t.type,
            storey,
            properties: {
                Pset_Common: { Tag: `${kind.toUpperCase()}-${seed}-${i}`, Zone: zone, IsExternal: zone.endsWith('E') },
                Sensor: { Id: `S${seed}-${i}`, Area: Math.round((max[0] - min[0]) * (max[2] - min[2]) * 100) / 100 },
            },
        });
    };
    for (let s = 0; elements.length < count; s++) {
        storeys.push(`Level ${s}`);
        const y = s * STOREY;
        for (let gx = 0; gx < ROOMS && elements.length < count; gx++) {
            for (let gz = 0; gz < ROOMS && elements.length < count; gz++) {
                const x = gx * ROOM - half, z = gz * ROOM - half;
                const edge = gx === 0 || gz === 0 || gx === ROOMS - 1 || gz === ROOMS - 1;
                const zone = `Z${s}-${gx >> 2}-${gz >> 2}${edge ? 'E' : ''}`;
                add('slab', s, [x, y - 0.25, z], [x + ROOM, y, z + ROOM], zone);
                add('wall', s, [x, y, z], [x + ROOM, y + STOREY - 0.25, z + 0.2], zone);
                add('wall', s, [x, y, z], [x + 0.2, y + STOREY - 0.25, z + ROOM], zone);
                add('column', s, [x - 0.2, y, z - 0.2], [x + 0.25, y + STOREY - 0.25, z + 0.25], zone);
                if ((gx + gz) % 2 === 0) add('door', s, [x + 2, y, z - 0.05], [x + 3, y + 2.1, z + 0.25], zone);
                if (edge) add('window', s, [x + 1 + r(), y + 0.9, z - 0.06], [x + 4, y + 2.4, z + 0.26], zone);
                add('duct', s, [x + 0.5, y + STOREY - 0.8, z + 2.5 + r()], [x + ROOM - 0.5, y + STOREY - 0.45, z + 2.85 + r()], zone);
            }
        }
    }
    return { elements, storeys };
}

/**
 * A box appended: each face a grid of `segments` x `segments` quads, its own normal. One segment is 24 vertices and 36
 * indices; four are 150 vertices a box, about what a real IFC element has (the BIM example's average 124 to 281, a
 * curved one far more), which is what the scale tools build with.
 */
function pushBox(e: SyntheticElement, positions: number[], normals: number[], indices: number[], segments = 1): void {
    const [x0, y0, z0] = e.min, [x1, y1, z1] = e.max;
    const faces: [number[], number[][]][] = [
        [[1, 0, 0], [[x1, y0, z0], [x1, y1, z0], [x1, y1, z1], [x1, y0, z1]]],
        [[-1, 0, 0], [[x0, y0, z1], [x0, y1, z1], [x0, y1, z0], [x0, y0, z0]]],
        [[0, 1, 0], [[x0, y1, z0], [x0, y1, z1], [x1, y1, z1], [x1, y1, z0]]],
        [[0, -1, 0], [[x0, y0, z1], [x0, y0, z0], [x1, y0, z0], [x1, y0, z1]]],
        [[0, 0, 1], [[x1, y0, z1], [x1, y1, z1], [x0, y1, z1], [x0, y0, z1]]],
        [[0, 0, -1], [[x0, y0, z0], [x0, y1, z0], [x1, y1, z0], [x1, y0, z0]]],
    ];
    const s = Math.max(1, Math.floor(segments));
    for (const [n, quad] of faces) {
        const v = positions.length / 3;
        if (s === 1) {
            for (const p of quad) { positions.push(p[0], p[1], p[2]); normals.push(n[0], n[1], n[2]); }
            indices.push(v, v + 1, v + 2, v, v + 2, v + 3);
            continue;
        }
        // A grid from corner a, along a -> b and a -> d, wound as the one-quad face is.
        const [a, b, , d] = quad;
        for (let j = 0; j <= s; j++) for (let i = 0; i <= s; i++) {
            const u = i / s, w = j / s;
            for (let k = 0; k < 3; k++) positions.push(a[k] + (d[k] - a[k]) * w + (b[k] - a[k]) * u);
            normals.push(n[0], n[1], n[2]);
        }
        for (let j = 0; j < s; j++) for (let i = 0; i < s; i++) {
            const p = v + j * (s + 1) + i, q = p + s + 1;
            indices.push(p, p + 1, q + 1, p, q + 1, q);
        }
    }
}

/** Vertices a batch takes at most, as the IFC import (applications/studio/src/utils/ifcRead.ts). */
const BATCH_VERTICES = 1_000_000;

/**
 * The building as an Element Model's data, batched as the IFC import batches: by place (src/elements/batchElements.ts).
 * `segments` cuts each face of a box into a grid (see pushBox): 1, the tests' 24 vertices a box; 4, the scale tools'.
 */
export function syntheticElementData(building: SyntheticBuilding, { segments = 1 }: { segments?: number } = {}): ElementModelData {
    const pieces: ElementPiece[] = building.elements.map((e, i) => {
        const positions: number[] = [], normals: number[] = [], indices: number[] = [];
        pushBox(e, positions, normals, indices, segments);
        return { element: i, color: e.color, positions: new Float32Array(positions), normals: new Float32Array(normals), indices: new Uint32Array(indices) };
    });
    const els = building.elements;
    return elementModelDataFromBatches(batchElements(pieces), {
        globalIds: els.map(e => e.globalId), names: els.map(e => e.name), types: els.map(e => e.type),
        storey: els.map(e => e.storey), storeys: building.storeys, properties: els.map(e => e.properties),
    }, [0, 0, 0], { file: 'synthetic.ifc', schema: 'IFC4' });
}

/**
 * The building batched as the IFC import did before batches were made by place: by colour, a million vertices at
 * most (what tools/elementBench.ts compares against).
 */
export function syntheticElementDataByColor(building: SyntheticBuilding): ElementModelData {
    interface Open { color: number[]; positions: number[]; normals: number[]; indices: number[]; ranges: number[] }
    const batches: Open[] = [];
    const open = new Map<string, Open>();
    building.elements.forEach((e, i) => {
        const key = e.color.join(',');
        let b = open.get(key);
        if (!b || b.positions.length / 3 + 24 > BATCH_VERTICES) {
            b = { color: e.color, positions: [], normals: [], indices: [], ranges: [] };
            batches.push(b);
            open.set(key, b);
        }
        const start = b.indices.length;
        pushBox(e, b.positions, b.normals, b.indices);
        b.ranges.push(i, start, b.indices.length - start);
    });
    const els = building.elements;
    return {
        models: batches.map(b => {
            const [r, g, bl, a] = b.color;
            const material = Material.PBR({ baseColor: [r, g, bl], roughness: 0.85, metallic: 0, opacity: a }, a < 0.99 ? { transparent: true } : undefined);
            return {
                geometry: {
                    positions: new Float32Array(b.positions), normals: new Float32Array(b.normals),
                    texCoords: new Float32Array((b.positions.length / 3) * 2), indices: new Uint32Array(b.indices),
                },
                material: material.serialize(),
            };
        }),
        ranges: batches.map(b => encodeRanges(new Uint32Array(b.ranges))),
        elements: {
            globalIds: els.map(e => e.globalId), names: els.map(e => e.name), types: els.map(e => e.type),
            storey: els.map(e => e.storey), storeys: building.storeys, properties: els.map(e => e.properties),
        },
        origin: [0, 0, 0],
        source: { file: 'synthetic.ifc', schema: 'IFC4' },
    };
}
