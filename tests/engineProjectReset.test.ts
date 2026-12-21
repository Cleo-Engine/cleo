import { describe, it, expect } from 'vitest';
import { PhysicsSystem } from '../src/physics/physicsSystem';
import { TextureManager } from '../src/graphics/systems/textureManager';
import { LoopbackPort } from '../src/physics/worker/ports';
import { makeBody, sphere } from './helpers/physicsBodies';
import { EngineContext } from '../src/core/engineContext';
import { InputSystem } from '../src/input/inputSystem';
import { CleoEngine } from '../src/core/engine';
import { GiSystem } from '../src/graphics/render/gi/giSystem';
import { ProbeBaker } from '../src/graphics/render/probeBaker';
import { GiCaptureMemory } from '../src/graphics/render/gi/giCaptureMemory';

// What Studio needs of the engine to open another project in the same window (applications/studio's
// features/projects/projectSwitch.ts): a physics system it can let go of, a renderer that stops the old scene's GI and
// light-probe work, and textures it can drop.

describe('closing a project in a running engine', () => {
  it('disposes a physics system: its bodies, its worker and its world', () => {
    const p = new PhysicsSystem({ gravity: [0, -9.81, 0], backend: 'cannon' });
    p.initialize();
    (p as any)._scene = { nodes: [], landscapes: [], tilemaps: [], activeCamera: null };
    const port = new LoopbackPort();
    p.setWorkerMode('on', () => port);
    const body = makeBody(sphere(0.5), { mass: 1, position: [0, 2, 0] });
    p.addBody(body);
    p.update(1 / 60);
    p.endFrame(1 / 60);
    p.dispose();
    expect(p.hasBody(body)).toBe(false);
    expect(p.capabilities).toBeNull();
    // Nothing steps or throws once it is gone.
    expect(() => p.update(1 / 60)).not.toThrow();
  });

  it('ignores delayed worker replies across switches, release and reattachment', () => {
    const p = new PhysicsSystem({ gravity: [0, -9.81, 0], backend: 'cannon' });
    const scene = () => ({ nodes: [], landscapes: [], tilemaps: [], activeCamera: null }) as any;
    const a = scene(), b = scene();
    p.initialize();
    const port = new LoopbackPort({ delayFor: () => 4 });
    p.scene = a;
    p.setWorkerMode('on', () => port);
    try {
      for (let i = 0; i < 5; i++) port.poll();
      p.update(1 / 60);
      expect(p.executor).toBe('worker');
      const executor = (p as any)._executor;
      p.addBody(makeBody(sphere(0.5), { mass: 1, position: [0, 10, 0] }));
      p.endFrame(1 / 60);
      expect(executor.stepInFlight).toBe(true);
      p.scene = b;
      expect(a.physics).toBeUndefined();
      p.releaseScene();
      expect(b.physics).toBeUndefined();
      p.scene = a;
      for (let i = 0; i < 5; i++) port.poll();
      expect(executor._latest).toBeNull();
      expect(p.bodies).toHaveLength(0);
      expect(a.physics).toBe(p);
    } finally { p.dispose(); }
    expect(a.physics).toBeUndefined();
  });

  it('lets go of its scene, keeping its world, until another is bound', () => {
    const p = new PhysicsSystem({ gravity: [0, -9.81, 0], backend: 'cannon' });
    p.initialize();
    const scene = { nodes: [], landscapes: [], tilemaps: [], activeCamera: null } as any;
    p.scene = scene;
    p.addBody(makeBody(sphere(0.5), { mass: 1 }));
    p.releaseScene();
    expect(p.bodies.length).toBe(0);
    expect(p.capabilities).not.toBeNull();
    expect(() => p.update(1 / 60)).not.toThrow();
  });

  it('stops the released scene\'s GI and light-probe work, so nothing goes on reporting it', () => {
    // The engine hands the release to the renderer.
    const calls: string[] = [];
    const engine = {
      context: new EngineContext(InputSystem.instance),
      _renderer: { releaseSceneWork: () => calls.push('renderer') },
      _dilation: { clear() {}, base: 1 }, _physicsSystem: { releaseScene: () => calls.push('physics') },
      _aiSystem: { clear() {} }, _scene: {},
    };
    CleoEngine.prototype.releaseScene.call(engine as any);
    expect(calls).toEqual(['renderer', 'physics']);
    expect(engine._scene).toBeUndefined();

    // The GI volumes go, their GPU stores freed, and with them what was said about their bakes.
    const freed: string[] = [];
    const store = (name: string) => ({ destroy: () => freed.push(name), delete: () => freed.push(name) });
    const node = { id: 'hamlet', name: 'Hamlet GI' };
    const volume = { node, hit: store('hit'), radiance: store('radiance'), cubes: store('cubes'), shadow: store('shadow'),
      probes: 8, base: 0, states: [], sweep: { idle: false } };
    // A capture kept in memory for a volume of the released project lights nothing in the next one.
    const memory = new GiCaptureMemory();
    memory.set('hamlet', 'key', [1, 2], { counts: [1, 1, 1], rays: 64, captureResolution: 32, maxRayDistance: 50, size: [1, 1, 1],
      signature: [1, 2], probeData: new Float32Array(4), hitA: new Uint8Array(4), hitB: new Uint8Array(4), hitC: new Uint8Array(4) });
    const gi = Object.assign(Object.create(GiSystem.prototype), {
      _volumes: new Map([[node, volume]]), _batch: { volume }, staleBakes: new Set(['hamlet']), outdatedBakes: new Set(['hamlet']),
      _memory: memory,
    });
    expect(gi.describe()).toHaveLength(1);
    gi.releaseAll();
    expect(gi.describe()).toEqual([]);
    expect(freed.sort()).toEqual(['cubes', 'hit', 'radiance', 'shadow']);
    expect(gi.staleBakes.size + gi.outdatedBakes.size).toBe(0);
    expect(memory.size).toBe(0);

    // The probe job in flight is dropped, and every probe's reflection layer and faces given back.
    const released: number[] = [];
    const probe = { name: 'Street Probe', reflectionLayer: 2 };
    const baker = Object.assign(Object.create(ProbeBaker.prototype), {
      _job: { probe, kind: 'relight', steps: [{}, {}], index: 1, layer: 5, generation: 1 },
      _gpu: new Map([[probe, { faces: [store('face'), store('face')] }]]),
      atlas: { generation: 1, layers: { release: (layer: number) => released.push(layer) } },
    });
    expect(baker.progress).not.toBeNull();
    baker.releaseAll();
    expect(baker.progress).toBeNull();
    expect(released.sort()).toEqual([2, 5]);
    expect(probe.reflectionLayer).toBe(-1);
  });

  it('drops every texture but the ones kept, freeing each one\'s GPU texture', () => {
    const tm = TextureManager.Instance;
    const freed: string[] = [];
    const fake = (id: string) => ({ delete: () => freed.push(id), revokeObjectUrl: () => {} }) as any;
    for (const id of ['Null', '__editor__light_icon', 'project-albedo', 'project-normal']) tm.addTexture(fake(id), id);
    const before = tm.imageRevision;
    tm.clearExcept(new Set(['Null', '__editor__light_icon']));
    expect([...tm.textures.keys()].filter(id => ['Null', '__editor__light_icon', 'project-albedo', 'project-normal'].includes(id)).sort())
      .toEqual(['Null', '__editor__light_icon']);
    expect(freed.sort()).toEqual(['project-albedo', 'project-normal']);
    expect(tm.imageRevision).toBeGreaterThan(before);
  });
});
