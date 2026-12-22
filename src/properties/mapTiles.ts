// The Map Tiles node's declared properties (see declare.ts), documented on the map page (docs/studio/map-tiles.md).
// Studio draws what the map is doing above them, in a card of its own (features/mapTiles/); these are the rows.

import { Choice } from '../core/properties/types';
import { MapImageryName, MapTerrainName } from '../core/scripting/fieldTypes';
import { MAP_COLOURS, MAX_MAP_RADIUS, MapTilesNode } from '../core/scene/nodes/mapTilesNode';
import { mapSource, mapSourceDated } from '../mapTiles/sources';
import { MAX_MAP_ZOOM } from '../mapTiles/geo';
import { declareProperties } from './declare';

const dated = (id: string) => { const s = mapSource(id); return !!s && mapSourceDated(s); };
const metres = (v: number) => (v >= 1000 ? `${Number((v / 1000).toFixed(1))} km` : `${Math.round(v)} m`);
const whole = (v: number) => v.toFixed(0);

declareProperties(MapTilesNode, 'Map Tiles', [
    { title: 'Place', props: [
        { key: 'latitude', type: Number, step: 0.001 },
        { key: 'longitude', type: Number, step: 0.001 },
        { key: 'onGround', label: 'Origin on the ground', type: Boolean },
        { key: 'height', label: 'Origin height (m)', type: Number, step: 1, when: n => !n.onGround },
        { key: 'radius', type: Number, min: 100, max: MAX_MAP_RADIUS, step: 100, scale: 'log', readout: metres },
    ] },
    { title: 'Pictures', props: [
        { key: 'imagery', type: MapImageryName },
        { key: 'overlay', type: MapImageryName },
        { key: 'overlayOpacity', label: 'Overlay opacity', type: Number, min: 0, max: 1, step: 0.01, when: n => !!n.overlay },
        { key: 'date', type: String, when: n => dated(n.imagery) || dated(n.overlay) },
        { key: 'colours', label: 'Colours', type: Choice([...MAP_COLOURS], ['Exact', 'In the scene\'s light']) },
        { key: 'brightness', type: Number, min: 0, max: 4, step: 0.05 },
        { key: 'relief', label: 'Relief shading', type: Number, min: 0, max: 1, step: 0.01, when: n => n.colours === 'exact' && !!n.imagery },
    ] },
    { title: 'Relief', props: [
        { key: 'terrain', label: 'Heights', type: MapTerrainName },
        { key: 'exaggeration', type: Number, min: 0, max: 5, step: 0.05, when: n => !!n.terrain },
    ] },
    { title: 'Detail', props: [
        { key: 'detail', type: Number, min: 0.25, max: 4, step: 0.05 },
        { key: 'maxZoom', label: 'Deepest zoom', type: Number, min: 0, max: MAX_MAP_ZOOM, step: 1, readout: whole },
        { key: 'memoryBudget', label: 'Memory (MB)', type: Number, min: 64, max: 1024, step: 16, readout: whole },
        { key: 'showCredits', label: 'Show credits', type: Boolean },
    ] },
], { kind: 'component', docs: 'studio/map-tiles', section: 'the-map-tiles-card' });
