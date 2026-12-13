import { describe, it, expect, beforeAll, afterEach } from 'vitest';
import './helpers/features';
import { mat4, vec3 } from 'gl-matrix';
import { Scene } from '../src/core/scene/scene';
import { UIRootNode } from '../src/core/scene/nodes/ui/uiRoot';
import { UICompositeSprite, liveCompositeCount } from '../src/core/scene/nodes/ui/uiComposite';
import { quadFromCornersInto, unprojectScreenInto } from '../src/core/math';
import { projectToScreen } from '../src/core/uiLayout';
import { TextureManager } from '../src/graphics/systems/textureManager';
import { setGLContext } from '../src/graphics/rhi/webgl2/glContext';
import { WebGL2Device } from '../src/graphics/rhi/webgl2/webgl2Device';
import { setDevice } from '../src/graphics/rhi/deviceHandle';
import { resetScriptModules } from '../src/core/scripting/scriptRuntime';
import { stepGameUI } from '../src/modules/gameUi/frame';
import '../src/cleo';

// Round 9: a world panel drawn into the frame, as a depth-tested quad laid over exactly where it shows.

beforeAll(() => {
    let n = 0;
    const gl = new Proxy({}, {
        get: (_t, key: string) => (key === 'createTexture' || key === 'createFramebuffer' ? () => ({ id: ++n })
            : key === 'getParameter' ? () => 4096 : key === 'getExtension' ? () => null : key === 'getError' ? () => 0
            : key === 'NO_ERROR' ? 0 : () => undefined),
    });
    setGLContext(gl as any);
    setDevice(new WebGL2Device(gl as unknown as WebGL2RenderingContext));
});

const scenes: Scene[] = [];
afterEach(() => { resetScriptModules(); for (const s of scenes.splice(0)) s.dispose(); });

const W = 1280, H = 720;
const picture = { width: 4, height: 2 } as unknown as TexImageSource;

function view(): mat4 {
    const proj = mat4.perspective(mat4.create(), Math.PI / 3, W / H, 0.1, 100);
    const look = mat4.lookAt(mat4.create(), [0, 1, 6], [0, 1, 0], [0, 1, 0]);
    return mat4.multiply(mat4.create(), proj, look);
}

function worldPanel(billboard: boolean) {
    const scene = new Scene();
    scenes.push(scene);
    const root = new UIRootNode('Nameplate', 'world');
    root.billboard = billboard;
    root.depthComposite = true;
    root.setPosition(vec3.fromValues(0.5, 1.5, 0));
    scene.addNode(root);
    return { scene, root };
}

const corner = (m: mat4, x: number, y: number) => vec3.transformMat4(vec3.create(), [x, y, 0], m);

describe('the quad math', () => {
    it('lays a unit quad over a rectangle\'s corners', () => {
        const m = quadFromCornersInto(mat4.create(), [0, 2, 0], [4, 2, 0], [0, 0, 0]);
        expect([...corner(m, -0.5, 0.5)]).toEqual([0, 2, 0]);
        expect([...corner(m, 0.5, 0.5)]).toEqual([4, 2, 0]);
        expect([...corner(m, -0.5, -0.5)]).toEqual([0, 0, 0]);
    });

    it('brings a screen point back to the world point it came from', () => {
        const vp = view();
        const p = vec3.fromValues(0.7, 1.3, -2);
        const s = projectToScreen(vp, p, W, H);
        const clip = vec3.transformMat4(vec3.create(), p, vp);
        const back = unprojectScreenInto(vec3.create(), mat4.invert(mat4.create(), vp), s.x, s.y, clip[2], W, H)!;
        for (let i = 0; i < 3; i++) expect(back[i]).toBeCloseTo(p[i], 4);
    });
});

