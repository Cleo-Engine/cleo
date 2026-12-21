// The Element Model node's declared properties (see declare.ts), documented on the elements page
// (docs/studio/elements.md). Studio draws its storeys, types, search and colouring in a card of its own
// (features/elements/); these are its look's rows. Each change redraws its batches at once, in Play or not.

import { Color } from '../core/scripting/fieldTypes';
import { Choice } from '../core/properties/types';
import { ElementModelNode, ELEMENT_SHADINGS } from '../core/scene/nodes/elementModelNode';
import { declareProperties, type PropertyDeclaration } from './declare';

/** Every change redraws the batches now: an edited scene runs no update to do it. */
function redrawing(decl: PropertyDeclaration<ElementModelNode>): PropertyDeclaration<ElementModelNode> {
    return {
        ...decl,
        set: (n, v) => { (n as any)[decl.key] = v; n.applyLooks(); },
    };
}

declareProperties(ElementModelNode, 'Element Model', [
    { title: 'Look', props: ([
        { key: 'shading', label: 'Shading', type: Choice([...ELEMENT_SHADINGS], ['Shaded', 'Flat with edges', 'Flat', 'X-ray']) },
        { key: 'edgeColor', label: 'Edge colour', type: Color, when: n => n.shading === 'edges' },
        { key: 'flatColor', label: 'Flat colour', type: Color, when: n => n.shading === 'flat' || n.shading === 'edges' },
        { key: 'ghostHidden', label: 'Ghost hidden elements', type: Boolean },
        { key: 'ghostColor', label: 'Ghost colour', type: Color },
        { key: 'ghostOpacity', label: 'Ghost opacity', type: Number, min: 0, max: 1, step: 0.01 },
    ] as PropertyDeclaration<ElementModelNode>[]).map(redrawing) },
], { kind: 'component', docs: 'studio/elements', section: 'look' });
