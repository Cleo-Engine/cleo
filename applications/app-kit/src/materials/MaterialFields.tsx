import type { ReactNode } from 'react';
import { DocScope } from '../docs/DocScope';
import { ColorInput } from '../ui/ColorInput';
import { Select } from '../ui/inputs';
import { Section } from '../ui/Panel';
import { PropertyRow, PropertyTable } from '../ui/PropertyTable';
import { Slider } from '../ui/Slider';
import { Toggle } from '../ui/Toggle';

// The PBR material's fields, shared by the Editor's material inspector and the Creators' material panels.
//
// Values in, patches out, like ParamForm: the caller decides what a change means (the Editor writes a live
// engine Material and marks the scene dirty; the Foliage Creator rebuilds its asset). A field whose value
// is `undefined` is not drawn, so a caller shows only what its material carries. Labels and section titles
// are the material editor's, documented once in docs/studio/models-and-materials.md: the sections scope
// themselves there, whichever app mounts them.

export type Rgb = [number, number, number];
export type WindRole = 'plant' | 'leaves';

export interface MaterialFieldValues {
  baseColor?: Rgb;
  metallic?: number;
  roughness?: number;
  /** Dielectric specular level, 0.5 neutral. */
  reflectance?: number;
  /**
   * glTF's rule: the Metallic, Roughness and Reflectance sliders MULTIPLY their maps, instead of a bound map replacing
   * its slider (Material.PBR `factorsScaleMaps`). Drawn only when the caller passes it: a material with such a map.
   */
  factorsScaleMaps?: boolean;
  translucency?: number;
  /** The colour light comes through in (back-lit leaves go yellow-green), and how far it blends toward it. */
  translucencyColor?: Rgb;
  translucencyBlend?: number;
  opacity?: number;
  emissive?: Rgb;
  emissiveIntensity?: number;
  /** How much the camera's exposure dims the emission (Editor only). */
  emissiveWeight?: number;
  alphaCutoff?: number;
  /**
   * A transparent material's mask is an OPACITY map (its red scales the coverage) rather than a cutout. Drawn only
   * when the caller passes it: while the material is transparent.
   */
  opacityFromMask?: boolean;
  windStrength?: number;
  windStiffness?: number;
  windRole?: WindRole;
  windFlutter?: number;
  /** How far a plant gives way to what moves through it (0 = rigid), and how long it takes to spring back. */
  interactBend?: number;
  interactRecovery?: number;
  /** Foliage materials only: per-plant variation, weather response and gust effects (Material.Foliage). */
  variationHue?: number;
  variationValue?: number;
  variationDry?: number;
  dryColor?: Rgb;
  wetResponse?: number;
  snowCover?: number;
  weightDroop?: number;
  rippleSheen?: number;
  leafFlip?: number;
  undersideColor?: Rgb;
}

export type MaterialPatch = Partial<MaterialFieldValues>;

interface SectionProps {
  value: MaterialFieldValues;
  onChange: (patch: MaterialPatch) => void;
}

const DOC_PAGE = 'studio/models-and-materials';
const hex = (c: Rgb | undefined) =>
  '#' + (c ?? [0, 0, 0]).slice(0, 3).map(v => Math.round(Math.min(1, Math.max(0, v)) * 255).toString(16).padStart(2, '0')).join('');
const isWhite = (c: Rgb | undefined) => !!c && c.every(v => v >= 0.999);
const has = (v: unknown) => v !== undefined;

/** The last drawn row of a table has no divider below it. */
function rows(entries: [boolean, (divider: boolean) => ReactNode][]): ReactNode[] {
  const shown = entries.filter(([on]) => on);
  return shown.map(([, row], i) => row(i < shown.length - 1));
}

/**
 * PBR Properties: base colour, metallic, roughness, reflectance, translucency, opacity and emission.
 * `tintsTexture` warns that a non-white base colour multiplies the base colour texture. `mapped` names the scalars a
 * bound map drives, so their rows can say "x map" while the sliders scale them.
 */
