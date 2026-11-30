import { describe, it, expect, vi, beforeAll } from 'vitest';
import { Scene, Camera, CameraNode, setGLContext, setDevice, WebGL2Device } from 'cleo';
import { ensureEditorCamera, editorViewCamera } from '../src/features/demoScene/createEmptyScene';
import { createAnimationEditorScene } from '../src/features/demoScene/createAnimationEditorScene';
import { useClipEditor } from '../src/features/hooks/useClipEditor';

// The real environment loads six cubemap images, which a node test cannot decode.
vi.mock('../src/features/demoScene/previewEnvironment', () => ({ applyPreviewEnvironment: async () => {} }));

// The preview's ground is a real mesh: a stand-in context that hands out buffers (as previewOwnership.test.ts).
beforeAll(() => {
  let n = 0;
  const constants: Record<string, number> = {
    UNSIGNED_SHORT: 0x1403, UNSIGNED_INT: 0x1405, ARRAY_BUFFER: 0x8892,
    ELEMENT_ARRAY_BUFFER: 0x8893, STATIC_DRAW: 0x88e4, FLOAT: 0x1406, TRIANGLES: 0x0004,
  };
  const objects = new Set(['createVertexArray', 'createBuffer', 'createTexture']);
  const gl = new Proxy({}, {
    get: (_t, key: string) => (key in constants ? constants[key] : objects.has(key) ? () => ({ id: ++n }) : () => undefined),
  });
  setGLContext(gl as any);
  setDevice(new WebGL2Device(gl as unknown as WebGL2RenderingContext));
});

/**
 * The Skeleton, Clips and Blend Space previews could not be orbited: they built the asset-edit environment (one
 * `__editor__Camera`, pinned) and then the animation preview, which added a SECOND camera of that name and viewed
 * through it, while navigation took the first by name and only ever stepped it while it was the one in view.
 */
describe('the animation previews\' camera', () => {
  it('is one camera, the one the view looks through, after both preview builders ran', () => {
    const scene = new Scene();
    ensureEditorCamera(scene);
    createAnimationEditorScene(scene, [0, 1, 0], 1, { environment: false });
    const cameras = scene.getNodesByName('__editor__Camera');
    expect(cameras).toHaveLength(1);
    expect(scene.activeCamera).toBe(cameras[0]);
    expect(editorViewCamera(scene)).toBe(cameras[0]);
  });

  it('navigation takes the pinned editor camera over an earlier one of the same name', () => {
    const scene = new Scene();
    const first = new CameraNode('__editor__Camera', new Camera({}));
    const second = new CameraNode('__editor__Camera', new Camera({}));
    scene.addNode(first);
    scene.addNode(second);
    scene.setActiveCamera(second);
    expect(editorViewCamera(scene)).toBe(second);
  });

  it('a split viewport\'s pinned pane camera does not take it from the scene\'s own', () => {
    const scene = new Scene();
    ensureEditorCamera(scene);
    const own = scene.activeCamera;
    const pane = new CameraNode('__editor__paneCamera1', new Camera({}));
    scene.addNode(pane);
    scene.setActiveCamera(pane);
    expect(editorViewCamera(scene)).toBe(own);
  });

  it('frames a millimetre-scale character without clipping it away', () => {
    const scene = new Scene();
    createAnimationEditorScene(scene, [0, 0.001, 0], 0.001);
    const cam = scene.activeCamera!;
    const distance = Math.hypot(cam.position[0], cam.position[1] - 0.001, cam.position[2]);
    expect(cam.camera.near).toBeLessThan(distance - 0.001);
  });
});

describe('the characters a clip previews on', () => {
  const deps = (models: any[], rigs: any[]) => ({
    instanceRef: { current: {} }, animationsRef: { current: [] }, rigsRef: { current: rigs },
    modelsRef: { current: models }, materialsRef: { current: [] }, tabRuntimeRef: { current: new Map() },
    dirtyArmedRef: { current: true }, eventEmitter: { current: { emit: () => {} } }, tabs: [],
    setActiveTab: () => {}, commitTab: () => {}, withoutDirty: <T,>(fn: () => T) => fn(),
    applyActiveTab: () => {}, activeTabId: '',
  });
  const models = [
    { id: 'hero', name: 'Hero', rigId: 'hero-rig' },
    { id: 'mannequin', name: 'Mannequin', rigId: 'mannequin-rig' },
    { id: 'source', name: 'Source', rigId: 'source-rig' },
  ];

  it('are its own skeleton\'s first, then the workspace\'s, then every skeleton that links it', () => {
    const rigs = [
      { id: 'hero-rig', animationIds: ['clip'] }, { id: 'mannequin-rig', animationIds: ['clip'] }, { id: 'source-rig' },
    ];
    const { modelsForClip } = useClipEditor(deps(models, rigs) as any);
    const clip = { id: 'clip', rigId: 'source-rig' } as any;
    expect(modelsForClip(clip, 'mannequin-rig').map(m => m.id)).toEqual(['source', 'mannequin', 'hero']);
  });

  it('include the linking skeletons\' characters when no character is built on the clip\'s own (a Creator clip)', () => {
    const rigs = [{ id: 'mannequin-rig', animationIds: ['clip'] }, { id: 'creator-rig' }];
    const { modelsForClip } = useClipEditor(deps(models, rigs) as any);
    const clip = { id: 'clip', rigId: 'creator-rig' } as any;
    expect(modelsForClip(clip).map(m => m.id)).toEqual(['mannequin']);
  });
});
