import { useEffect, useState } from 'react'
import { spriteEffectDuration, spriteEffectViewCount, type SpriteEffectDef } from 'cleo'
import {
  Button, Collapsable, ColorInput, DocScope, Field, Hint, Select, Slider, TextInput, Toggle, colorToHex,
} from '@cleo/app-kit/ui'
import { useCleoEngine } from '../EngineContext'
import { useSpriteEffectEditor } from './SpriteEffectEditorContext'

// The sprite effect tab's Properties: how its flipbook plays, how big it stands and where its foot is, how it takes
// the scene's light, and a liquid's stain. Every edit is an undo step and plays in the preview at once; Save carries
// it to every node using the effect. Rows are documented in docs/studio/sprite-effects.md.

const card = 'w-full p-2 flex flex-col gap-1'

/** Re-render at ~10 Hz, to follow the preview's clock. */
function useTicker(): void {
  const [, set] = useState(0)
  useEffect(() => { const id = window.setInterval(() => set(t => t + 1), 100); return () => window.clearInterval(id) }, [])
}

export default function SpriteEffectPanel() {
  const { asset, effect, name, commit, rename, save, dirty, previewNode } = useSpriteEffectEditor()
  const { particleSystemFromSpriteEffect, enterParticleSystemEditor } = useCleoEngine()
  useTicker()
  if (!asset || !effect) return <div className='p-3 text-ui text-muted'>Open a sprite effect to edit it.</div>
  const node = previewNode()
  const set = <K extends keyof SpriteEffectDef>(key: K, value: SpriteEffectDef[K], label: string, drag = false) =>
    commit({ ...effect, [key]: value }, label, drag ? `sfx.${String(key)}` : undefined)
  const setStain = (patch: Partial<NonNullable<SpriteEffectDef['stain']>>, label: string, drag = false) =>
    effect.stain && commit({ ...effect, stain: { ...effect.stain, ...patch } }, label, drag ? `sfx.stain.${Object.keys(patch)[0]}` : undefined)
  const duration = spriteEffectDuration(effect)
  const views = spriteEffectViewCount(effect)
  const fromCreator = !!asset.creatorDefaults

  return (
    <DocScope page='studio/sprite-effects'>
      <div className='flex flex-col'>
        <Collapsable title='Effect' persistKey='spriteEffect.main'>
          <div className={card}>
            <Field label='Name'>
              <TextInput value={name} onChange={rename} />
            </Field>
            <div className='flex flex-wrap items-center gap-1'>
              <Button size='sm' variant='subtle' onClick={() => node?.restart()} title='Play the effect again from its first frame'>⟲ Restart</Button>
              {node?.isPlaying
                ? <Button size='sm' variant='subtle' onClick={() => node.pause()} title='Hold the frame on screen'>❚❚ Pause</Button>
                : <Button size='sm' variant='subtle' onClick={() => { node?.resume(); node?.play() }} title='Go on playing'>▶ Play</Button>}
              <span className='flex-1' />
              <Button size='sm' variant={dirty ? 'primary' : 'subtle'} onClick={save} title='Save the effect and update every node that plays it'>Save</Button>
            </div>
            <Hint>
              {effect.columns} × {effect.rows} atlas, {effect.frames} frame{effect.frames === 1 ? '' : 's'}
              {views > 1 ? ` in each of ${views} views` : ''}, {duration.toFixed(2)} s{effect.loop ? ', looping' : ''}.
              {fromCreator ? ' Linked from Cleo Creator: a new bake replaces the atlas and keeps what you change here.' : ''}
            </Hint>
            <Button size='sm' variant='subtle' title='A particle system that emits this flipbook as many puffs: a fire of many flames, a cloud of many plumes'
              onClick={() => enterParticleSystemEditor(particleSystemFromSpriteEffect(asset).id)}>
              New particle system from it
            </Button>
          </div>
        </Collapsable>

        <Collapsable title='Playback' persistKey='spriteEffect.playback'>
          <div className={card}>
            <Slider label='Frame rate' min={1} max={60} step={1} value={effect.fps} readout={v => `${Math.round(v)} fps`}
              onChange={v => set('fps', v, 'Frame rate', true)} />
            <Field label='Loop'><Toggle checked={effect.loop} onChange={v => set('loop', v, 'Loop')} /></Field>
            <Field label='Cross-fade'><Toggle checked={effect.crossFade} onChange={v => set('crossFade', v, 'Cross-fade')} /></Field>
            {effect.loop && <Field label='Random start'><Toggle checked={effect.randomStart} onChange={v => set('randomStart', v, 'Random start')} /></Field>}
          </div>
        </Collapsable>

        <Collapsable title='Placement' persistKey='spriteEffect.size'>
          <div className={card}>
            <Slider label='Size' min={0.05} max={20} step={0.01} value={effect.size} readout={v => `${v.toFixed(2)} m`}
              onChange={v => set('size', v, 'Size', true)} />
            {!effect.views && <Slider label='Aspect' min={0.1} max={4} step={0.01} value={effect.aspect} readout={v => v.toFixed(2)}
              onChange={v => set('aspect', v, 'Aspect', true)} />}
            <Slider label='Foot height' min={0} max={1} step={0.01} value={effect.pivot[1]} readout={v => `${Math.round(v * 100)}%`}
              onChange={v => set('pivot', [effect.pivot[0], v], 'Foot height', true)} />
            {/* A multi-view bake always faces the camera: its views are what turn. */}
            {!effect.views && <Field label='Facing'>
              <Select value={effect.facing} onChange={e => set('facing', e.target.value as SpriteEffectDef['facing'], 'Facing')}>
                <option value='camera'>Camera</option>
                <option value='upright'>Upright</option>
              </Select>
            </Field>}
          </div>
        </Collapsable>

        <Collapsable title='Lighting' persistKey='spriteEffect.lighting'>
          <div className={card}>
            <Field label='Lighting'>
              <Select value={effect.lighting} onChange={e => set('lighting', e.target.value as SpriteEffectDef['lighting'], 'Lighting')}>
                <option value='unlit'>Unlit</option>
                <option value='lit'>Lit</option>
                <option value='sixWay' disabled={!effect.sixWayPositiveTextureId}>Six-way lightmaps</option>
                <option value='surface' disabled={!effect.albedoTextureId}>Surface maps</option>
              </Select>
            </Field>
            <Field label='Colour'>
              <ColorInput color={colorToHex(effect.color)} onChange={rgb => set('color', [rgb[0], rgb[1], rgb[2]], 'Colour', true)} />
            </Field>
            <Slider label='Opacity' min={0} max={1} step={0.01} value={effect.opacity} onChange={v => set('opacity', v, 'Opacity', true)} />
            <Slider label='Brightness' min={0} max={4} step={0.01} value={effect.brightness} onChange={v => set('brightness', v, 'Brightness', true)} />
            <Slider label='Glow' min={0} max={8} step={0.05} value={effect.emissive} onChange={v => set('emissive', v, 'Glow', true)} />
            <Field label='Blend'>
              <Select value={effect.blend} onChange={e => set('blend', e.target.value as SpriteEffectDef['blend'], 'Blend')}>
                <option value='alpha'>Alpha</option>
                <option value='additive'>Additive</option>
              </Select>
            </Field>
            <Slider label='Softness' min={0} max={2} step={0.01} value={effect.softness} readout={v => `${v.toFixed(2)} m`}
              onChange={v => set('softness', v, 'Softness', true)} />
            <Field label='Cast shadow'><Toggle checked={effect.castShadow} onChange={v => set('castShadow', v, 'Cast shadow')} /></Field>
            {effect.lighting === 'surface' && <>
              <Slider label='Roughness' min={0} max={1} step={0.01} value={effect.roughness} onChange={v => set('roughness', v, 'Roughness', true)} />
              <Slider label='Metallic' min={0} max={1} step={0.01} value={effect.metallic} onChange={v => set('metallic', v, 'Metallic', true)} />
            </>}
          </div>
        </Collapsable>

        {effect.stain && (
          <Collapsable title='Stain' persistKey='spriteEffect.stain'>
            <div className={card}>
              <Field label='Spray'><Toggle checked={effect.spray} onChange={v => set('spray', v, 'Spray')} /></Field>
              <Field label='Lay stain'><Toggle checked={effect.stain.enabled} onChange={v => setStain({ enabled: v }, 'Lay stain')} /></Field>
              <Slider label='Stays for' min={0} max={120} step={1} value={effect.stain.lifetime}
                readout={v => (v > 0 ? `${Math.round(v)} s` : 'for good')} onChange={v => setStain({ lifetime: v }, 'Stays for', true)} />
              <Hint>{effect.stain.size[0].toFixed(2)} × {effect.stain.size[1].toFixed(2)} m, {effect.stain.frames} frames. Seen in play: the edit view shows the spray only.</Hint>
            </div>
          </Collapsable>
        )}
      </div>
    </DocScope>
  )
}
