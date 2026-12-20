import { findTraversal, type TraversalFound, type TraversalOptions } from '../../control/traversal';
import { quat, vec3 } from "gl-matrix";
import { v4 as uuidv4 } from 'uuid';
import { Logger } from "../../logger";
import { Node } from "./node";
import { CHARACTER_PRESETS, type CharacterPreset } from "./characterPresets";
import { applyPreset } from "../../presets";
import {
    createLocomotionState, locomotionTuning, stepLocomotion, FACING_MODES, MOVE_DIR_SOURCES, MIN_DIRECTION_SPEED,
} from "../../control/locomotion";
import type {
    FacingMode, LocomotionSense, LocomotionState, LocomotionTuning, MoveDirSource,
} from "../../control/locomotion";
import { clearIntent, consumeRequest, createIntent, decayRequests, INTENT_REQUESTS } from "../../control/intent";
import type { ControlIntent } from "../../control/intent";
import type { ControllerNode } from "./controllerNode";
import { readDriveWithoutController } from "./controlLegacy";
import type { RigidBody } from "../../../physics/body";
import type { ColliderNode, ColliderShape } from "./colliderNode";
import { finiteOr, shortestAngle } from "../../math";
import { predictLocomotionPath, type PredictedPath } from "../../../animation/motion/trajectory";
import { avoidanceReach, clearOfMovingCircle, isWallAhead, steerClear, STEER_CLEAR_DEFAULTS, type MovingCircle } from "../../control/avoidance";

/** Heights over its feet it looks for walls at (the hips), and for the stairs those may be (above a step). */
const AVOID_HIP = 1, AVOID_LOW = 0.4;
/** Where across its width (in radii) the hip rays go: five, so a thin post does not slip between them. */
const AVOID_RAYS = [0, 0.5, -0.5, 1, -1] as const;
/** Seconds the side it went round something by is kept once the way ahead is clear again. */
const AVOID_SIDE_HOLD = 0.6;
/**
 * Metres round a person it keeps clear of: their shoulders and a hand's breadth more, so it passes someone with room
 * to spare rather than brushing them (and their capsule, rounder than they are, is not touched).
 */
const AVOID_PERSON_RADIUS = 0.45;

/** Seconds a turn under way takes to ease off when a reaction holds the character (CharacterNode.reactionHold). */
const HOLD_TURN_EASE = 0.06;
/**
 * Seconds over which its turning comes back after the animation carried it (a vault, a climb, a captured landing),
 * from TURN_EASE_FROM of its turn speed: it turns back to where it is aimed instead of spinning there.
 */
const TURN_EASE_AFTER_HOLD = 0.5, TURN_EASE_FROM = 0.15;
/**
 * Come down within reach of its ground probe while it walks (a landing at a run, a step down), it is put down on the
 * ground when further over it than GROUND_SNAP_GAP (world units), at no more than GROUND_SNAP_SPEED a second.
 */
const GROUND_SNAP_GAP = 0.02, GROUND_SNAP_SPEED = 4;

/**
 * What a character's reactions leave it of its control while a hit has its body (CharacterNode.reactionHold): the share
 * of its walk (`move`) and of its turning (`turn`) it has, 0 to 1, and a heading (world yaw, degrees) its facing
 * follows instead of the intent's, or null.
 */
export interface ReactionHold {
    move: number;
    turn: number;
    heading: number | null;
}

/**
 * A character: something that walks, turns and jumps because a driver told it to.
 *
 * This is `docs/scripting/samples/ThirdPersonPlayable.ts` promoted into the engine. It was a user script with
 * `Input.vector('Move')` wired into its `onUpdate`, which meant the behaviour was unreachable by anything
 * but a player — an NPC wanting the same locomotion had to fork it. Here the character reads a
 * {@link ControlIntent} and has no idea where it came from, so the same node walks under a keyboard, a
 * gamepad, a touch stick or a steering brain.
 *
 * Everything that decides anything lives in the pure `stepLocomotion`; this class is plumbing between it
 * and the node/physics surfaces — the same division `cameraRigMath.ts` has with `cameraRigNode.ts`.
 *
 * ## Who drives it
 *
 * A {@link ControllerNode} controls it and writes intent in the scene's control pass, before the node
 * loop. A script may also call {@link drive} from `onUpdate` to patch or replace that intent.
 *
 * An uncontrolled, unscripted Character is INERT: it never touches its own velocity, so introducing this
 * node type into an existing scene changes nothing. `driveWithoutController` opts out of that for a
 * character meant to be steered purely from script.
 *
 * ## Why locomotion runs in `update` and not `onUpdate`
 *
 * `attachClassScript` copies a script's prototype methods onto the node as OWN PROPERTIES, which shadows
 * a class method of the same name. Locomotion in `onUpdate` would therefore be silently disabled by any
 * script attached to a Character — the failure being a character that simply does not move, with nothing
 * to say why. `ModelNode.update` sets the precedent: call `super.update` (which runs the script's
 * `onUpdate`), then do the engine's own work.
 */
export class CharacterNode extends Node {
    /**
     * The body that moves this character: its Collider's (the Collider it stands in, holding its capsule).
     * A Character authors no shape of its own, so every body-derived reading on it -- `velocity`,
     * `isGrounded`, `groundNormal`, the measured motion -- and every write to `velocity` go to that body.
     */
    /**
     * This character's reactions (physics/reactive/): the ReactionController of the skinned model it is drawn
     * with — `this.reactions?.hit(...)`, `reactions.isDown`. Null without one.
     */
    public get reactions(): import('../../../physics/reactive/reactionController').ReactionController | null {
        return (this.scene?.physics as { reactionsFor?(n: Node): import('../../../physics/reactive/reactionController').ReactionController | null } | undefined)?.reactionsFor?.(this) ?? null;
    }

    public override get body(): RigidBody | null {
        for (let n = this.parent; n; n = n.parent) if (n.nodeType === 'collider') return n.ownBody;
        return this._body;
    }

    /**
     * Put the character at the WORLD point `position`, standing still, facing `yawDegrees` when given: a
     * respawn, a fast travel. What moves is its Collider, which is what physics moves -- moving the
     * Character itself would only slide it inside its capsule.
     */
    public teleport(position: ArrayLike<number>, yawDegrees?: number): this {
        const collider = this.collider;
        const mover = collider && collider !== this ? collider : this;
        // The Character's own offset in its Collider stays: the Collider goes where that puts the Character.
        const own = this.worldPosition, at = mover.worldPosition;
        mover.setWorldPosition([position[0] + at[0] - own[0], position[1] + at[1] - own[1], position[2] + at[2] - own[2]]);
        if (this.body) this.velocity = vec3.create();
        // A world heading: under a turned Collider (a placed copy's turn) a local yaw would face off by it.
        if (yawDegrees !== undefined) this.setWorldYaw(yawDegrees);
        mover.updateTransforms(mover.parent ? mover.parent.worldTransform : null);
        return this;
    }

    // ----- animator outputs ----------------------------------------------------------------------
    //
    // THESE THREE MUST STAY PLAIN FIELDS, never getter/setter pairs.
    //
    // `Animator._refreshVariableParams` reads a bound node property through
    // `Object.prototype.hasOwnProperty.call(node, name)`, which a prototype getter fails. A TS class
    // field compiles to a constructor assignment and so is an own property; converting one to an
    // accessor — which the house class style otherwise pushes toward — would silently break the
    // animation of every scene that binds to it, with no error anywhere. `tests/characterNode.test.ts`
    // pins the own-property check.

    /**
     * Travel direction relative to the BODY's facing, in DEGREES: 0 ahead, **-90 strafe right**,
     * +90 strafe left, ±180 back.
     *
     * Counter-clockwise, agreeing exactly with {@link Node.planarAngle}, so a blend space can bind to
     * either without its strafes mirroring. Bind it to a 2D Animation Field's X axis.
     */
    public moveDir: number = 0;

    /**
     * True from take-off until the feet are back down, and through a jump's wind-up before it. Bind to a `Jumping` bool
     * parameter.
     */
    public isJumping: boolean = false;

