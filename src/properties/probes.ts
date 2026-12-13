// The light probe's and the GI volume's declared properties (see declare.ts).

import { Vec3 } from '../core/scripting/fieldTypes';
import { Choice } from '../core/properties/types';
import { LightProbeNode } from '../core/scene/nodes/lightProbeNode';
import { GIVolumeNode, MAX_GI_PROBES_PER_AXIS, MIN_GI_PROBES_PER_AXIS } from '../core/scene/nodes/giVolumeNode';
import { declareProperties, numberChoiceAccess } from './declare';

declareProperties(LightProbeNode, 'Light Probe', [
    { title: '', props: [
        { key: 'resolution', type: Choice(['64', '128', '256', '512']), ...numberChoiceAccess<LightProbeNode>('resolution') },
        { key: 'mode', type: Choice(['baked', 'realtime'], ['Baked', 'Real-time']) },
        { key: 'updateFrequency', label: 'Update every (s)', type: Number, min: 0, step: 0.1, when: n => n.mode === 'realtime' },
        { key: 'intensity', type: Number, min: 0, max: 3, step: 0.05 },
        { key: 'relightDegrees', label: 'Follow the sun (°)', type: Number, min: 0, max: 90, step: 0.5 },
        { key: 'affectsLighting', label: 'Affects Lighting', type: Boolean },
        { key: 'affectsReflections', label: 'Affects Reflections', type: Boolean },
        { key: 'boxProjection', label: 'Box Projection', type: Boolean },
        { key: 'captureShadows', label: 'Capture Shadows', type: Boolean },
        { key: 'captureOcclusion', label: 'Capture Occlusion', type: Boolean },
        { key: 'captureIndirect', label: 'Capture Indirect Light', type: Boolean },
        { key: 'size', type: Vec3, min: 0, step: 0.5 },
        { key: 'blendDistance', type: Number, min: 0, step: 0.1 },
    ] },
], 'environment');

declareProperties(GIVolumeNode, 'GI Volume', [
    { title: '', props: [
        { key: 'enabled', type: Boolean, divider: true },
        { key: 'size', type: Vec3, min: 0.01, step: 0.5, divider: true },
        { key: 'probeCounts', label: 'Probes', type: Vec3, min: MIN_GI_PROBES_PER_AXIS, max: MAX_GI_PROBES_PER_AXIS, step: 1, divider: true },
        { key: 'probeInset', label: 'Probe inset', type: Number, min: 0, max: 0.5, step: 0.05, divider: true },
        { key: 'rays', type: Choice(['64', '256'], ['64 (8 x 8)', '256 (16 x 16)']), divider: true, ...numberChoiceAccess<GIVolumeNode>('rays') },
        { key: 'maxRayDistance', label: 'Ray reach', type: Number, min: 1, max: 2000, step: 1, divider: true },
        { key: 'captureResolution', label: 'Capture resolution', type: Choice(['16', '32'], ['16 px', '32 px']), divider: true,
          ...numberChoiceAccess<GIVolumeNode>('captureResolution') },
        { key: 'blendDistance', label: 'Blend distance', type: Number, min: 0, step: 0.1, divider: true },
        { key: 'intensity', type: Number, min: 0, step: 0.05, divider: true },
        { key: 'normalBias', label: 'Normal bias', type: Number, min: 0, max: 2, step: 0.05, divider: true },
        { key: 'viewBias', label: 'View bias', type: Number, min: 0, max: 2, step: 0.05, divider: true },
        { key: 'multiBounce', label: 'Multi-bounce', type: Boolean, divider: true },
        { key: 'additive', type: Boolean, divider: true },
        { key: 'includeGrass', label: 'Include grass', type: Boolean },
    ] },
    // The baked maps of the static models in the box (graphics/bake/; the bake itself is Studio's): occlusion, and
    // the opt-in indirect light.
    { title: 'Baked maps', props: [
        { key: 'occlusionEnabled', label: 'Apply occlusion', type: Boolean, divider: true,
          get: (n: GIVolumeNode) => n.occlusion.enabled, set: (n: GIVolumeNode, v: unknown) => { n.occlusion.enabled = !!v; } },
        { key: 'occlusionDensity', label: 'Texel density', type: Number, min: 1, max: 64, step: 1, divider: true,
          get: (n: GIVolumeNode) => n.occlusion.density, set: (n: GIVolumeNode, v: unknown) => { n.occlusion.density = Math.min(64, Math.max(1, Number(v) || 10)); } },
        { key: 'occlusionDistance', label: 'Occlusion distance', type: Number, min: 0.05, max: 20, step: 0.05, divider: true,
          get: (n: GIVolumeNode) => n.occlusion.distance, set: (n: GIVolumeNode, v: unknown) => { n.occlusion.distance = Math.min(20, Math.max(0.05, Number(v) || 1.5)); } },
        { key: 'occlusionSamples', label: 'Rays per texel', type: Choice(['64', '128', '256']),
          get: (n: GIVolumeNode) => String(n.occlusion.samples), set: (n: GIVolumeNode, v: unknown) => { n.occlusion.samples = [64, 128, 256].includes(Number(v)) ? Number(v) : 128; } },
        { key: 'indirectBake', label: 'Bake indirect lighting', type: Boolean, divider: true,
          get: (n: GIVolumeNode) => n.occlusion.indirect, set: (n: GIVolumeNode, v: unknown) => { n.occlusion.indirect = !!v; } },
        { key: 'indirectEnabled', label: 'Apply indirect lighting', type: Boolean, divider: true,
          get: (n: GIVolumeNode) => n.occlusion.indirectEnabled, set: (n: GIVolumeNode, v: unknown) => { n.occlusion.indirectEnabled = !!v; } },
        { key: 'indirectRays', label: 'Indirect rays per texel', type: Choice(['64', '144', '256']),
          get: (n: GIVolumeNode) => String(n.occlusion.indirectRays),
          set: (n: GIVolumeNode, v: unknown) => { n.occlusion.indirectRays = [64, 144, 256].includes(Number(v)) ? Number(v) : 64; } },
        { key: 'indirectEmissive', label: 'Glowing surfaces light', type: Boolean, divider: true,
          get: (n: GIVolumeNode) => n.occlusion.indirectEmissive, set: (n: GIVolumeNode, v: unknown) => { n.occlusion.indirectEmissive = !!v; } },
    ] },
], 'environment');
