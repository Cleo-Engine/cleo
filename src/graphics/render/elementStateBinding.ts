// The element state buffer (graphics/elementStates.ts) bound for an element program's draw: at the slot the
// pipeline laid it out in (PipelineCache.vertexLayoutsFor), the batch's own, or zeros for a model that has none.
// Called by every pass that draws an Element Model batch: the G-buffer and forward draws (ModelDraw), the shadow
// casters, and the edge pass.

import type { Mesh } from '../mesh';
import type { ElementDraw } from '../elementStates';
import type { RenderPassEncoder } from '../rhi/device';
import type { RenderPipeline } from '../rhi/resources';
import { ELEMENT_STATE_ATTRIBUTE, ELEMENT_STATE_STRIDE } from '../elementStates';
import { zeroVertexBuffer } from './zeroVertexBuffer';

/** Bind `model`'s element states where `pipeline` reads them; nothing for a pipeline that does not. */
export function bindElementStates(pass: RenderPassEncoder, pipeline: RenderPipeline,
                                  model: { readonly elementDraw: ElementDraw | null; readonly mesh: Mesh }): void {
    const layouts = pipeline.vertexLayouts;
    if (!layouts) return;
    for (let slot = 1; slot < layouts.length; slot++) {
        if (layouts[slot].attributes[0]?.name !== ELEMENT_STATE_ATTRIBUTE) continue;
        const states = model.elementDraw?.states;
        pass.setVertexBuffer(slot, states ? states.buffer() : zeroVertexBuffer(model.mesh.vertexCount * ELEMENT_STATE_STRIDE));
        return;
    }
}