    /**
     * Which turn-in-place clip should play: 0 none, +1/+2 right 90°/180°, -1/-2 left.
     *
     * A clip SELECTOR, so its sign is the opposite of {@link moveDir}'s — see `locomotion.ts`. The
     * character never rotates itself for a turn-in-place; the clip's root motion does, and this only
     * holds the code until the body has caught up.
     */
    public turnRequest: number = 0;

    /**
     * Degrees the ground under it rises along the way it goes (the way it faces, standing): positive uphill,
     * negative downhill, 0 in the air. An own property each frame, so an animator parameter can bind to it (a motion
     * database's `slope` attribute matched against it picks uphill and downhill captures).
     */
    public groundSlope: number = 0;

    /**
     * True while it crouches: its capsule is {@link crouchCapsuleHeight} tall. Follows the intent's `crouch`, except that
     * it stays down while there is no room to stand up, and stands for a jump where there is. Bind to a `Crouching`
     * bool parameter. Set by the engine; runtime only.
     */
    public crouched: boolean = false;

    // ----- tuning (serialized, inspector-visible) -------------------------------------------------

    public walkSpeed: number = 1.5;
    public runSpeed: number = 4;
    /**
     * Metres a second it goes while its controller's Walk action is held (the intent's `walk`): a slow walk under its
     * usual pace, which a sprint never overrides. 0 (the default): it has no slow walk, and the action does nothing.
     */
    public slowWalkSpeed: number = 0;
    public jumpSpeed: number = 4;
    /**
     * Its jump's take-off speed while it sprints: a higher jump at a run than standing or at a jog (a high jump, where
     * the animation has one). 0 (the default): the same {@link jumpSpeed} at every pace.
     */
    public sprintJumpSpeed: number = 0;
    /** Degrees per second the body swings toward the aim WHILE MOVING. */
    public turnSpeed: number = 540;
    /** Degrees the aim may swing off the body before an idle turn-in-place fires. */
    public turnThreshold: number = 90;
    /** Degrees at which an in-progress turn-in-place clears. The release half of a hysteresis pair. */
    public turnReleaseAngle: number = 10;
    /** Seconds the aim must hold past the threshold before a 90 turn engages, so a sweep to 180 plays the 180. */
    public turnSettleSeconds: number = 0.12;
    /** Seconds the aim must hold past 135 degrees before the 180 turn engages. 0 engages it at once. */
    public turnSettleFarSeconds: number = 0;
    /**
     * Degrees a second a standing body turns toward the aim itself once a turn in place engages. 0 (the default)
     * leaves the turn to a turn-in-place clip's root motion; a motion-matched character, which has no such clips,
     * turns by this.
     */
    public turnInPlaceSpeed: number = 0;
    /**
     * With `facingMode` 'aim': sideways and backward speed as shares (0.1..1) of the speed ahead. A strafing person
     * steps sideways and backpedals slower than they go forward. 1 (the default) goes every way at the same speed.
     */
    public sideSpeed: number = 1;
    public backSpeed: number = 1;
    /**
     * Steer its walk clear of what is in its way (static walls and posts, and other characters while it walks):
     * the way it is driven if that is clear for {@link avoidReach} metres, else the nearest clear way either side, so
     * it passes a post on its open side and walks along a wall it meets at a slant. Its path prediction (motion
     * matching) bends the same way. Off by default.
     */
    public avoidObstacles: boolean = false;
    /** Metres of clear way ahead it wants before it stops steering. */
    public avoidReach: number = STEER_CLEAR_DEFAULTS.reach;
    /**
     * Seconds ahead it looks at the speed it goes: the clear way it wants grows to its speed times this, so a run
     * starts bending round a post or a person metres out, a curve to run (and for motion matching to match) rather
     * than a swerve at the last step. 0: {@link avoidReach} alone, at every speed.
     */
    public avoidLookAhead: number = 0.8;
    /** Below this speed (m/s) it steers round other characters as round posts; faster, it goes at them. */
    public avoidPeopleBelow: number = 2;
    /** Seconds of smoothing on {@link moveDir}, so a blend probe glides between strafes. */
    public directionSmoothing: number = 0.12;
    /** Units/s² the planar speed ramps at. 0 snaps, which is what a keyboard controller usually wants. */
    public acceleration: number = 0;
    /**
     * Units/s² it slows at when let go or asked the other way: a harder stop than it sets off with (its path ahead then
     * shows a hard stop, which a motion-matched character's stops are chosen by). 0 (the default): {@link acceleration}.
     */
    public brakingDeceleration: number = 0;
    /**
     * Per second: how fast a moving body's velocity turns toward a new direction, keeping its speed (a ground
     * friction; 8 is a typical value). 0 leaves turning to {@link acceleration}, which is slower and dips the speed.
     */
    public turnFriction: number = 0;
    /** What {@link moveDir} reads: the input's direction, or the body's actual travel. See `MoveDirSource`. */
    public moveDirSource: MoveDirSource = 'input';
    /**
     * Degrees: the steepest ground the character stands on without sliding down it. On ground up to this steep,
     * gravity only presses it into the ground (physics/slopeHold.ts), so it stands still, sets off, brakes and
     * climbs as on the flat; steeper ground it slides down. 0 turns the hold off.
     */
    public slopeLimit: number = 45;
    /**
     * Set by the animator while its state holds this character still (`AnimationState.holdMovement`): the
     * character then stops steering, and only root motion moves it. Runtime only, never saved.
     */
    public animationHold: boolean = false;
    /**
     * Set by its reactions while a hit has its body on its feet (ReactionController): how much of its walk and its
     * turning it has back (`move`, `turn`: 0 none, 1 all), and a heading its facing follows instead of the intent's
     * (degrees; its body's, while the body steps to stay up), or null. The reaction holds it a moment after a hit (a
     * flinch, before it can act) and while it steps, then hands it back. Null: its own. Runtime only, never saved.
     */
    public reactionHold: ReactionHold | null = null;
    /**
     * Set by the animator while a motion-matched vault or climb carries it (a 'traverse' motion state): its body out of
     * the way of collisions, at rest, placed by the frames. Runtime only, never saved.
     */
    public traverseHold: boolean = false;
    /**
     * The velocity (world) it leaves a traversal with, set by the animator as it lets go over a drop (a vault onto
     * lower ground): taken once as {@link traverseHold} ends, instead of standing still.
     */
    public traverseExitVelocity: [number, number, number] | null = null;
    /** Whether `traverseHold` has its body ghosted now, so letting go puts it back once. */
    private _traverseGhost = false;
    /** Seconds left of its turning coming back after a hold (see TURN_EASE_AFTER_HOLD). */
    private _turnEase = 0;
    /** 0..1 of steering authority while airborne. */
    public airControl: number = 1;
    /** Seconds after walking off an edge during which a jump still launches. */
    public coyoteSeconds: number = 0.12;
    /**
     * Seconds a jump request stays pending, so a press just before landing still fires. Read by whoever
     * RAISES the request — the controller — rather than by the locomotion step.
     */
    public jumpBufferSeconds: number = 0.15;
    /** Seconds after take-off during which the slope projection is suppressed. */
    public jumpLockoutSeconds: number = 0.15;
    /**
     * Seconds from a jump being asked for to the feet leaving the ground, for its animation to crouch and push off in:
     * it reads {@link isJumping} from the moment it starts winding up, and keeps going the way it went meanwhile. An
     * animation playing a captured wind-up may cut it shorter ({@link takeOffIn}). 0 (the default) leaves at once.
     */
    public jumpWindup: number = 0;
    /** Seconds left of a jump's wind-up (see {@link jumpWindup}); 0 when none is under way. */
    private _windup = 0;
    /** `aim` turns toward the intent's aim (a strafe character), `velocity` toward travel, `none` never. */
    public facingMode: FacingMode = 'aim';
    /**
     * Its facing while it sprints: `same` ({@link facingMode}, the default), or another, as a third-person character that
     * strafes facing the camera but turns to run where it sprints (`velocity`).
     */
    public sprintFacingMode: FacingMode | 'same' = 'same';
    /**
     * Metres it may fall below where it first stood before it is put back there, standing (a floor's edge it ran off,
     * a hole). 0 (the default): it falls as far as it falls.
     */
    public recoverBelow: number = 0;
    /**
     * Metres: the capsule's whole height while crouching (the intent's `crouch`). The Collider's capsule is
     * shortened to it with the feet where they were, and stands back up only where the standing capsule fits
     * under what is overhead. 0 (the default): this character never crouches, and its capsule never changes.
     */
    public crouchCapsuleHeight: number = 0;
    /** Its speed while crouching, as a share of the walk it would go at (a crouch never sprints). */
    public crouchSpeed: number = 0.5;
    /**
     * Whether locomotion runs with nothing controlling this character. False by default, so an
     * uncontrolled Character is inert and cannot fight physics for control of its own velocity.
     */
    public driveWithoutController: boolean = false;

