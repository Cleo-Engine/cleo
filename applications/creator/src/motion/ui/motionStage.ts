import {
  TextureManager,
  AnimatedModel, DirectionalLight, Geometry, Loader, Material, Model, ModelNode, Node,
  type CleoEngine, type LightNode, type Scene,
} from 'cleo';
import { mat4, quat, vec3 } from 'gl-matrix';
import { FaceNode } from 'cleo/core/scene/nodes/faceNode';
import { aimSun } from '../../fx/ui/fxPreview';
import { bakePose, type BakedClip } from '../bakeMotion';
import type { MotionPose } from '../motionDoc';
import { buildRig, type MotionRig, type SkinLike, type SlotOverrides } from '../motionRig';
import { parseRigged, type RiggedPart } from '../../core/riggedImport';
import type { Animation, Skin } from 'cleo/animation/animatedModel';
import type { RigPart } from '../rig/bake';

/** A character being rigged, as the stage shows it (`MotionStage.loadRigging`). */
export interface RiggingBuild {
  parts: RigPart[];
  /** The parse's materials, by a part's `materialIndex`. */
  materials: Material[];
  /** The file's names for them, by the same index. */
  materialNames?: (string | undefined)[];
  min: [number, number, number];
  max: [number, number, number];
  /** Once there is a skeleton: the skin, and each part's joint streams (4 indices and 4 weights per vertex). */
  skin?: Skin;
  joints?: { indices: Float32Array; weights: Float32Array }[];
  slots?: SlotOverrides;
}

// The Motion Creator's preview stage: the character on a floor under the sun, playing whatever the panels
// last baked -- the whole motion, or one pose held while it is being edited. The clip goes through the
// engine's own animator, the same path Studio and a published application play it with.
//
// Every frame (its own rAF) it also carries the character's unskinned parts with the bones they hang
// from. The skeleton over the character -- the handles you pose it by -- is the puppet layer's
// (PuppetLayer.tsx), drawn above the reference video, from the joints this stage reports.

const PREFIX = 'Motion stage · ';

/**
 * The character's face on the stage: plays the face curves a motion's clip carries (Reference ▸ Face) on the
 * character's own morphs and bones. It neither blinks nor looks around by itself: what shows is the motion's.
 */
const stageFace = () => new FaceNode(PREFIX + 'face', { blink: false, eyeMovement: false });
const CLIP = 'motion';

/**
 * The default subject: the mannequin (Mixamo naming, the rig the Valley characters retarget from). It ships with the
 * Creator (public/assets), on its own base: /creator/ inside Studio, / on its own site.
 */
export const MANNEQUIN_URL = `${import.meta.env.BASE_URL}assets/mannequin.gltf`;

export interface MotionStageSettings {
  grid: boolean;
  ground: boolean;
  /** Draw the figure's handles over the character (and pose it by them). */
  skeleton: boolean;
  /** Advanced: off, a dragged joint goes exactly where it is pulled and the bone above stretches. */
  keepLengths: boolean;
  /** Advanced: bones above a dragged joint that bend (0: the puppet's own way of pulling each handle). */
  chain: number;
  /** Drags keep to the natural limits: elbows and knees one way, the spine and neck only so far. */
  limits: boolean;
  /** What a hips drag does with feet that are not pinned: ask after each drag, keep them planted, or move them. */
  hipsFeet: 'ask' | 'planted' | 'body';
  /** Handles on the fingers and every other small joint too. */
  details: boolean;
  sunYaw: number;
  sunElevation: number;
  /** How the reference video is drawn: not at all, over the 3D view, or behind the character. */
  refMode: ReferenceMode;
  /** The video's opacity over the 3D view (Over). */
  refOpacity: number;
  /** Over, as the difference of the two pictures: where the pose matches the video, it goes dark. */
  refDifference: boolean;
  /** Mirrored left to right (filmed the other way round). */
  refFlip: boolean;
  /** Darken the viewport outside the video's frame. */
  refGate: boolean;
  /** Play the video's sound while the timeline plays near real speed. */
  refSound: boolean;
  /** Keys snap to the video's own frames (else to the bake rate). */
  refSnap: boolean;
  /** The width the video is decoded at for the viewport, pixels (0: its own). */
  refProxy: number;
  /** How readily the analysis offers key-pose candidates (0..1: fewer, surer ones to more). */
  refKeySensitivity: number;
  /** Draw the analysis's subject box over the video. */
  refShowBox: boolean;
  /** Zoom the video onto the subject: not at all, the box it never leaves, or following it. */
  refCrop: 'none' | 'union' | 'follow';
  /** Map mode: the share of the viewport the figure takes, the video the rest (0.25..0.75). */
  mapSplit: number;
  /** Fit: first place the whole figure (where it stands, how far, which way it faces) from its trunk's links. */
  fitPlaceBody: boolean;
  /** The face video beside the character's head (Face ▸ Show), how large (times the head's height), on which side. */
  facePicture: boolean;
  facePictureSize: number;
  facePictureSide: 'auto' | 'left' | 'right';
  /** The face video's sound while the motion plays. */
  faceSound: boolean;
}

