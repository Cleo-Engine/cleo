import { describe, it, expect, beforeEach } from 'vitest';
import './helpers/features';
import { Scene } from '../src/core/scene/scene';
import { VolumeScanNode } from '../src/core/scene/nodes/volumeScanNode';
import { VOLUME_SCAN_PRESETS, VOLUME_TRANSFER_PRESETS } from '../src/core/scene/nodes/volumeScanPresets';
import { applyPreset } from '../src/core/presets';
import { setPayloadResolver, resetPayloadSources, memoryPayloadSource } from '../src/core/assets/payloadSources';
import { encodeContainer, openContainer, bytesRangeReader } from '../src/core/assets/payloadContainer';
import {
    boxToLocalOf, invertAffine, isOldVolumeHeader, isVolumeHeader, localBounds, mul4, pickDimsOf, transformPoint, volumeParts,
    PICK_MAX, VOLUME_MAGIC, VOLUME_VERSION, type VolumeHeader, type VolumeLabel,
} from '../src/volumeScans/container';
import { encodeVolume, relabelVolume, shrinkGrid, valueRange, type VolumeGrid } from '../src/volumeScans/encode';
import { VolumeStream, VOLUME_PAYLOAD } from '../src/volumeScans/stream';
import { labelTable, transferAlpha, transferTable, visibleRange, windowInStored, TABLE_SIZE } from '../src/volumeScans/look';
import { createProgramUsage, usageFromSceneJson } from '../src/graphics/programUsage';
import { PROGRAM_CLASS } from '../src/graphics/programClass';

// The Volume Scan node's engine half: the payload's frames and parts, building one from a grid, reading it back,
// the look's tables, and picking on the CPU as the GPU draws.

/** 2 mm voxels, the patient frame's axes along the grid's. */
const IDENTITY_2MM = [2, 0, 0, 0, 0, 2, 0, 0, 0, 0, 2, 0, 0, 0, 0, 1];

/**
 * A 32^3 CT phantom: air (-1000), a soft-tissue ball (50 HU, label 2 "Shell") of 12 voxels' radius round a
 * bone core (1000 HU, label 1 "Core") of 8.
 */
function phantom(n = 32): VolumeGrid {
    const values = new Int16Array(n * n * n);
    const labels = new Uint8Array(n * n * n);
    const c = (n - 1) / 2;
    for (let z = 0; z < n; z++) for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
        const r = Math.hypot(x - c, y - c, z - c);
        const i = (z * n + y) * n + x;
        values[i] = r <= 8 ? 1000 : r <= 12 ? 50 : -1000;
        labels[i] = r <= 8 ? 1 : r <= 12 ? 2 : 0;
    }
    const defs: VolumeLabel[] = [{ value: 1, name: 'Core', colour: [1, 0.9, 0.8] }, { value: 2, name: 'Shell', colour: [0.8, 0.2, 0.2] }];
    return { dims: [n, n, n], spacing: [2, 2, 2], toPatient: [...IDENTITY_2MM], values, labels, modality: 'CT', unit: 'HU', windows: [], labelDefs: defs };
}

