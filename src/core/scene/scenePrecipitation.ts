// What the core sees of a scene's falling rain and snow (`scene.precipitation`): the weather feature's
// PrecipitationRig (src/modules/weather), or, in an application built without weather, a stand-in where nothing falls.
import type { ParticleSystemNode } from './nodes/particleSystemNode';
import type { VolumetricFogNode } from './nodes/volumetricFogNode';
import type { FallingKind } from '../../particles/precipitation';

/** The scene contract implemented by Weather and by the empty service. */
export interface ScenePrecipitation {
    density: number;
    readonly clock: number;
    readonly systems: readonly ParticleSystemNode[];
    systemOf(kind: FallingKind): ParticleSystemNode | null;
    readonly haze: VolumetricFogNode | null;
    update(delta: number, time: number): void;
    dispose(): void;
}

/** Nothing falls: no systems, no haze, a clock that stays at zero. `density` keeps what it is set to. */
export function createNullPrecipitation(): ScenePrecipitation {
    return { density: 1, clock: 0, systems: [], haze: null, systemOf: () => null, update() {}, dispose() {} };
}
