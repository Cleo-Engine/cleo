import { useState, type ReactNode } from 'react';
import { DocScope } from '../docs/DocScope';
import Collapsable from '../ui/Collapsable';
import { ColorInput, colorToHex } from '../ui/ColorInput';
import { Section } from '../ui/Panel';
import { PresetMenu } from '../ui/PresetMenu';
import { PropertyRow, PropertyTable } from '../ui/PropertyTable';
import { MarkedValue } from '../ui/rowMarks';
import { Slider } from '../ui/Slider';
import { Toggle } from '../ui/Toggle';

// The material editor's Extras card: optional parts of a material's shaders (the engine's
// graphics/materialExtras.ts), one toggleable category each — Foliage, Subsurface, Clearcoat, Anisotropy,
// Iridescence, Wetness, Cover, Rim glow, Dissolve, and a transparent material's Refraction, Depth fade,
// Fresnel opacity, Distance fade and Back faces first. Switching a category on activates that part of the
// material's shaders and opens it; its settings and presets are inside.
//
// Values in, changes out, like MaterialFields: the caller owns the material. The categories are described
// by the engine's registry (passed in, so this file needs nothing from the engine), and documented in
// docs/studio/models-and-materials.md under Extras.

export type ExtraValue = number | boolean | number[];

/** The part of an engine `ExtraField` the card draws. */
export interface ExtraFieldView {
  key: string;
  label: string;
  kind: 'number' | 'color' | 'toggle' | 'angle';
  min?: number;
  max?: number;
  step?: number;
}

/** The part of an engine `ExtraSpec` the card draws. */
export interface ExtraView {
  id: string;
  group: 'simulation' | 'lighting' | 'surface' | 'transparency';
  label: string;
  fields: readonly ExtraFieldView[];
  presets: readonly { id: string; label: string; description: string }[];
}

export interface MaterialExtrasProps {
  /** The extras the material's shading model takes, in order (engine `extrasFor`). */
  extras: readonly ExtraView[];
  isOn: (id: string) => boolean;
  values: (id: string) => Record<string, ExtraValue>;
  onToggle: (id: string, on: boolean) => void;
  onChange: (id: string, key: string, value: ExtraValue) => void;
  onPreset: (id: string, presetId: string) => void;
  /** A category's body in place of its generated rows (Foliage: its Wind, Interaction... sections). */
  bodies?: Readonly<Record<string, ReactNode>>;
  /** A glyph per category, and the card's own. */
  icons?: Readonly<Record<string, ReactNode>>;
  icon?: ReactNode;
  /**
   * The instance mark of a category's switch, when it is not `extras.<id>.on` (a PBR material's Foliage is its
   * serialized `type`). Rows are always `extras.<id>.<key>`: the dotted keys of the material's JSON.
   */
  toggleMarks?: Readonly<Record<string, string>>;
  /**
   * Whether the material is transparent. The transparency extras act only while it is: the section says so
   * when it is not (the caller switches it on with the first of them).
   */
  transparent?: boolean;
}

const DOC_PAGE = 'studio/models-and-materials';
const GROUPS: { id: ExtraView['group']; title: string }[] = [
  { id: 'simulation', title: 'Simulation' },
  { id: 'lighting', title: 'Lighting' },
  { id: 'surface', title: 'Surface' },
  { id: 'transparency', title: 'Transparency' },
];
const storageKey = (id: string) => `cleo.collapsable.material.extras.${id}`;

/** The Extras card. Draws nothing when the material's shading model takes no extras. */
export function MaterialExtras(props: MaterialExtrasProps) {
  if (!props.extras.length) return null;
  return (
    <DocScope page={DOC_PAGE}>
      <Collapsable title='Extras' doc={`${DOC_PAGE}#extras`} icon={props.icon} persistKey='material.extras'>
        <div className='w-full p-2'>
          {GROUPS.map(group => {
            const list = props.extras.filter(e => e.group === group.id);
            if (!list.length) return null;
            return (
              <Section key={group.id} title={group.title} doc={`${DOC_PAGE}#extras::${group.title}`}>
                <div className='flex flex-col'>
                  {group.id === 'transparency' && props.transparent === false && list.some(e => props.isOn(e.id)) && (
                    <p className='px-1 pb-1 text-xs opacity-70'>These act while the material is Transparent (Options).</p>
                  )}
                  {list.map(spec => <ExtraCategory key={spec.id} spec={spec} {...props} />)}
                </div>
              </Section>
            );
          })}
        </div>
      </Collapsable>
    </DocScope>
  );
}

