import { describe, it, expect, beforeEach } from 'vitest';

// The node test environment has no localStorage; the bookmarks read it at call time.
const mem = new Map<string, string>();
(globalThis as any).localStorage = {
  getItem: (k: string) => (mem.has(k) ? mem.get(k)! : null),
  setItem: (k: string, v: string) => { mem.set(k, String(v)); },
  removeItem: (k: string) => { mem.delete(k); },
  clear: () => mem.clear(),
};

import { Camera, CameraNode } from 'cleo';
import { bookmarkOf, clearBookmarks, goToBookmark, listBookmarks, placeAtView, storeBookmark, subscribeBookmarks, viewScopeKey } from '../src/features/viewport/cameraBookmarks';
import { setActiveProjectId } from '../src/utils/projectScope';

// Camera bookmarks (Ctrl+1..9 / 1..9, View ▸ Saved Views). A view saved facing away from +Z used to come back folded
// into a pitch and roll of 180: it looked right, but every later mouse-look turned the wrong way.

const camera = (rotation: [number, number, number]) => {
  const node = new CameraNode('__editor__Camera', new Camera({ type: 'perspective' }));
  node.setPosition([1, 2, 3]);
  node.setRotation(rotation);
  return node;
};

const forwardOf = (node: CameraNode) => Array.from(node.worldForward).map(v => Math.round(v * 1e4) / 1e4);

beforeEach(() => { mem.clear(); setActiveProjectId('test-project'); });

describe('Move to View', () => {
  it('puts a camera under a moved, turned and scaled parent where the view is, looking the same way', () => {
    const parent = new CameraNode('rig', new Camera({ type: 'perspective' }));
    parent.setPosition([1, 2, 3]);
    parent.setRotation([0, 30, 10]);
    parent.setScale([2, 2, 2]);
    const shot = new CameraNode('shot', new Camera({ type: 'perspective', fov: 35 }));
    parent.addChild(shot);
    const view = camera([-20, 140, 0]);
    view.setPosition([7, 4, -2]);

    placeAtView(shot, view);

    const near = (a: ArrayLike<number>) => Array.from(a).map(v => Math.round(v * 1e4) / 1e4);
    expect(near(shot.worldPosition)).toEqual(near(view.worldPosition));
    expect(forwardOf(shot)).toEqual(forwardOf(view));
    expect(shot.camera.type === 'perspective' && shot.camera.fov).toBe(35);
  });
});

describe('going back to a saved view', () => {
  for (const yaw of [-135, 180, 120, 45]) {
    it(`a view saved at yaw ${yaw} comes back level, and turns the same way after`, () => {
      const saved = camera([30, yaw, 0]);
      const mark = bookmarkOf(saved);
      const cam = camera([-10, 20, 0]);
      goToBookmark(cam, mark, false);
      expect(cam.rotation[2]).toBeCloseTo(0, 5);
      expect(forwardOf(cam)).toEqual(forwardOf(saved));
      // Mouse-look after it turns as it would have from the saved camera.
      saved.rotateY(-15);
      cam.rotateY(-15);
      expect(forwardOf(cam)).toEqual(forwardOf(saved));
      saved.rotateX(10);
      cam.rotateX(10);
      expect(forwardOf(cam)).toEqual(forwardOf(saved));
    });
  }
});

describe('the saved views of a document', () => {
  it('are listed, cleared and heard, per scene or template', () => {
    const scope = viewScopeKey(false, 'main', 'scene-1')!;
    expect(scope).toBe('scene:scene-1');
    // A template tab keeps its own, whichever of its modes it is in.
    expect(viewScopeKey(true, 'tab-7', 'scene-1')).toBe('tab:tab-7');
    expect(viewScopeKey(false, 'main', '')).toBe(null);
    let heard = 0;
    const off = subscribeBookmarks(() => heard++);
    storeBookmark(scope, 3, camera([0, 0, 0]));
    storeBookmark(scope, 1, camera([0, 90, 0]));
    storeBookmark('scene:other', 2, camera([0, 0, 0]));
    expect(listBookmarks(scope)).toEqual([1, 3]);
    clearBookmarks(scope);
    expect(listBookmarks(scope)).toEqual([]);
    expect(listBookmarks('scene:other')).toEqual([2]);
    expect(heard).toBe(4);
    off();
  });
});
