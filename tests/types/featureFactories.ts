// Compiled by npm run typecheck. Keep contract checks out of the published declarations.
import { featureFactory, type FeatureRegistrar } from '../../src/core/features/registry';
import type { Scene } from '../../src/core/scene/scene';
import { PrecipitationRig } from '../../src/core/scene/precipitationRig';
import { createNullPrecipitation, type ScenePrecipitation } from '../../src/core/scene/scenePrecipitation';

declare const reg: FeatureRegistrar, scene: Scene;
reg.factory('precipitation', owner => new PrecipitationRig(owner));
reg.factory('precipitation', createNullPrecipitation);
const drops: ScenePrecipitation = featureFactory('precipitation')?.(scene) ?? createNullPrecipitation();
drops.update(0, 0);
// @ts-expect-error Weather requires a scene.
featureFactory('precipitation')?.(123);
// @ts-expect-error A partial service cannot run a scene.
reg.factory('precipitation', () => ({ density: 1 }));
// @ts-expect-error The factory must accept a scene.
reg.factory('precipitation', (value: number) => createNullPrecipitation());
// @ts-expect-error The legacy overload cannot redefine a typed key.
featureFactory<() => string>('precipitation');
