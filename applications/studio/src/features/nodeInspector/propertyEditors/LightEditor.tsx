import { useEffect, useState } from 'react'
import { DEFAULT_RENDER_LAYER, LightNode, applyPreset, ignoredSuns, lightBakes, lightPresetsFor, resolveViewSun, type LightPreset } from 'cleo'
import { useEventBus } from '../../EventBusContext';
import Collapsable from '@cleo/app-kit/ui/Collapsable'
import { Button, ColorInput, PresetMenu, Hint, readableLightColor, rgb01ToHex } from '@cleo/app-kit/ui'
import { LightIcon } from '../sectionIcons'
import { cloudBakeWarning, useCloudBakeStatus } from '../../../utils/cloudBake'
import { lightBakeWarning, rebakeStale, useProbeBakeStatus } from '../../../utils/probeBake'
import { DeclaredSection } from '../../properties/DeclaredSections'

// Re-exported so SkyAtmosphereEditor and VolumetricCloudsEditor keep resolving ColorInput from here.
export { ColorInput };

// The Light inspector. Its rows are the light's declared properties (src/properties/environment.ts): which of
// them show follows the light's kind, and its scene's dimension (in 2D: Height, no shadows or baking). The card adds
// what no type says: the presets (2D ones in a 2D scene), the bake warnings, and the way back to physical units for
// a light converted from the old falloff.

/**
 * Why a directional light lights nothing in some views: each camera shades with one directional light, of those it
 * is lit by (Camera.lightMask) the first that casts shadows, else the first. Null when every camera it could light
 * shades with it (or it is not directional).
 */
function sunLeftOutBy(node: LightNode): string | null {
  const scene = node.scene
  if (node.type !== 'directional' || !scene) return null
  const views: { name: string; mask: number }[] = [{ name: "Studio's view", mask: -1 }]
  for (const camera of scene.cameras) if (!camera.isEditorOwned) views.push({ name: camera.name, mask: camera.lightMask })
  const out: string[] = []
  let sun: LightNode | null = null
  for (const v of views) {
    if (!ignoredSuns(scene.lights, v.mask).includes(node)) continue
    out.push(v.name)
    sun ??= resolveViewSun(scene.lights, v.mask)
  }
  if (!out.length || !sun) return null
  const who = out.length <= 3 ? out.join(', ') : `${out.length} cameras`
  return `A camera shades with one directional light, and ${sun.name} is the sun of ${who}: this one does not light ${out.length === 1 ? 'it' : 'them'}. Put this light on a render layer of its own (Node Information ▸ Render layers) for the cameras lit by that layer${(node.renderLayers & DEFAULT_RENDER_LAYER) ? ', or remove one of the two' : ''}.`
}

export default function LightEditor(props: {node: LightNode}) {
  const eventEmitter = useEventBus();
  const markLightDirty = () => eventEmitter.emit('SCENE_CHANGED', { kind: 'light', node: props.node });

  // The card's glyph wears the light's colour, as its Scene-tree row and its viewport badge do (the badge follows the
  // light per frame itself: editorHelpers ensureNodeIcon).
  const colorOf = () => rgb01ToHex(readableLightColor(props.node.light.diffuse));
  const [iconColor, setIconColor] = useState(colorOf);
  useEffect(() => {
    const read = () => setIconColor(colorOf());
    read();
    const onChange = (e: { node?: unknown }) => { if (!e?.node || e.node === props.node) read(); };
    eventEmitter.on('SCENE_CHANGED', onChange);
    return () => { eventEmitter.off('SCENE_CHANGED', onChange); };
  }, [props.node, eventEmitter]); // eslint-disable-line react-hooks/exhaustive-deps

  const light = props.node.light;
  const resetPhysical = () => {
    (props.node.light as any).resetToPhysicalDefaults();
    markLightDirty();
  };

  // The table follows the light's type, which a preset never changes. Shadows are left alone. Real values,
  // the same in every scene: how bright they read is the exposure's job.
  const flat = props.node.scene?.dimension === '2D';
  const presets = lightPresetsFor(light, flat ? '2D' : '3D');
  const applyLightPreset = (p: LightPreset) => {
    applyPreset(props.node.light, presets, p);
    markLightDirty();
  };

  // Rotating the sun invalidates clouds baked into the sky (see VolumetricCloudsEditor › Sky Bake).
  const cloudBake = useCloudBakeStatus(props.node.scene);
  const cloudBakeStale = props.node.type === 'directional' && cloudBake.clouds && cloudBake.staleness === 'sun'
    ? cloudBakeWarning('sun') : null;
  // A light set to bake that changed since the light probes captured it.
  const probeBake = useProbeBakeStatus(props.node.scene);
  const staleProbes = probeBake.probesOf(props.node);
  const probeBakeStale = lightBakeWarning(props.node, staleProbes);
  // A camera shades with ONE directional light, its sun (render/viewSun.ts): this one is left out of the cameras
  // that are lit by another too. Which cameras: the scene's own, and Studio's view, which is lit by every layer.
  const leftOutBy = sunLeftOutBy(props.node)
  // Set to bake, but not on the Default render layer: no probe or GI Volume takes it.
  const bakeSkipped = !flat && props.node.bake && !lightBakes(props.node)

  return (
    <Collapsable title='Light' icon={<LightIcon />} iconColor={iconColor} persistKey='light'
      right={<PresetMenu presets={presets} onApply={applyLightPreset}
        title={flat ? "Lights for a 2D scene: real lumens, at the 2D frame's light exposure" : 'Real-world lights, brightened as far as this scene needs to show them'} />}>
    <div className='w-full p-2'>
      {!flat && probeBakeStale && <div className='flex items-center gap-2 mb-2'>
        <span className='text-warning text-ui flex-1'>{probeBakeStale}</span>
        <Button size='sm' onClick={() => { rebakeStale(staleProbes); eventEmitter.emit('SCENE_CHANGED'); }}>Re-bake probes</Button>
      </div>}
      {!flat && cloudBakeStale && <div className='flex items-center gap-2 mb-2'>
        <span className='text-warning text-ui flex-1'>Volumetric clouds are baked into the sky: this sun direction needs a new bake.</span>
        <Button size='sm' onClick={() => { cloudBake.clouds!.requestBake(); eventEmitter.emit('SCENE_CHANGED'); }}>Regenerate</Button>
      </div>}
      <DeclaredSection node={props.node} title='Emission'>
        {light.legacyFalloff && <>
          <Hint>This light&apos;s numbers were converted from the old constant/linear/quadratic falloff,
            which had no physical scale — a lamp and the sun were both authored as colour 1. The
            conversion preserves how the light LOOKS, which is why the number is enormous. Reset it to
            re-author the light in real units.</Hint>
          <Button variant='subtle' className='mt-1 w-full' onClick={resetPhysical}>
            Reset to physical defaults
          </Button>
        </>}
      </DeclaredSection>
      <DeclaredSection node={props.node} title='2D' />
      {leftOutBy && <Hint className='mb-2 text-warning'>{leftOutBy}</Hint>}
      <DeclaredSection node={props.node} title='Shadows' />
      <DeclaredSection node={props.node} title='Baking'>
        {bakeSkipped && <Hint className='mt-1 text-warning'>Only lights on the Default render layer bake: this one is not, so no probe or GI Volume takes it. It lights only the cameras lit by its layers.</Hint>}
      </DeclaredSection>
      <DeclaredSection node={props.node} title='Cone' />
      <DeclaredSection node={props.node} title='Emitter' />
      <DeclaredSection node={props.node} title='Source' />
    </div>
    </Collapsable>
  )
}