    // ----- runtime state (never serialized) -------------------------------------------------------

    private readonly _intent: ControlIntent = createIntent();
    private _locomotion: LocomotionState = createLocomotionState();
    /** Its Collider's body is out of the world (ColliderNode.physicsEnabled off): carried, not walking. */
    private _riding: boolean = false;
    private _controller: ControllerNode | null = null;
    /** Something wrote intent this frame. Cleared after every step — see {@link drive}. */
    private _driven: boolean = false;
    /** A shove it walks out of (world m/s, flat), fading by half every `_knockHalfLife` seconds: see {@link knockback}. */
    private readonly _knock: [number, number, number] = [0, 0, 0];
    private readonly _knockApplied: [number, number, number] = [0, 0, 0];
    private _knockHalfLife = 0.35;
    private _warnedNoBody: boolean = false;
    private _warnedConstrained: boolean = false;
    private _warnedAnimatorAncestor: boolean = false;
    /** The standing capsule, as authored on the Collider, kept while crouched. */
    private _standing: { collider: ColliderNode; shape: ColliderShape } | null = null;

    // Scratch, to keep the per-frame path allocation-free. Static: only one character steps at a time.
    private static readonly _v0: vec3 = vec3.create();

    constructor(name: string, id: string = uuidv4()) {
        super(name, 'character', id);
    }

    // ----- the intent surface ---------------------------------------------------------------------

    /** This frame's intent. Read-only in spirit — it is overwritten every frame. */
    public get intent(): Readonly<ControlIntent> { return this._intent; }

    /**
     * The intent, MARKED FRESH: this character will act on it during this frame's update.
     *
     * What a controller writes through, and what a script calls from `onUpdate` to patch it. Marking is
     * what keeps an uncontrolled character inert rather than driving itself with a stale record.
     */
    public drive(): ControlIntent {
        this._driven = true;
        return this._intent;
    }

    /** The controller currently controlling this character, or null. Set by `ControllerNode.control`. */
    public get controller(): ControllerNode | null { return this._controller; }
    public get isControlled(): boolean { return this._controller !== null; }

    /**
     * Called by {@link ControllerNode} only. Not `control`'s inverse — a character never chooses its own
     * controller, so this is a back-pointer update rather than an operation.
     */
    public _setController(controller: ControllerNode | null): void {
        this._controller = controller;
    }

    /** The tuning as the pure step wants it. Rebuilt per frame: the fields are live and inspector-edited. */
    public get tuning(): LocomotionTuning {
        return locomotionTuning({
            walkSpeed: this.walkSpeed,
            runSpeed: this.runSpeed,
            jumpSpeed: this.takeOffSpeed,
            turnSpeed: this.turnSpeed,
            turnThreshold: this.turnThreshold,
            turnReleaseAngle: this.turnReleaseAngle,
            turnSettleSeconds: this.turnSettleSeconds,
            turnSettleFarSeconds: this.turnSettleFarSeconds,
            turnInPlaceSpeed: this.turnInPlaceSpeed,
            sideSpeed: this.sideSpeed,
            backSpeed: this.backSpeed,
            directionSmoothing: this.directionSmoothing,
            acceleration: this.acceleration,
            braking: this.brakingDeceleration,
            turnFriction: this.turnFriction,
            moveDirSource: this.moveDirSource,
            airControl: this.airControl,
            coyoteSeconds: this.coyoteSeconds,
            jumpLockoutSeconds: this.jumpLockoutSeconds,
            facingMode: this.isSprinting && this.sprintFacingMode !== 'same' ? this.sprintFacingMode : this.facingMode,
        });
    }

    // ----- what it is asked to do, for its animator -----------------------------------------------------
    //
    // What an animator's motion states choose by, as built-in values (animator.ts NODE_BUILTINS): its gait, which way
    // it is asked to go, a turn on the spot. Read from its intent and its locomotion, so a database of captures is
    // chosen from as the character moves, with nothing scripted in between.

    /**
     * What is in front of it to go over, the way it is driven (else the way it faces): a hop, a vault or a mantle, with
     * the target for its animator's 'traverse' state (`Animator.setMotionTarget`). Null when nothing is, or the physics
     * is not running. `further` looks that much past its reach for one coming up.
     */
    public findTraversal(options: TraversalOptions = {}, further = 0): TraversalFound | null {
        const physics = this._scene?.physics, body = this.body;
        if (!physics || !body) return null;
        const it = this._intent, m = Math.hypot(it.move[0], it.move[1]);
        let dx: number, dz: number;
        if (m > 0.2) {
            const b = it.basisYaw * Math.PI / 180, f = it.move[1] / m, r = it.move[0] / m;
            dx = Math.sin(b) * f - Math.cos(b) * r; dz = Math.cos(b) * f + Math.sin(b) * r;
        } else {
            const fw = this.worldForward, l = Math.hypot(fw[0], fw[2]) || 1;
            dx = fw[0] / l; dz = fw[2] / l;
        }
        const v = this.velocity;
        return findTraversal(physics, { position: this.worldPosition, direction: [dx, dz], body, speed: Math.hypot(v[0], v[2]) }, options, further);
    }

    /** How fast the jump it would make now goes up: {@link sprintJumpSpeed} sprinting where it has one, else {@link jumpSpeed}. */
    public get takeOffSpeed(): number {
        return this.isSprinting && this.sprintJumpSpeed > 0 ? this.sprintJumpSpeed : this.jumpSpeed;
    }

    /** Whether it is asked to move: the intent's move is off centre. */
    public get hasMoveInput(): boolean {
        return Math.hypot(this._intent.move[0], this._intent.move[1]) > 0.01;
    }

    /** Whether it walks slowly ({@link slowWalkSpeed}): asked to move with the Walk action held, standing (not crouched). */
    public get isWalking(): boolean {
        return this._intent.walk && this.slowWalkSpeed > 0 && !this.crouched && this.hasMoveInput;
    }

    /** Whether it sprints: asked to move with Sprint held, neither walking slowly nor crouched. */
    public get isSprinting(): boolean {
        return this._intent.sprint && !(this._intent.walk && this.slowWalkSpeed > 0) && !this.crouched && this.hasMoveInput;
    }

    /** Its gait as asked: 0 not moving, 1 a slow walk ({@link slowWalkSpeed}), 2 its usual pace, 3 a sprint. */
    public get gait(): number {
        return !this.hasMoveInput ? 0 : this.isWalking ? 1 : this.isSprinting ? 3 : 2;
    }

    /**
     * Degrees from the way it faces to the way it is asked to go, signed, positive to its left: 0 ahead, 90 left, -90
     * right, 180 back. 0 when it is not asked to move.
     */
    public get moveAngle(): number {
        const m = this._intent.move;
        if (Math.hypot(m[0], m[1]) <= 0.01) return 0;
        const asked = this._intent.basisYaw - Math.atan2(m[0], m[1]) * 180 / Math.PI;
        const f = this.worldForward;
        return shortestAngle(asked - Math.atan2(f[0], f[2]) * 180 / Math.PI);
    }

    /** The turn on the spot under way, as {@link turnRequest} names it: -1 / -2 left (90 / 180), 1 / 2 right, 0 none. */
    public get turnInPlace(): number {
        return this._locomotion.turning ? this._locomotion.turnCode : 0;
    }

