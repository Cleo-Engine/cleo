import { useEffect, useState } from 'react';
import Collapsable from '@cleo/app-kit/ui/Collapsable';
import { DocScope } from '@cleo/app-kit/docs/DocScope';
import { PropertyTable, PropertyRow, Select, TextInput, Toggle, VectorInput } from '@cleo/app-kit/ui';
import { InfoIcon, ScriptIcon, TransformIcon } from './sectionIcons';
import { liveGame, useLiveGame } from '../playWindow/liveGame';
import type { LiveNodeDetail, LiveValue } from '../playWindow/protocol';
import { nodeTypeLabel } from '../sceneInspector/nodeTypeCatalog';
import { PROCESS_MODE_OPTIONS } from './propertyEditors/NodeInfo';

// The Properties panel for a node picked in the Scene panel's Application tree (playWindow/liveGame.ts): that node as
// it is in the application running in its window, a few times a second, and changed there as it is edited here. Nothing
// is kept: the application forgets it on Restart, and the scene being edited never sees it.

/** A text the running application takes when it is committed (Enter, or leaving the box), not on every key. */
function CommitText({ value, onCommit }: { value: string; onCommit: (value: string) => void }) {
  const [draft, setDraft] = useState(value);
  const [editing, setEditing] = useState(false);
  useEffect(() => { if (!editing) setDraft(value); }, [value, editing]);
  const commit = () => { setEditing(false); if (draft !== value) onCommit(draft); };
  return (
    <div onFocus={() => setEditing(true)} onBlur={commit}
         onKeyDown={e => { if (e.key === 'Enter') (e.target as HTMLElement).blur(); if (e.key === 'Escape') { setDraft(value); setEditing(false); } }}>
      <TextInput value={draft} onChange={setDraft} />
    </div>
  );
}

/** One script field: edited as what it holds, or shown as a preview when Studio cannot edit it. */
function FieldValue({ name, value }: { name: string; value: LiveValue }) {
  const set = (next: number | boolean | string | number[]) => liveGame.edit({ key: 'field', field: name, value: next });
  switch (value.kind) {
    case 'number': return <VectorInput value={[value.value]} labels={[]} precision={3} onChange={v => set(v[0])} />;
    case 'boolean': return <Toggle checked={value.value} onChange={set} />;
    case 'string': return <CommitText value={value.value} onCommit={set} />;
    case 'vector': return <VectorInput value={value.value} precision={3} onChange={set} />;
    case 'node': return <span className='text-ui-sm text-muted truncate' title={value.id}>{value.name}</span>;
    case 'other': return <span className='text-ui-sm text-dim truncate' title={value.text}>{value.text}</span>;
  }
}

function LiveNodeCards({ detail }: { detail: LiveNodeDetail }) {
  const edit = liveGame.edit;
  const root = detail.type === 'node' && detail.name === 'root';
  return (
    <>
      <Collapsable title='Running node' icon={<InfoIcon />} persistKey='live-node'>
        <div className='w-full p-2'>
          <PropertyTable>
            <PropertyRow label='Name'>
              {root ? <span className='text-ui-sm text-muted'>root</span> : <CommitText value={detail.name} onCommit={value => edit({ key: 'name', value })} />}
            </PropertyRow>
            <PropertyRow label='Type'>
              <span className='text-ui-sm text-muted'>{nodeTypeLabel(detail.type)}{detail.spawned ? '' : ' (dormant)'}</span>
            </PropertyRow>
            {!root && (
              <PropertyRow label='Visible'>
                <Toggle checked={detail.visible} onChange={value => edit({ key: 'visible', value })} />
              </PropertyRow>
            )}
            {!root && (
              <PropertyRow label='While paused'>
                <Select className='w-full' value={detail.processMode}
                  onChange={e => edit({ key: 'processMode', value: e.target.value as LiveNodeDetail['processMode'] })}>
                  {PROCESS_MODE_OPTIONS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
                </Select>
              </PropertyRow>
            )}
            {detail.groups.length > 0 && (
              <PropertyRow label='Groups'>
                <span className='text-ui-sm text-muted'>{detail.groups.join(', ')}</span>
              </PropertyRow>
            )}
          </PropertyTable>
        </div>
      </Collapsable>
      {!root && (
        <Collapsable title='Live transform' icon={<TransformIcon />} persistKey='live-transform'>
          <div className='w-full p-2'>
            <PropertyTable>
              <PropertyRow label='Position'>
                <VectorInput value={detail.position} precision={3} onChange={value => edit({ key: 'position', value })} />
              </PropertyRow>
              <PropertyRow label='Rotation'>
                <VectorInput value={detail.rotation} step={1} precision={1} onChange={value => edit({ key: 'rotation', value })} />
              </PropertyRow>
              <PropertyRow label='Scale'>
                <VectorInput value={detail.scale} precision={3} onChange={value => edit({ key: 'scale', value })} />
              </PropertyRow>
            </PropertyTable>
          </div>
        </Collapsable>
      )}
      {detail.script && (
        <Collapsable title='Script fields' icon={<ScriptIcon />} persistKey='live-script'
          badge={<span className='text-ui-sm text-muted'>{detail.script}</span>}>
          <div className='w-full p-2'>
            {detail.fields.length === 0
              ? <span className='text-ui-sm text-muted'>No fields.</span>
              : <PropertyTable>
                  {detail.fields.map(f => (
                    <PropertyRow key={f.name} label={f.name} doc={false}>
                      <FieldValue name={f.name} value={f.value} />
                    </PropertyRow>
                  ))}
                </PropertyTable>}
          </div>
        </Collapsable>
      )}
    </>
  );
}

/** The Properties panel while a node of the Application tree is picked. */
export default function LiveNodeInspector() {
  const { detail, gone } = useLiveGame();
  return (
    <DocScope page='studio/debugging' section='application-tree'>
      <div className='shrink-0 bg-primary/15 px-2 py-1 text-ui-sm text-fg'
           title='Changes here go to the application running in its window, and are gone on Restart. The scene is not changed.'>
        In the running application
      </div>
      {gone ? <div className='px-3 py-2 text-ui-sm text-muted'>This node is gone from the application.</div>
        : detail ? <LiveNodeCards detail={detail} />
        : <div className='px-3 py-2 text-ui-sm text-muted'>Reading the node…</div>}
    </DocScope>
  );
}
