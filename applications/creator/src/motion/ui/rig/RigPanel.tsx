import { Button, Collapsable, NameInput, PauseIcon, PlayIcon, SegmentedControl, Select, Slider, Toggle } from '@cleo/app-kit/ui';
import { PanelBody } from '../../../app/workspace';
import { markersComplete } from '../../rig/fitTemplate';
import type { BrushMode } from '../../rig/brush';
import { descendants } from '../../rig/skeletonEdit';
import { MARKERS, MAX_BONES, UPRIGHTS, type FingerCount, type RigBone, type RigUnits, type Upright, type WeightQuality } from '../../rig/rigDoc';
import { MARKER_LABEL } from './RigLayer';
import { useRig, type RigUiState } from './rigContext';

// The Rig tab: a static model made into a character the Motion Creator can pose, step by step. Model stands
// it up, facing +Z, in metres, on the floor; Skeleton makes the bones; Weights binds the mesh to them.

const UPRIGHT_LABEL: Record<Upright, string> = {
  none: 'Standing, as it came',
  'x-': 'Lying, head toward the front',
  'x+': 'Lying, head toward the back',
  'z+': 'Lying, head to the right',
  'z-': 'Lying, head to the left',
  flip: 'Upside down',
};

const UNIT_LABEL: Record<Exclude<RigUnits, 'auto'>, string> = { m: 'Metres', cm: 'Centimetres', mm: 'Millimetres', in: 'Inches' };
const unitOf = (scale: number) => (scale === 0.01 ? 'cm' : scale === 0.001 ? 'mm' : 'm');

export function RigPanel() {
  const r = useRig();
  if (!r.available || !r.rig) {
    return (
      <PanelBody>
        <div className='px-1 py-2 text-ui-sm text-muted'>
          Rig mode gives a model that came in without a skeleton its bones and weights, so it can be posed and animated
          like any character. Import a static .glb, .gltf or .fbx (the toolbar’s character list ▸ Import a model…, or drop
          it on the viewport): it opens here.
        </div>
      </PanelBody>
    );
  }
  const { rig, bake, editRig } = r;
  const height = bake ? bake.height : null;
  const detected = bake && rig.units === 'auto' ? UNIT_LABEL[unitOf(bake.unitScale)] : null;
  return (
    <PanelBody>
      {r.busy && <div className='px-1 pb-2 text-ui-xs text-muted'>{r.busy}…</div>}
      {rig.bones.length > 0 && (
        <div className='flex items-center gap-2 px-1 pb-2'>
          <SegmentedControl<'bones' | 'weights'> size='sm' value={r.weightsTool ? 'weights' : 'bones'} onChange={v => r.setWeightsTool(v === 'weights')}
            options={[{ value: 'bones', label: 'Skeleton', title: 'Edit the bones in the view (V switches)' },
                      { value: 'weights', label: 'Weights', title: 'See and paint the weights in the view (V switches)' }]} />
        </div>
      )}
      <Collapsable title='Model' persistKey='cleo_creator_rig_model'>
        <div className='flex items-center gap-2'>
          <span className='w-20 text-ui-sm text-muted'>Facing</span>
          <Button size='sm' title='Turn the model a quarter turn to its left, about the vertical'
                  onClick={() => editRig(x => ({ ...x, turn: (x.turn + 1) % 4 }), 'Turn the model')}>Turn left</Button>
          <Button size='sm' title='Turn the model a quarter turn to its right, about the vertical'
                  onClick={() => editRig(x => ({ ...x, turn: (x.turn + 3) % 4 }), 'Turn the model')}>Turn right</Button>
        </div>
        <div className='flex items-center gap-2 pt-1'>
          <span className='w-20 text-ui-sm text-muted'>Stand up</span>
          <Select className='flex-1' value={rig.upright} title='How the model lay as it came: it is stood upright from there'
                  onChange={e => editRig(x => ({ ...x, upright: e.target.value as Upright }), 'Stand the model up')}>
            {UPRIGHTS.map(u => <option key={u} value={u}>{UPRIGHT_LABEL[u]}</option>)}
          </Select>
        </div>
        <div className='flex items-center gap-2 pt-1'>
          <span className='w-20 text-ui-sm text-muted'>Units</span>
          <Select className='flex-1' value={rig.units} title='What one unit of the model is: found from its size, or say'
                  onChange={e => editRig(x => ({ ...x, units: e.target.value as RigUnits }), 'Units')}>
            <option value='auto'>{detected ? `Found: ${detected}` : 'Find from its size'}</option>
            {(Object.keys(UNIT_LABEL) as (keyof typeof UNIT_LABEL)[]).map(u => <option key={u} value={u}>{UNIT_LABEL[u]}</option>)}
          </Select>
        </div>
        <Toggle label='Stand on the floor' checked={rig.floor} onChange={v => editRig(x => ({ ...x, floor: v }), 'Stand on the floor')} />
        {height !== null && (
          <div className='pt-1 text-ui-xs text-dim'>
            {height.toFixed(2)} m tall · {bake!.vertexCount.toLocaleString()} vertices in {bake!.parts.length} part{bake!.parts.length === 1 ? '' : 's'}.
            It should stand on the grid facing you, as the front view shows it.
          </div>
        )}
      </Collapsable>
      <Collapsable title='Skeleton' persistKey='cleo_creator_rig_skeleton'>
        <SkeletonSection r={r} />
      </Collapsable>
      {rig.bones.length > 0 && (
        <Collapsable title='Weights' persistKey='cleo_creator_rig_weights'>
          <WeightsSection r={r} />
        </Collapsable>
      )}
      {rig.bones.length > 0 && (
        <Collapsable title='Test motion' persistKey='cleo_creator_rig_test'>
          <TestSection r={r} />
        </Collapsable>
      )}
    </PanelBody>
  );
}

