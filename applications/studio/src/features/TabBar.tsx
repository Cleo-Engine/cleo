import { useEffect, useMemo, useRef, useState } from 'react';
import { useCleoEngine, type TabKind } from './EngineContext';
import { SCENE_TAB_ID, TAB_ASSET_KIND, type EditorTab } from './engineContextTypes';
import { useDocument } from './DocumentContext';
import { usePlayback } from './PlaybackContext';
import { useAssetLibrary } from './AssetLibraryContext';
import { useProject } from './ProjectContext';
import { useVfs } from './assets/VfsContext';
import { iconFor } from './assets/assetKinds';
import { indexByAsset, type AssetKind } from '../utils/vfs';
import { assetIdOfTab, assetRefOfTab } from '../utils/tabState';
import { groupTabStrip, type StripEntry } from '../utils/animationWorkspace';
import { Button, TAB_ACTIVE, TAB_BASE, cn, useContextMenu, type MenuEntry } from '@cleo/app-kit/ui';
import { useFlipList } from '@cleo/app-kit/ui/useFlipList';

// The asset-type icon shown on a tab. `TAB_ASSET_KIND` names the asset each kind edits; the two that edit
// none fall back to a glyph that describes what is on screen — an animation tab is a skinned mesh, and the
// scene tab is a scene.
function tabAssetKind(kind: TabKind): AssetKind {
  if (kind === 'stateMachine') return 'model';
  return TAB_ASSET_KIND[kind] ?? 'scene';
}

/** The asset an entry edits, as the explorer indexes it. */
type AssetRef = { kind: AssetKind; assetId: string };

/** A close's prompt title: the unsaved tabs' names, "A", "A and B", or "A, B and 3 more". */
function namesLabel(names: string[]): string {
  if (names.length <= 1) return names[0] ?? '';
  if (names.length === 2) return `${names[0]} and ${names[1]}`;
  if (names.length === 3) return `${names[0]}, ${names[1]} and ${names[2]}`;
  return `${names[0]}, ${names[1]} and ${names.length - 2} more`;
}

// Browser-style tab strip below the top bar: the scene tab (titled with the open scene asset) plus one tab
// per open asset. Tabs are reorderable by drag (HTML5 DnD) and asset tabs are closable; the scene tab is
// unclosable but movable. Every tab shows a dot when it has unsaved edits.
//
// A skeleton's animation editors (its skeleton, clips, animators and blend spaces) are ONE entry: the
// Character Animation workspace. Clicking it returns to whichever part was used last; the workspace bar
// under the strip switches parts. Closing it closes every part, with one unsaved-changes prompt.
//
// Right-clicking a tab opens its menu: Close, Close Others, Close All, Close to the Right, Close Saved, and Reveal in
// Asset Explorer when it edits an asset. The scene tab never closes; tabs with unsaved edits are asked about once.
/** A strip entry's React key, also its glide key (useFlipList): a workspace by its rig, a tab by its id. */
const keyOfEntry = (entry: StripEntry) => (entry.type === 'workspace' ? `ws:${entry.rigId}` : entry.tabId);

