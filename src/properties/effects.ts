// The sound's, the particle system's, the force field's and the cloth's declared properties (see declare.ts).

import { CollisionMask, ColorAlpha, SliceName, SurfaceName, Vec3 } from '../core/scripting/fieldTypes';
import { Choice, Integer } from '../core/properties/types';
import { MIN_SOUND_AREA_SIZE, RANDOM_SLICE, SoundNode } from '../core/scene/nodes/soundNode';
import { FootstepsNode } from '../core/scene/nodes/footstepsNode';
import { MusicNode } from '../core/scene/nodes/musicNode';
import { RhythmNode, type RhythmWindowsMs } from '../core/scene/nodes/rhythmNode';
import { Sound } from '../audio/sound';
import { DialogueNode } from '../core/scene/nodes/dialogueNode';
import { ParticleSystemNode } from '../core/scene/nodes/particleSystemNode';
import { ForceFieldNode } from '../core/scene/nodes/forceFieldNode';
import { ClothNode, type ClothOptions } from '../core/scene/nodes/clothNode';
import { MIN_REVERB_ZONE_SIZE, REVERB_ZONE_PRESETS, ReverbZoneNode } from '../core/scene/nodes/reverbZoneNode';
import { REVERB_PRESETS } from '../audio/reverbPresets';
import { assetIdAccess, declareProperties, nodeIdAccess, type PropertyDeclaration } from './declare';

// Documented in Audio › Sound nodes, whose rows are these fields' tooltips. The Falloff card shows its section.
declareProperties(SoundNode, 'Sound', [
    { title: '', props: [
        { key: 'mode', type: Choice(['spatial', 'ambient'], ['Spatial', 'Ambient']), divider: true },
        { key: 'volume', type: Number, min: 0, max: 1, step: 0.01, display: 'db', divider: true },
        { key: 'loopMode', label: 'Loop', type: Choice(['inherit', 'on', 'off'], ['Sample', 'On', 'Off']), divider: true },
        // Which of the sample's slices it plays (SoundSlice): one `slice` field, '' the whole sample, '*' a random one.
        { key: 'sliceMode', label: 'Plays', type: Choice(['whole', 'one', 'random'], ['Whole sound', 'One slice', 'Random slice']),
          when: n => n.slices.length > 0 || n.slice !== '', divider: true,
          get: n => (n.slice === '' ? 'whole' : n.slice === RANDOM_SLICE ? 'random' : 'one'),
          set: (n, v) => { n.slice = v === 'whole' ? '' : v === 'random' ? RANDOM_SLICE : (n.slices.includes(n.slice) ? n.slice : n.slices[0] ?? ''); } },
        { key: 'slice', label: 'Slice', type: SliceName, when: n => n.slice !== '' && n.slice !== RANDOM_SLICE, divider: true },
        { key: 'playOnStart', label: 'Play on start', type: Boolean },
    ] },
    { title: 'Falloff', when: n => n.mode === 'spatial', props: [
        { key: 'distanceModel', label: 'Distance model', type: Choice(['inverse', 'linear', 'exponential'], ['Inverse', 'Linear', 'Exponential']), divider: true },
        { key: 'refDistance', label: 'Reference', type: Number, min: 0.01, step: 0.1, divider: true },
        { key: 'maxDistance', label: 'Max', type: Number, min: 0.02, step: 1, divider: true },
        { key: 'rolloffFactor', label: 'Rolloff', type: Number, min: 0, max: 10, step: 0.1 },
    ] },
    // The Area card: where an ambient sound is heard (ambient only; a spatial one has Falloff instead).
    { title: 'Area', when: n => n.mode === 'ambient', props: [
        { key: 'wholeScene', label: 'Whole scene', type: Boolean, divider: true },
        { key: 'areaSize', label: 'Size', type: Vec3, min: MIN_SOUND_AREA_SIZE, step: 0.5, when: n => !n.wholeScene, divider: true },
        { key: 'areaBlendDistance', label: 'Blend distance', type: Number, min: 0, step: 0.1, when: n => !n.wholeScene },
    ] },
    // The Overlap card: how this emitter's plays share time (its own card, like Falloff).
    { title: 'Overlap', props: [
        { key: 'voices', type: Integer, min: 1, max: 32, step: 1, divider: true },
        { key: 'whenFull', label: 'When full', when: n => n.voices > 1, divider: true,
          type: Choice(['oldest', 'quietest', 'farthest', 'skip'], ['Steal oldest', 'Steal quietest', 'Steal farthest', 'Skip new']) },
        { key: 'voicesStayPut', label: 'Stay put', type: Boolean, when: n => n.voices > 1 && n.mode === 'spatial', divider: true },
        { key: 'pitchVariation', label: 'Pitch ±', type: Number, min: 0, max: 12, step: 0.1, unit: 'st', divider: true },
        { key: 'volumeVariation', label: 'Volume ±', type: Number, min: 0, max: 1, step: 0.01, unit: '%', divider: true },
        { key: 'retrigger', label: 'Retrigger', type: Number, min: 0, max: 5, step: 0.005, unit: 's' },
    ] },
    // The Occlusion card: muffled through walls (spatial only, like Falloff).
    { title: 'Occlusion', when: n => n.mode === 'spatial', props: [
        { key: 'occlusion', type: Boolean, divider: true },
        { key: 'occlusionLayers', label: 'Blocked by', type: CollisionMask, when: n => n.occlusion, divider: true },
        { key: 'occludedCutoff', label: 'Muffled to', type: Number, min: 100, max: 20000, step: 10, scale: 'log', unit: 'hz', when: n => n.occlusion, divider: true },
        { key: 'occludedVolume', label: 'Quieter by', type: Number, min: -60, max: 0, step: 0.5, unit: 'db', when: n => n.occlusion },
    ] },
], { docs: 'studio/audio', section: 'sound-nodes' });