describe('a world panel hidden by the world', () => {
    it('asks for it only in the world, and not clamped to the screen', () => {
        const { root } = worldPanel(true);
        expect(root.wantsComposite).toBe(true);
        root.clampToScreen = true;
        expect(root.wantsComposite).toBe(false);
        expect(new UIRootNode('HUD').wantsComposite).toBe(false);
    });

    it('takes the page\'s picture as a sprite under it, never saved, and lets it go', async () => {
        const { root, scene } = worldPanel(true);
        root._uploadComposite(picture, 4, 2);
        expect(root.composited).toBe(true);
        const sprite = root.children.find(c => c instanceof UICompositeSprite) as UICompositeSprite;
        expect(sprite).toBeDefined();
        expect(scene.sprites.has(sprite)).toBe(true);
        expect(TextureManager.Instance.getTexture(sprite.sprite.tileset!.textureId!)).toBeDefined();
        const json = await root.serialize();
        expect(json.ui.depthComposite).toBe(true);
        expect((json.children ?? []).length).toBe(0);
        root._endComposite();
        expect(root.composited).toBe(false);
        expect(root.children.length).toBe(0);
        expect(scene.sprites.has(sprite)).toBe(false);
    });

    it('lays a billboard\'s quad over its rectangle on the screen, at the depth of its point', () => {
        const { root } = worldPanel(true);
        root._uploadComposite(picture, 4, 2);
        const vp = view();
        root.solveRoot(W, H, 1, vp, false, 10);
        const sprite = root.children[0] as UICompositeSprite;
        expect(sprite.visible).toBe(true);
        const tl = projectToScreen(vp, corner(sprite.quad, -0.5, 0.5), W, H);
        const br = projectToScreen(vp, corner(sprite.quad, 0.5, -0.5), W, H);
        expect(tl.x).toBeCloseTo(root.origin.x, 2);
        expect(tl.y).toBeCloseTo(root.origin.y, 2);
        expect(br.x - tl.x).toBeCloseTo(root.rect.width * root.scaleFactor, 2);
        expect(br.y - tl.y).toBeCloseTo(root.rect.height * root.scaleFactor, 2);
        // At the depth of the point it labels.
        const centre = vec3.fromValues(sprite.quad[12], sprite.quad[13], sprite.quad[14]);
        expect(projectToScreen(vp, centre, W, H).distance).toBeCloseTo(projectToScreen(vp, vec3.fromValues(0.5, 1.5, 0), W, H).distance, 3);
    });

    it('lays a flat panel\'s quad on its own plane, over where the page draws it', () => {
        const { root } = worldPanel(false);
        root._uploadComposite(picture, 4, 2);
        const vp = view();
        root.solveRoot(W, H, 1, vp, false, 10);
        const sprite = root.children[0] as UICompositeSprite;
        const s = 1 / root.referenceDistance;
        const w = root.rect.width, h = root.rect.height;
        // The corner the page's homography puts the panel's top-left at: on the node's own plane.
        const expected = vec3.transformMat4(vec3.create(), [-root.pivot[0] * w * s, root.pivot[1] * h * s, 0], root.worldTransform);
        const tl = corner(sprite.quad, -0.5, 0.5);
        for (let i = 0; i < 3; i++) expect(tl[i]).toBeCloseTo(expected[i], 5);
        const br = corner(sprite.quad, 0.5, -0.5);
        expect(br[0] - tl[0]).toBeCloseTo(w * s, 5);
        expect(tl[1] - br[1]).toBeCloseTo(h * s, 5);
    });

    it('hides its quad while the panel is hidden or off the screen', () => {
        const { root } = worldPanel(true);
        root._uploadComposite(picture, 4, 2);
        root.visible = false;
        root.solveRoot(W, H, 1, view(), false, 10);
        expect((root.children[0] as UICompositeSprite).visible).toBe(false);
    });

    it('lets its picture go when its root leaves the scene, and when a play session ends', () => {
        const a = worldPanel(true);
        a.root._uploadComposite(picture, 4, 2);
        const b = worldPanel(true);
        b.root._uploadComposite(picture, 4, 2);
        const before = liveCompositeCount();
        a.scene.root.removeChild(a.root);
        stepGameUI(b.scene, 1 / 60);
        expect(a.root.composited).toBe(false);
        expect(liveCompositeCount()).toBe(before - 1);
        resetScriptModules();
        expect(b.root.composited).toBe(false);
    });
});
