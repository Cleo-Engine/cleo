import { describe, it, expect } from 'vitest';
import { cloudQuality, fluidQuality, godRaySamples, MAX_NODE_QUALITY } from '../src/graphics/render/nodeQuality';

// A high-fidelity still raises the quality that lives on scene nodes at render time, never by editing them: the
// clouds' march, the god rays' samples, the fluid volumes' steps.
describe('node quality raised for a still', () => {
    const clouds = { steps: 48, lightSteps: 6, resolutionScale: 0.5, temporalUpscale: true };

    it('is the node\'s own with no override', () => {
        expect(cloudQuality(clouds, null)).toEqual(clouds);
        expect(godRaySamples(64, null)).toBe(64);
        expect(fluidQuality({ stepScale: 0.75, resolutionScale: 0.5, temporal: true }, null))
            .toEqual({ stepScale: 0.75, resolutionScale: 0.5, temporal: true });
    });

    it('raises the clouds\' march to the shader\'s limits, at full resolution with no reconstruction', () => {
        expect(cloudQuality(clouds, MAX_NODE_QUALITY)).toEqual({ steps: 192, lightSteps: 12, resolutionScale: 1, temporalUpscale: false });
    });

    it('only raises: a node above the override keeps its own, and nothing passes the shader\'s limit', () => {
        expect(cloudQuality({ ...clouds, steps: 160 }, { cloudSteps: 96 }).steps).toBe(160);
        expect(cloudQuality(clouds, { cloudSteps: 1000, cloudLightSteps: 99 })).toMatchObject({ steps: 192, lightSteps: 12 });
        expect(godRaySamples(100, MAX_NODE_QUALITY)).toBe(128);
        expect(godRaySamples(100, { godRaySamples: 32 })).toBe(100);
    });

    it('marches fluids in finer steps, at full resolution, without history', () => {
        expect(fluidQuality({ stepScale: 0.75, resolutionScale: 0.5, temporal: true }, MAX_NODE_QUALITY))
            .toEqual({ stepScale: 0.375, resolutionScale: 1, temporal: false });
    });

    it('leaves the scene\'s nodes as they were', () => {
        const node = { ...clouds };
        cloudQuality(node, MAX_NODE_QUALITY);
        expect(node).toEqual(clouds);
    });
});