    /** Jumps it has started (counting from 0): one more as each wind-up begins, or, without one, as it leaves the ground. */
    public jumpCount: number = 0;

    /** Its intent paced as it moves now: slower crouched or at a slow walk, never sprinting at either. */
    private _paced(intent: Readonly<ControlIntent>): Readonly<ControlIntent> {
        if (this.crouched) return { ...intent, sprint: false, speedScale: intent.speedScale * Math.max(0, this.crouchSpeed) };
        if (intent.walk && this.slowWalkSpeed > 0 && this.walkSpeed > 0)
            return { ...intent, sprint: false, speedScale: intent.speedScale * Math.min(1, this.slowWalkSpeed / this.walkSpeed) };
        return intent;
    }

    /** Live locomotion state — coyote time left, whether a turn is in progress. For the inspector readout. */
    public get locomotionState(): Readonly<LocomotionState> { return this._locomotion; }

    /**
     * Seconds until it leaves the ground on the jump it is winding up for ({@link jumpWindup}); 0 when none is. An
     * animation playing a captured wind-up sets it, shorter only, to leave the ground when its capture does. Runtime
     * only.
     */
    public get takeOffIn(): number { return this._windup; }
    public set takeOffIn(seconds: number) {
        if (this._windup > 0) this._windup = Math.max(1e-4, Math.min(this._windup, finiteOr(seconds, this._windup)));
    }

    /**
     * Where this character means to go, `times` seconds ahead: its locomotion step run forward on a copy of its
     * state with its intent as it is now (slower while crouched), in its own frame: x to its left, z ahead, in world
     * units, with the way it will face. What a motion-matching animator compares its database's paths against. An
     * animation hold does not stop it: the path is where the character is asked to go, not where it is let go.
     */
    public predictMotionPath(times: readonly number[]): PredictedPath | null {
        if (!this.body) return null;
        const intent = this._paced(this._intent);
        const steer = this.avoidObstacles ? (x: number, z: number, held: Readonly<ControlIntent>, t: number) => this._steerClear(held, x, z, false, 0, t) : undefined;
        return predictLocomotionPath(intent, this._sense(1 / 60), this.tuning, this._locomotion, times, 1 / 60, steer);
    }

    // ----- avoiding -------------------------------------------------------------------------------

    /** The side it turned to last (+1 left, -1 right), so it keeps to it in front of a post. */
    private _avoidSide: -1 | 0 | 1 = 0;
    /** Seconds since the way ahead was last blocked: the side is kept a moment past it, until the thing is passed. */
    private _avoidClearFor = 0;
    /** The steered direction it walks on now (world XZ, unit), eased toward each frame's choice. */
    private _avoidDir: [number, number] | null = null;
    /** Other characters near it this frame: where they stand, how wide, and how they move (world, per second). */
    private _avoidPeople: MovingCircle[] = [];
    private _avoidPeopleFrame = -1;
    /** Counts frames, for what is gathered once a frame. */
    private _avoidTick = 0;

    /**
     * `intent` steered clear of what is in the way, from `x`, `z` metres (world) off where the body stands, `t` seconds
     * from now (a path prediction's point: people are met where they will be by then). `live`: the frame's own
     * steering, eased over 0.12 s and remembered; else a path prediction's, taken as it is, on the side the live
     * steering keeps.
     */
    private _steerClear(intent: Readonly<ControlIntent>, x: number, z: number, live: boolean, delta: number, t = 0): Readonly<ControlIntent> {
        const physics = this._scene?.physics, body = this.body;
        const magnitude = Math.min(1, Math.hypot(intent.move[0], intent.move[1]));
        if (!physics || !body || magnitude < 1e-3) { if (live) this._avoidDir = null; return intent; }
        const b = intent.basisYaw * Math.PI / 180, sinB = Math.sin(b), cosB = Math.cos(b);
        const f = intent.move[1] / magnitude, r = intent.move[0] / magnitude;
        const dirX = sinB * f - cosB * r, dirZ = cosB * f + sinB * r;
        const foot = this._avoidFoot();
        if (!foot) return intent;
        const [fx, fy, fz, radius] = foot;
        const px = fx + x, pz = fz + z;
        const speed = (intent.sprint ? this.runSpeed : this.walkSpeed) * magnitude * finiteOr(intent.speedScale, 1);
        // The clear way it wants grows with its speed: at a run it starts round a post metres out.
        const reach = avoidanceReach(speed, this.avoidReach, finiteOr(this.avoidLookAhead, 0));
        // People walking on as they are: met where they will be when it gets to them (`t` along the path, then the
        // time to close the gap), and one walking out of the way blocks only until they are clear of it.
        const people = speed < this.avoidPeopleBelow ? this._peopleNear(fx, fz, reach + speed + 1.5) : [];
        const ignore = body;
        const from = vec3.create(), to = vec3.create();
        const probe = (dx: number, dz: number): number => {
            let clear = Infinity;
            // Five rays a body wide, at the hips: walls and posts (a lamp post fits between three), not the stairs or
            // the ramp it walks up.
            for (const side of AVOID_RAYS) {
                const ox = -dz * radius * side, oz = dx * radius * side;
                vec3.set(from, px + ox, fy + AVOID_HIP, pz + oz);
                vec3.set(to, from[0] + dx * (reach + radius), from[1], from[2] + dz * (reach + radius));
                const hit = physics.raycast(from, to, { ignore, groundOnly: true });
                // A surface that faces up is ground to walk on, not a wall.
                if (!hit || hit.normal[1] >= 0.5) continue;
                // Nor a riser of stairs: lower down, one much nearer.
                from[1] = to[1] = fy + AVOID_LOW;
                const low = physics.raycast(from, to, { ignore, groundOnly: true });
                if (!isWallAhead(AVOID_HIP - AVOID_LOW, hit.distance, low && low.normal[1] < 0.5 ? low.distance : null, this.slopeLimit)) continue;
                clear = Math.min(clear, Math.max(0, hit.distance - radius));
            }
            for (const p of people) clear = Math.min(clear, clearOfMovingCircle(px, pz, dx, dz, speed, radius, p, t));
            return clear;
        };
        // The prediction keeps to the side the live steering took, so the path it shows and the way it goes agree.
        const steered = steerClear(dirX, dirZ, probe, { ...STEER_CLEAR_DEFAULTS, reach }, this._avoidSide);
        let sx = steered.x, sz = steered.z;
        if (live) {
            if (steered.side !== 0) { this._avoidSide = steered.side; this._avoidClearFor = 0; }
            else if (steered.scale === 1) {
                // Clear ahead: the side is kept a moment, until what it went round is behind it, so a post passed
                // close is not then passed on the other side.
                this._avoidClearFor += delta;
                if (this._avoidClearFor > AVOID_SIDE_HOLD) this._avoidSide = 0;
            }
            // Eased: a choice made 15 degrees at a time would otherwise jerk the walk.
            const prev = this._avoidDir;
            if (prev && delta > 0) {
                const k = 1 - Math.exp(-delta / 0.12);
                sx = prev[0] + (sx - prev[0]) * k; sz = prev[1] + (sz - prev[1]) * k;
                const l = Math.hypot(sx, sz) || 1; sx /= l; sz /= l;
            }
            this._avoidDir = [sx, sz];
        }
        if (sx === dirX && sz === dirZ && steered.scale === 1) return intent;
        const nf = sx * sinB + sz * cosB, nr = -sx * cosB + sz * sinB;
        return { ...intent, move: [nr * magnitude, nf * magnitude], speedScale: finiteOr(intent.speedScale, 1) * steered.scale };
    }

    /** Where its feet are (the bottom of its capsule, world) and how wide it is, or null with no capsule. */
    private _avoidFoot(): [number, number, number, number] | null {
        const collider = this.collider as ColliderNode | null;
        const shape = collider?.shapes.find(s => s.type === 'capsule');
        if (!collider || !shape) return null;
        const m = collider.worldTransform, scale = collider.worldScale;
        const o = shape.offset ?? [0, 0, 0];
        const lx = o[0] ?? 0, ly = (o[1] ?? 0) - finiteOr(shape.height, 0) / 2, lz = o[2] ?? 0;
        const radius = finiteOr(shape.radius, 0.3) * (Math.max(Math.abs(scale[0]), Math.abs(scale[2])) || 1);
        return [m[0] * lx + m[4] * ly + m[8] * lz + m[12], m[1] * lx + m[5] * ly + m[9] * lz + m[13], m[2] * lx + m[6] * ly + m[10] * lz + m[14], radius];
    }

