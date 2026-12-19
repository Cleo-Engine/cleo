// The Video and UI Video nodes' declared properties (see declare.ts): the Video card is documented on the video page
// (docs/studio/video.md), the UI Video's Element card with the other UI elements (docs/studio/ui.md#video). Studio
// draws the video asset picker and the Preview in a card of its own (features/video/); these are the rows.

import { BusName } from '../core/scripting/fieldTypes';
import { Choice } from '../core/properties/types';
import { VideoNode, MIN_VIDEO_RATE, MAX_VIDEO_RATE } from '../core/scene/nodes/videoNode';
import { UIVideoNode } from '../core/scene/nodes/ui/uiVideo';
import { declareProperties } from './declare';

declareProperties(VideoNode, 'Video', [
    { title: '', props: [
        { key: 'showIn', label: 'Shows in', type: Choice(['none', 'emission', 'baseColor'], ['Nothing (a texture only)', "Parent's emission", "Parent's base colour"]), divider: true },
        { key: 'playOnStart', label: 'Play on start', type: Boolean },
        { key: 'loop', type: Boolean },
        { key: 'playbackRate', label: 'Speed', type: Number, min: MIN_VIDEO_RATE, max: MAX_VIDEO_RATE, step: 0.05, divider: true },
        { key: 'pauseWhenUnseen', label: 'Pause when unseen', type: Boolean },
        { key: 'captions', type: Boolean },
    ] },
    { title: 'Sound', props: [
        { key: 'muted', type: Boolean, divider: true },
        { key: 'volume', type: Number, min: 0, max: 1, step: 0.01, display: 'db', when: n => !n.muted, divider: true },
        { key: 'bus', type: BusName, when: n => !n.muted, divider: true },
        { key: 'spatial', type: Boolean, when: n => !n.muted },
    ] },
    { title: 'Falloff', when: n => n.spatial && !n.muted, props: [
        { key: 'distanceModel', label: 'Distance model', type: Choice(['inverse', 'linear', 'exponential'], ['Inverse', 'Linear', 'Exponential']), divider: true },
        { key: 'refDistance', label: 'Reference', type: Number, min: 0.01, step: 0.1, divider: true },
        { key: 'maxDistance', label: 'Max', type: Number, min: 0.02, step: 1, divider: true },
        { key: 'rolloffFactor', label: 'Rolloff', type: Number, min: 0, max: 10, step: 0.1 },
    ] },
], { kind: 'component', docs: 'studio/video', section: 'the-video-card' });

declareProperties(UIVideoNode, 'Element', [
    { title: '', props: [
        { key: 'fit', type: Choice(['contain', 'cover', 'fill'], ['Contain', 'Cover', 'Fill']), divider: true },
        { key: 'playOnStart', label: 'Play on start', type: Boolean },
        { key: 'loop', type: Boolean },
        { key: 'playbackRate', label: 'Speed', type: Number, min: MIN_VIDEO_RATE, max: MAX_VIDEO_RATE, step: 0.05, divider: true },
        { key: 'captions', type: Boolean },
    ] },
    { title: 'Sound', props: [
        { key: 'muted', type: Boolean, divider: true },
        { key: 'volume', type: Number, min: 0, max: 1, step: 0.01, display: 'db', when: n => !n.muted, divider: true },
        { key: 'bus', type: BusName, when: n => !n.muted },
    ] },
], { docs: 'studio/ui', section: 'video' });
