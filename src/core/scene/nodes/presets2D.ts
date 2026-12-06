import type { Body2DMovement } from "../../../physics2d/locomotion2d";
import type { Body2DKind } from "./body2DNode";
import { definePresets, type Preset } from "../../presets";

// One-click setups for the 2D nodes, as the 3D ones have theirs (cameraRigPresets.ts, characterPresets.ts): how a
// Character Body 2D moves, how a Camera 2D follows, what a Collider 2D is. Each sets the feel and never what is the
// scene's own: a body's box and layer, a camera's target, pixels per unit and resolution.

/** The CharacterBody2DNode fields a preset sets. */
export interface CharacterBody2DPresetOptions {
    movement?: Body2DMovement;
    walkSpeed?: number;
    runSpeed?: number;
    acceleration?: number;
    deceleration?: number;
    airControl?: number;
    jumpHeight?: number;
    jumpTimeToApex?: number;
    fallGravityMultiplier?: number;
    maxFallSpeed?: number;
    coyoteSeconds?: number;
    jumpBufferSeconds?: number;
    stepHeight?: number;
    oneWayPlatforms?: boolean;
}

export type CharacterBody2DPreset = Preset<CharacterBody2DPresetOptions>;

const BODY_BASE: CharacterBody2DPresetOptions = {
    movement: 'walk', walkSpeed: 8, runSpeed: 12, acceleration: 80, deceleration: 100, airControl: 0.7,
    jumpHeight: 3.4, jumpTimeToApex: 0.36, fallGravityMultiplier: 1.7, maxFallSpeed: 24, coyoteSeconds: 0.1,
    jumpBufferSeconds: 0.12, stepHeight: 0.5, oneWayPlatforms: true,
};

export const CHARACTER_BODY_2D_PRESETS: CharacterBody2DPreset[] = definePresets(BODY_BASE, [
    ['platformer', 'Platformer', 'The default: runs and jumps under gravity, a snappy jump that falls faster than it rises.', {}],
    ['topDown', 'Top-Down', 'Walks in every direction on the ground plane, no gravity and no jump: an RPG or a twin-stick view.',
        { movement: 'fly', walkSpeed: 5, runSpeed: 8, acceleration: 60, deceleration: 80, airControl: 1, oneWayPlatforms: false }],
    ['flyer', 'Flyer', 'Floats in every direction, easing in and out: a bat, a ghost, a ship.',
        { movement: 'fly', walkSpeed: 4, runSpeed: 6, acceleration: 18, deceleration: 12, airControl: 1, oneWayPlatforms: false }],
]);

/** The Camera2DNode fields a preset sets. */
export interface Camera2DPresetOptions {
    followOffset?: [number, number];
    deadzone?: [number, number];
    damping?: number;
    lookAhead?: number;
    confineToRooms?: boolean;
    roomTransitionSeconds?: number;
}

export type Camera2DPreset = Preset<Camera2DPresetOptions>;

const CAMERA_BASE: Camera2DPresetOptions = {
    followOffset: [0, 1], deadzone: [2, 1.5], damping: 0.12, lookAhead: 0, confineToRooms: true, roomTransitionSeconds: 0.45,
};

export const CAMERA_2D_PRESETS: Camera2DPreset[] = definePresets(CAMERA_BASE, [
    ['platformerFollow', 'Platformer Follow', 'Follows a little above the feet, looking ahead the way the target runs.',
        { lookAhead: 1.5 }],
    ['topDown', 'Top-Down', 'Centred on the target with a small box it moves in freely, the same in every direction.',
        { followOffset: [0, 0], deadzone: [1, 1], damping: 0.1, roomTransitionSeconds: 0.35 }],
    ['fixedRoom', 'Fixed Room', 'Holds each room still and slides to the next as the target crosses into it: one screen at a time.',
        { followOffset: [0, 0], deadzone: [0, 0], damping: 0, roomTransitionSeconds: 0.6 }],
]);

/** The Body2DNode fields a preset sets. */
export interface Body2DPresetOptions {
    size?: [number, number];
    kind?: Body2DKind;
    mass?: number;
    gravityScale?: number;
}

export type Body2DPreset = Preset<Body2DPresetOptions>;

const COLLIDER_BASE: Body2DPresetOptions = { size: [2, 0.5], kind: 'solid', mass: 0, gravityScale: 1 };

export const BODY_2D_PRESETS: Body2DPreset[] = definePresets(COLLIDER_BASE, [
    ['platform', 'Platform', 'A static ledge 4 units wide: stood on, walked into, moved by hand to carry what stands on it.',
        { size: [4, 0.5] }],
    ['oneWay', 'One-Way', 'A thin ledge jumped up through from below and stood on from above.',
        { size: [3, 0.25], kind: 'oneWay' }],
    ['crate', 'Crate', 'A 1-unit box with mass: it falls, lands and carries what is stacked on it.',
        { size: [1, 1], mass: 10 }],
]);