    /**
     * Other characters within `range` metres of (`x`, `z`), where they stand and how they move, gathered once a frame
     * (the first ask of the frame sets the range: the live steering's, from where the body stands, which covers the
     * path it predicts).
     */
    private _peopleNear(x: number, z: number, range: number): MovingCircle[] {
        const physics = this._scene?.physics;
        if (this._avoidTick === this._avoidPeopleFrame) return this._avoidPeople;
        this._avoidPeopleFrame = this._avoidTick;
        this._avoidPeople = [];
        if (!physics) return this._avoidPeople;
        const own = this.collider;
        const hits = physics.overlapSphere([x, this.worldPosition[1] + 1, z], range, { ignore: own ?? this });
        for (const h of hits) {
            const n = h.node;
            if (!n || n === own) continue;
            const isPerson = n instanceof CharacterNode || n.children.some(c => c instanceof CharacterNode);
            if (!isPerson) continue;
            const p = n.worldPosition, v = n.velocity;
            this._avoidPeople.push({ x: p[0], z: p[2], r: AVOID_PERSON_RADIUS, vx: finiteOr(v[0], 0), vz: finiteOr(v[2], 0) });
        }
        return this._avoidPeople;
    }

    // ----- the frame ------------------------------------------------------------------------------

    public update(delta: number, time: number): void {
        this._avoidTick++;
        // The script's onUpdate FIRST, so it can patch or replace the intent the controller wrote.
        super.update(delta, time);
        this._recoverFall();
        this._stepLocomotion(delta);
    }

    /** Where it first stood, for {@link recoverBelow}. Runtime only. */
    private _home: [number, number, number] | null = null;

    /** Fallen {@link recoverBelow} metres under where it first stood: put back there, still. */
    private _recoverFall(): void {
        if (!(this.recoverBelow > 0) || !this.body) return;
        const at = this.worldPosition;
        if (!this._home) { this._home = [at[0], at[1], at[2]]; return; }
        if (at[1] < this._home[1] - this.recoverBelow) this.teleport(this._home);
    }

    /**
     * Shove the character: `velocity` (world m/s; flat, its vertical part is dropped) added to its walk and fading
     * by half every `halfLife` seconds. Its locomotion neither brakes the shove nor carries it on (it steers its own
     * walk under it), so a character knocked back by a hit (its reactions' stagger) is carried, its legs on their
     * animation, and keeps its control. Shoves add up.
     */
    public knockback(velocity: ArrayLike<number>, halfLife = 0.35): void {
        this._knock[0] += velocity[0];
        this._knock[2] += velocity[2];
        this._knockHalfLife = Math.max(0.05, halfLife);
    }

    /** The shove it is walking out of now (world m/s): see {@link knockback}. */
    public get knockbackVelocity(): readonly number[] { return this._knock; }

    /**
     * Follow its body: the capsule moves after `target` (world x, z) over `tau` seconds instead of walking, whatever
     * its move asks; its facing, its aim and everything else go on. Its reactions ask this while it steps to keep its
     * balance (the body has its legs then). Null walks again.
     */
    public followBody(target: ArrayLike<number> | null, tau = 0.12): void {
        if (!target) { this._bodyFollowAt = null; return; }
        this._bodyFollowAt = [target[0], target[1]];
        this._bodyFollowTau = Math.max(0.02, tau);
    }

    /** Following its body (see {@link followBody}). */
    public get followingBody(): boolean { return this._bodyFollowAt !== null; }

    private _bodyFollowAt: [number, number] | null = null;
    /** Its facing's turn on its last step (degrees a second, signed; see reactionHold). */
    private _turnRate = 0;
    private _bodyFollowTau = 0.12;

    /** The flat velocity that takes the capsule after the body it follows, or null when it walks. */
    private _bodyFollowVelocity(): [number, number] | null {
        const f = this._bodyFollowAt;
        if (!f) return null;
        const p = this.worldPosition, k = 1 / this._bodyFollowTau;
        let vx = (f[0] - p[0]) * k, vz = (f[1] - p[2]) * k;
        const n = Math.hypot(vx, vz), most = 6;
        if (n > most) { vx *= most / n; vz *= most / n; }
        return [vx, vz];
    }

    private _stepLocomotion(delta: number): void {
        this._stepKnock(delta);
        this._stepLocomotionInner(delta);
        this.groundSlope = this._measureGroundSlope();
    }

    /** {@link groundSlope}: the ground normal's rise along the way it goes (its velocity, or its facing standing still). */
    private _measureGroundSlope(): number {
        if (!this.isGrounded) return 0;
        const n = this.groundNormal, v = this.velocity;
        let dx = v[0], dz = v[2];
        if (Math.hypot(dx, dz) < 0.2) { const f = this.worldForward; dx = f[0]; dz = f[2]; }
        const l = Math.hypot(dx, dz);
        if (l < 1e-6 || !(n[1] > 1e-3)) return 0;
        // Along d, the ground rises by -(n·d) / n.y per unit: the horizontal part of an up normal leans downhill.
        return Math.atan2(-(n[0] * dx + n[2] * dz) / l, n[1]) * 180 / Math.PI;
    }

    /** The shove fading; what of it went on the body last frame taken back first, what is left given now. */
    private _stepKnock(delta: number): void {
        const k = this._knock;
        if (k[0] === 0 && k[2] === 0) return;
        const f = Math.pow(0.5, Math.max(0, delta) / this._knockHalfLife);
        k[0] *= f; k[2] *= f;
        if (Math.hypot(k[0], k[2]) < 0.02) { k[0] = 0; k[2] = 0; }
    }

    /**
     * Its turning eases back in over half a second, from a little of its turn speed: after something else turned it
     * (a vault, a climb, a captured landing), it turns back to where it is aimed instead of spinning there at once.
     */
    public easeTurning(): void {
        this._turnEase = TURN_EASE_AFTER_HOLD;
    }