const shortName = (n: string) => n.replace(/^.*[:|]/, '');

function SkeletonSection({ r }: { r: RigUiState }) {
  const rig = r.rig!;
  if (!rig.template) {
    return (
      <div className='flex flex-col gap-1'>
        <div className='text-ui-sm text-muted'>What kind of skeleton does it need?</div>
        <div className='flex gap-2'>
          <Button size='sm' title='Two arms, two legs, a head: fitted from a few clicks, with Mixamo’s bone names, so every humanoid clip plays on it'
                  onClick={() => r.chooseTemplate('humanoid')}>Humanoid</Button>
          <Button size='sm' title='Any other shape (a tail, a creature, a prop): start from one bone and grow the rest'
                  onClick={() => r.chooseTemplate('custom')}>Custom</Button>
        </div>
      </div>
    );
  }
  if (r.tool === 'markers' || (rig.template === 'humanoid' && !rig.bones.length)) {
    const done = markersComplete(rig.markers);
    return (
      <div className='flex flex-col gap-1'>
        <div className='flex items-center gap-2'>
          <span className='w-20 text-ui-sm text-muted'>Fingers</span>
          <SegmentedControl<FingerCount> size='sm' value={rig.fingers} onChange={r.setFingers}
            options={[{ value: 0, label: 'None', title: 'Mitten hands: one bone each' },
                      { value: 3, label: '3', title: 'The thumb, the index and the middle finger' },
                      { value: 5, label: '5', title: 'Every finger' }]} />
        </div>
        <Toggle label='Mirror' checked={rig.mirror} onChange={r.setMirror} />
        <div className='pt-1 text-ui-xs text-dim'>
          Click each on the model, in the front view: it goes inside the limb under the pointer. Its left side is on your right.
        </div>
        <div className='flex flex-col'>
          {MARKERS.filter(m => !rig.mirror || !m.endsWith('.R')).map(m => (
            <button key={m} className={`flex items-center justify-between rounded px-1 py-0.5 text-left text-ui-sm hover:bg-control ${r.placing === m ? 'bg-accent/20 text-fg' : 'text-muted'}`}
                    title={rig.markers[m] ? 'Click to place it again' : 'Placed next'} onClick={() => r.setReplacing(m)}>
              <span>{MARKER_LABEL[m]}{rig.mirror && m.endsWith('.L') ? ' (and right)' : ''}</span>
              <span className='text-ui-xs'>{rig.markers[m] ? 'placed' : r.placing === m ? 'click it' : ''}</span>
            </button>
          ))}
        </div>
        <div className='flex gap-2 pt-1'>
          <Button size='sm' disabled={!done} onClick={r.fit}
                  title={done ? 'Fit the humanoid skeleton to the markers' : 'Place every marker first'}>
            {rig.bones.length ? 'Fit again' : 'Make the skeleton'}
          </Button>
          {rig.bones.length > 0 && <Button size='sm' variant='ghost' onClick={() => r.setMarkerTool(false)}>Back to the bones</Button>}
        </div>
      </div>
    );
  }
  return <BoneEditor r={r} />;
}