export function PbrPropertiesSection({ value: v, onChange, tintsTexture = false, mapped }: SectionProps & {
  tintsTexture?: boolean; mapped?: { metallic?: boolean; roughness?: boolean; reflectance?: boolean };
}) {
  // While the sliders scale their maps, a mapped one says so: it is a multiplier, 1 showing the map as painted.
  const scaled = (channel: 'metallic' | 'roughness' | 'reflectance') => v.factorsScaleMaps === true && mapped?.[channel] === true;
  return (
    <DocScope page={DOC_PAGE}>
      <Section title='Properties'>
        <PropertyTable columns={['40%', '60%']}>
          {rows([
            [has(v.baseColor), d => <PropertyRow key='baseColor' marks='baseColor' label='Base Color' divider={d}><ColorInput color={hex(v.baseColor)} onChange={c => onChange({ baseColor: c })} /></PropertyRow>],
            // The colour MULTIPLIES a base colour texture: a grey tint caps a white texture (snow) at that
            // grey, which reads as a lighting problem rather than as this setting.
            [tintsTexture && has(v.baseColor) && !isWhite(v.baseColor), d => (
              <PropertyRow key='tint' label='' divider={d}>
                <span className='text-ui-xs text-warning' title='The base colour multiplies the texture'>
                  Tints the texture —{' '}
                  <button type='button' className='underline' onClick={() => onChange({ baseColor: [1, 1, 1] })}>use white</button>
                  {' '}to show it as authored.
                </span>
              </PropertyRow>
            )],
            [has(v.metallic), d => <PropertyRow key='metallic' marks='metallic' label={scaled('metallic') ? 'Metallic × map' : 'Metallic'} doc='Metallic' divider={d}><Slider min={0} max={1} step={0.01} value={v.metallic!} onChange={x => onChange({ metallic: x })} /></PropertyRow>],
            [has(v.roughness), d => <PropertyRow key='roughness' marks='roughness' label={scaled('roughness') ? 'Roughness × map' : 'Roughness'} doc='Roughness' divider={d}><Slider min={0} max={1} step={0.01} value={v.roughness!} onChange={x => onChange({ roughness: x })} /></PropertyRow>],
            // Dielectric specular level. 0.5 reproduces the fixed 4% reflectance every non-metal used to
            // have; water sits near 0.35, skin near 0.42, gemstones 0.55-0.7. No effect at metallic 1.
            [has(v.reflectance), d => <PropertyRow key='reflectance' marks='reflectance' label={mapped?.reflectance ? 'Reflectance × map' : 'Reflectance'} doc='Reflectance' divider={d}><Slider min={0} max={1} step={0.01} value={v.reflectance!} onChange={x => onChange({ reflectance: x })} /></PropertyRow>],
            // glTF's rule for the sliders and their maps; older materials were made with a bound map replacing its
            // slider, and keep that until this is switched on.
            [has(v.factorsScaleMaps), d => <PropertyRow key='factorsScaleMaps' marks='factorsScaleMaps' label='Sliders scale maps' divider={d}><Toggle checked={v.factorsScaleMaps === true} onChange={c => onChange({ factorsScaleMaps: c })} doc={false} /></PropertyRow>],
            // Thin-surface light transmission (leaves, grass, paper). Stored in the G-buffer as a negative
            // metallic, so a translucent surface is always shaded as a dielectric.
            [has(v.translucency), d => <PropertyRow key='translucency' marks='translucency' label='Translucency' divider={d}><Slider min={0} max={1} step={0.01} value={v.translucency!} onChange={x => onChange({ translucency: x })} /></PropertyRow>],
            // The transmitted light's colour: a back-lit leaf glows yellow-green, an autumn one orange. Hue
            // only -- matched to the surface's brightness -- so Translucency stays the intensity.
            [has(v.translucencyColor) && (v.translucency ?? 0) > 0, d => <PropertyRow key='translucencyColor' marks='translucencyTint' label='Translucency colour' divider={d}><ColorInput color={hex(v.translucencyColor)} onChange={c => onChange({ translucencyColor: c })} /></PropertyRow>],
            [has(v.translucencyBlend) && (v.translucency ?? 0) > 0, d => <PropertyRow key='translucencyBlend' marks='translucencyTint' label='Colour blend' divider={d}><Slider min={0} max={1} step={0.01} value={v.translucencyBlend!} onChange={x => onChange({ translucencyBlend: x })} /></PropertyRow>],
            [has(v.opacity), d => <PropertyRow key='opacity' marks='opacity' label='Opacity' divider={d}><Slider min={0} max={1} step={0.01} value={v.opacity!} onChange={x => onChange({ opacity: x })} /></PropertyRow>],
            [has(v.emissive), d => <PropertyRow key='emissive' marks='emissiveFactor' label='Emissive' divider={d}><ColorInput color={hex(v.emissive)} onChange={c => onChange({ emissive: c })} /></PropertyRow>],
            // The colour is a hex picker and cannot exceed 1 per channel, below where bloom starts. The
            // colour is the hue; this is how hot. Above ~2 an emissive surface starts to bloom.
            [has(v.emissiveIntensity), d => <PropertyRow key='emissiveIntensity' marks='emissiveIntensity' label='Emissive power' divider={d}><Slider min={0} max={20} step={0.1} value={v.emissiveIntensity!} onChange={x => onChange({ emissiveIntensity: x })} /></PropertyRow>],
            [has(v.emissiveWeight), d => <PropertyRow key='emissiveWeight' marks='emissiveExposureWeight' label='Exposure weight' divider={d}><Slider min={0} max={1} step={0.05} value={v.emissiveWeight!} onChange={x => onChange({ emissiveWeight: x })} /></PropertyRow>],
          ])}
        </PropertyTable>
      </Section>
    </DocScope>
  );
}