export type ReferenceMode = 'off' | 'over' | 'behind';

export const DEFAULT_MOTION_STAGE: MotionStageSettings = {
  grid: true, ground: true, skeleton: true, keepLengths: true, chain: 0, limits: true, hipsFeet: 'ask', details: false, sunYaw: 35, sunElevation: 40,
  refMode: 'over', refOpacity: 0.5, refDifference: false, refFlip: false, refGate: true, refSound: true, refSnap: true, refProxy: 720,
  refKeySensitivity: 0.5, refShowBox: false, refCrop: 'none', mapSplit: 0.5, fitPlaceBody: true,
  facePicture: true, facePictureSize: 1.6, facePictureSide: 'auto', faceSound: true,
};

export class MotionStage {
  private ground: ModelNode | null = null;
  private root: Node | null = null;
  private models: { node: ModelNode; model: AnimatedModel }[] = [];
  /** Unskinned parts under a bone: the joint they follow and their offset from it at rest. */
  private attached: { node: ModelNode; joint: number; offset: mat4 }[] = [];
  /** Models this stage made for a character being rigged, released when they are replaced. */
  private owned: (Model | AnimatedModel)[] = [];
  /**
   * Every part of the character, with the material the file gave it and the file's name for that material: what a
   * character's Material assets go on (`wear`).
   */
  public parts: { node: ModelNode; fileMaterial: Material; materialName?: string }[] = [];
  /** The textures the character's own file registered: released with it. */
  private ownTextures: string[] = [];
  /** The character's display scale: 0.01 for a model authored in centimetres, else 1 (see `load`). */
  public displayScale = 1;
  /** The character's face on the stage (it plays the motion's face curves; Face ▸ Live writes it each frame). */
  public faceNode: FaceNode | null = null;
  private raf = 0;
  private readonly machined = new WeakSet<object>();
  /** The skin as the engine holds it, for the export's source skeleton. */
  public skin: SkinLike | null = null;
  public rig: MotionRig | null = null;
  /** The character's extent at rest, in the scene (after the display scale): for framing. */
  public bounds: { size: [number, number, number]; floor: [number, number, number] } | null = null;
  private readonly saved: { sunIntensity: number | null; sunRotation: vec3 | null; ambient: vec3; animations: boolean };
  /**
   * Called first every frame with the seconds since the last: the workspace's clock (the transport) moves,
   * seeks the character and hands the reference video its frame here, so the pose, the skeleton drawn over
   * it and the video frame all land on the same render.
   */
  public onTick: ((dt: number) => void) | null = null;

  constructor(private engine: CleoEngine, private world: Scene, private sun: LightNode | null) {
    const light = sun?.light as DirectionalLight | undefined;
    this.saved = { sunIntensity: light ? light.intensity : null, sunRotation: sun ? vec3.clone(sun.rotation) : null, ambient: vec3.clone(world.ambientLight),
                   animations: world.animationsEnabled !== false };
    // The Creator's scene is an authoring scene, which holds skinned meshes still; this stage plays them.
    world.animationsEnabled = true;
    let last = 0;
    const frame = (now: number) => {
      const dt = last ? Math.min(0.25, (now - last) / 1000) : 0;
      last = now;
      try { this.onTick?.(dt); } catch (e) { console.error(e); }
      this.tick();
      this.raf = requestAnimationFrame(frame);
    };
    this.raf = requestAnimationFrame(frame);
  }