function ExtraCategory({ spec, isOn, values, onToggle, onChange, onPreset, bodies, icons, toggleMarks }:
                       MaterialExtrasProps & { spec: ExtraView }) {
  const on = isOn(spec.id);
  // Open whenever it is switched on, closed while it is off (there is nothing inside); a click on the header
  // folds an active one away, remembered like any other card.
  const [open, setOpen] = useState<boolean>(() => {
    try { const v = localStorage.getItem(storageKey(spec.id)); if (v != null) return v === '1'; } catch { /* ignore */ }
    return true;
  });
  const toggle = (next: boolean) => {
    onToggle(spec.id, next);
    if (next) {
      setOpen(true);
      try { localStorage.setItem(storageKey(spec.id), '1'); } catch { /* ignore */ }
    }
  };
  return (
    <Collapsable
      title={spec.label}
      // Each category is a heading of its own under Extras, its settings a table under it.
      doc={`${DOC_PAGE}#${spec.label.toLowerCase().replace(/\s+/g, '-')}`}
      icon={icons?.[spec.id]}
      persistKey={`material.extras.${spec.id}`}
      open={on && open}
      onOpenChange={setOpen}
      right={<>
        {on && spec.presets.length > 0 && (
          <PresetMenu presets={spec.presets} onApply={p => onPreset(spec.id, p.id)} title={`${spec.label} presets`} />
        )}
        <MarkedValue marks={toggleMarks?.[spec.id] ?? `extras.${spec.id}.on`}>
          <Toggle checked={on} onChange={toggle} title={on ? `Switch ${spec.label} off` : `Switch ${spec.label} on`} doc={false} />
        </MarkedValue>
      </>}
    >
      {on && (bodies?.[spec.id] || spec.fields.length > 0) && (
        <div className='w-full p-2'>
          {bodies?.[spec.id] ?? <ExtraRows spec={spec} values={values(spec.id)} onChange={(k, v) => onChange(spec.id, k, v)} />}
        </div>
      )}
    </Collapsable>
  );
}

function ExtraRows({ spec, values, onChange }: {
  spec: ExtraView; values: Record<string, ExtraValue>; onChange: (key: string, value: ExtraValue) => void;
}) {
  return (
    <PropertyTable columns={['40%', '60%']}>
      {spec.fields.map((f, i) => (
        <PropertyRow key={f.key} label={f.label} marks={`extras.${spec.id}.${f.key}`} divider={i < spec.fields.length - 1}>
          <ExtraInput field={f} value={values[f.key]} onChange={v => onChange(f.key, v)} />
        </PropertyRow>
      ))}
    </PropertyTable>
  );
}

function ExtraInput({ field, value, onChange }: { field: ExtraFieldView; value: ExtraValue | undefined; onChange: (v: ExtraValue) => void }) {
  switch (field.kind) {
    case 'toggle':
      return <Toggle checked={value === true} onChange={onChange} doc={false} />;
    case 'color':
      return <ColorInput color={colorToHex(Array.isArray(value) ? value : [1, 1, 1])} onChange={c => onChange(c)} />;
    case 'angle':
      return <Slider min={0} max={360} step={field.step ?? 1} value={Number(value ?? 0)} onChange={onChange} readout={v => `${Math.round(v)}°`} />;
    default:
      return <Slider min={field.min ?? 0} max={field.max ?? 1} step={field.step ?? 0.01} value={Number(value ?? 0)} onChange={onChange} />;
  }
}

export default MaterialExtras;