/**
 * Cutout: the alpha threshold, with an optional mask slot beside it. On a transparent material (`opacityFromMask`
 * passed), the mask can be its opacity map instead of a cutout.
 */
export function CutoutSection({ value: v, onChange, mask }: SectionProps & { mask?: ReactNode }) {
  if (!has(v.alphaCutoff)) return null;
  const modeRow = !!mask && has(v.opacityFromMask);
  return (
    <DocScope page={DOC_PAGE}>
      <Section title='Cutout'>
        <PropertyTable columns={['40%', '60%']}>
          {/* The mask is read from RED (or the base colour's alpha). 0 disables the cutout entirely;
              anything above it discards where the mask falls below. */}
          <PropertyRow label='Alpha cutoff' marks='alphaCutoff' divider={!!mask}>
            <Slider min={0} max={1} step={0.01} value={v.alphaCutoff!} onChange={x => onChange({ alphaCutoff: x })} />
          </PropertyRow>
          {mask && <PropertyRow label='Mask' marks='textures.mask' divider={modeRow}>{mask}</PropertyRow>}
          {/* Cut where it is dark, or (transparent only) see through where it is dark: an opacity map. A cutout then
              reads the base colour's alpha. */}
          {modeRow && (
            <PropertyRow label='Mask use' marks='config.opacityFromMask' divider={false}>
              <Select value={v.opacityFromMask ? 'opacity' : 'cutout'} onChange={e => onChange({ opacityFromMask: e.target.value === 'opacity' })}>
                <option value='cutout'>Cutout</option>
                <option value='opacity'>Opacity</option>
              </Select>
            </PropertyRow>
          )}
        </PropertyTable>
      </Section>
    </DocScope>
  );
}