// Documented in Audio › Reverb zones. Picking a preset copies its params; moving a param makes the zone Custom.
declareProperties(ReverbZoneNode, 'Reverb Zone', [
    { title: '', props: [
        { key: 'enabled', type: Boolean, divider: true },
        { key: 'preset', label: 'Place', type: Choice([...REVERB_ZONE_PRESETS], [...REVERB_PRESETS.map(p => p.label), 'Custom']), divider: true },
        { key: 'decay', type: Number, min: 0.1, max: 12, step: 0.05, scale: 'log', unit: 's', divider: true },
        { key: 'preDelay', label: 'Pre-delay', type: Number, min: 0, max: 0.3, step: 0.001, unit: 's', divider: true },
        { key: 'damping', type: Number, min: 200, max: 20000, step: 10, scale: 'log', unit: 'hz', divider: true },
        { key: 'wet', label: 'Level', type: Number, min: -60, max: 6, step: 0.5, unit: 'db', divider: true },
        { key: 'snapshot', label: 'Snapshot', type: String, divider: true },
    ] },
    { title: 'Box', props: [
        { key: 'size', type: Vec3, min: MIN_REVERB_ZONE_SIZE, step: 0.5, divider: true },
        { key: 'blendDistance', label: 'Blend distance', type: Number, min: 0, step: 0.1, divider: true },
        { key: 'priority', type: Number, step: 1 },
    ] },
], { docs: 'studio/audio', section: 'reverb-zones' });

// Documented in Surfaces › Footsteps. The card draws the pace's level beside these rows.
declareProperties(FootstepsNode, 'Footsteps', [
    { title: '', props: [
        { key: 'enabled', type: Boolean, divider: true },
        { key: 'event', label: 'Marker', type: String, divider: true },
        { key: 'fallbackSurface', label: 'Fallback', type: SurfaceName, divider: true },
        { key: 'volume', type: Number, min: 0, max: 1, step: 0.01, display: 'db', divider: true },
        { key: 'quietVolume', label: 'At rest', type: Number, min: 0, max: 1, step: 0.01, unit: '%', divider: true },
        { key: 'fullSpeed', label: 'Full at', type: Number, min: 0.1, max: 15, step: 0.1, divider: true },
        { key: 'rayLength', label: 'Reach', type: Number, min: 0.05, max: 5, step: 0.05 },
    ] },
], { docs: 'studio/surfaces', section: 'footsteps-node' });

