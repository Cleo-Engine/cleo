import { Button, Collapsable, Select, Toggle } from '@cleo/app-kit/ui';
import { PanelBody } from '../../../app/workspace';
import { UPRIGHTS, type RigUnits, type Upright } from '../../rig/rigDoc';
import { useRig } from './rigContext';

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
    </PanelBody>
  );
}