/** Wind: how a plant wearing the material sways in the scene's Wind. Read by instanced foliage only. */
export function WindSection({ value: v, onChange }: SectionProps) {
  if (!has(v.windStrength)) return null;
  const role: WindRole = v.windRole === 'leaves' ? 'leaves' : 'plant';
  return (
    <DocScope page={DOC_PAGE}>
      <Section title='Wind'>
        <PropertyTable columns={['40%', '60%']}>
          {/* A tree's bark and needles bend as one: the strongest of its materials sets the lean. */}
          <PropertyRow label='Strength' marks='windStrength' hint='How far a plant leans at full gust, as a fraction of its height. 0 = never moves. Grass ~0.3, trees ~0.08.'>
            <Slider min={0} max={1} step={0.01} value={v.windStrength!} onChange={x => onChange({ windStrength: x })} />
          </PropertyRow>
          <PropertyRow label='Stiffness' marks='windStiffness' hint='Higher is slower and steadier: grass ~0.6, a young tree ~1.5, an old trunk ~3.'>
            <Slider min={0.1} max={4} step={0.05} value={v.windStiffness ?? 1} onChange={x => onChange({ windStiffness: x })} />
          </PropertyRow>
          <PropertyRow label='Moves as' marks='windRole' divider={role === 'leaves'} hint='Bark: Whole plant — it rides the plant&#39;s sway rigidly, like a trunk. Needles and leaves: Leaves — they follow the trunk and add their own sprig sway and flutter, more toward the outside of the canopy, so they stay on their branches.'>
            <Select value={role} onChange={e => onChange({ windRole: e.target.value === 'leaves' ? 'leaves' : 'plant', windFlutter: v.windFlutter ?? 0.5 })}>
              <option value='plant'>Whole plant</option>
              <option value='leaves'>Leaves</option>
            </Select>
          </PropertyRow>
          {role === 'leaves' && (
            <PropertyRow label='Flutter' marks='windFlutter' divider={false} hint='How lively the leaves are on top of the plant&#39;s sway. 0 = they ride it rigidly.'>
              <Slider min={0} max={1} step={0.01} value={v.windFlutter ?? 0.5} onChange={x => onChange({ windFlutter: x })} />
            </PropertyRow>
          )}
        </PropertyTable>
      </Section>
    </DocScope>
  );
}

/**
 * Interaction: how a plant wearing the material gives way to what moves through it -- characters, moving
 * bodies, blasts -- and springs back. Read by instanced foliage only, like Wind.
 */
export function InteractionSection({ value: v, onChange }: SectionProps) {
  if (!has(v.interactBend)) return null;
  return (
    <DocScope page={DOC_PAGE}>
      <Section title='Interaction'>
        <PropertyTable columns={['40%', '60%']}>
          <PropertyRow label='Bend' marks='interactBend' hint='How far a plant gives way to a character or body passing through. 0 = rigid. Tall grass ~0.8, a bush ~0.6, a tree ~0.05.'>
            <Slider min={0} max={1} step={0.01} value={v.interactBend!} onChange={x => onChange({ interactBend: x })} />
          </PropertyRow>
          {(v.interactBend ?? 0) > 0 && (
            <PropertyRow label='Recovery' marks='interactRecovery' divider={false} hint='Seconds to spring back once it has passed. Grass ~1.5, a stiff bush ~1.'>
              <Slider min={0.1} max={10} step={0.1} value={v.interactRecovery ?? 1} onChange={x => onChange({ interactRecovery: x })} />
            </PropertyRow>
          )}
        </PropertyTable>
      </Section>
    </DocScope>
  );
}

/** Variation: a field of one asset varies plant by plant. Foliage materials only. */
export function VariationSection({ value: v, onChange }: SectionProps) {
  if (!has(v.variationHue)) return null;
  const dry = (v.variationDry ?? 0) > 0;
  return (
    <DocScope page={DOC_PAGE}>
      <Section title='Variation'>
        <PropertyTable columns={['40%', '60%']}>
          <PropertyRow label='Hue' marks='variationHue' hint='How far each plant&#39;s hue turns either way, as a fraction of the colour wheel. ~0.03 is subtle.'>
            <Slider min={0} max={0.5} step={0.005} value={v.variationHue!} onChange={x => onChange({ variationHue: x })} />
          </PropertyRow>
          <PropertyRow label='Brightness' marks='variationValue' hint='How much lighter or darker a plant can be than the next.'>
            <Slider min={0} max={1} step={0.01} value={v.variationValue ?? 0} onChange={x => onChange({ variationValue: x })} />
          </PropertyRow>
          <PropertyRow label='Dry share' marks='variationDry' divider={dry} hint='The share of plants that turn toward the dry colour.'>
            <Slider min={0} max={1} step={0.01} value={v.variationDry ?? 0} onChange={x => onChange({ variationDry: x })} />
          </PropertyRow>
          {dry && (
            <PropertyRow label='Dry colour' marks='dryColor' divider={false}>
              <ColorInput color={hex(v.dryColor)} onChange={c => onChange({ dryColor: c })} />
            </PropertyRow>
          )}
        </PropertyTable>
      </Section>
    </DocScope>
  );
}

