import { definePresets, type Preset } from "../../presets";
import type { Curve, Gradient, Vec3Tuple } from "../../math";
import type { TrailOptions } from "./trailNode";

/**
 * One-click looks for a TrailNode: its shape, width, colours, glow, and how long and how finely it is left. Never what
 * belongs to the scene it is in: whether it emits, a blade's two points, its longest length, its break distance, its
 * texture and its sorting order.
 */
export type TrailPreset = Preset<TrailOptions>;

/** Stops of a colour gradient from the node (0) to the far end (1), and of its opacity. */
const gradient = (color: [t: number, c: Vec3Tuple][], alpha: [t: number, a: number][]): Gradient =>
    ({ color: color.map(([t, c]) => ({ t, c })), alpha: alpha.map(([t, a]) => ({ t, a })) });
const curve = (...keys: [t: number, v: number][]): Curve => ({ keys: keys.map(([t, v]) => ({ t, v })) });
const FADE: [number, number][] = [[0, 1], [1, 0]];

const BASE: TrailOptions = {
    shape: 'ribbon', width: 0.3, widthUnits: 'world', widthCurve: null, color: [1, 1, 1], gradient: null, opacity: 1,
    blend: 'alpha', intensity: 1, softness: 0, lifetime: 0.6, minDistance: 0.05, smoothing: 3,
};

export const TRAIL_PRESETS: TrailPreset[] = definePresets(BASE, [
    ['plain', 'Plain', 'An even white ribbon that fades: a clean start for a look of your own.', {}],
    ['engine', 'Engine', 'A blue glow that narrows behind a ship’s engine.', {
        width: 0.4, lifetime: 1.2, blend: 'additive', intensity: 4, softness: 0.9, widthCurve: curve([0, 1], [1, 0.1]),
        gradient: gradient([[0, [0.75, 0.95, 1]], [0.3, [0.3, 0.65, 1]], [1, [0.1, 0.2, 0.9]]], FADE),
    }],
    ['rocket', 'Rocket', 'White-hot at the nozzle, then yellow, orange and out.', {
        width: 0.5, lifetime: 0.7, blend: 'additive', intensity: 5, softness: 0.85, widthCurve: curve([0, 0.6], [0.15, 1], [1, 0.05]),
        gradient: gradient([[0, [1, 0.97, 0.85]], [0.2, [1, 0.75, 0.25]], [0.55, [1, 0.35, 0.06]], [1, [0.5, 0.08, 0.02]]], [[0, 1], [0.5, 0.7], [1, 0]]),
    }],
    ['smoke', 'Smoke', 'Grey, soft and widening: an exhaust, a burning wreck.', {
        width: 1, lifetime: 2.5, softness: 1, minDistance: 0.1, widthCurve: curve([0, 0.25], [0.4, 0.7], [1, 1]),
        gradient: gradient([[0, [0.25, 0.25, 0.26]], [1, [0.55, 0.55, 0.57]]], [[0, 0], [0.08, 0.55], [1, 0]]),
    }],
    ['contrail', 'Contrail', 'Thin, white and long-lived, behind a wing tip or a high aircraft.', {
        width: 0.25, lifetime: 6, softness: 0.8, minDistance: 0.25, widthCurve: curve([0, 0.3], [1, 1]),
        gradient: gradient([[0, [1, 1, 1]], [1, [0.9, 0.95, 1]]], [[0, 0], [0.05, 0.7], [0.6, 0.35], [1, 0]]),
    }],
    ['lightWall', 'Light Wall', 'A glowing band standing between the blade’s two points, that ends sharply.', {
        shape: 'blade', lifetime: 3, smoothing: 1, blend: 'additive', intensity: 2,
        gradient: gradient([[0, [0.6, 0.95, 1]], [0.05, [0.1, 0.7, 1]], [1, [0.05, 0.45, 1]]], [[0, 0.9], [0.9, 0.7], [1, 0]]),
    }],
    ['blade', 'Blade', 'The pale surface a sword sweeps, gone in a fifth of a second.', {
        shape: 'blade', lifetime: 0.22, minDistance: 0.02, smoothing: 5, blend: 'additive', intensity: 2,
        gradient: gradient([[0, [1, 1, 1]], [1, [0.55, 0.75, 1]]], [[0, 0.6], [0.4, 0.3], [1, 0]]),
    }],
    ['dash', 'Dash', 'A wide, light blue smear behind a character’s dash.', {
        width: 0.8, lifetime: 0.35, softness: 0.4, widthCurve: curve([0, 1], [1, 0.3]),
        gradient: gradient([[0, [0.7, 0.9, 1]], [1, [0.35, 0.55, 1]]], [[0, 0.7], [1, 0]]),
    }],
    ['projectile', 'Projectile', 'A thin tail from pale yellow to red, tapering to a point.', {
        width: 0.18, lifetime: 0.4, blend: 'additive', intensity: 2, softness: 0.6, widthCurve: curve([0, 1], [1, 0]),
        gradient: gradient([[0, [1, 0.95, 0.7]], [0.4, [1, 0.55, 0.15]], [1, [0.8, 0.1, 0.05]]], FADE),
    }],
    ['speedStreak', 'Speed Streak', 'A hairline of white light: a sprint, a passing car’s lamp.', {
        width: 0.06, lifetime: 0.3, blend: 'additive', intensity: 1.5, softness: 0.3, widthCurve: curve([0, 1], [1, 0.2]),
        gradient: gradient([[0, [1, 1, 1]]], [[0, 0.8], [1, 0]]),
    }],
    ['ghost', 'Ghost', 'Pale, wide and slow to go: a spirit, an afterimage.', {
        width: 0.9, lifetime: 1.8, softness: 1, blend: 'additive', intensity: 0.8, widthCurve: curve([0, 1], [0.5, 0.8], [1, 0.4]),
        gradient: gradient([[0, [0.75, 1, 0.92]], [1, [0.45, 0.7, 1]]], [[0, 0.45], [0.5, 0.2], [1, 0]]),
    }],
    ['comet', 'Comet', 'A bright head and a long, cooling tail.', {
        width: 0.6, lifetime: 2, blend: 'additive', intensity: 3, softness: 0.95, widthCurve: curve([0, 1], [0.12, 0.6], [1, 0]),
        gradient: gradient([[0, [1, 1, 1]], [0.12, [0.7, 0.9, 1]], [0.6, [0.35, 0.45, 1]], [1, [0.35, 0.15, 0.7]]], [[0, 1], [0.2, 0.6], [1, 0]]),
    }],
    ['silkRibbon', 'Silk Ribbon', 'A solid red ribbon with crisp edges, as a gymnast’s.', {
        width: 0.18, lifetime: 1.4, minDistance: 0.03, smoothing: 6, widthCurve: curve([0, 1], [0.85, 1], [1, 0]),
        gradient: gradient([[0, [0.95, 0.15, 0.25]], [0.5, [0.75, 0.05, 0.18]], [1, [0.95, 0.2, 0.3]]], [[0, 1], [1, 1]]),
    }],
    ['rainbow', 'Rainbow', 'Every colour in turn along it.', {
        width: 0.5, lifetime: 1.2, intensity: 1.2,
        gradient: gradient([[0, [1, 0.2, 0.2]], [0.2, [1, 0.65, 0.1]], [0.4, [1, 0.95, 0.2]], [0.6, [0.2, 0.85, 0.3]], [0.8, [0.2, 0.5, 1]], [1, [0.6, 0.25, 0.95]]], [[0, 1], [0.7, 1], [1, 0]]),
    }],
]);