function BoneEditor({ r }: { r: RigUiState }) {
  const rig = r.rig!;
  const bones = rig.bones;
  const depth = new Map<string, number>();
  for (const b of bones) depth.set(b.id, b.parent === null ? 0 : (depth.get(b.parent) ?? 0) + 1);
  const sel = bones.find(b => b.id === r.selected) ?? null;
  const below = sel ? descendants(bones, sel.id) : new Set<string>();
  const parents = sel ? bones.filter(b => b.id !== sel.id && !below.has(b.id)) : [];
  return (
    <div className='flex flex-col gap-1'>
      <div className='max-h-64 overflow-auto rounded border border-border'>
        {bones.map((b: RigBone) => (
          <button key={b.id} onClick={() => r.setSelected(b.id === r.selected ? null : b.id)}
                  className={`block w-full truncate px-1 py-px text-left text-ui-sm ${b.id === r.selected ? 'bg-accent/25 text-fg' : 'text-muted hover:bg-control'}`}
                  style={{ paddingLeft: 4 + (depth.get(b.id) ?? 0) * 10 }}>
            {shortName(b.name)}
          </button>
        ))}
      </div>
      {sel ? (
        <div className='flex flex-col gap-1 pt-1'>
          <div className='flex items-center gap-2'>
            <span className='w-14 text-ui-sm text-muted'>Name</span>
            <NameInput value={sel.name} onCommit={n => r.rename(sel.id, n)}
                       validate={n => (bones.some(b => b.id !== sel.id && b.name === n.trim()) ? 'Another bone has that name' : null)} />
          </div>
          {sel.parent !== null && (
            <div className='flex items-center gap-2'>
              <span className='w-14 text-ui-sm text-muted'>Parent</span>
              <Select className='flex-1' value={sel.parent} onChange={e => r.reparent(sel.id, e.target.value)}>
                {parents.map(b => <option key={b.id} value={b.id}>{shortName(b.name)}</option>)}
              </Select>
            </div>
          )}
          <div className='flex gap-2'>
            <Button size='sm' disabled={sel.parent === null} onClick={() => r.mirror(sel.id)}
                    title='Copy this bone and the ones below it onto the other side of the body (or move the copies there)'>Mirror</Button>
            <Button size='sm' onClick={r.removeSelected} title='Delete the bone (Delete): what hangs from it hangs from its parent'>Delete</Button>
          </div>
        </div>
      ) : (
        <div className='text-ui-xs text-dim'>Click a joint, in the viewport or the list, to pick it.</div>
      )}
      <Toggle label='Centre in the limb' checked={r.centre} onChange={r.setCentre} />
      <div className='flex flex-wrap gap-2 pt-1'>
        {rig.template === 'humanoid' && <Button size='sm' variant='ghost' onClick={() => r.setMarkerTool(true)} title='Move the markers and fit the template again'>Edit the markers</Button>}
        <Button size='sm' variant='ghost' onClick={r.startOver} title='Remove every bone and start the skeleton again'>Start over</Button>
      </div>
      <div className='text-ui-xs text-dim'>{bones.length} of {MAX_BONES} bones.</div>
    </div>
  );
}

