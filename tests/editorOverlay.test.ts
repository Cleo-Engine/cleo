import { describe, expect, it } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';
import { Node } from '../src/core/scene/nodes/node';
import { isEditorOnlyNode, markEditorOnly } from '../src/core/scene/editorNodes';
import { DEFAULT_BLEND, OVERLAY_BLEND, OVERLAY_COMPOSITE_BLEND } from '../src/graphics/rhi/types';
import { rendererSource } from './helpers/rendererSource';

/**
 * The Studio overlay layer: grid, gizmos, helper wireframes and helper icons are drawn into a buffer
 * of their own and composited AFTER the post chain, so none of them can bloom, throw a lens-flare
 * ghost, blur into depth of field or move the auto-exposure meter.
 *
 * Two halves are worth pinning, because both failed silently when they were wrong:
 *   * WHICH nodes are chrome. The obvious test — an `__editor__` name — is the wrong one.
 *   * WHERE those draws land. A pass retargeted back at `_targets.scene` puts the chrome straight back
 *     into the post chain, and looks completely normal until someone turns bloom up.
 */

const RENDERER = rendererSource();

describe('the chrome predicate', () => {
    it('is opt-in, not derived from the name', () => {
        // The regression this exists for. `__editor__` means "hidden from the tree and from
        // serialization", which also covers the animation editor's lit ground plane and the preview
        // skybox — real geometry that must stay in the image the post chain grades. A name test would
        // strip both from the G-buffer and punch a hole in every asset thumbnail.
        expect(isEditorOnlyNode(new Node('__editor__ground'))).toBe(false);
        expect(isEditorOnlyNode(new Node('__debug__body_7'))).toBe(false);
    });

    it('accepts the flag and the legacy gizmo duck-type', () => {
        const marked = new Node('collider');
        markEditorOnly(marked);
        expect(isEditorOnlyNode(marked)).toBe(true);

        const gizmo = new Node('__editor__gizmo__x_axis');
        (gizmo as any).isGizmo = true;
        expect(isEditorOnlyNode(gizmo)).toBe(true);
    });

    it('marks a whole subtree, because helpers are groups of wireframes', () => {
        const group = new Node('__debug__body_1');
        const shape = new Node('__debug__shape_0');
        const nested = new Node('__debug__shape_0_child');
        shape.addChild(nested);
        group.addChild(shape);
        markEditorOnly(group);
        for (const node of [group, shape, nested]) expect(isEditorOnlyNode(node)).toBe(true);

        markEditorOnly(group, false);
        for (const node of [group, shape, nested]) expect(isEditorOnlyNode(node)).toBe(false);
    });
});

