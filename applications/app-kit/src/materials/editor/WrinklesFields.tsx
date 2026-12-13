import { useMemo, type ReactNode } from 'react';
import { DEFAULT_WRINKLE_REGIONS, FACE_CONTROL_GROUPS, type FaceWrinklesDef } from 'cleo';
import { ComboSelect, Field, Select, Slider } from '../../ui';
import { CloseIcon } from '../../ui/icons';

// A face's wrinkles (engine faceDef.ts `wrinkles`): the wrinkled normal map, the region mask, the normal map it goes
// over, how strongly, and which controls crease each region. Shared by Studio's face editor (texture assets) and the
// Motion Creator's Face tab (the character's own image files): the values are whatever names the host gives its
// choices, so each keeps its own kind of reference.

export interface WrinkleChoice {
  value: string;
  label: string;
}

export interface WrinklesFieldsProps {
  wrinkles: FaceWrinklesDef | undefined;
  /** The new wrinkles (undefined: none), and an undo label. */
  onChange: (next: FaceWrinklesDef | undefined, label: string) => void;
  /** What the wrinkle map and the region mask can be. */
  images: readonly WrinkleChoice[];
  /** What it can go over (Over); "Any normal map" is always offered. */
  over: readonly WrinkleChoice[];
  /** Controls a region can be creased by, besides the built-in ones (a face's custom controls). */
  extraControls?: readonly string[];
  /** Docs key prefix, e.g. `studio/faces#`: each field resolves `<prefix>wrinkles::<label>`. */
  doc: string;
  /** Under the wrinkle map field: the host's own actions (upload, generate). */
  actions?: ReactNode;
}

const REGION_LABEL = ['Red', 'Green', 'Blue', 'Alpha'];

export function WrinklesFields({ wrinkles: w, onChange, images, over, extraControls, doc, actions }: WrinklesFieldsProps) {
  const patch = (p: Partial<FaceWrinklesDef>, label: string) => { if (w) onChange({ ...w, ...p }, label); };
  const regions = w ? (w.mask ? 4 : 1) : 0;
  const controls = useMemo(() => {
    const out: string[] = [];
    for (const g of FACE_CONTROL_GROUPS) out.push(...g.controls);
    for (const c of extraControls ?? []) if (!out.includes(c)) out.push(c);
    return out;
  }, [extraControls]);
  const overChoices = useMemo(() => {
    const list = [...over];
    if (w?.base && !list.some(c => c.value === w.base)) list.push({ value: w.base, label: w.base });
    return list;
  }, [over, w?.base]);
  return (
    <div className='space-y-1.5'>
      <Field label='Wrinkle map' doc={doc + 'wrinkles::Wrinkle map'} as='div'>
        <ComboSelect value={w?.normal ?? ''} choices={images as WrinkleChoice[]} noun='texture' allowCustom={false}
                     title='A normal map with the creases, in the same layout as the head’s own'
                     onChange={v => onChange(v ? { ...(w ?? { regions: DEFAULT_WRINKLE_REGIONS.map(r => [...r]) }), normal: v } : undefined, 'Wrinkle map')} />
      </Field>
      {actions}
      {w && (
        <>
          <Field label='Regions' doc={doc + 'wrinkles::Regions'} as='div'>
            <ComboSelect value={w.mask ?? ''} choices={images as WrinkleChoice[]} noun='texture' allowCustom={false}
                         title='A mask whose red, green, blue and alpha each mark a region; none: one region everywhere'
                         onChange={v => patch({ mask: v || undefined }, 'Wrinkle regions')} />
          </Field>
          <Field label='Over' doc={doc + 'wrinkles::Over'} as='div'>
            <Select value={w.base ?? ''} title='The normal map it goes over: the head’s (any: every part the face moves with a normal map)'
                    onChange={e => patch({ base: e.target.value || undefined }, 'Wrinkles over')}>
              <option value=''>Any normal map</option>
              {overChoices.map(c => <option key={c.value} value={c.value}>{c.label}</option>)}
            </Select>
          </Field>
          <Slider label='Strength' doc={doc + 'wrinkles::Strength'} min={0} max={2} step={0.05} readout value={w.strength ?? 1}
                  onChange={v => patch({ strength: v }, 'Wrinkle strength')} onReset={() => patch({ strength: undefined }, 'Wrinkle strength')} />
          {Array.from({ length: regions }, (_, r) => (
            <div key={r} className='space-y-0.5'>
              <div className='text-ui-xs text-dim'>{w.mask ? `${REGION_LABEL[r]} region` : 'Everywhere'}: creased by</div>
              <div className='flex flex-wrap items-center gap-1'>
                {(w.regions[r] ?? []).map(c => (
                  <span key={c} className='inline-flex items-center gap-0.5 rounded-sm bg-control px-1 text-ui-xs text-fg'>
                    {c}
                    <button type='button' className='text-muted hover:text-fg' title={`Stop ${c} creasing this region`}
                            onClick={() => patch({ regions: w.regions.map((list, k) => (k === r ? list.filter(x => x !== c) : list)) }, 'Wrinkle region')}>
                      <span className='block w-2.5 h-2.5'><CloseIcon /></span>
                    </button>
                  </span>
                ))}
                <Select value='' className='w-32' title='A control that creases this region'
                        onChange={e => {
                          const c = e.target.value;
                          if (!c) return;
                          const lists = Array.from({ length: 4 }, (_, k) => w.regions[k] ?? []);
                          patch({ regions: lists.map((list, k) => (k === r && !list.includes(c) ? [...list, c] : list)) }, 'Wrinkle region');
                        }}>
                  <option value=''>Add a control…</option>
                  {controls.filter(c => !(w.regions[r] ?? []).includes(c)).map(c => <option key={c} value={c}>{c}</option>)}
                </Select>
              </div>
            </div>
          ))}
        </>
      )}
    </div>
  );
}