  private lastSettings: MotionStageSettings | null = null;
  private floorSuppressed = false;

  /**
   * Hide the floor whatever the settings say: the reference video is drawn BEHIND the character, where no
   * geometry is, and a floor would cover the filmed ground.
   */
  setFloorSuppressed(on: boolean): void {
    if (on === this.floorSuppressed) return;
    this.floorSuppressed = on;
    if (this.lastSettings) this.apply(this.lastSettings);
  }

  apply(s: MotionStageSettings): void {
    this.lastSettings = s;
    if (this.sun) {
      aimSun(this.sun, { lightYaw: s.sunYaw, lightElevation: s.sunElevation });
      (this.sun.light as DirectionalLight).intensity = 60000;
    }
    this.world.ambientLight = vec3.fromValues(8000, 8000, 8000);
    this.engine.renderer.setGridVisible(s.grid);
    const ground = s.ground && !this.floorSuppressed;
    if (ground && !this.ground) {
      this.ground = new ModelNode(PREFIX + 'ground', new Model(Geometry.Plane(30, 30), Material.PBR({ baseColor: [0.32, 0.31, 0.29], roughness: 0.95 })));
      this.world.addNode(this.ground);
    } else if (!ground && this.ground) {
      this.world.removeNode(this.ground);
      this.ground = null;
    }
  }

