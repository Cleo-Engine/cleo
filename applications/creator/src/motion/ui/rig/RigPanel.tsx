import { Button, Collapsable, NameInput, SegmentedControl, Select, Toggle } from '@cleo/app-kit/ui';
import { PanelBody } from '../../../app/workspace';
import { markersComplete } from '../../rig/fitTemplate';
import { descendants } from '../../rig/skeletonEdit';
import { MARKERS, MAX_BONES, UPRIGHTS, type FingerCount, type RigBone, type RigUnits, type Upright } from '../../rig/rigDoc';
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