export default function TabBar() {
  const { tabs, activeTabId, dirtyTabs, setActiveTab, closeTab, closeTabs, reorderTabs } = useDocument();
  const { rigs, animations, animationFields, motionDatabases } = useAssetLibrary();
  const { openSceneId } = useProject();
  const { eventEmitter } = useCleoEngine();
  const { vfs } = useVfs();
  const { isPlayMode } = usePlayback();
  const [dragId, setDragId] = useState<string | null>(null);
  const menu = useContextMenu('Tab');
  const assetIndex = useMemo(() => indexByAsset(vfs), [vfs]);

  const entries = useMemo(() => groupTabStrip(tabs, { rigs, animations, animationFields, motionDatabases }), [tabs, rigs, animations, animationFields, motionDatabases]);
  // Reordering, opening and closing glide: the tabs slide into their new places instead of snapping.
  const stripRef = useRef<HTMLDivElement>(null);
  useFlipList(stripRef, useMemo(() => entries.map(keyOfEntry), [entries]));

  // The part each workspace showed last, so returning to it does not always land on its first part.
  const lastMember = useRef(new Map<string, string>());
  useEffect(() => {
    for (const e of entries) if (e.type === 'workspace' && e.memberIds.includes(activeTabId)) lastMember.current.set(e.rigId, activeTabId);
  }, [entries, activeTabId]);

  const byId = (id: string) => tabs.find(t => t.id === id) as EditorTab;
  const idsOf = (entry: StripEntry) => (entry.type === 'workspace' ? entry.memberIds : [entry.tabId]);
  const titleOf = (entry: StripEntry) => (entry.type === 'workspace' ? entry.title : byId(entry.tabId)?.title ?? '');
  const closable = (entry: StripEntry) => idsOf(entry).some(id => id !== SCENE_TAB_ID);
  const unsaved = (entry: StripEntry) => idsOf(entry).some(id => id !== SCENE_TAB_ID && dirtyTabs[id]);
  // An asset tab never saved at all ("New Material"): not dirty-marked, but nothing of it is on disk either, so
  // Close Saved leaves it open.
  const neverSaved = (entry: StripEntry) => idsOf(entry).some(id => {
    const tab = byId(id);
    return !!tab && TAB_ASSET_KIND[tab.kind] !== null && !assetIdOfTab(tab);
  });
  // The part a workspace opens on (the one used last), or the tab itself.
  const targetOf = (entry: StripEntry) => (entry.type === 'workspace' ? (lastMember.current.get(entry.rigId) ?? entry.memberIds[0]) : entry.tabId);

  // Close these entries' tabs (never the scene tab), asking once about those with unsaved edits, by name.
  const closeEntries = (list: StripEntry[]): Promise<boolean> => {
    const ids = list.flatMap(idsOf).filter(id => id !== SCENE_TAB_ID);
    const names = list.filter(unsaved).map(titleOf);
    return closeTabs(ids, namesLabel(names.length ? names : list.map(titleOf)));
  };

  // The asset an entry edits: the open scene for the scene tab, the skeleton for a Character Animation workspace,
  // the tab's own asset otherwise (none for a node's state machine or an unsaved new asset).
  const assetOf = (entry: StripEntry): AssetRef | null => {
    if (entry.type === 'workspace') return { kind: 'rig', assetId: entry.rigId };
    if (entry.tabId === SCENE_TAB_ID) return openSceneId ? { kind: 'scene', assetId: openSceneId } : null;
    const tab = byId(entry.tabId);
    return tab ? assetRefOfTab(tab) : null;
  };

  const rowsFor = (entry: StripEntry): MenuEntry[] => {
    const at = entries.indexOf(entry);
    const others = entries.filter(e => e !== entry && closable(e));
    const all = entries.filter(closable);
    const right = entries.slice(at + 1).filter(closable);
    const saved = entries.filter(e => closable(e) && !unsaved(e) && !neverSaved(e));
    const isScene = !closable(entry);
    const asset = assetOf(entry);
    const indexed = !!asset && assetIndex.has(`${asset.kind}:${asset.assetId}`);
    return [
      { kind: 'item', label: 'Close', disabled: isScene,
        title: isScene ? 'The scene tab stays open: it edits the open scene' : undefined,
        onSelect: () => void closeEntries([entry]) },
      { kind: 'item', label: 'Close Others', disabled: !others.length,
        title: !others.length ? 'No other tab to close'
          : isScene ? 'Close every tab but the scene tab' : 'Close every tab but this one and the scene tab',
        // The tab the menu was opened on ends up in front, as in a browser, unless the close was cancelled. After
        // the close, which may have moved the front to a neighbour of a tab it removed.
        onSelect: () => void closeEntries(others).then(closed => { if (closed) setActiveTab(targetOf(entry)); }) },
      { kind: 'item', label: 'Close All', disabled: !all.length,
        title: all.length ? 'Close every tab but the scene tab' : 'No tab to close: the scene tab stays open',
        onSelect: () => void closeEntries(all) },
      { kind: 'item', label: 'Close to the Right', disabled: !right.length,
        title: right.length ? 'Close the tabs after this one' : 'No tab to the right of this one',
        onSelect: () => void closeEntries(right) },
      { kind: 'item', label: 'Close Saved', disabled: !saved.length,
        title: saved.length ? 'Close every tab without unsaved changes' : 'No tab without unsaved changes to close',
        onSelect: () => void closeEntries(saved) },
      ...(asset ? [
        { kind: 'separator' as const },
        { kind: 'item' as const, label: 'Reveal in Asset Explorer', disabled: !indexed,
          title: indexed ? 'Show this asset in the Assets panel' : 'This asset is not in the asset explorer',
          onSelect: () => { eventEmitter.emit('REVEAL_ASSET', asset); } },
      ] : []),
    ];
  };

  const render = (entry: StripEntry) => {
    const isWs = entry.type === 'workspace';
    const key = keyOfEntry(entry);
    const memberIds = isWs ? entry.memberIds : [entry.tabId];
    const lead = byId(memberIds[0]);
    const active = memberIds.includes(activeTabId);
    const dirty = memberIds.some(id => dirtyTabs[id]);
    const title = isWs ? entry.title : lead.title;
    const target = isWs ? (lastMember.current.get(entry.rigId) ?? memberIds[0]) : entry.tabId;
    const tooltip = isWs ? `${entry.title} — Character Animation (${memberIds.length} open part${memberIds.length === 1 ? '' : 's'})` : title;
    return (
      <div
        key={key}
        data-flip-key={key}
        draggable={!isPlayMode}
        onDragStart={(e) => { setDragId(lead.id); e.dataTransfer.setData('text/cleo-doctab', lead.id); e.dataTransfer.effectAllowed = 'move'; }}
        onDragOver={(e) => { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; }}
        onDrop={(e) => { e.preventDefault(); const from = e.dataTransfer.getData('text/cleo-doctab') || dragId; if (from) reorderTabs(from, lead.id); setDragId(null); }}
        onDragEnd={() => setDragId(null)}
        onClick={() => setActiveTab(target)}
        onContextMenu={(e) => menu.open(e, rowsFor(entry))}
        title={tooltip}
        // Flat tabs (app-kit ui/activeStyles.ts): the one in front sits on the raised surface with the accent's bar
        // along its bottom; a sequence tab's bar is the Sequencer's orange, faint while another tab is in front.
        className={cn('group flex items-center gap-1.5 h-full px-3 rounded-t-md cursor-pointer select-none max-w-[200px]',
          active ? TAB_ACTIVE : TAB_BASE,
          lead.kind === 'sequence' && (active ? 'shadow-[inset_0_-2px_0_rgb(var(--sequence-tint))]' : 'shadow-[inset_0_-2px_0_rgb(var(--sequence-tint)/0.4)]'),
          isPlayMode && 'opacity-60 pointer-events-none')}
      >
        <img src={iconFor(isWs ? 'animation' : tabAssetKind(lead.kind))} className='w-3.5 h-3.5 shrink-0' alt='' draggable={false} />
        <span className='truncate text-ui'>{title}{isWs && <span className='text-muted'> · Animation</span>}</span>
        {dirty && <span className='ml-auto text-ui-xs leading-none text-warning' title='Unsaved changes'>●</span>}
        {lead.kind !== 'scene' && (
          <Button variant='remove' size='icon' className={cn('w-[16px] h-[16px] p-0 text-ui-sm leading-none rounded hover:bg-fg/15 hover:text-fg', !active && 'opacity-0 group-hover:opacity-100')}
            title={isWs ? 'Close this character\'s animation' : 'Close tab'}
            onClick={(e) => { e.stopPropagation(); if (isWs) void closeTabs(memberIds, title); else closeTab(entry.tabId); }}
          >✕</Button>
        )}
      </div>
    );
  };

  // The tabs fill the strip's height, ending on its bottom border. That is 29px (30 less the border): a tab taller
  // than it overflows, and overflow-x-auto makes overflow-y auto as well, so a pixel too many grew a vertical
  // scrollbar at the strip's right end. overflow-y-hidden keeps any such pixel from ever doing that again.
  return (
    <div ref={stripRef} className='relative shrink-0 h-[30px] w-full flex flex-row items-stretch bg-surface-sunken border-b border-fg/10 px-1 gap-0.5 overflow-x-auto overflow-y-hidden'>
      {entries.map(render)}
      {menu.element}
    </div>
  );
}
