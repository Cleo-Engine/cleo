import { describe, it, expect, beforeAll } from 'vitest';
import { setGLContext, setDevice, WebGL2Device } from 'cleo';

// The landscape material editor's plant cards add a plant from whatever is dropped on or picked in the add slot, and
// swap what a plant is drawn with from its own slot (features/terrainMaterials/FoliageSlot.tsx). A swap must keep
// the plant: its id (the key its scattered layer and every placed instance are filed under), its density, scale and
// look, and its collider's layer. These pin what each edit keeps, takes and drops.

const {
  newRuleFromModel, newRuleFromTexture, newRuleFromImported, swapRuleSource, uniqueFoliageName, foliageSourceName,
  withFoliageRulePatched,
} = await import('../src/utils/foliageRules');

const bakedGeometry = () => ({
  positions: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]),
  normals: new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1]),
  tangents: new Float32Array(9),
  bitangents: new Float32Array(9),
  texCoords: new Float32Array([0, 0, 1, 0, 0, 1]),
  indices: new Uint32Array([0, 1, 2]),
});
const asset = (id: string, over: any = {}) => ({
  id, name: id, materialIds: [], thumbnail: '',
  nodeJson: { id: `${id}-root`, type: 'model', name: id, model: { geometry: bakedGeometry(), material: { type: 'pbr' } }, children: [] },
  ...over,
}) as any;

// Flattening a model re-parses its subtree, and a Mesh allocates GPU objects in its constructor: the same no-op
// device as foliageRuleFormat.test.ts.
beforeAll(() => {
  let n = 0;
  const constants: Record<string, number> = {
    UNSIGNED_SHORT: 0x1403, UNSIGNED_INT: 0x1405, ARRAY_BUFFER: 0x8892,
    ELEMENT_ARRAY_BUFFER: 0x8893, STATIC_DRAW: 0x88e4, FLOAT: 0x1406, TRIANGLES: 0x0004,
  };
  const objects = new Set(['createVertexArray', 'createBuffer', 'createTexture']);
  const gl = new Proxy({}, {
    get: (_t, key: string) => (key in constants ? constants[key]
      : objects.has(key) ? () => ({ id: ++n })
      : () => undefined),
  });
  setGLContext(gl as any);
  setDevice(new WebGL2Device(gl as unknown as WebGL2RenderingContext));
});

const oak = asset('Oak', { cullDistance: 150 });
const birch = asset('Birch', {
  impostor: { textureId: 'birch__impostor', normalId: 'birch__impostorNormal', distance: 200, size: 1024, octahedral: { grid: 8 } },
});
const library = [oak, birch];

describe('a new plant', () => {
  it('from a model is linked to it, in m², under its plain name while that is free', () => {
    const rule = newRuleFromModel(oak, [], library, []);
    expect(rule).toMatchObject({ kind: 'mesh', name: 'Oak', modelId: 'Oak', densityUnit: 'm2', cullDistance: 150 });
    expect(rule.id).toBeTruthy();
    expect(rule.models?.length).toBe(1);
  });

  it('takes a suffix only when another plant already has the name', () => {
    expect(newRuleFromModel(oak, [{ name: 'Oak' } as any, { name: 'Fern' } as any], library, []).name).toBe('Oak_2');
    expect(uniqueFoliageName('Oak', [{ name: 'Fern' }])).toBe('Oak');
  });

  it('from a texture is a grass card named after the texture, not its id', () => {
    const rule = newRuleFromTexture({ id: 'grass_01.png', name: 'Meadow Grass' }, []);
    expect(rule).toMatchObject({ kind: 'billboard', name: 'Meadow Grass', textureId: 'grass_01.png', density: 2, densityUnit: 'm2' });
    expect(rule.id).toBeTruthy();
  });

  it('from a file embeds the model and carries an id, since no asset links it', () => {
    const rule = newRuleFromImported({ geometry: {} }, 'Rock', []);
    expect(rule).toMatchObject({ kind: 'mesh', name: 'Rock', model: { geometry: {} }, densityUnit: 'm2' });
    expect(rule.id).toBeTruthy();
    expect(rule.modelId).toBeUndefined();
  });
});