/** Weather: how the plant answers the scene's Weather (rain, snow). Foliage materials only. */
export function WeatherSection({ value: v, onChange }: SectionProps) {
  if (!has(v.wetResponse)) return null;
  return (
    <DocScope page={DOC_PAGE}>
      <Section title='Weather'>
        <PropertyTable columns={['40%', '60%']}>
          <PropertyRow label='Wet response' marks='wetResponse' hint='How much rain darkens the plant and makes it glossy.'>
            <Slider min={0} max={1} step={0.01} value={v.wetResponse!} onChange={x => onChange({ wetResponse: x })} />
          </PropertyRow>
          <PropertyRow label='Snow cover' marks='snowCover' hint='How much snow settles on its up-facing surfaces. Needles hold it well, grass blades less.'>
            <Slider min={0} max={1} step={0.01} value={v.snowCover ?? 0} onChange={x => onChange({ snowCover: x })} />
          </PropertyRow>
          <PropertyRow label='Weight droop' marks='weightDroop' divider={false} hint='How far rain or snow weighs it down, as a fraction of its height.'>
            <Slider min={0} max={1} step={0.01} value={v.weightDroop ?? 0} onChange={x => onChange({ weightDroop: x })} />
          </PropertyRow>
        </PropertyTable>
      </Section>
    </DocScope>
  );
}

/** Gusts: what the wind's gusts do to the surface. Foliage materials only. */
export function GustSection({ value: v, onChange }: SectionProps) {
  if (!has(v.rippleSheen)) return null;
  const leaves = v.windRole === 'leaves';
  const flips = leaves && (v.leafFlip ?? 0) > 0;
  return (
    <DocScope page={DOC_PAGE}>
      <Section title='Gusts'>
        <PropertyTable columns={['40%', '60%']}>
          <PropertyRow label='Ripple sheen' marks='rippleSheen' divider={leaves} hint='How much a passing gust brightens the plant: the waves that roll across a meadow.'>
            <Slider min={0} max={1} step={0.01} value={v.rippleSheen!} onChange={x => onChange({ rippleSheen: x })} />
          </PropertyRow>
          {leaves && (
            <PropertyRow label='Leaf flip' marks='leafFlip' divider={flips} hint='How much gusts turn the leaves over to show their paler undersides.'>
              <Slider min={0} max={1} step={0.01} value={v.leafFlip ?? 0} onChange={x => onChange({ leafFlip: x })} />
            </PropertyRow>
          )}
          {flips && (
            <PropertyRow label='Underside colour' marks='undersideColor' divider={false}>
              <ColorInput color={hex(v.undersideColor)} onChange={c => onChange({ undersideColor: c })} />
            </PropertyRow>
          )}
        </PropertyTable>
      </Section>
    </DocScope>
  );
}

/** Everything only a foliage material has: Wind, Interaction, Variation, Weather, Gusts. */
export function FoliageSections({ value, onChange }: SectionProps) {
  return (<>
    <WindSection value={value} onChange={onChange} />
    <InteractionSection value={value} onChange={onChange} />
    <VariationSection value={value} onChange={onChange} />
    <WeatherSection value={value} onChange={onChange} />
    <GustSection value={value} onChange={onChange} />
  </>);
}

export interface MaterialFieldsProps extends SectionProps {
  /** Drawn as the Textures section, between Properties and Cutout. */
  textures?: ReactNode;
  /** Drawn beside Alpha cutoff. */
  mask?: ReactNode;
  /** Whether a base colour texture is assigned (warns when the colour tints it). */
  tintsTexture?: boolean;
}

/** A PBR material's whole panel: Properties, Textures, Cutout, and a foliage material's own sections. */
export function MaterialFields({ value, onChange, textures, mask, tintsTexture }: MaterialFieldsProps) {
  return (<>
    <PbrPropertiesSection value={value} onChange={onChange} tintsTexture={tintsTexture} />
    {textures && <DocScope page={DOC_PAGE}><Section title='Textures'>{textures}</Section></DocScope>}
    <CutoutSection value={value} onChange={onChange} mask={mask} />
    <FoliageSections value={value} onChange={onChange} />
  </>);
}

export default MaterialFields;
