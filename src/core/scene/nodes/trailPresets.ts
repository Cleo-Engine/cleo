import type { TrailOptions } from "./trailNode";

/** The looks Studio's Add menu offers a Trail in: starting points, every value free to change after. */
export type TrailPresetId = 'engine' | 'blade' | 'dash' | 'projectile';

export const TRAIL_PRESETS: Readonly<Record<TrailPresetId, { label: string; dimension: '2D' | '3D'; options: TrailOptions }>> = {
    engine: {
        label: 'Engine Trail', dimension: '3D',
        options: {
            width: 0.4, lifetime: 1.2, blend: 'additive', intensity: 4, softness: 0.9,
            widthCurve: { keys: [{ t: 0, v: 1 }, { t: 1, v: 0.1 }] },
            gradient: {
                color: [{ t: 0, c: [0.75, 0.95, 1] }, { t: 0.3, c: [0.3, 0.65, 1] }, { t: 1, c: [0.1, 0.2, 0.9] }],
                alpha: [{ t: 0, a: 1 }, { t: 1, a: 0 }],
            },
        },
    },
    blade: {
        label: 'Blade Trail', dimension: '3D',
        options: {
            shape: 'blade', lifetime: 0.22, minDistance: 0.02, smoothing: 5, blend: 'additive', intensity: 2,
            gradient: {
                color: [{ t: 0, c: [1, 1, 1] }, { t: 1, c: [0.55, 0.75, 1] }],
                alpha: [{ t: 0, a: 0.6 }, { t: 0.4, a: 0.3 }, { t: 1, a: 0 }],
            },
        },
    },
    dash: {
        label: 'Dash Trail', dimension: '2D',
        options: {
            width: 0.8, lifetime: 0.35, softness: 0.4, sortingOrder: -1,
            widthCurve: { keys: [{ t: 0, v: 1 }, { t: 1, v: 0.3 }] },
            gradient: {
                color: [{ t: 0, c: [0.7, 0.9, 1] }, { t: 1, c: [0.35, 0.55, 1] }],
                alpha: [{ t: 0, a: 0.7 }, { t: 1, a: 0 }],
            },
        },
    },
    projectile: {
        label: 'Projectile Trail', dimension: '2D',
        options: {
            width: 0.18, lifetime: 0.4, blend: 'additive', intensity: 2, softness: 0.6, sortingOrder: -1,
            widthCurve: { keys: [{ t: 0, v: 1 }, { t: 1, v: 0 }] },
            gradient: {
                color: [{ t: 0, c: [1, 0.95, 0.7] }, { t: 0.4, c: [1, 0.55, 0.15] }, { t: 1, c: [0.8, 0.1, 0.05] }],
                alpha: [{ t: 0, a: 1 }, { t: 1, a: 0 }],
            },
        },
    },
};
