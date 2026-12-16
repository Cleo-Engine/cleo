import { useMemo, useRef, useState } from 'react';
import { liveGame, useLiveGame } from '../playWindow/liveGame';
import { liveRows } from '../playWindow/liveRows';
import { Chevron, NodeTypeGlyph, ScriptIcon, plainNodeRole } from './sceneNodeParts';

// The Scene panel's Application tree: the scene tree of an application running in a window, live
// (playWindow/liveGame.ts). Picking a node shows it in the Properties panel, where it can be changed in the running
// application. Nothing here changes the scene being edited.

const INDENT = 12;
const GUTTER = 6;
/** Rows drawn at most: a filter matching thousands of nodes shows the first ones. */
const MAX_ROWS = 2000;

export default function LiveGameTree({ filter }: { filter: string }) {
  const { tree, selectedId } = useLiveGame();
  const [opened, setOpened] = useState<ReadonlyMap<string, boolean>>(() => new Map());
  // Takes the keyboard on a click, so Studio's node keys (Delete, Ctrl+D...), which act on the scene's selection, do
  // not fire while the application's tree is in front.
  const listRef = useRef<HTMLDivElement>(null);
  const rows = useMemo(() => tree ? liveRows(tree.nodes, opened, filter) : [], [tree, opened, filter]);
  const filtering = filter.trim() !== '';

  if (!tree) return <div className='flex-1 min-h-0 px-3 py-2 text-ui-sm text-muted'>Waiting for the application…</div>;

  const toggle = (id: string, open: boolean) => setOpened(prev => new Map(prev).set(id, !open));
  const shown = rows.slice(0, MAX_ROWS);
  const unlisted = tree.total - tree.nodes.length;

  return (
    <div ref={listRef} tabIndex={-1} className='flex-1 min-h-0 overflow-auto px-[5px] pb-1 outline-none' role='tree' aria-label='Application tree'>
      {shown.map(({ node, open }) => {
        const selected = node.id === selectedId;
        const asleep = node.hidden || node.dormant;
        return (
          <div key={node.id} role='treeitem' aria-selected={selected}
               onClick={() => { listRef.current?.focus(); liveGame.select(node.id); }}
               style={{ paddingLeft: GUTTER + node.depth * INDENT }}
               title={node.dormant ? 'Dormant until a script spawns it' : node.hidden ? 'Hidden' : undefined}
               className={`group relative flex items-center h-[22px] mt-[1px] pr-[6px] rounded-md overflow-hidden whitespace-nowrap ${
                 selected ? 'bg-primary/40 text-fg cursor-default' : 'text-fg hover:bg-fg/[0.06] cursor-pointer'}`}>
            <span className='flex items-center justify-center w-[16px] shrink-0 text-muted hover:text-fg'
                  onClick={e => { e.stopPropagation(); if (node.children && !filtering) toggle(node.id, open); }}>
              {node.children > 0 && <Chevron open={open} />}
            </span>
            <div className={`flex items-center min-w-0 flex-1 gap-[2px] ${asleep ? 'opacity-50' : ''}`}>
              <NodeTypeGlyph type={node.type} role={plainNodeRole(node.depth === 0, node.children)} />
              <span className='truncate'>{node.depth === 0 ? tree.scene || 'Scene' : node.name}</span>
            </div>
            {node.script && (
              <span className='flex items-center gap-[3px] shrink-0 ml-1 text-ui-sm text-muted' title={`Runs ${node.script}`}>
                <ScriptIcon />
                <span className='max-w-[90px] truncate'>{node.script}</span>
              </span>
            )}
          </div>
        );
      })}
      {(rows.length > shown.length || unlisted > 0) && (
        <div className='px-2 py-1 text-ui-sm text-dim'>
          {unlisted > 0 ? `The application has ${tree.total} nodes; the first ${tree.nodes.length} are listed.` : `${rows.length - shown.length} more match.`}
        </div>
      )}
    </div>
  );
}