function WeightsSection({ r }: { r: RigUiState }) {
  const rig = r.rig!;
  const bake = r.bake;
  const status = r.making ? null
    : r.bound && rig.stale ? 'The skeleton changed since the weights were made: they still bind it, but make them again for the new bones.'
    : r.bound ? 'Bound by its own weights, made through the body.'
    : rig.weights ? 'The weights were made on the model as it stood before: make them again.'
    : 'For now each part follows the bones nearest it. Make the weights for a clean bend.';
  return (
    <div className='flex flex-col gap-1'>
      {status && <div className='text-ui-xs text-dim'>{status}</div>}
      {r.weightsTool && <BrushControls r={r} />}
      <div className='flex items-center gap-2 pt-1'>
        <Button size='sm' variant='ghost' onClick={r.downloadGlb}
                title='The character as a skinned .glb: its model, skeleton and weights, for a 3D package or another engine (Studio gets it on its own)'>
          Download .glb
        </Button>
      </div>
      <div className='flex items-center gap-2'>
        <span className='w-20 text-ui-sm text-muted'>Quality</span>
        <SegmentedControl<WeightQuality> size='sm' value={rig.quality} onChange={q => r.editRig(x => ({ ...x, quality: q }), 'Weight quality')}
          options={[{ value: 'draft', label: 'Draft', title: 'Coarse and quick' },
                    { value: 'normal', label: 'Normal', title: 'A cell about a centimetre across, for a figure of human height' },
                    { value: 'fine', label: 'Fine', title: 'Finer cells: thin parts close together (fingers, a skirt over the legs) kept apart, more slowly' }]} />
      </div>
      <div className='flex items-center gap-2 pt-1'>
        {r.making
          ? <><span className='flex-1 truncate text-ui-xs text-muted'>{r.busy}</span><Button size='sm' onClick={r.cancelWeights}>Cancel</Button></>
          : <Button size='sm' onClick={r.makeWeights} title='Measure each bone’s reach through the body and weight every vertex by it'>
              {r.bound ? 'Make them again' : 'Make the weights'}
            </Button>}
      </div>
      {bake && bake.parts.length > 1 && (
        <div className='flex flex-col gap-1 pt-1'>
          <div className='text-ui-xs text-dim'>A part can follow one bone wholly (eyes, a helmet, a held prop):</div>
          {bake.parts.map(p => (
            <div key={p.key} className='flex items-center gap-2'>
              <span className='w-28 truncate text-ui-sm text-muted' title={p.name}>{p.name}</span>
              <Select className='flex-1' value={rig.rigid[p.key] ?? ''}
                      onChange={e => r.editRig(x => {
                        const rigid = { ...x.rigid };
                        if (e.target.value) rigid[p.key] = e.target.value; else delete rigid[p.key];
                        return { ...x, rigid };
                      }, 'Bind a part')}>
                <option value=''>Its weights</option>
                {rig.bones.map(b => <option key={b.id} value={b.id}>{shortName(b.name)}</option>)}
              </Select>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function TestSection({ r }: { r: RigUiState }) {
  const t = r.testing;
  return (
    <div className='flex flex-col gap-1'>
      <div className='flex items-center gap-2'>
        <Button size='sm' className='px-1.5' aria-label={t?.playing ? 'Pause the test motion' : 'Play the test motion'}
                title='Put the figure through its range: arms up, reach, kick, bend and twist, fists'
                onClick={() => r.setTesting(t?.playing ? { playing: false, time: t.time } : { playing: true, time: t?.time ?? 0 })}>
          <span className='block h-3.5 w-3.5'>{t?.playing ? <PauseIcon /> : <PlayIcon />}</span>
        </Button>
        <Slider className='flex-1' min={0} max={Math.max(0.01, r.testLength)} step={0.01} value={t?.time ?? 0}
                onChange={v => r.setTesting({ playing: false, time: v })} />
        <Button size='sm' variant='ghost' disabled={!t} onClick={() => r.setTesting(null)} title='Back to the rest pose'>Rest</Button>
      </div>
      <div className='text-ui-xs text-dim'>Hold it at a moment that bends badly and the weights can be fixed there.</div>
    </div>
  );
}

function BrushControls({ r }: { r: RigUiState }) {
  const rig = r.rig!;
  const b = r.brush;
  const depth = new Map<string, number>();
  for (const x of rig.bones) depth.set(x.id, x.parent === null ? 0 : (depth.get(x.parent) ?? 0) + 1);
  return (
    <div className='flex flex-col gap-1 rounded border border-border p-1'>
      <div className='flex items-center gap-2'>
        <span className='w-20 text-ui-sm text-muted'>Brush</span>
        <SegmentedControl<BrushMode> size='sm' value={b.mode} onChange={mode => r.setBrush({ ...b, mode })}
          options={[{ value: 'add', label: 'Add', title: 'Give the bone more of what is under the brush' },
                    { value: 'remove', label: 'Remove', title: 'Take the bone’s weight away (Ctrl-drag in Add)' },
                    { value: 'smooth', label: 'Smooth', title: 'Even the weights out with their neighbours (Shift-drag)' }]} />
      </div>
      <Slider label='Radius (m)' min={0.005} max={0.5} step={0.005} value={b.radius} onChange={radius => r.setBrush({ ...b, radius })} />
      <Slider label='Strength' min={0.02} max={1} step={0.01} value={b.strength} onChange={strength => r.setBrush({ ...b, strength })} />
      <Toggle label='Mirror' checked={b.mirror} onChange={mirror => r.setBrush({ ...b, mirror })} />
      <Toggle label='Front faces only' checked={b.frontOnly} onChange={frontOnly => r.setBrush({ ...b, frontOnly })} />
      <div className='pt-1 text-ui-xs text-dim'>The bone painted, red where it moves the mesh wholly, blue where not at all. Alt-click the model to pick the bone there.</div>
      <div className='max-h-48 overflow-auto rounded border border-border'>
        {rig.bones.map(x => (
          <button key={x.id} onClick={() => r.setSelected(x.id)}
                  className={`block w-full truncate px-1 py-px text-left text-ui-sm ${x.id === r.paintBone ? 'bg-accent/25 text-fg' : 'text-muted hover:bg-control'}`}
                  style={{ paddingLeft: 4 + (depth.get(x.id) ?? 0) * 10 }}>
            {shortName(x.name)}
          </button>
        ))}
      </div>
    </div>
  );
}
