import { useEffect, useState } from 'react'
import { parseSpriteEffect, spriteEffectDuration, spriteEffectViewCount, SPRITE_EFFECT_VIEW_SIDES, type SpriteEffectDef } from 'cleo'
import {
  Button, Collapsable, ColorInput, DocScope, Field, Hint, NumberInput, Select, Slider, TextInput, Toggle, colorToHex,
} from '@cleo/app-kit/ui'
import { TextureSlotFrame, TextureSlotGrid } from '@cleo/app-kit/materials/TextureSlots'
import TextureSlotPicker from '../texture/TextureSlotPicker'
import { useCleoEngine } from '../EngineContext'
import { useSpriteEffectEditor } from './SpriteEffectEditorContext'

// The sprite effect tab's Properties: its atlas and the maps that light it, how its flipbook plays, how big it stands and
// where its foot is, how it takes the scene's light, and a liquid's stain. Every edit is an undo step and plays in the
// preview at once; Save carries it to every node using the effect. Rows are documented in docs/studio/sprite-effects.md.

const card = 'w-full p-2 flex flex-col gap-1'

type Stain = NonNullable<SpriteEffectDef['stain']>

/** Re-render at ~10 Hz, to follow the preview's clock. */
function useTicker(): void {
  const [, set] = useState(0)
  useEffect(() => { const id = window.setInterval(() => set(t => t + 1), 100); return () => window.clearInterval(id) }, [])
}

/** One texture slot of the effect: drop or pick a texture, or upload an image; ✕ clears it. */
function MapSlot({ label, title, value, onChange, clearable = true }: {
  label: string; title: string; value: string | null; onChange: (id: string | null) => void; clearable?: boolean
}) {
  return (
    <TextureSlotFrame label={label} title={title}>
      <TextureSlotPicker value={value} fit='contain' clearable={clearable} onChange={onChange} />
    </TextureSlotFrame>
  )
}

/** A whole number, at least `min`. */
function Count({ label, value, min = 1, onChange }: { label: string; value: number; min?: number; onChange: (v: number) => void }) {
  return (
    <Field label={label}>
      <NumberInput value={value} min={min} step={1} onChange={v => onChange(Math.max(min, Math.round(v)))} />
    </Field>
  )
}