describe('swapping what a plant is drawn with', () => {
  const planted = () => ({
    ...newRuleFromModel(oak, [], library, []),
    id: 'plant-1', density: 0.03, minScale: 0.6, maxScale: 2, castShadows: true, orientation: 'normal' as const,
    impostorKind: 'card' as const,
    billboard: { textureId: 'oak__impostor', distance: 180 },
    collision: { shape: 'cylinder' as const, radius: 0.3, height: 4, layer: 4 },
  });

  it('keeps the plant: its id, density, scale, look and collider layer', () => {
    const next = swapRuleSource(planted(), { kind: 'model', asset: birch }, { library, materials: [] });
    expect(next).toMatchObject({
      id: 'plant-1', kind: 'mesh', modelId: 'Birch', density: 0.03, minScale: 0.6, maxScale: 2,
      castShadows: true, orientation: 'normal', impostorKind: 'card',
    });
    expect(next.collision?.layer).toBe(4);
  });

  it('keeps the key of a plant saved before plants had ids: its old model\'s id becomes its id', () => {
    const { id: _, ...legacy } = planted();
    const next = swapRuleSource(legacy as any, { kind: 'texture', texture: { id: 'tuft.png' } });
    expect(next.id).toBe('Oak');
  });

  it('drops the old model\'s impostor for the new model\'s own', () => {
    const next = swapRuleSource(planted(), { kind: 'model', asset: birch }, { library, materials: [] });
    expect(next.billboard?.textureId).toBe('birch__impostor');
    const bare = swapRuleSource(planted(), { kind: 'model', asset: asset('Fir') }, { library, materials: [] });
    expect(bare.billboard).toBeNull();
  });

  it('keeps the impostor when it is the same model (a re-pick)', () => {
    const next = swapRuleSource(planted(), { kind: 'model', asset: oak }, { library, materials: [] });
    expect(next.billboard).toEqual({ textureId: 'oak__impostor', distance: 180 });
  });

  it('renames the plant only when it still had the old model\'s name', () => {
    const auto = swapRuleSource(planted(), { kind: 'model', asset: birch }, { library, materials: [], oldSourceName: 'Oak' });
    expect(auto.name).toBe('Birch');
    const named = swapRuleSource({ ...planted(), name: 'Hill trees' }, { kind: 'model', asset: birch }, { library, materials: [], oldSourceName: 'Oak' });
    expect(named.name).toBe('Hill trees');
  });

  it('refits the collider to the new model, on its old layer and shape', () => {
    const shapes: string[] = [];
    const next = swapRuleSource(planted(), { kind: 'model', asset: birch }, {
      library, materials: [],
      refit: (_models, shape) => { shapes.push(shape); return { shape, radius: 0.5, height: 6 }; },
    });
    expect(shapes).toEqual(['cylinder']);
    expect(next.collision).toEqual({ shape: 'cylinder', radius: 0.5, height: 6, layer: 4 });
  });

  it('becomes a grass card from a texture, keeping its id and density, and back again', () => {
    const card = swapRuleSource(planted(), { kind: 'texture', texture: { id: 'tuft.png', name: 'Tuft' } }, { oldSourceName: 'Oak' });
    expect(card).toMatchObject({ id: 'plant-1', kind: 'billboard', textureId: 'tuft.png', name: 'Tuft', density: 0.03, minScale: 0.6 });
    expect(card.modelId).toBeUndefined();
    expect(card.models).toBeUndefined();
    expect(card.collision).toBeUndefined();

    const back = swapRuleSource(card, { kind: 'model', asset: oak }, { library, materials: [], oldSourceName: 'Tuft' });
    expect(back).toMatchObject({ id: 'plant-1', kind: 'mesh', modelId: 'Oak', name: 'Oak', density: 0.03 });
    expect(back.textureId).toBeUndefined();
  });

  it('can be drawn with an imported model', () => {
    const next = swapRuleSource(planted(), { kind: 'imported', model: { geometry: {} }, name: 'Rock' }, { oldSourceName: 'Oak' });
    expect(next).toMatchObject({ id: 'plant-1', kind: 'mesh', name: 'Rock', model: { geometry: {} }, orientation: 'normal' });
    expect(next.modelId).toBeUndefined();
    expect(next.billboard).toBeUndefined();
    expect(next.collision?.layer).toBe(4);
  });

  it('names what a plant is drawn with, to tell an automatic name from the user\'s', () => {
    expect(foliageSourceName(planted(), library, [])).toBe('Oak');
    expect(foliageSourceName({ kind: 'billboard', name: 'x', textureId: 't1' } as any, library, [{ id: 't1', name: 'Tuft' }])).toBe('Tuft');
    expect(foliageSourceName({ kind: 'mesh', name: 'x', model: {} } as any, library, [])).toBeUndefined();
  });
});

// The Landscape-mode plant popup saves its numbers into the landscape material's JSON (EngineContext.patchFoliageRule).
describe('withFoliageRulePatched', () => {
  const geometry = { positions: [1, 2, 3] };
  const material = () => ({
    type: 'pbr',
    foliageInclude: [{ id: 'oak', name: 'Oak', kind: 'mesh', density: 0.05, models: [geometry] }],
    groundFoliageInclude: [{ id: 'clover', name: 'Clover', kind: 'billboard', density: 2 }],
    slots: [
      { id: 's1', name: 'Grass', foliageInclude: [{ id: 'tuft', name: 'Tuft', kind: 'billboard', density: 4, minScale: 0.5, maxScale: 1 }] },
      { id: 's2', name: 'Road' },
    ],
  });

  it('patches the rule wherever it sits, copying only the lists on the way', () => {
    const before = material();
    const slotNext = withFoliageRulePatched(before, 'tuft', { density: 8, maxScale: 1.5 });
    expect(slotNext.slots[0].foliageInclude[0]).toMatchObject({ id: 'tuft', density: 8, minScale: 0.5, maxScale: 1.5 });
    expect(before.slots[0].foliageInclude[0].density).toBe(4);     // the input is untouched
    expect(slotNext.slots[1]).toBe(before.slots[1]);                 // what holds no such rule is shared
    expect(slotNext.foliageInclude).toBe(before.foliageInclude);

    const wholeNext = withFoliageRulePatched(before, 'oak', { density: 0.1 });
    expect(wholeNext.foliageInclude[0].density).toBe(0.1);
    expect(wholeNext.foliageInclude[0].models[0]).toBe(geometry);   // baked geometry is never cloned
    expect(withFoliageRulePatched(before, 'clover', { minScale: 2 }).groundFoliageInclude[0].minScale).toBe(2);
  });

  it('finds a legacy rule without an id by its model, and says when there is no such rule', () => {
    const legacy = { foliageInclude: [{ name: 'Pine', kind: 'mesh', modelId: 'pine-model', density: 0.02 }] };
    expect(withFoliageRulePatched(legacy, 'pine-model', { density: 0.03 }).foliageInclude[0].density).toBe(0.03);
    expect(withFoliageRulePatched(legacy, 'nothing', { density: 1 })).toBeNull();
    expect(withFoliageRulePatched(null, 'oak', { density: 1 })).toBeNull();
  });
});