describe('volume frames', () => {
    it('puts the patient head up, face toward +Z and left toward +X, life size and centred', () => {
        // 1 mm voxels, 10 x 20 x 30: the patient frame's x (left), y (back), z (head) along i, j, k.
        const m = boxToLocalOf([10, 20, 30], [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
        const at = (p: number[]) => transformPoint(m, p).map(v => Math.round(v * 1e6) / 1e6);
        expect(at([0, 0, 0])).toEqual([0, 0, 0]);
        // Half the box along i is 5 mm toward the patient's left: +X.
        expect(at([0.5, 0, 0])).toEqual([0.005, 0, 0]);
        // Along j, 10 mm toward the back: -Z (the face looks +Z).
        expect(at([0, 0.5, 0])).toEqual([0, 0, -0.01]);
        // Along k, 15 mm toward the head: +Y.
        expect(at([0, 0, 0.5])).toEqual([0, 0.015, 0]);
        const b = localBounds(m);
        expect(b.max[1] - b.min[1]).toBeCloseTo(0.03, 9);
    });

    it('inverts an affine transform', () => {
        const m = mul4(boxToLocalOf([7, 9, 11], [0.6, 0.1, 0, 0, -0.2, 0.8, 0.1, 0, 0, 0.3, 1.4, 0, 5, -3, 2, 1]), [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0.2, 0.1, -0.3, 1]);
        const inv = invertAffine(m)!;
        const p = [0.3, -0.2, 0.4];
        const back = transformPoint(inv, transformPoint(m, p));
        for (let a = 0; a < 3; a++) expect(back[a]).toBeCloseTo(p[a], 9);
        expect(invertAffine([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1])).toBeNull();
    });

    it('keeps the pick grid within PICK_MAX a side, the shape kept', () => {
        expect(pickDimsOf([512, 512, 300])).toEqual([PICK_MAX, PICK_MAX, 150]);
        expect(pickDimsOf([64, 32, 16])).toEqual([64, 32, 16]);
    });
});

describe('building a volume payload', () => {
    it('stores the values, the labels, the bricks and the pick grid in their parts', () => {
        const { header, parts } = encodeVolume(phantom(), { precision: 16, shrink: [1, 1, 1] });
        expect(isVolumeHeader(header)).toBe(true);
        expect(header.version).toBe(VOLUME_VERSION);
        expect(header.dims).toEqual([32, 32, 32]);
        expect([header.valueMin, header.valueMax]).toEqual([-1000, 1000]);
        expect(header.labels.map(l => l.name)).toEqual(['Core', 'Shell']);
        expect(header.defaultWindow).toEqual({ centre: 40, width: 400 });
        expect(header.defaultIso).toBe(300);
        const layout = volumeParts(header);
        expect(parts.length).toBe(layout.total);
        expect(header.histogram.reduce((a, b) => a + b, 0)).toBe(32 ** 3);
        // A corner brick is air through and through; the middle one holds the core.
        const bricks = parts[layout.bricks];
        expect([bricks[0], bricks[1], bricks[2]]).toEqual([0, 0, 0]);
        const mid = ((2 * 4 + 2) * 4 + 2) * 4;
        expect(bricks[mid + 1]).toBe(255);
        expect(bricks[mid + 2]).toBe(255);
        // Slabs of 8 slices of halves, and of label bytes.
        expect(parts[layout.valueSlabs].byteLength).toBe(32 * 32 * 8 * 2);
        expect(parts[layout.labelSlabs].byteLength).toBe(32 * 32 * 8);
        expect(parts[layout.pickValues].byteLength).toBe(32 ** 3 * 2);
    });

    it('leaves out a CT\'s padding below air, and shrinks values by average and labels by the most common', () => {
        const grid = phantom(8);
        (grid.values as Int16Array)[0] = -3024;
        expect(valueRange(grid)).toEqual([-1024, 1000]);
        const small = shrinkGrid(phantom(32), [2, 2, 2]);
        expect(small.dims).toEqual([16, 16, 16]);
        expect(small.spacing).toEqual([4, 4, 4]);
        const centre = (8 * 16 + 8) * 16 + 8;
        expect(small.labels![centre]).toBe(1);
        expect(small.values[0]).toBe(-1000);
        // The first voxel's centre moved to the middle of its block.
        expect(small.toPatient[12]).toBeCloseTo(1, 9);
    });

    it('round-trips through a container, and refuses an older format', async () => {
        const encoded = encodeVolume(phantom(16), { precision: 8, shrink: [1, 1, 1] });
        const pieces = encodeContainer(VOLUME_MAGIC, encoded.header, encoded.parts);
        const bytes = new Uint8Array(pieces.reduce((n, p) => n + p.byteLength, 0));
        let at = 0;
        for (const p of pieces) { bytes.set(p, at); at += p.byteLength; }
        const { header } = await openContainer<VolumeHeader>(VOLUME_MAGIC, bytesRangeReader(bytes));
        expect(header.dims).toEqual([16, 16, 16]);
        expect(header.precision).toBe(8);
        expect(isOldVolumeHeader({ ...header, version: 0 })).toBe(true);
        expect(isVolumeHeader({ ...header, version: 0 })).toBe(false);
    });
});

describe('the transfer function picker\'s curves', () => {
    it('are each a gradient over 0..1, keys in order, clear at the low end, with a name of its own', () => {
        expect(new Set(VOLUME_TRANSFER_PRESETS.map(p => p.label)).size).toBe(VOLUME_TRANSFER_PRESETS.length);
        for (const { gradient: { color, alpha } } of VOLUME_TRANSFER_PRESETS) {
            for (const keys of [color, alpha]) {
                expect(keys[0].t).toBe(0);
                expect(keys[keys.length - 1].t).toBe(1);
                keys.forEach((k, i) => { if (i) expect(k.t).toBeGreaterThan(keys[i - 1].t); });
            }
            expect(alpha[0].a).toBe(0);
            for (const k of alpha) expect(k.a).toBeLessThanOrEqual(1);
            for (const k of color) for (const c of k.c) expect(c >= 0 && c <= 1).toBe(true);
        }
        // The presets' own curves are among them.
        for (const id of ['ctBone', 'ctSoftTissue', 'mri']) {
            const transfer = VOLUME_SCAN_PRESETS.find(p => p.id === id)!.options.transfer;
            expect(VOLUME_TRANSFER_PRESETS.some(p => p.gradient === transfer)).toBe(true);
        }
    });
});

describe('labels given to a built scan', () => {
    // Its old parts by number, the new ones as made: the parts a relabelled payload holds.
    const relabelled = (grid: VolumeGrid, precision: 16 | 8, shrink: [number, number, number]) => {
        const bare = encodeVolume({ ...grid, labels: null, labelDefs: [] }, { precision, shrink });
        const labels = shrinkGrid(grid, shrink).labels!;
        const made = relabelVolume(bare.header, bare.parts[volumeParts(bare.header).bricks], labels, grid.labelDefs);
        return { header: made.header, parts: made.parts.map(p => (typeof p === 'number' ? bare.parts[p] : p)) };
    };

    it('makes the very payload a scan imported with them has', () => {
        for (const [precision, shrink] of [[16, [1, 1, 1]], [8, [2, 2, 2]]] as const) {
            const whole = encodeVolume(phantom(), { precision, shrink: [...shrink] });
            const made = relabelled(phantom(), precision, [...shrink]);
            expect(JSON.stringify(made.header)).toBe(JSON.stringify(whole.header));
            expect(made.parts.length).toBe(whole.parts.length);
            made.parts.forEach((p, i) => expect(Buffer.from(p).equals(Buffer.from(whole.parts[i]))).toBe(true));
        }
    });

    it('replaces the labels a scan had, and refuses labels of another size', () => {
        const labelled = encodeVolume(phantom(16), { precision: 8, shrink: [1, 1, 1] });
        const only = new Uint8Array(16 ** 3).fill(3);
        const made = relabelVolume(labelled.header, labelled.parts[0], only, [{ value: 3, name: 'All', colour: [1, 1, 1] }]);
        expect(made.header.labels.map(l => l.name)).toEqual(['All']);
        expect(made.parts.length).toBe(volumeParts(made.header).total);
        expect('parts' in made.header).toBe(false);
        expect(() => relabelVolume(labelled.header, labelled.parts[0], new Uint8Array(8), [])).toThrow(/voxels/);
    });
});

describe('a volume look', () => {
    it('bakes the transfer function over the window and knows what it shows', () => {
        const table = transferTable({ color: [{ t: 0, c: [1, 1, 1] }], alpha: [{ t: 0, a: 0 }, { t: 0.5, a: 0 }, { t: 1, a: 0.8 }] });
        expect(table.rgba.length).toBe(TABLE_SIZE * 4);
        expect(table.alpha[0]).toBe(0);
        expect(table.alpha[TABLE_SIZE - 1]).toBeCloseTo(0.8, 2);
        expect(transferAlpha(table.alpha, 0.1, 0.2, 0.5)).toBe(0);
        expect(transferAlpha(table.alpha, 0.9, 0.2, 0.5)).toBeCloseTo(0.8, 2);
        // Visible from the middle of the window up, and past its top (the end's opacity carries on).
        const [lo, hi] = visibleRange(table.alpha, 0.2, 0.5);
        expect(lo).toBeGreaterThan(0.43);
        expect(lo).toBeLessThan(0.46);
        expect(hi).toBe(2);
        expect(windowInStored({ valueMin: -1000, valueMax: 1000 }, 0, 1000)).toEqual({ lowN: 0.25, widthN: 0.5 });
    });

    it('writes each label\'s colour and whether it shows', () => {
        const labels = Array.from({ length: TABLE_SIZE }, () => ({ shown: true, colour: [1, 1, 1] as [number, number, number] }));
        labels[3] = { shown: false, colour: [0, 0, 0] };
        const bytes = labelTable(labels, false);
        expect(bytes[3]).toBe(0);
        expect(bytes[3 * 4 + 3]).toBe(0);
        expect(bytes[1 * 4 + 3]).toBe(255);
    });
});

describe('a Volume Scan node', () => {
    let encoded: ReturnType<typeof encodeVolume>;
    let reads: number[] = [];

    beforeEach(() => {
        encoded = encodeVolume(phantom(), { precision: 16, shrink: [1, 1, 1] });
        reads = [];
        resetPayloadSources();
        setPayloadResolver(VOLUME_PAYLOAD, async id => {
            if (id !== 'phantom') return null;
            const source = memoryPayloadSource(encoded.header, encoded.parts);
            return { header: source.header, read: part => { reads.push(part); return source.read(part); } };
        });
    });

    const flush = async () => { for (let i = 0; i < 4; i++) await new Promise(r => setTimeout(r, 0)); };

    function placed(extra: Record<string, unknown> = {}) {
        const scene = new Scene();
        VolumeScanNode.parse(scene.root, {
            id: 'v', name: 'Phantom', type: 'volumeScan', position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1], children: [],
            variables: {}, volumeId: 'phantom', ...extra,
        });
        const node = scene.root.children[0] as VolumeScanNode;
        node.updateTransforms();
        return { scene, node };
    }

    it('is filed by the scene, reads its header and pick grid, then its slabs once each', async () => {
        const { scene, node } = placed();
        expect(scene.volumeScanNodes.has(node)).toBe(true);
        node.syncAsset();
        await flush();
        const layout = volumeParts(encoded.header);
        expect(node.stream.status).toBe('ready');
        expect(node.stream.pick?.dims).toEqual([32, 32, 32]);
        expect(reads.sort((a, b) => a - b)).toEqual([layout.pickValues, layout.pickLabels]);
        const all = [];
        for (let i = 0; i < 20 && !node.stream.complete; i++) {
            node.stream.pump();
            await flush();
            all.push(...node.stream.takeUploads());
        }
        expect(node.stream.complete).toBe(true);
        expect(all.filter(u => u.kind === 'values').length).toBe(layout.slabCount);
        expect(all.filter(u => u.kind === 'labels').length).toBe(layout.slabCount);
        expect(all.filter(u => u.kind === 'bricks').length).toBe(1);
        expect(all.find(u => u.kind === 'values' && u.slab === 3)!.z).toBe(24);
        // The renderer let go of its textures: everything is read again, the pick grid kept.
        node.stream.forgetUploaded();
        reads = [];
        node.stream.pump();
        await flush();
        expect(reads.length).toBeGreaterThan(0);
        expect(reads).not.toContain(layout.pickValues);
        expect(node.stream.pick).not.toBeNull();
    });

    it('picks what each mode draws, and samples the scan', async () => {
        const { node } = placed({ windowFromAsset: false, windowCentre: 500, windowWidth: 1000 });
        node.syncAsset();
        await flush();
        // The phantom is 64 mm across: its core's front at z = +16 mm (radius 8 voxels of 2 mm), the shell's at +24 mm.
        const down = (x = 0, y = 0) => node.raycastNode([x, y, 1], [0, 0, -1], 10);
        node.mode = 'surface';
        node.isoFromAsset = false;
        node.isoValue = 500;
        expect(1 - down()!.t).toBeCloseTo(0.016, 2);
        // The shell (50 HU) is below the level: nothing there off the core.
        expect(down(0.02, 0)).toBeNull();
        node.mode = 'brightest';
        expect(1 - down()!.t).toBeLessThan(0.017);
        node.mode = 'tissue';
        node.transfer = { color: [{ t: 0, c: [1, 1, 1] }], alpha: [{ t: 0, a: 0 }, { t: 0.5, a: 0 }, { t: 0.9, a: 0.9 }, { t: 1, a: 0.9 }] };
        expect(1 - down()!.t).toBeCloseTo(0.016, 2);

        // Hide the core (labels shown): the surface finds nothing.
        node.mode = 'surface';
        node.labelLooks = { 1: { shown: false } };
        expect(down()).toBeNull();
        node.labelLooks = {};
        // A clip box beside the ball: nothing either.
        node.cropEnabled = true;
        node.cropMin = [0.025, -1, -1];
        node.cropMax = [1, 1, 1];
        expect(down()).toBeNull();
        node.cropEnabled = false;

        // The axial slice alone: a ray from above meets it at y = 0.
        node.volumeShown = false;
        node.axialShown = true;
        expect(node.raycastNode([0, 1, 0], [0, -1, 0], 10)!.t).toBeCloseTo(1, 3);
        expect(down()).toBeNull();

        const sample = node.sampleAt([0, 0, 0])!;
        expect(sample.value).toBeCloseTo(1000, 0);
        expect(sample.unit).toBe('HU');
        expect(sample.labelName).toBe('Core');
        expect(node.sampleAt([0, 0, 0.5])).toBeNull();
    });

    it('outlines its box, or its clip box, and is as large as what it draws', async () => {
        const { node } = placed();
        node.syncAsset();
        await flush();
        const box = node.getBoundingBox();
        expect(box.max[0] - box.min[0]).toBeCloseTo(0.064, 6);
        const out = new Float32Array(16) as unknown as import('gl-matrix').mat4;
        node.cropEnabled = true;
        node.cropMin = [-0.01, -1, -1];
        node.cropMax = [0.01, 1, 1];
        node.selectionBox(out);
        expect(out[0]).toBeCloseTo(0.02, 6);
        expect(out[5]).toBeCloseTo(0.064, 6);
        // Its bounding box is what the clip leaves, so a view fitted to it frames that.
        const cut = node.getBoundingBox();
        expect(cut.max[0] - cut.min[0]).toBeCloseTo(0.02, 6);
        expect(cut.max[1] - cut.min[1]).toBeCloseTo(0.064, 6);
        // A clip box that misses the scan leaves the scan's own box.
        node.cropMin = [5, 5, 5];
        node.cropMax = [6, 6, 6];
        expect(node.getBoundingBox().max[0] - node.getBoundingBox().min[0]).toBeCloseTo(0.064, 6);
    });

    it('saves and reads its settings, clamped', async () => {
        const { node } = placed({
            mode: 'brightest', colours: 'scene', windowFromAsset: false, windowCentre: -600, windowWidth: 1500, density: 500,
            quality: 9, labelOpacity: 2, labelLooks: { 3: { shown: false, colour: [0.1, 0.2, 0.3] }, bad: { shown: false } },
            axialShown: true, axial: 1.5, cropEnabled: true, cropMin: [-0.1, -0.1, -0.1], cropMax: [0.1, 0.1, 0.1],
        });
        expect(node.mode).toBe('brightest');
        expect(node.colours).toBe('scene');
        expect(node.density).toBe(100);
        expect(node.quality).toBe(4);
        expect(node.labelOpacity).toBe(1);
        expect(node.axial).toBe(1);
        expect(node.labelLooks).toEqual({ 3: { shown: false, colour: [0.1, 0.2, 0.3] } });
        const json = await node.serialize();
        expect(json.volumeId).toBe('phantom');
        expect(json.labelLooks).toEqual({ 3: { shown: false, colour: [0.1, 0.2, 0.3] } });
        const again = new Scene();
        VolumeScanNode.parse(again.root, json);
        const copy = again.root.children[0] as VolumeScanNode;
        expect(await copy.serialize()).toEqual(json);
    });

    it('takes every preset as it is written, and no preset touches the scan, its clip box, slices or labels', () => {
        const reserved = ['volumeId', 'cropEnabled', 'cropMin', 'cropMax', 'labelLooks', 'labelsShown', 'unlabelledShown',
            'sagittalShown', 'axialShown', 'coronalShown', 'sagittal', 'axial', 'coronal', 'colours'];
        const ids = new Set<string>();
        for (const preset of VOLUME_SCAN_PRESETS) {
            expect(ids.has(preset.id)).toBe(false);
            ids.add(preset.id);
            const node = new VolumeScanNode('v');
            for (const key of Object.keys(preset.options)) {
                expect(key in node).toBe(true);
                expect(reserved).not.toContain(key);
            }
            applyPreset(node, VOLUME_SCAN_PRESETS, preset.id);
            for (const [key, value] of Object.entries(preset.options)) expect((node as any)[key]).toEqual(value);
        }
    });

    it('builds its program with its scene', () => {
        const use = createProgramUsage();
        usageFromSceneJson({ type: 'volumeScan', children: [] }, use);
        expect(use.names.has('volumeScan')).toBe(true);
        expect(PROGRAM_CLASS.volumeScan).toBe('feature');
    });
});
