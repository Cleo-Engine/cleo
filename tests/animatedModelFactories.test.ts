import { afterEach, describe, expect, it, vi } from 'vitest';
import { AnimatedModel } from '../src/animation/animatedModel';
import { Material } from '../src/graphics/material';
import { setModelFileImporter, type ImportedAnimatedModel, type ModelFileImporter } from '../src/graphics/model';

// Stand-ins for what the glTF reader returns: only `materials` is touched by the factories.
const imported = (): ImportedAnimatedModel[] => [
    { name: 'a', model: { materials: [{ id: 1 }, { id: 2 }] } as unknown as AnimatedModel },
    { name: 'b', model: { materials: [{ id: 3 }] } as unknown as AnimatedModel },
];

const staticOnly: ModelFileImporter = {
    loadModelsFromPath: async () => [],
    loadModelsFromFile: async () => [],
};

describe('AnimatedModel.fromPath and fromFile', () => {
    afterEach(() => setModelFileImporter(null));

    it('reads through the installed importer', async () => {
        const fromPath = vi.fn(async () => imported());
        const fromFile = vi.fn(async () => imported());
        setModelFileImporter({ ...staticOnly, loadAnimatedModelsFromPath: fromPath, loadAnimatedModelsFromFile: fromFile });

        const byPath = await AnimatedModel.fromPath({ filePath: 'models/hero.gltf' });
        expect(fromPath).toHaveBeenCalledWith('models/hero.gltf');
        expect(byPath.map(m => m.name)).toEqual(['a', 'b']);

        const files = [new File(['{}'], 'hero.gltf')];
        await AnimatedModel.fromFile({ files });
        expect(fromFile).toHaveBeenCalledWith(files);
    });

    it('gives every part of every model the material passed', async () => {
        setModelFileImporter({ ...staticOnly, loadAnimatedModelsFromPath: async () => imported() });
        const material = {} as Material;
        const models = await AnimatedModel.fromPath({ filePath: 'hero.gltf', material });
        expect(models[0].model.materials).toEqual([material, material]);
        expect(models[1].model.materials).toEqual([material]);
    });

    it('rejects where no importer reads animated models', async () => {
        await expect(AnimatedModel.fromPath({ filePath: 'hero.gltf' })).rejects.toThrow(/reads no model files/);
        setModelFileImporter(staticOnly);
        await expect(AnimatedModel.fromFile({ files: [] })).rejects.toThrow(/reads no animated models/);
    });
});