// Documented in Music › The Music node. The card's slot picks the song; these are how this node plays it.
declareProperties(MusicNode, 'Music', [
    { title: '', props: [
        { key: 'playOnStart', label: 'Play on start', type: Boolean, divider: true },
        { key: 'volume', type: Number, min: 0, max: 1, step: 0.01, display: 'db', divider: true },
        { key: 'intensity', type: Number, min: 0, max: 1, step: 0.01, unit: '%', divider: true },
        { key: 'pausesWithGame', label: 'Pauses with game', type: Boolean, divider: true },
        { key: 'channel', type: String },
    ] },
], { docs: 'studio/music', section: 'the-music-node' });

// Documented in Rhythm › The Rhythm node. The card picks the chart and each lane's action; these are how it judges.
// The windows are milliseconds (the docs rows say so): the property units have none finer than seconds.
const rhythmWindow = (key: keyof RhythmWindowsMs, label: string, divider = true): PropertyDeclaration<RhythmNode> => ({
    key: `windows.${key}`, label, type: Number, min: key === 'holdRelease' ? 0 : 1, max: key === 'holdRelease' ? 2000 : 500,
    step: 1, divider,
    get: n => n.windows[key], set: (n, v) => { n.windows = { [key]: Number(v) }; },
});
declareProperties(RhythmNode, 'Rhythm', [
    { title: '', props: [
        { key: 'musicNodeId', label: 'Music', type: MusicNode, divider: true, ...nodeIdAccess<RhythmNode>('musicNodeId') },
        { key: 'lookahead', type: Number, min: 0.25, max: 30, step: 0.25, unit: 's', divider: true },
        { key: 'channel', type: String },
    ] },
    { title: 'Timing', props: [
        rhythmWindow('perfect', 'Perfect'), rhythmWindow('great', 'Great'), rhythmWindow('good', 'Good'),
        rhythmWindow('bad', 'Bad'), rhythmWindow('holdRelease', 'Hold release', false),
    ] },
    { title: 'Assist', props: [
        { key: 'assistTick', label: 'Tick on notes', type: Boolean, divider: true },
        { key: 'assistSound', label: 'Sound', type: Sound, divider: true, when: n => n.assistTick, ...assetIdAccess<RhythmNode>('sound', 'assistSound') },
        { key: 'assistVolume', label: 'Volume', type: Number, min: 0, max: 1, step: 0.01, display: 'db', when: n => n.assistTick },
    ] },
], { docs: 'studio/rhythm', section: 'the-rhythm-node' });

// Documented in Dialogue and captions › The Dialogue node. The card's slot picks the dialogue.
declareProperties(DialogueNode, 'Dialogue', [
    { title: '', props: [
        { key: 'playOnStart', label: 'Play on start', type: Boolean, divider: true },
        { key: 'spatial', type: Boolean, divider: true },
        { key: 'captions', type: Boolean, divider: true },
        { key: 'volume', type: Number, min: 0, max: 1, step: 0.01, display: 'db', divider: true },
        { key: 'channel', type: String },
    ] },
], { docs: 'studio/dialogue', section: 'the-dialogue-node' });

// Documented with the particle editor ("In a scene"), next to the asset this node plays.
declareProperties(ParticleSystemNode, 'Particle System', [
    { title: '', props: [
        { key: 'playOnStart', label: 'Play on start', type: Boolean, divider: true },
        { key: 'simulationSpeed', label: 'Simulation speed', type: Number, min: 0, max: 3, step: 0.05, divider: true },
        { key: 'spawnRateScale', label: 'Spawn rate', type: Number, min: 0, max: 4, step: 0.05, divider: true },
        { key: 'cullingMode', label: 'Off screen', type: Choice(['auto', 'pause', 'simulate'], ['Auto', 'Pause', 'Keep simulating']), divider: true },
        { key: 'lodEnabled', label: 'Distance LOD', type: Boolean, divider: true },
        { key: 'exposureWeight', label: 'Exposure weight', type: Number, min: 0, max: 1, step: 0.05, divider: true },
        { key: 'fogGlow', label: 'Fog Glow (lm)', type: Number, min: 0, step: 50 },
        // After the card's Follow Light rows.
        { key: 'tint', type: ColorAlpha },
    ] },
], { docs: 'studio/particles', section: 'in-a-scene' });

