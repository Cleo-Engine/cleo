import { afterEach, describe, expect, it, vi } from 'vitest';
import '../src/cleoCore';
import { CleoEngine } from '../src/core/engine';
import {
    featureFactory, featureNodeParser, featuresVersion, installFeature, installFeatures, isFeatureInstalled,
    onFeaturesChanged, restrictFeatures, setAbsentFeatureNames, unavailableFeatureNames, type FeatureModule,
} from '../src/core/features/registry';
import { FEATURE_LOADERS } from '../src/modules/loaders';
import { dataHubAccess, setDataSourceConfig } from '../src/core/data/dataConfig';
import { dataHub } from '../src/data/hub';
import { resolveScriptModule } from '../src/core/scripting/scriptRuntime';

const feature = (id: string, parts: Partial<FeatureModule> = {}): FeatureModule =>
    ({ id, api: {}, install() {}, ...parts });
const boot = () => new CleoEngine({ headless: true });

afterEach(() => {
    (CleoEngine.instance ?? boot()).shutdown();
    setDataSourceConfig([]);
});

describe('feature batches', () => {
    it('installs once in dependency order and accepts absent peers', () => {
        const log: string[] = [];
        const a = feature('a', { dependsOn: ['b', 'optional'], install() { log.push('a'); } });
        const b = feature('b', { install() { log.push('b'); } });
        const listener = vi.fn();
        onFeaturesChanged(listener);
        installFeatures([a, b, a]);
        installFeature(a);
        expect(log).toEqual(['b', 'a']);
        expect(listener).toHaveBeenCalledOnce();
    });

    it('keeps listeners, version, parser lookup and active services unchanged after rejection', () => {
        const stop = vi.fn(), activate = vi.fn(() => stop);
        const a = feature('a', {
            activate, dependsOn: ['later'],
            install(reg) {
                reg.nodeType('custom', () => {});
                reg.factory('example', () => 1);
            },
        });
        installFeature(a);
        const parser = featureNodeParser('custom');
        const listener = vi.fn();
        onFeaturesChanged(listener);
        const version = featuresVersion();
        const first = feature('first', { activate });
        expect(() => installFeatures([first, feature('a')])).toThrow(/id.*a/);
        expect(() => installFeatures([first, feature('first')])).toThrow(/id.*first/);
        expect(() => installFeatures([first, feature('later', { dependsOn: ['a'] })])).toThrow('a -> later -> a');
        expect(() => installFeatures([first, feature('b', { install(r) { r.nodeType('custom', () => {}); } })])).toThrow(/parser.*custom.*a and b/);
        expect(() => installFeatures([first, feature('b', { install(r) { r.factory('example', () => 2); } })])).toThrow(/factory.*example/);
        expect(() => installFeatures([first, feature('dup', { install(r) {
            r.factory('x', () => 1);
            r.factory('x', () => 2);
        } })])).toThrow(/factory.*x/);
        expect(() => installFeatures([first, feature('bad', { install() { throw new Error('registration'); } })])).toThrow('registration');
        expect(activate).toHaveBeenCalledOnce();
        expect(stop).not.toHaveBeenCalled();
        expect(listener).not.toHaveBeenCalled();
        expect(featuresVersion()).toBe(version);
        expect(featureNodeParser('custom')).toBe(parser);
        expect(featureFactory('example')?.()).toBe(1);
        expect(isFeatureInstalled('first')).toBe(false);
    });

    it('unwinds an activation failure and retains existing services', () => {
        const previous = vi.fn(), stop = vi.fn();
        installFeature(feature('existing', { activate: () => previous }));
        const version = featuresVersion();
        expect(() => installFeatures([
            feature('started', { activate: () => stop }),
            feature('fails', { activate() { throw new Error('activation'); } }),
        ])).toThrow('activation');
        expect(stop).toHaveBeenCalledOnce();
        expect(previous).not.toHaveBeenCalled();
        expect(featuresVersion()).toBe(version);
        expect(isFeatureInstalled('started')).toBe(false);
    });
});

describe('published feature sets', () => {
    it('adopts early records and releases the hub and its config listener before a fresh boot', async () => {
        const data = (await FEATURE_LOADERS.data()).default;
        setDataSourceConfig([{ id: 'feed', name: 'Feed', transport: 'page', key: 'id' }]);
        installFeature(data);
        const early = dataHub();
        dataHubAccess()!.push('Feed', [{ id: 'one', value: 3 }]);
        setAbsentFeatureNames({ Missing: 'Old project' });
        restrictFeatures(['data']);
        const first = boot();
        expect(isFeatureInstalled('sequencer')).toBe(false);
        expect(featureNodeParser('dataBinding')).toBeDefined();
        expect(dataHub()).toBe(early);
        expect(dataHub().latest('Feed')?.key).toBe('one');
        expect(resolveScriptModule('cleo')?.Data).toBeDefined();
        const changed = vi.fn();
        onFeaturesChanged(changed);
        first.shutdown();
        expect(dataHubAccess()).toBeNull();
        setDataSourceConfig([{ id: 'next', name: 'Next', transport: 'page' }]);
        expect(early.state('Next')).toBeNull();
        installFeature((await FEATURE_LOADERS.gameUi()).default);
        boot();
        expect(changed).not.toHaveBeenCalled();
        expect(unavailableFeatureNames(id => id).size).toBe(0);
        expect(isFeatureInstalled('gameUi')).toBe(true);
        expect(isFeatureInstalled('data')).toBe(false);
        expect(resolveScriptModule('cleo')?.Data).toBeUndefined();
        expect(dataHubAccess()).toBeNull();
    });

    it('loads optional node parsers without unrelated peers, then restricts them', async () => {
        const ids = ['gameUi', 'elements', 'pointClouds', 'splats', 'volumeScans'];
        installFeatures(await Promise.all(ids.map(async id => (await FEATURE_LOADERS[id]()).default)));
        boot();
        const types = ['uiRoot', 'elementModel', 'pointCloud', 'splats', 'volumeScan'];
        for (const type of types) expect(featureNodeParser(type), type).toBeDefined();
        restrictFeatures([]);
        for (const type of types) expect(featureNodeParser(type), type).toBeUndefined();
        expect(featureFactory('precipitation')).toBeUndefined();
    });
});
