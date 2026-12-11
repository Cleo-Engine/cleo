import { CustomMaterial, DEFAULT_POST_CHAIN, Material, Model, ModelNode, Node, type PostChainEntry, type Scene } from 'cleo';

// A material tab previewing a SCREEN material (a camera post pass, not a surface). The renderer never draws a mesh
// that wears one, so the tab's subject vanishes and the pass has nothing to work on but the sky. Here the subject
// gets a plain stand-in of the same shape, and the preview camera runs the material as its only post effect. Kept in
// step every frame with whatever the subject wears, so a mode switch, a new scaffold or the Shader Graph's "Make
// custom shader" all take effect without anything having to call in.

/** The stand-in subject's name: editor-owned, so it is never picked, saved or listed. */
export const SCREEN_SUBJECT_NAME = '__editor__screenSubject';

/** The preview camera's chain while it shows a screen material: that material alone, no built-in effect. */
const SCREEN_ONLY_CHAIN: PostChainEntry[] = [
  ...DEFAULT_POST_CHAIN.map(effect => ({ effect, enabled: false })),
  { effect: 'material:0', enabled: true },
];

const same = (a: ArrayLike<number>, b: ArrayLike<number>) => a[0] === b[0] && a[1] === b[1] && a[2] === b[2];

export interface ScreenPreview {
  /** Whether the subject wears a screen material right now. */
  isScreen(): boolean;
}

/**
 * Keep `scene`'s preview in step with the screen material `subject` may wear. `onChange` hears when that flips (and
 * once at the start): the tab turns the renderer's post chain on for it, which preview tabs otherwise suppress.
 */
export function attachScreenMaterialPreview(scene: Scene, subject: ModelNode, onChange: (screen: boolean) => void): ScreenPreview {
  const standIn = new ModelNode(SCREEN_SUBJECT_NAME,
    new Model(subject.model.geometry, Material.PBR({ baseColor: [0.75, 0.75, 0.75], roughness: 0.55, factorsScaleMaps: true })));
  standIn.visible = false;
  scene.addNode(standIn);

  let screen: boolean | null = null;
  let appliedFor: CustomMaterial | null = null;
  const sync = () => {
    const mat = subject.model?.material;
    const now = mat instanceof CustomMaterial && mat.renderMode === 'screen';
    const cam = scene.activeCamera;
    if (cam) {
      if (now && appliedFor !== mat) {
        cam.screenMaterials = [mat as CustomMaterial];
        cam.postChain = SCREEN_ONLY_CHAIN;
        appliedFor = mat as CustomMaterial;
      } else if (!now && appliedFor) {
        cam.screenMaterials = cam.screenMaterials.filter(m => m !== appliedFor);
        cam.postChain = null;
        appliedFor = null;
      }
    }
    if (now) {
      // The preview's shape switch swaps the subject's geometry; the stand-in follows it, and its placement.
      if (subject.model instanceof Model && standIn.model instanceof Model && standIn.model.geometry !== subject.model.geometry)
        standIn.model.setGeometry(subject.model.geometry);
      if (!same(standIn.position, subject.position)) standIn.setPosition([...subject.position] as [number, number, number]);
      if (!same(standIn.rotation, subject.rotation)) standIn.setRotation([...subject.rotation] as [number, number, number]);
      if (!same(standIn.scale, subject.scale)) standIn.setScale([...subject.scale] as [number, number, number]);
    }
    if (standIn.visible !== now) standIn.visible = now;
    if (now !== screen) { screen = now; onChange(now); }
  };

  // A node of its own runs the check: a hidden node's update is not guaranteed to run.
  const keeper = new Node('__editor__screenPreview');
  keeper.onUpdate = () => sync();
  scene.addNode(keeper);
  sync();
  return { isScreen: () => !!screen };
}