    private _stepLocomotionInner(delta: number): void {
        // Carried over an obstacle by its animation: no walking, no falling, nothing to bump into on the way.
        const body0 = this.body;
        if (this.traverseHold !== this._traverseGhost && body0) {
            this._traverseGhost = this.traverseHold;
            body0.simulatePhysics = !this.traverseHold;
            const exit = !this.traverseHold ? this.traverseExitVelocity : null;
            this.traverseExitVelocity = null;
            this.velocity = (exit ? [exit[0], exit[1], exit[2]] : [0, 0, 0]) as [number, number, number];
            if (!this.traverseHold) this.easeTurning();
        }
        if (this.traverseHold) {
            if (body0) this.velocity = [0, 0, 0] as [number, number, number];
            this._windup = 0;
            return;
        }
        // Carried with its body out of the world (a seat in a car): it neither walks nor falls, and nothing it was
        // asked before it sat down (a buffered jump) waits for it to stand up.
        if (this.collider?._bodySuspended) {
            if (!this._riding) {
                this._riding = true;
                this._locomotion = createLocomotionState();
                clearIntent(this._intent);
                for (const kind of INTENT_REQUESTS) this._intent.requests[kind] = 0;
                this.isJumping = false;
                this._windup = 0;
                this.turnRequest = 0;
                this._setCrouched(false);
            }
            this._driven = false;
            return;
        }
        if (this._riding) {
            // Back on its feet: a fresh start, not the step it was in when it sat down.
            this._riding = false;
            this._locomotion = createLocomotionState();
        }
        if (!this._driven && !this.driveWithoutController) {
            // Following its body (its reactions stepping), not walking: after the body, facing its way.
            const follow = this._bodyFollowVelocity();
            if (follow) {
                const v = this.velocity;
                this.velocity = [follow[0], v[1], follow[1]] as [number, number, number];
                const heading = this.reactionHold?.heading;
                if (heading !== null && heading !== undefined) this._faceHeldHeading(heading, delta);
                return;
            }
            // Not walking: the shove alone moves it, by how much it changed since last frame.
            const k = this._knock, a = this._knockApplied;
            if (k[0] !== a[0] || k[2] !== a[2]) {
                const v = this.velocity;
                this.velocity = [v[0] + k[0] - a[0], v[1], v[2] + k[2] - a[2]] as [number, number, number];
                a[0] = k[0]; a[2] = k[2];
            }
            return;
        }
        this._driven = false;

        const body = this.body;
        if (!body) {
            // In a Collider with no body built yet -- a scene being authored builds none -- there is nothing
            // to move and nothing wrong.
            if (!this._warnedNoBody && !this.collider) {
                this._warnedNoBody = true;
                Logger.warn(
                    `Character '${this._name}' is not in a Collider, so it cannot move. Put it under a ` +
                    `Collider with a capsule shape (friction 0 suits a character).`, 'Scene');
            }
            return;
        }

        // Crouching or standing up, before the step: a crouch is slower, never sprints, and stands for a jump.
        this._stepCrouch();
        // A jump wound up for: the step sees no request until the wind-up is over, then one it launches.
        const windup = this._stepWindup(delta);

        // Held by the animation: no move, stopped at once, facing left alone. The intent itself is untouched, so
        // a jump request still waits in it for when the hold ends.
        const held = this.animationHold;
        let intent: Readonly<ControlIntent> = held ? { ...this._intent, move: [0, 0] as [number, number], sprint: false }
            : this._paced(this._intent);
        if (windup !== 'none') intent = { ...intent, requests: { ...intent.requests, jump: windup === 'go' ? 1 : 0 } };
        let tuning = held ? { ...this.tuning, acceleration: 0, facingMode: 'none' as const } : this.tuning;
        // Held by its reactions (a flinch after a hit, a stagger): its walk and its turning scaled down to what it has
        // of them, its own braking bringing it to a stop. The intent itself is untouched: what it was asked to do it
        // does once the hold lets go.
        const hold = this.reactionHold;
        const move = hold ? Math.max(0, Math.min(1, finiteOr(hold.move, 1))) : 1;
        const turn = hold ? Math.max(0, Math.min(1, finiteOr(hold.turn, 1))) : 1;
        const heading = hold && hold.heading !== null && Number.isFinite(hold.heading) ? hold.heading : null;
        if (move < 1) intent = { ...intent, speedScale: finiteOr(intent.speedScale, 1) * move };
        if (turn < 1 || heading !== null) tuning = { ...tuning, turnSpeed: tuning.turnSpeed * turn };
        // Just let go by the animation: its turning comes back over a moment.
        if (this._turnEase > 0) {
            const u = 1 - this._turnEase / TURN_EASE_AFTER_HOLD, k = TURN_EASE_FROM + (1 - TURN_EASE_FROM) * u * u * (3 - 2 * u);
            tuning = { ...tuning, turnSpeed: tuning.turnSpeed * k, turnInPlaceSpeed: tuning.turnInPlaceSpeed * k };
            this._turnEase = Math.max(0, this._turnEase - Math.max(0, delta));
        }
        // The shove: taken out of the velocity the walk senses, put back on the one it gives.
        const k = this._knock, applied = this._knockApplied;
        let sense = this._sense(delta);
        if (applied[0] !== 0 || applied[2] !== 0) {
            const v = sense.velocity;
            sense = { ...sense, velocity: [v[0] - applied[0], v[1], v[2] - applied[2]] };
        }
        if (this.avoidObstacles && !held) intent = this._steerClear(intent, 0, 0, true, delta);
        const out = stepLocomotion(intent, sense, tuning, this._locomotion);
        this._locomotion = out.next;
        let yaw = out.yaw, turnRequest = out.turnRequest;
        if (turn < 1 || heading !== null) {
            // No turn in place under a hold: its clip would turn the body at the clip's own pace.
            if (turnRequest !== 0 || out.next.turning || out.next.turnPending > 0) {
                this._locomotion = { ...out.next, turning: false, turnCode: 0, turnPending: 0 };
                turnRequest = 0;
            }
            // Facing its body's heading (while the body steps), at no more than its own turn speed.
            if (heading !== null) {
                const diff = shortestAngle(heading - sense.bodyYaw), most = Math.max(0, this.turnSpeed) * Math.max(0, delta);
                yaw = shortestAngle(sense.bodyYaw + (Math.abs(diff) > most ? Math.sign(diff) * most : diff));
            } else if (delta > 0) {
                // A turn under way as the hold came on slows to a stop over HOLD_TURN_EASE, the way it was going: stopped
                // dead, the legs under the reacting body would whip its trunk round on the hips. None begins.
                const carry = this._turnRate * Math.exp(-delta / HOLD_TURN_EASE);
                const own = yaw === null ? 0 : shortestAngle(yaw - sense.bodyYaw);
                if (Math.abs(carry * delta) > Math.abs(own)) yaw = shortestAngle(sense.bodyYaw + carry * delta);
            }
        }
        // How fast it turned this frame (degrees a second, signed): what a hold eases off.
        this._turnRate = yaw !== null && delta > 0 ? shortestAngle(yaw - sense.bodyYaw) / delta : 0;
        applied[0] = k[0]; applied[2] = k[2];

        this.velocity = (k[0] !== 0 || k[2] !== 0
            ? [out.velocity[0] + k[0], out.velocity[1], out.velocity[2] + k[2]]
            : out.velocity) as [number, number, number];
        // Following its body (its reactions stepping to keep its balance): the walk turned it and aimed it, the body
        // moves it.
        const follow = this._bodyFollowVelocity();
        if (follow) this.velocity = [follow[0], this.velocity[1], follow[1]] as [number, number, number];
        if (!out.jumped && out.next.jumpLockout <= 0 && delta > 0) this._snapToGround(delta, sense.up);
        // On walkable ground, held there over the next step: never in the air, and not as it takes off (the jump
        // lockout), when gravity must have it all.
        if (this.slopeLimit > 0 && this.isGrounded && !out.jumped && out.next.jumpLockout <= 0)
            this._scene?.physics?.holdOnSlope(body, this.slopeLimit);
        // A WORLD yaw (it came from worldForward), so it is set in world space: under a turned parent a local
        // write would face the character off its path. `setWorldQuaternion` also turns the body, which the
        // physics solver has to agree with or the capsule slides while facing elsewhere.
        if (yaw !== null) this.setWorldQuaternion(quat.fromEuler(CharacterNode._yawQ, 0, yaw, 0));

        this.moveDir = out.moveDir;
        this.isJumping = out.isJumping || this._windup > 0;
        this.turnRequest = turnRequest;

        // The step never consumes the request — it only reports that it launched — so that it can stay a
        // pure function of its arguments. Consuming is the caller's half of that bargain.
        if (out.jumped) {
            consumeRequest(this._intent, 'jump');
            // A jump wound up for was counted as its wind-up began.
            if (windup !== 'go') this.jumpCount++;
        }
        decayRequests(this._intent, delta);
    }

    private static _yawQ = quat.create();

    /**
     * Put down on the ground it reads within its probe (its Collider's `groundProbeDistance`) but is still over: the
     * step walks it ALONG the ground, which on the flat takes away the fall it came down with, so a character landing
     * at a run would hang there, sinking by a frame's gravity a frame. Never while it goes up (a jump). A capsule
     * standing on a slope touches it off its middle, its lowest point over the ground below by r (1/cos - 1): only
     * a gap past that is one to come down.
     */
    private _snapToGround(delta: number, up: readonly [number, number, number]): void {
        if (!this.isGrounded) return;
        const gap = this.groundDistance;
        if (!(gap > GROUND_SNAP_GAP)) return;
        const collider = this.collider as ColliderNode | null;
        const capsule = collider?.shapes.find(s => s.type === 'capsule');
        if (!capsule) return;
        const n = this.groundNormal;
        const cos = Math.abs(n[0] * up[0] + n[1] * up[1] + n[2] * up[2]);
        if (cos < 0.5) return;
        // The radius as it is in the world: the Collider's own scale across.
        const w = collider!.worldTransform, scale = Math.hypot(w[0], w[1], w[2]) || 1;
        const rest = Math.max(0, finiteOr(capsule.radius, 0)) * scale * (1 / cos - 1);
        if (!(gap > rest + GROUND_SNAP_GAP)) return;
        const v = this.velocity;
        const along = v[0] * up[0] + v[1] * up[1] + v[2] * up[2];
        const want = -Math.min(GROUND_SNAP_SPEED, (gap - rest) / delta);
        if (along > 1e-3 || along <= want) return;
        const k = want - along;
        this.velocity = [v[0] + up[0] * k, v[1] + up[1] * k, v[2] + up[2] * k] as [number, number, number];
    }