export default function SpriteEffectPanel() {
  const { asset, effect, name, commit, rename, save, dirty, previewNode } = useSpriteEffectEditor()
  const { particleSystemFromSpriteEffect, enterParticleSystemEditor } = useCleoEngine()
  useTicker()
  if (!asset || !effect) return <div className='p-3 text-ui text-muted'>Open a sprite effect to edit it.</div>
  const node = previewNode()
  // Through the parser, so a layout that no longer fits (fewer cells, more views) is brought back into range.
  const apply = (next: SpriteEffectDef, label: string, coalesce?: string) => commit(parseSpriteEffect(next), label, coalesce)
  const set = <K extends keyof SpriteEffectDef>(key: K, value: SpriteEffectDef[K], label: string, drag = false) =>
    apply({ ...effect, [key]: value }, label, drag ? `sfx.${String(key)}` : undefined)
  const setStain = (patch: Partial<Stain>, label: string, drag = false) =>
    effect.stain && apply({ ...effect, stain: { ...effect.stain, ...patch } }, label, drag ? `sfx.stain.${Object.keys(patch)[0]}` : undefined)
  const duration = spriteEffectDuration(effect)
  const views = spriteEffectViewCount(effect)
  const fromCreator = !!asset.creatorDefaults
  const stain = effect.stain
  const sixWayMissing = effect.lighting === 'sixWay' && !(effect.sixWayPositiveTextureId && effect.sixWayNegativeTextureId)
  const surfaceMissing = effect.lighting === 'surface' && !effect.albedoTextureId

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
              {fromCreator ? ' Linked from Cleo Creator: a new bake replaces the atlas and its maps, and keeps the rest of what you change here.' : ''}
            </Hint>
            <Button size='sm' variant='subtle' title='A particle system that emits this flipbook as many puffs: a fire of many flames, a cloud of many plumes'
              onClick={() => enterParticleSystemEditor(particleSystemFromSpriteEffect(asset).id)}>
              New particle system from it
            </Button>
          </div>
        </Collapsable>

        <Collapsable title='Atlas' persistKey='spriteEffect.atlas'>
          <div className={card}>
            <TextureSlotGrid>
              <MapSlot label='Flipbook' title='The atlas of frames: drop or pick a texture, or upload an image'
                value={effect.textureId} onChange={id => set('textureId', id, 'Flipbook')} />
            </TextureSlotGrid>
            {!effect.textureId && <Hint>Pick the flipbook's atlas: its frames left to right, then top to bottom.</Hint>}
            <Count label='Columns' value={effect.columns} onChange={v => set('columns', v, 'Columns')} />
            <Count label='Rows' value={effect.rows} onChange={v => set('rows', v, 'Rows')} />
            <Count label='Frames' value={effect.frames} onChange={v => set('frames', v, 'Frames')} />
            <Field label='Views'>
              <Select value={String(effect.views?.octahedral ?? 0)}
                onChange={e => { const n = Number(e.target.value); set('views', n ? { octahedral: n } : null, 'Views') }}>
                <option value='0'>Single view</option>
                {SPRITE_EFFECT_VIEW_SIDES.map(n => <option key={n} value={n}>Every angle, {n} × {n}</option>)}
              </Select>
            </Field>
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
            {/* An effect from every angle always faces the camera: its views are what turn. */}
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
                <option value='sixWay'>Six-way lightmaps</option>
                <option value='surface'>Surface maps</option>
              </Select>
            </Field>
            {effect.lighting === 'sixWay' && <TextureSlotGrid>
              <MapSlot label='Six-way +' title='Lit from its right, top and back (RGB), its coverage in alpha'
                value={effect.sixWayPositiveTextureId} onChange={id => set('sixWayPositiveTextureId', id, 'Six-way +')} />
              <MapSlot label='Six-way −' title='Lit from its left, bottom and front (RGB), its emission in alpha'
                value={effect.sixWayNegativeTextureId} onChange={id => set('sixWayNegativeTextureId', id, 'Six-way −')} />
            </TextureSlotGrid>}
            {effect.lighting === 'surface' && <TextureSlotGrid>
              <MapSlot label='Albedo' title='The unlit base colour, coverage in alpha, drawn in place of the flipbook'
                value={effect.albedoTextureId} onChange={id => set('albedoTextureId', id, 'Albedo')} />
              <MapSlot label='Normal' title='A tangent-space normal map (OpenGL: green up), cut like the atlas'
                value={effect.normalTextureId} onChange={id => set('normalTextureId', id, 'Normal')} />
              <MapSlot label='ORM' title='Occlusion, roughness and metallic in R, G and B, cut like the atlas'
                value={effect.ormTextureId} onChange={id => set('ormTextureId', id, 'ORM')} />
            </TextureSlotGrid>}
            {sixWayMissing && <Hint>Six-way lighting needs both lightmaps; until then it draws lit flat.</Hint>}
            {surfaceMissing && <Hint>Surface lighting needs its albedo; until then it draws the flipbook lit flat.</Hint>}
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

        <Collapsable title='Stain' persistKey='spriteEffect.stain'>
          <div className={card}>
            {!stain && <>
              <TextureSlotGrid>
                <MapSlot label='Stain colour' title='A decal flipbook laid on the ground where the effect lands: pick its colour atlas to add a stain'
                  value={null} clearable={false}
                  onChange={id => id && apply({ ...effect, stain: { ...defaultStain(), colorTextureId: id } }, 'Add stain')} />
              </TextureSlotGrid>
              <Hint>No stain. Pick a colour atlas to lay one on the ground where the effect lands (a liquid's splash).</Hint>
            </>}
            {stain && <>
              <Field label='Spray'><Toggle checked={effect.spray} onChange={v => set('spray', v, 'Spray')} /></Field>
              <Field label='Lay stain'><Toggle checked={stain.enabled} onChange={v => setStain({ enabled: v }, 'Lay stain')} /></Field>
              <Slider label='Stays for' min={0} max={120} step={1} value={stain.lifetime}
                readout={v => (v > 0 ? `${Math.round(v)} s` : 'for good')} onChange={v => setStain({ lifetime: v }, 'Stays for', true)} />
              <TextureSlotGrid>
                <MapSlot label='Stain colour' title="The stain's colour atlas, coverage in alpha" clearable={false}
                  value={stain.colorTextureId} onChange={id => id && setStain({ colorTextureId: id }, 'Stain colour')} />
                <MapSlot label='Stain normal' title='Its relief: a tangent-space normal map cut like its atlas'
                  value={stain.normalTextureId} onChange={id => setStain({ normalTextureId: id }, 'Stain normal')} />
                <MapSlot label='Stain ORM' title='Occlusion, roughness and metallic, cut like its atlas'
                  value={stain.ormTextureId} onChange={id => setStain({ ormTextureId: id }, 'Stain ORM')} />
              </TextureSlotGrid>
              <Count label='Stain columns' value={stain.columns} onChange={v => setStain({ columns: v }, 'Stain columns')} />
              <Count label='Stain rows' value={stain.rows} onChange={v => setStain({ rows: v }, 'Stain rows')} />
              <Count label='Stain frames' value={stain.frames} onChange={v => setStain({ frames: v }, 'Stain frames')} />
              <Slider label='Stain rate' min={0} max={60} step={1} value={stain.fps} readout={v => `${Math.round(v)} fps`}
                onChange={v => setStain({ fps: v }, 'Stain rate', true)} />
              <Slider label='Stain width' min={0.05} max={10} step={0.01} value={stain.size[0]} readout={v => `${v.toFixed(2)} m`}
                onChange={v => setStain({ size: [v, stain.size[1]] }, 'Stain width', true)} />
              <Slider label='Stain depth' min={0.05} max={10} step={0.01} value={stain.size[1]} readout={v => `${v.toFixed(2)} m`}
                onChange={v => setStain({ size: [stain.size[0], v] }, 'Stain depth', true)} />
              <Slider label='Stain offset X' min={-5} max={5} step={0.01} value={stain.offset[0]} readout={v => `${v.toFixed(2)} m`}
                onChange={v => setStain({ offset: [v, stain.offset[1]] }, 'Stain offset X', true)} />
              <Slider label='Stain offset Z' min={-5} max={5} step={0.01} value={stain.offset[1]} readout={v => `${v.toFixed(2)} m`}
                onChange={v => setStain({ offset: [stain.offset[0], v] }, 'Stain offset Z', true)} />
              <Hint>Seen in play: the edit view shows the spray only.</Hint>
              <Button size='sm' variant='subtle' onClick={() => apply({ ...effect, stain: null, spray: true }, 'Remove stain')}
                title='The effect lays no stain'>Remove stain</Button>
            </>}
          </div>
        </Collapsable>
      </div>
    </DocScope>
  )
}

/** A new stain's layout: one still frame, a metre across, under the effect's foot, staying 12 s. */
function defaultStain(): Stain {
  return {
    colorTextureId: '', normalTextureId: null, ormTextureId: null, columns: 1, rows: 1, frames: 1, fps: 8,
    size: [1, 1], offset: [0, 0], albedoOpacity: 1, roughness: 1, lifetime: 12, enabled: true,
  }
}