  /**
   * Load the character -- the mannequin, or an uploaded Character's files -- in place of the one shown, and
   * read its skeleton. Every part is shown: the skinned meshes, and the unskinned ones (eyes, hair, armour,
   * a held prop), which then follow the bone they hang from.
   */
  async load(source: string | File[] = MANNEQUIN_URL, slots?: SlotOverrides): Promise<MotionRig> {
    const before = new Set(TextureManager.Instance.textures.keys());
    const loaded: RiggedPart[] = typeof source === 'string'
      ? await Loader.loadAnimatedModelsFromPath(source)
      : (await parseRigged(source)).models;
    this.clear();
    this.ownTextures = [...TextureManager.Instance.textures.keys()].filter(id => !before.has(id));
    const skin = (loaded.find(l => (l.model as AnimatedModel).skin)?.model as AnimatedModel | undefined)?.skin;
    if (!skin) throw new Error('This model has no skeleton, so it cannot be posed: rig it first (in Rig mode), then add it again.');
    const root = new Node(PREFIX + 'character');
    for (const { name, model, transform, bone, materialName } of loaded) {
      const node = new ModelNode(name, model);
      this.parts.push({ node, fileMaterial: model.material, ...(materialName ? { materialName } : {}) });
      if (transform) {
        node.setPosition(transform.translation as unknown as vec3);
        node.setQuaternion(transform.rotation as unknown as quat);
        node.setScale(transform.scale as unknown as vec3);
      }
      root.addChild(node);
      if ((model as AnimatedModel).skin) this.models.push({ node, model: model as AnimatedModel });
      const joint = bone ? jointOf(skin, bone.node, bone.name) : -1;
      if (bone && joint >= 0) this.attached.push({ node, joint, offset: mat4.clone(bone.offset as unknown as mat4) });
    }
    root.addChild(this.faceNode = stageFace());
    this.world.addNode(root);
    this.root = root;
    this.skin = skin as unknown as SkinLike;
    this.rig = buildRig(this.skin, slots);
    // A model authored in centimetres (many exports converted from FBX, without an armature scale)
    // would stand a hundred metres tall here: shown at a hundredth. Display only -- poses, the bake and
    // the export stay in the model's own units.
    const lo = [0, 1, 2].map(k => Math.min(...this.rig!.restModel.pos.map(p => p[k])));
    const hi = [0, 1, 2].map(k => Math.max(...this.rig!.restModel.pos.map(p => p[k])));
    const unit = Math.max(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]) > 20 ? 0.01 : 1;
    root.setScale([unit, unit, unit]);
    this.displayScale = unit;
    // Joints stop at the wrists and the head's base: pad to the skin's likely extent.
    const pad = (k: number) => (hi[k] - lo[k]) * unit * 1.15 + 0.2;
    this.bounds = { size: [pad(0), pad(1), pad(2)], floor: [(lo[0] + hi[0]) / 2 * unit, lo[1] * unit, (lo[2] + hi[2]) / 2 * unit] };
    return this.rig;
  }

  /**
   * Show a character being rigged here (rig/bake.ts parts, already in metres, Y up, facing +Z): static models
   * until it has a skeleton, then skinned by `build.skin` with each part's joint streams -- a figure the rest of
   * the Motion Creator poses like any other. Returns the rig, or null while there is no skeleton.
   */
  loadRigging(build: RiggingBuild): MotionRig | null {
    this.clear();
    const root = new Node(PREFIX + 'character');
    const skinned = !!build.skin && build.joints?.length === build.parts.length;
    build.parts.forEach((part, i) => {
      const geometry = new Geometry(part.positions, part.normals, part.uvs, part.tangents, part.bitangents, part.indices);
      if (part.lightmapUVs) geometry.setLightmapUVs(part.lightmapUVs);
      const material = build.materials[part.materialIndex] ?? Material.PBR({});
      const model = skinned
        ? new AnimatedModel(geometry, material, build.skin!, build.joints![i].indices, build.joints![i].weights, [])
        : new Model(geometry, material);
      const node = new ModelNode(part.name, model);
      const materialName = build.materialNames?.[part.materialIndex];
      this.parts.push({ node, fileMaterial: material, ...(materialName ? { materialName } : {}) });
      root.addChild(node);
      this.owned.push(model);
      this.rigging.push({ node, model, geometry, part });
      if (skinned) this.models.push({ node, model: model as AnimatedModel });
    });
    root.addChild(this.faceNode = stageFace());
    this.world.addNode(root);
    this.root = root;
    this.displayScale = 1;
    this.skin = skinned ? build.skin as unknown as SkinLike : null;
    this.rig = this.skin ? buildRig(this.skin, build.slots) : null;
    const [lo, hi] = [build.min, build.max];
    const pad = (k: number) => (hi[k] - lo[k]) * 1.1 + 0.2;
    this.bounds = { size: [pad(0), pad(1), pad(2)], floor: [(lo[0] + hi[0]) / 2, lo[1], (lo[2] + hi[2]) / 2] };
    return this.rig;
  }

  /**
   * Dress the character: each part whose file material is named in `byName` wears that material (the same object
   * for every part that names it, so an edit shows on all of them); the others wear the file's own again.
   */
  wear(byName: ReadonlyMap<string, Material>): void {
    for (const p of this.parts) {
      const model = p.node.model as Model | null;
      if (!model) continue;
      const want = (p.materialName ? byName.get(p.materialName) : undefined) ?? p.fileMaterial;
      if (model.material !== want) model.material = want;
    }
  }

  private swatch: { node: ModelNode; model: Model } | null = null;

  /**
   * A sphere beside the figure wearing `material` (null: none): what the Material tab edits when the material is not
   * one the character wears. Returns its node.
   */
  showSwatch(material: Material | null): ModelNode | null {
    if (!material) {
      if (this.swatch) {
        const gone = this.swatch;
        this.world.removeNode(gone.node);
        this.swatch = null;
        requestAnimationFrame(() => requestAnimationFrame(() => gone.model.dispose()));
      }
      return null;
    }
    if (!this.swatch) {
      const model = new Model(Geometry.Sphere(48, 0.25), material);
      const node = new ModelNode(PREFIX + 'swatch', model);
      this.world.addNode(node);
      this.swatch = { node, model };
    }
    const b = this.bounds;
    this.swatch.node.setPosition(b ? [b.floor[0] + b.size[0] / 2 + 0.35, b.floor[1] + 1.2, b.floor[2]] : [0.9, 1.2, 0]);
    this.swatch.model.material = material;
    return this.swatch.node;
  }

  /** The character's parts as nodes, by part (rigging only). */
  partNodes(): ModelNode[] { return this.rigging.map(p => p.node); }

  /** The parts of a character being rigged, with their heat twins while the weights are shown. */
  private rigging: { node: ModelNode; model: Model | AnimatedModel; geometry: Geometry; part: RigPart;
                     heat?: { node: ModelNode; model: AnimatedModel; geometry: Geometry } }[] = [];

  /**
   * Show the weights (null: the model again): each skinned part drawn by a twin that shares its skin and weights,
   * coloured by `uvs` (one per vertex, its u reading `material`'s ramp). The twins pose with the figure.
   */
  setHeat(heat: { uvs: Float32Array[]; material: Material } | null): void {
    for (const p of this.rigging) {
      if (p.heat) {
        this.root?.removeChild(p.heat.node);
        this.models = this.models.filter(m => m.node !== p.heat!.node);
        const gone = p.heat.model;
        requestAnimationFrame(() => requestAnimationFrame(() => gone.dispose()));
        p.heat = undefined;
      }
      p.node.visible = true;
    }
    if (!heat || !this.root) return;
    this.rigging.forEach((p, i) => {
      const display = p.model as AnimatedModel;
      if (!display.skin || !display.jointIndices || !display.jointWeights) return;
      const geometry = new Geometry(p.part.positions, p.part.normals, heat.uvs[i], new Float32Array(0), new Float32Array(0), p.part.indices, false);
      const model = new AnimatedModel(geometry, heat.material, display.skin, Float32Array.from(display.jointIndices), Float32Array.from(display.jointWeights), []);
      const node = new ModelNode(`${p.part.name} · weights`, model);
      this.root!.addChild(node);
      p.node.visible = false;
      p.heat = { node, model, geometry };
      this.models.push({ node, model });
    });
    if (this.lastClip) this.show(this.lastClip.clip, this.lastClip.loop, this.lastClip.time);
  }

  /** Whether the weights are shown (setHeat). */
  hasHeat(): boolean { return this.rigging.some(p => p.heat); }

  /** A part's heat colours (and its weights, when they changed) put on its twin at once, as a brush paints. */
  updateHeat(part: number, uvs: Float32Array, joints?: { indices: Float32Array; weights: Float32Array }): void {
    const p = this.rigging[part], h = p?.heat;
    if (!h) return;
    h.geometry.uvs.set(uvs);
    h.node.initializeModel();
    if (joints) h.model.setJointWeights(joints.indices, joints.weights, 0);
  }

  /** Every part's weights changed in place (a stroke ended): the shown models take them without being rebuilt. */
  updateJoints(joints: { indices: Float32Array; weights: Float32Array }[]): void {
    this.rigging.forEach((p, i) => {
      const j = joints[i];
      if (!j) return;
      if (p.model instanceof AnimatedModel && p.model.jointIndices?.length === j.indices.length) p.model.setJointWeights(j.indices, j.weights, 0);
      if (p.heat && p.heat.model.jointIndices?.length === j.indices.length) p.heat.model.setJointWeights(j.indices, j.weights, 0);
    });
  }

  /** The model the pose is read from: the first one drawn (a heat twin while the weights are shown). */
  private body(): { node: ModelNode; model: AnimatedModel } | undefined {
    return this.models.find(m => m.node.visible) ?? this.models[0];
  }

  /** The skinning matrix of every joint right now (joint global x inverse bind, 16 each): the pose on screen. */
  skinningMatrices(): Float32Array | null {
    const body = this.body();
    const animator = body?.node.animator, skin = body?.model.skin as Skin | undefined;
    if (!animator || !skin) return null;
    const out = new Float32Array(skin.joints.length * 16);
    const m = mat4.create();
    skin.joints.forEach((j, i) => {
      const jm = animator.getJointModelMatrix(i);
      if (jm) mat4.multiply(m, jm as mat4, j.inverseBindMatrix); else mat4.identity(m);
      out.set(m, i * 16);
    });
    return out;
  }

  /** Take the character off the stage; the models it made are let go a few frames on (a frame in flight may still draw them). */
  private clear(): void {
    if (this.root) this.world.removeNode(this.root);
    this.root = null;
    this.models = [];
    this.attached = [];
    this.parts = [];
    const textures = this.ownTextures;
    this.ownTextures = [];
    const gone = [...this.owned, ...this.rigging.flatMap(p => (p.heat ? [p.heat.model] : []))];
    this.owned = [];
    this.rigging = [];
    this.lastClip = null;
    if (gone.length || textures.length) requestAnimationFrame(() => requestAnimationFrame(() => {
      for (const m of gone) m.dispose();
      for (const id of textures) TextureManager.Instance.removeTexture(id);
    }));
  }

  /** The clip last shown, so models made after it (the heat twins) show it too. */
  private lastClip: { clip: BakedClip; loop: boolean; time?: number } | null = null;

  /** Play a baked clip on every part of the character, from the start (or held at `time`). */
  show(clip: BakedClip, loop: boolean, time?: number): void {
    this.lastClip = { clip, loop, time };
    for (const { node, model } of this.models) {
      const animator = node.animator;
      if (!animator) continue;
      model.removeAnimation(CLIP);
      model.addAnimation({ ...(clip as any), name: CLIP });
      this.machine(animator);
      animator.playAnimationByName(CLIP, loop, false);
      if (time !== undefined) { animator.pause(); animator.seek(time); }
    }
  }

  /**
   * An animator with neither a state machine nor trigger mappings drops to the bind pose every frame; one
   * state playing the clip is what keeps it playing.
   */
  private machine(animator: NonNullable<ModelNode['animator']>): void {
    if (this.machined.has(animator)) return;
    animator.setStateMachine({ parameters: [], states: [{ name: CLIP, clipName: CLIP, loop: true, speed: 1 } as any], transitions: [], events: [] });
    this.machined.add(animator);
  }

  /** The clips the character's own file carries (not the preview's). */
  sourceAnimations(): Animation[] {
    return (this.models[0]?.model.animations ?? []).filter(a => a.name !== CLIP);
  }

  /** Play one of the file's own clips, looping (or held at `time`). */
  playSource(name: string, time?: number): void {
    for (const { node } of this.models) {
      const animator = node.animator;
      if (!animator) continue;
      this.machine(animator);
      animator.playAnimationByName(name, true, false);
      if (time !== undefined) { animator.pause(); animator.seek(time); }
    }
  }

  play(): void { for (const { node } of this.models) node.animator?.play(); }
  pause(): void { for (const { node } of this.models) node.animator?.pause(); }
  seek(t: number): void { for (const { node } of this.models) { node.animator?.pause(); node.animator?.seek(t); } }
  /** The clip's playhead, seconds. */
  time(): number { return this.models[0]?.node.animator?.currentTime ?? 0; }
  playing(): boolean { return !!this.models[0]?.node.animator?.isPlaying; }

  /** Rebuild the rig with the user's slot mapping, on the skeleton already loaded. */
  remap(slots?: SlotOverrides): MotionRig | null {
    if (!this.skin) return null;
    this.rig = buildRig(this.skin, slots);
    return this.rig;
  }

  /** Every joint's position in the scene right now, by bone name: the pose on screen (Match pose pins them). */
  jointWorld(): Map<string, vec3> {
    const out = new Map<string, vec3>();
    const body = this.body();
    const animator = body?.node.animator;
    const skin = body?.model.skin as Skin | undefined;
    if (!body || !animator || !skin) return out;
    const nodeWorld = body.node.worldTransform as unknown as mat4;
    skin.joints.forEach((j, i) => {
      const name = skin.nodeNames?.get(j.nodeIndex);
      const jm = animator.getJointModelMatrix(i);
      if (!name || !jm) return;
      const w = mat4.multiply(mat4.create(), nodeWorld, jm as mat4);
      out.set(name, vec3.fromValues(w[12], w[13], w[14]));
    });
    return out;
  }

  /**
   * Where the character's face is in the scene right now, and the head's rough height there (metres in the scene):
   * the head joint (its humanoid slot), lifted half a head to the face's middle; a sixth of the figure's height for
   * the head. Null without a head joint (the picture then falls back to the top of the figure).
   */
  faceWorld(): { at: vec3; height: number } | null {
    const body = this.body();
    const animator = body?.node.animator;
    const skin = body?.model.skin as Skin | undefined;
    const rig = this.rig, bounds = this.bounds;
    if (!body || !animator || !skin || !rig || !bounds) return null;
    // `bounds` is padded (load: x 1.15, + 0.2 m): the figure's own height back out of it.
    const figure = Math.max(0.1, (bounds.size[1] - 0.2) / 1.15);
    const height = figure / 6.5;
    const bone = rig.bySlot.get('head');
    const joint = bone === undefined ? -1 : skin.joints.findIndex(j => j.nodeIndex === rig.bones[bone].node);
    const jm = joint >= 0 ? animator.getJointModelMatrix(joint) : null;
    if (!jm) return { at: vec3.fromValues(bounds.floor[0], bounds.floor[1] + figure - height / 2, bounds.floor[2]), height };
    const w = mat4.multiply(mat4.create(), body.node.worldTransform as unknown as mat4, jm as mat4);
    return { at: vec3.fromValues(w[12], w[13] + height * 0.5, w[14]), height };
  }

  /** Hold a pose right now, without waiting for the panels' debounced rebake: what a viewport drag shows. */
  showPoseNow(rig: MotionRig, pose: MotionPose): void { this.show(bakePose(rig, pose), false, 0); }

  /** A model-space point (rig, poses, IK goals) in the scene, and back. The character root only scales. */
  worldOf(model: ArrayLike<number>): vec3 { const k = this.displayScale; return vec3.fromValues(model[0] * k, model[1] * k, model[2] * k); }
  modelOf(world: ArrayLike<number>): vec3 { const k = 1 / this.displayScale; return vec3.fromValues(world[0] * k, world[1] * k, world[2] * k); }

  /** Per frame: carry the attached parts with their bones. */
  private tick(): void {
    const body = this.body();
    const animator = body?.node.animator;
    const skin = body?.model.skin as Skin | undefined;
    if (!body || !animator || !skin) return;
    // The skinned node sits at the character root's origin, so joint model matrices are in the root's space.
    for (const a of this.attached) {
      const jm = animator.getJointModelMatrix(a.joint);
      if (!jm) continue;
      const m = mat4.multiply(TMP_M, jm as mat4, a.offset);
      mat4.getTranslation(TMP_T, m); mat4.getScaling(TMP_S, m); mat4.getRotation(TMP_Q, m);
      quat.normalize(TMP_Q, TMP_Q);
      a.node.setPosition(TMP_T); a.node.setQuaternion(TMP_Q); a.node.setScale(TMP_S);
    }
  }

  dispose(): void {
    this.showSwatch(null);
    cancelAnimationFrame(this.raf);
    this.clear();
    if (this.ground) this.world.removeNode(this.ground);
    this.ground = null;
    const light = this.sun?.light as DirectionalLight | undefined;
    if (light && this.saved.sunIntensity !== null) light.intensity = this.saved.sunIntensity;
    if (this.sun && this.saved.sunRotation) this.sun.setRotation(this.saved.sunRotation);
    this.world.ambientLight = this.saved.ambient;
    this.world.animationsEnabled = this.saved.animations;
    this.engine.renderer.setGridVisible(true);
  }
}

const TMP_M = mat4.create(), TMP_T = vec3.create(), TMP_Q = quat.create(), TMP_S = vec3.create();

/** The skin's joint for a node: by index, else by name (a pivot collapse can renumber nodes). -1: none. */
function jointOf(skin: Skin, node: number, name?: string): number {
  const byIndex = skin.joints.findIndex(j => j.nodeIndex === node);
  if (byIndex >= 0 || !name) return byIndex;
  return skin.joints.findIndex(j => skin.nodeNames?.get(j.nodeIndex) === name);
}