const shaped = (n: ForceFieldNode) => n.shape !== 'global';
// Moving the air, a drag field's strength is the share of the wind it blocks: 0 to 1.
const blocksWind = (n: ForceFieldNode) => n.affectsWind && n.kind === 'drag';

declareProperties(ForceFieldNode, 'Force Field', [
    { title: '', props: [
        { key: 'enabled', type: Boolean, divider: true },
        { key: 'affectsWind', label: 'Affects wind', type: Boolean, divider: true },
        { key: 'kind', label: 'Force', type: Choice(['directional', 'radial', 'vortex', 'turbulence', 'drag'], ['Wind', 'Radial', 'Vortex', 'Turbulence', 'Drag']), divider: true },
        { key: 'strength', type: Number, step: 0.5, divider: true, when: n => !blocksWind(n) },
        { key: 'strength.share', label: 'Strength', type: Number, min: 0, max: 1, step: 0.01, divider: true, when: blocksWind,
          get: n => Math.min(1, Math.max(0, n.strength)), set: (n, v) => { n.strength = Number(v); } },
        { key: 'frequency', type: Number, min: 0.001, step: 0.05, divider: true, when: n => n.kind === 'turbulence' },
        { key: 'shape', type: Choice(['global', 'sphere', 'box'], ['Global', 'Sphere', 'Box']), divider: true },
        { key: 'radius', type: Number, min: 0.01, step: 0.25, divider: true, when: n => n.shape === 'sphere' },
        { key: 'extents', label: 'Half extents', type: Vec3, min: 0, step: 0.1, divider: true, when: n => n.shape === 'box' },
        { key: 'falloff', type: Number, min: 0, max: 1, step: 0.01, when: shaped },
    ] },
]);

/** A cloth option: the cloth is set through setOptions, which rebuilds what the change needs. */
const option = <K extends keyof ClothOptions>(key: K, decl: Omit<PropertyDeclaration<ClothNode>, 'key' | 'get' | 'set'>): PropertyDeclaration<ClothNode> => ({
    key: `options.${String(key)}`, ...decl,
    get: n => n.options[key],
    set: (n, v) => n.setOptions({ [key]: v } as ClothOptions),
});

declareProperties(ClothNode, 'Cloth', [
    { title: '', props: [
        option('enabled', { type: Boolean, divider: true }),
        option('width', { type: Number, min: 0.05, step: 0.05, divider: true }),
        option('height', { type: Number, min: 0.05, step: 0.05, divider: true }),
        option('columns', { type: Integer, min: 2, max: 64, step: 1, divider: true }),
        option('rows', { type: Integer, min: 2, max: 64, step: 1, divider: true }),
        option('pinEdge', { label: 'Held Edge', type: Choice(['top', 'left', 'none'], ['Top', 'Left', 'None']), divider: true }),
        option('bone', { label: 'Ride On', type: Choice(['', 'chest', 'spine', 'neck', 'hips'], ['This node', 'Chest', 'Spine', 'Neck', 'Hips']), divider: true }),
        option('stiffness', { type: Number, min: 0, max: 1, step: 0.01, divider: true }),
        option('bend', { type: Number, min: 0, max: 1, step: 0.01, divider: true }),
        option('damping', { type: Number, min: 0, max: 1, step: 0.01, divider: true }),
        option('mass', { type: Number, min: 0.01, step: 0.1, divider: true }),
        option('thickness', { type: Number, min: 0, step: 0.01, divider: true }),
        option('windResponse', { label: 'Wind Response', type: Number, min: 0, max: 3, step: 0.05, divider: true }),
        option('collideWithOwner', { label: 'Collide With Character', type: Boolean }),
    ] },
]);