    /**
     * The jump's wind-up ({@link jumpWindup}), before the step: 'wait' while it winds up (a jump asked for where it
     * could leave the ground starts one, the request taken), 'go' on the frame it is over, 'none' otherwise. A jump
     * that can no longer leave by then (it walked off an edge meanwhile, past its coyote time) is dropped by the step.
     */
    private _stepWindup(delta: number): 'none' | 'wait' | 'go' {
        if (this._windup > 0) {
            this._windup -= Math.max(0, delta);
            if (this._windup > 1e-6) return 'wait';
            this._windup = 0;
            return 'go';
        }
        if (!(this.jumpWindup > 0) || !(this._intent.requests.jump > 0)) return 'none';
        const state = this._locomotion;
        if (!(this.isGrounded || state.coyote > 0) || state.jumpLockout > 0) return 'none';
        consumeRequest(this._intent, 'jump');
        this._windup = this.jumpWindup;
        this.jumpCount++;
        return 'wait';
    }

    /** Turn its facing toward `heading` (world yaw, degrees) by no more than its turn speed over `delta`. */
    private _faceHeldHeading(heading: number, delta: number): void {
        const f = this.worldForward, bodyYaw = Math.atan2(f[0], f[2]) * 180 / Math.PI;
        const diff = shortestAngle(heading - bodyYaw), most = Math.max(0, this.turnSpeed) * Math.max(0, delta);
        const yaw = shortestAngle(bodyYaw + (Math.abs(diff) > most ? Math.sign(diff) * most : diff));
        this.setWorldQuaternion(quat.fromEuler(CharacterNode._yawQ, 0, yaw, 0));
    }

    // ----- crouching ------------------------------------------------------------------------------

    /** Down when the intent crouches, up when it does not (or asks for a jump) and there is room to stand. */
    private _stepCrouch(): void {
        const jump = this._intent.requests.jump > 0;
        const want = this.crouchCapsuleHeight > 0 && this._intent.crouch && !jump;
        if (want === this.crouched) return;
        if (want) { this._setCrouched(true); return; }
        // Standing up (let go, or a jump): only where the standing capsule fits. A jump with no room is dropped,
        // or it would launch the moment the character walked out from under the low ceiling.
        if (this._roomToStand()) this._setCrouched(false);
        else if (jump) consumeRequest(this._intent, 'jump');
    }

    /** Shorten the Collider's first capsule to {@link crouchCapsuleHeight}, feet kept, or put the authored one back. */
    private _setCrouched(down: boolean): void {
        if (down === this.crouched) return;
        if (!down) {
            this._standing?.collider.reshape(null);
            this._standing = null;
            this.crouched = false;
            return;
        }
        const collider = this.collider as ColliderNode | null;
        const index = collider ? collider.shapes.findIndex(s => s.type === 'capsule') : -1;
        if (!collider || index < 0) return;
        const shape = collider.shapes[index];
        const height = finiteOr(shape.height, 0), radius = finiteOr(shape.radius, 0);
        const crouch = Math.max(2 * radius, Math.min(height, this.crouchCapsuleHeight));
        if (!(crouch < height)) return;
        const offset = [shape.offset?.[0] ?? 0, (shape.offset?.[1] ?? 0) - (height - crouch) / 2, shape.offset?.[2] ?? 0];
        const shapes = collider.shapes.slice();
        shapes[index] = { ...shape, height: crouch, offset };
        this._standing = { collider, shape };
        collider.reshape(shapes);
        this.crouched = true;
    }

    /**
     * Whether the standing capsule fits where the character crouches: nothing it collides with in the part of it
     * above the crouched capsule (an exact test against boxes, spheres and capsules), and no mesh or landscape over
     * its head (rays up its middle and round its edge).
     */
    private _roomToStand(): boolean {
        const standing = this._standing, physics = this._scene?.physics;
        if (!standing || !physics) return true;
        const { collider, shape } = standing;
        const scale = collider.worldScale, m = collider.worldTransform;
        const sy = Math.abs(scale[1]) || 1, sr = Math.max(Math.abs(scale[0]), Math.abs(scale[2])) || 1;
        const height = finiteOr(shape.height, 0) * sy, radius = finiteOr(shape.radius, 0) * sr;
        const crouch = Math.max(2 * radius, Math.min(height, this.crouchCapsuleHeight * sy));
        // The capsule's bottom in world space (its offset through the Collider's transform), and the Collider's up.
        const o = shape.offset ?? [0, 0, 0];
        const lx = o[0] ?? 0, ly = (o[1] ?? 0) - finiteOr(shape.height, 0) / 2, lz = o[2] ?? 0;
        const foot = [
            m[0] * lx + m[4] * ly + m[8] * lz + m[12],
            m[1] * lx + m[5] * ly + m[9] * lz + m[13],
            m[2] * lx + m[6] * ly + m[10] * lz + m[14],
        ];
        const ul = Math.hypot(m[4], m[5], m[6]) || 1;
        const up = [m[4] / ul, m[5] / ul, m[6] / ul];
        const at = (h: number, dx = 0, dz = 0) => vec3.fromValues(foot[0] + up[0] * h + dx, foot[1] + up[1] * h, foot[2] + up[2] * h + dz);
        // A little narrower than the capsule, so a wall it is pressed against does not count as overhead.
        const r = radius * 0.9;
        if (physics.overlapCapsule(at(Math.max(r, crouch - r)), at(height - r), r, { ignore: collider, layerMask: collider.mask }).length)
            return false;
        const body = collider.ownBody;
        if (!body) return true;
        for (const [dx, dz] of [[0, 0], [r, 0], [-r, 0], [0, r], [0, -r]])
            if (physics.raycast(at(crouch - 0.05, dx, dz), at(height + 0.02, dx, dz), { ignore: body, collidingWith: body })) return false;
        return true;
    }

    /** Everything the world can say about this character this frame, as plain numbers. */
    private _sense(delta: number): LocomotionSense {
        const forward = this.worldForward;
        const velocity = this.velocity;
        const normal = this.groundNormal;
        const up = this._scene?.physics?.up ?? vec3.set(CharacterNode._v0, 0, 1, 0);
        return {
            dt: delta,
            // From worldForward, NEVER `rotation[1]`: the euler decomposition can only express |yaw| ≤ 90,
            // so reading the field folds past a quarter turn and the body snaps back mid-rotation.
            bodyYaw: Math.atan2(forward[0], forward[2]) * 180 / Math.PI,
            velocity: [velocity[0], velocity[1], velocity[2]],
            grounded: this.isGrounded,
            groundNormal: [normal[0], normal[1], normal[2]],
            up: [up[0], up[1], up[2]],
        };
    }

    // ----- lifecycle ------------------------------------------------------------------------------