describe('the overlay blend presets', () => {
    // The overlay buffer is NOT the scene buffer, so the bloom-mask contract does not apply to it:
    // its alpha is coverage and every draw has to accumulate some. `DEFAULT_BLEND` here would leave
    // alpha at the cleared zero and the whole layer would composite invisibly — which is exactly the
    // failure mode, and it looks like "the grid disappeared" rather than like a blend bug.
    it('accumulates coverage alpha, unlike the scene default', () => {
        expect(OVERLAY_BLEND.alpha).toEqual(
            { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' });
        expect(OVERLAY_BLEND.alpha).not.toEqual(DEFAULT_BLEND.alpha);
        expect(OVERLAY_BLEND.color).toEqual(DEFAULT_BLEND.color);
    });

    it('composites premultiplied, matching what the shader emits', () => {
        // overlayComposite.wgsl returns `toSrgb(rgb / a) * a`, so the source factor is `one`.
        expect(OVERLAY_COMPOSITE_BLEND.color.srcFactor).toBe('one');
        expect(OVERLAY_COMPOSITE_BLEND.color.dstFactor).toBe('one-minus-src-alpha');
    });
});

describe('where the chrome passes draw', () => {
    /** The body of a renderer method, up to the next top-level `private`/`public` member. */
    const bodyOf = (name: string): string => {
        const at = RENDERER.search(new RegExp(`(?:private|public) ${name}\\(`));
        expect(at, `${name} not found`).toBeGreaterThan(-1);
        const rest = RENDERER.slice(at);
        const end = rest.search(/\n    (?:private|public) /);
        return end === -1 ? rest : rest.slice(0, end);
    };

    it('opens every chrome pass on the overlay target, never the scene buffer', () => {
        for (const name of ['_renderGrid', '_renderGizmos']) {
            const body = bodyOf(name);
            expect(body, `${name} must use _beginOverlayPass`).toContain('_beginOverlayPass(');
            // The leak this whole feature closes: `compose` copies `_targets.scene` into the post chain.
            expect(body, `${name} must not target the scene buffer`).not.toContain('_targets.scene.renderTarget');
        }
        expect(bodyOf('renderEditorOverlay')).toContain("_beginOverlayPass('overlay.helpers')");
    });

    it('draws the reference picture first in the overlay layer, behind the scene, never in a pane', () => {
        const body = bodyOf('_renderReferenceBackdrop');
        expect(body).toContain("_beginOverlayPass('overlay.reference')");
        // At the far plane under LEQUAL against the scene's depth, which it never writes.
        expect(body).toMatch(/depthWriteEnabled: false, depthCompare: 'less-equal'/);
        // Only in the split viewport's main pane (FrameView.mainPane), never in another pane.
        expect(body).toContain('this._view.mainPane');
        expect(body).not.toContain('_targets.scene.renderTarget');
        // Before the grid, so the grid and every helper and gizmo draw over it.
        const overlay = bodyOf('renderEditorOverlay');
        expect(overlay.indexOf('_renderReferenceBackdrop()')).toBeGreaterThan(-1);
        expect(overlay.indexOf('_renderReferenceBackdrop()')).toBeLessThan(overlay.indexOf('this._renderGrid()'));
    });

    it('keeps the composite past the display resolve', () => {
        // `present` is the last chain node; the overlay node is added after it, and passes keep the
        // order they were added in. Reordering these two would tonemap and grade the chrome.
        const graph = RENDERER.indexOf("id: 'present'");
        const overlay = RENDERER.indexOf("id: 'overlay'");
        expect(graph).toBeGreaterThan(-1);
        expect(overlay).toBeGreaterThan(graph);
        // It resolves to the screen with clear=false: a second pass over what `present` just wrote.
        expect(bodyOf('overlayCompositePass')).toContain("this._passes.screenTarget(), 'overlay.composite', false");
    });

    it('leaves the chrome out of the G-buffer and the depth snapshot', () => {
        expect(bodyOf('inGBuffer')).toContain('isEditorOnlyNode(node)');
    });

    it('writes the depth it borrows from the scene only for solid helpers', () => {
        // Gizmos draw over everything, so a depth write there has nothing to do but get in the way.
        const gizmos = bodyOf('_renderGizmos');
        expect(gizmos).toContain('DEPTH_ALWAYS');
        expect(gizmos).not.toContain('DEPTH_WRITE');
        expect(gizmos).not.toContain('depthWriteEnabled: true');
        // A helper writes it when its material asks: the camera gizmo, whose lens otherwise showed through
        // its body from behind (the parts drew in index order, tested only against the scene). Those draw
        // first, so the wireframes behind them are hidden too; everything else only tests.
        const overlay = bodyOf('renderEditorOverlay');
        const solid = overlay.indexOf('if (node.model.material.config.overlayDepthWrite) this._drawOverlayNode(pass, node, depthWritten)');
        const rest = overlay.indexOf('if (!node.model.material.config.overlayDepthWrite) this._drawOverlayNode(pass, node, depthTested)');
        expect(solid).toBeGreaterThan(-1);
        expect(rest).toBeGreaterThan(solid);
        expect(overlay).toContain('depthWritten = DEPTH_WRITE');
        expect(overlay).not.toContain('depthWriteEnabled: true');
    });

    it('is the last thing drawn with the scene depth, so a solid helper cannot occlude scene content', () => {
        // `_overlayTarget` attaches `_targets.scene.depth`. Scene sprites, particles and transparents are tested
        // against it, so they must all have drawn by the time the overlay writes it. A gizmo that wrote depth
        // before them used to occlude them.
        const frame2d = readFileSync(join(__dirname, '..', 'src', 'graphics', 'render', 'frame2d.ts'), 'utf-8')
            .replace(/\r\n/g, '\n');
        const render2d = frame2d.slice(frame2d.indexOf('    public render('));
        const bodies: [string, string][] = [
            ['renderForwardOverlay', bodyOf('renderForwardOverlay')],
            ['renderScene', bodyOf('renderScene')],
            ['Frame2D.render', render2d.slice(0, render2d.indexOf('\n    }'))],
        ];
        for (const [name, body] of bodies) {
            const overlay = body.indexOf('renderEditorOverlay(');
            expect(overlay, `${name} draws the overlay`).toBeGreaterThan(-1);
            expect(body, `${name} draws its sprites`).toContain('render2DPass(');
            for (const scene of ['render2DPass(', 'renderParticles(', "_runForwardQueue('transparent'"]) {
                const at = body.lastIndexOf(scene);
                if (at !== -1) expect(at, `${name}: ${scene} after the overlay`).toBeLessThan(overlay);
            }
        }
    });
});