    public onSpawn(): void {
        const body = this.body;
        if (!body) return;

        // The two setup mistakes that make a character look broken rather than misconfigured. Carried
        // over from the script this replaces, where they lived in its onStart.
        const factor = (body as any).linearFactor;
        if (!this._warnedConstrained && factor
            && (factor.x === 0 || factor.y === 0 || factor.z === 0)) {
            this._warnedConstrained = true;
            Logger.warn(
                `Character '${this._name}' has linearConstraints [${factor.x}, ${factor.y}, ${factor.z}] — ` +
                `a 0 locks that axis and blocks movement along it. Set it to [1, 1, 1] on its Collider.`,
                'Scene');
        }

        // Ordering hazard, and a subtle one. Root motion writes back into the body from the ANIMATOR,
        // which runs during the model node's update; a character root normally precedes its model child
        // in the breadth-first traversal, so locomotion happens first and the two compose. A character
        // placed BELOW an animated model inverts that, and the turn-in-place system — which reads the
        // body yaw that root motion produced — then trails by a frame.
        if (!this._warnedAnimatorAncestor && this._hasAnimatedAncestor()) {
            this._warnedAnimatorAncestor = true;
            Logger.warn(
                `Character '${this._name}' sits below an animated model. Root motion will be applied ` +
                `before its locomotion each frame, which makes turn-in-place lag. Put the Character at ` +
                `the root of the actor and the model underneath it.`, 'Scene');
        }
    }

    private _hasAnimatedAncestor(): boolean {
        let node: Node | null = this.parent;
        while (node) {
            if ((node as any).animator) return true;
            node = node.parent;
        }
        return false;
    }

    public onDespawn(): void {
        // Held keys and a half-finished turn must not survive a respawn; the controller's control does
        // (an id is authored state), so it is deliberately left alone here.
        this._locomotion = createLocomotionState();
        this._driven = false;
        this._setCrouched(false);
    }

    // ----- serialization ---------------------------------------------------------------------------

    /** Applies a preset by id (see CHARACTER_PRESETS) or a preset object. Returns false for an unknown id. */
    public applyPreset(idOrPreset: string | CharacterPreset): boolean {
        return applyPreset(this, CHARACTER_PRESETS, idOrPreset);
    }

    protected _serializePayload(): any {
        return {
            walkSpeed: this.walkSpeed,
            runSpeed: this.runSpeed,
            // Written only when set, so every scene saved before them reads back the same.
            ...(this.slowWalkSpeed > 0 ? { slowWalkSpeed: this.slowWalkSpeed } : {}),
            jumpSpeed: this.jumpSpeed,
            ...(this.sprintJumpSpeed > 0 ? { sprintJumpSpeed: this.sprintJumpSpeed } : {}),
            turnSpeed: this.turnSpeed,
            turnThreshold: this.turnThreshold,
            turnReleaseAngle: this.turnReleaseAngle,
            turnSettleSeconds: this.turnSettleSeconds,
            turnSettleFarSeconds: this.turnSettleFarSeconds,
            // Written only when set, so every scene saved before them reads back the same.
            ...(this.turnInPlaceSpeed > 0 ? { turnInPlaceSpeed: this.turnInPlaceSpeed } : {}),
            ...(this.sideSpeed < 1 || this.backSpeed < 1 ? { sideSpeed: this.sideSpeed, backSpeed: this.backSpeed } : {}),
            ...(this.avoidObstacles ? { avoidObstacles: true, avoidReach: this.avoidReach, avoidLookAhead: this.avoidLookAhead, avoidPeopleBelow: this.avoidPeopleBelow } : {}),
            directionSmoothing: this.directionSmoothing,
            acceleration: this.acceleration,
            ...(this.brakingDeceleration > 0 ? { brakingDeceleration: this.brakingDeceleration } : {}),
            turnFriction: this.turnFriction,
            moveDirSource: this.moveDirSource,
            slopeLimit: this.slopeLimit,
            airControl: this.airControl,
            coyoteSeconds: this.coyoteSeconds,
            jumpBufferSeconds: this.jumpBufferSeconds,
            jumpLockoutSeconds: this.jumpLockoutSeconds,
            // Written only when set, so every scene saved before it reads back the same.
            ...(this.jumpWindup > 0 ? { jumpWindup: this.jumpWindup } : {}),
            facingMode: this.facingMode,
            ...(this.sprintFacingMode !== 'same' ? { sprintFacingMode: this.sprintFacingMode } : {}),
            ...(this.recoverBelow > 0 ? { recoverBelow: this.recoverBelow } : {}),
            driveWithoutController: this.driveWithoutController,
            // Written only by a character that crouches, so every scene saved before it reads back the same.
            ...(this.crouchCapsuleHeight > 0 ? { crouchCapsuleHeight: this.crouchCapsuleHeight, crouchSpeed: this.crouchSpeed } : {}),
        };
    }

    public static parse(parent: Node, json: any) {
        const node = new CharacterNode(json.name, json.id);

        node.walkSpeed = finiteOr(json.walkSpeed, node.walkSpeed);
        node.runSpeed = finiteOr(json.runSpeed, node.runSpeed);
        node.slowWalkSpeed = Math.max(0, finiteOr(json.slowWalkSpeed, node.slowWalkSpeed));
        node.jumpSpeed = finiteOr(json.jumpSpeed, node.jumpSpeed);
        node.sprintJumpSpeed = Math.max(0, finiteOr(json.sprintJumpSpeed, node.sprintJumpSpeed));
        node.turnSpeed = finiteOr(json.turnSpeed, node.turnSpeed);
        node.turnThreshold = finiteOr(json.turnThreshold, node.turnThreshold);
        node.turnReleaseAngle = finiteOr(json.turnReleaseAngle, node.turnReleaseAngle);
        node.turnSettleSeconds = finiteOr(json.turnSettleSeconds, node.turnSettleSeconds);
        node.turnSettleFarSeconds = finiteOr(json.turnSettleFarSeconds, node.turnSettleFarSeconds);
        node.turnInPlaceSpeed = Math.max(0, finiteOr(json.turnInPlaceSpeed, node.turnInPlaceSpeed));
        node.sideSpeed = Math.min(1, Math.max(MIN_DIRECTION_SPEED, finiteOr(json.sideSpeed, node.sideSpeed)));
        node.backSpeed = Math.min(1, Math.max(MIN_DIRECTION_SPEED, finiteOr(json.backSpeed, node.backSpeed)));
        node.avoidObstacles = json.avoidObstacles === true;
        node.avoidReach = Math.max(0.1, finiteOr(json.avoidReach, node.avoidReach));
        node.avoidLookAhead = Math.max(0, finiteOr(json.avoidLookAhead, node.avoidLookAhead));
        node.avoidPeopleBelow = Math.max(0, finiteOr(json.avoidPeopleBelow, node.avoidPeopleBelow));
        node.directionSmoothing = finiteOr(json.directionSmoothing, node.directionSmoothing);
        node.acceleration = finiteOr(json.acceleration, node.acceleration);
        node.brakingDeceleration = Math.max(0, finiteOr(json.brakingDeceleration, node.brakingDeceleration));
        node.turnFriction = finiteOr(json.turnFriction, node.turnFriction);
        if ((MOVE_DIR_SOURCES as readonly string[]).includes(json.moveDirSource)) node.moveDirSource = json.moveDirSource;
        node.slopeLimit = Math.min(89, Math.max(0, finiteOr(json.slopeLimit, node.slopeLimit)));
        node.airControl = finiteOr(json.airControl, node.airControl);
        node.coyoteSeconds = finiteOr(json.coyoteSeconds, node.coyoteSeconds);
        node.jumpBufferSeconds = finiteOr(json.jumpBufferSeconds, node.jumpBufferSeconds);
        node.jumpLockoutSeconds = finiteOr(json.jumpLockoutSeconds, node.jumpLockoutSeconds);
        node.jumpWindup = Math.min(2, Math.max(0, finiteOr(json.jumpWindup, node.jumpWindup)));
        if ((FACING_MODES as readonly string[]).includes(json.facingMode)) node.facingMode = json.facingMode;
        if ((FACING_MODES as readonly string[]).includes(json.sprintFacingMode)) node.sprintFacingMode = json.sprintFacingMode;
        node.recoverBelow = Math.max(0, finiteOr(json.recoverBelow, node.recoverBelow));
        node.driveWithoutController = readDriveWithoutController(json) ?? node.driveWithoutController;
        node.crouchCapsuleHeight = Math.max(0, finiteOr(json.crouchCapsuleHeight, node.crouchCapsuleHeight));
        node.crouchSpeed = Math.max(0, finiteOr(json.crouchSpeed, node.crouchSpeed));

        // _commonParse adds the node to its parent — do not addChild again.
        Node.finishParse(node, parent, json);
    }
}
