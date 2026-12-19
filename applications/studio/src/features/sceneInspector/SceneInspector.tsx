import { useProjectFeatures, experimentalTitle } from '../projectFeatures/featureUi';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { NodeRendererProps, Tree, TreeApi, type NodeApi, type RowRendererProps } from 'react-arborist'
import { experimentalFeatureOfNodeType } from 'cleo'
import { useCleoEngine } from '../EngineContext'
import { CleoEngine, Logger, Node, isEditorOwnedName, isUINodeType } from 'cleo';
import type { SceneChange } from 'cleo';
import { NEW_NODE_MIME, addItemTo, findAddItem } from './addCatalog';
import { carriesScan, scanNodeFor, scanOfDrop } from '../../utils/scanNodes';
import { carriesVideo, videoOfDrop } from '../video/videoNodes';
import { nodeForDroppedVideo } from '../video/videoDrop';
import { noteAdded } from './addPrefs';
import { twoDOf } from '../options/projectSettings';
import { TEMPLATE_ID_VAR } from '../../utils/templates';
import { LOCK_VAR, isLockedSelf } from '../../utils/nodeLock';
import { matchesKey } from '../keymap/studioKeymap';
import { getScriptIdOf } from '../../utils/scripts';
import { validateNodeName } from '../../utils/nodeNames';
import { useElementSize } from '@cleo/app-kit/utils/useElementSize';
import { useScopedDndManager } from '../../utils/treeDnd';
import { useTreeFocusGuard } from '../../utils/treeFocusGuard';
import { Button, TextInput, useContextMenu } from '@cleo/app-kit/ui';
import { filterSceneTree, nameMatches, pinnedParentCount, scrollClearOfPins, type NodeDescription } from './sceneGraphLayout';
import { ParentArrowIcon } from './menuIcons';
import { Chevron, GameTreeIcon, GraphViewIcon, NodeControls, NodeTypeGlyph, RenameField, plainNodeRole } from './sceneNodeParts';
import { LightTintsProvider, useLightTints } from './lightTints';
import LiveGameTree from './LiveGameTree';
import { useWindowPlay } from '../playWindow/windowPlay';
import { liveGame, useLiveGame } from '../playWindow/liveGame';
import SceneGraphView, { type GraphMove } from './SceneGraphView';
import { useSceneNodeActions } from './useSceneNodeActions';
import { selectSet, setPanelSelection, subscribePanelSelection } from './panelSelection';
import { addChildRefusal, copyLockApplies, hasEditableChildren, isLockedInCopy, isTemplateNode, lockedCopiesAround, restructureRefusal, EDITABLE_CHILDREN_VAR } from '../../utils/copyEditing';

/** The panel's two views of one hierarchy. The choice is kept across sessions. */
type SceneView = 'tree' | 'graph';
const VIEW_KEY = 'cleo_scene_tree_view';
const readView = (): SceneView => {
  try { return localStorage.getItem(VIEW_KEY) === 'graph' ? 'graph' : 'tree'; } catch { return 'tree'; }
};

const ROW_HEIGHT = 22;
const INDENT = 12;
const GUTTER = 6;   // left inset before the first level, so a rule never hugs the panel edge
const CHEVRON = 16; // the disclosure column; guides are centred on it

/** The one MIME the tree accepts besides new nodes. Node-to-node moves are react-arborist's job now. */
const SCRIPT_MIME = 'text/cleo-script';

/**
 * Nodes the tree never shows: debug/editor helpers and the chunks a landscape subdivides itself into.
 * The helper test is `isEditorOwnedName` — the same name contract the publish pass strips by — and
 * deliberately NAME-based, not `Node.isEditorOwned`: a flag-owned preview holder (the animation-field
 * subject, say) must stay visible in its tab's tree. Terrain chunks are engine content, not editor-owned,
 * so they are hidden separately.
 */
const isHiddenInTree = (node: Node): boolean =>
  isEditorOwnedName(node.name) || node.name.startsWith('__terrain_chunk__') || node.name.startsWith('__element_chunk__')
  || node.name.startsWith('__content_part__');

/** A parent's children as the tree shows them — the index space react-arborist reports drops in. */
const shownChildren = (node: Node): Node[] => node.children.filter(child => !isHiddenInTree(child));

const isAncestorOf = (maybeAncestor: Node, node: Node): boolean => {
  for (let p: Node | null = node.parent; p; p = p.parent) if (p === maybeAncestor) return true;
  return false;
};

/**
 * The faint vertical rules tying a child to its parent: one per level, absolutely positioned and centred
 * on that level's ancestor chevron. Drawn inside the row rather than as padding, so hover and selection
 * fills still sweep the full width. `upTo` leaves the parent's own rule out (the selected row draws its arrow there).
 */
const IndentGuides = ({ level, upTo = level }: { level: number; upTo?: number }) => (
  <>
    {Array.from({ length: upTo }, (_, i) => (
      <span key={i} aria-hidden className='absolute inset-y-0 w-px bg-fg/[0.08] pointer-events-none'
            style={{ left: GUTTER + i * INDENT + CHEVRON / 2 }} />
    ))}
  </>
);

/**
 * The tree's row element: react-arborist's own, but no wider than the list. Arborist gives every row
 * `min-width: max-content`, so a long name widened its row past the panel, the name never truncated, and the row's
 * buttons (the eye, the edit-template pen) scrolled out of sight.
 */
function SceneTreeRow({ node, attrs, innerRef, children }: RowRendererProps<NodeDescription>) {
  return (
    <div {...attrs} style={{ ...attrs.style, minWidth: 0 }} ref={innerRef}
         onFocus={(e) => e.stopPropagation()} onClick={node.handleClick}>
      {children}
    </div>
  );
}

/** A row's text colour and fill: selected, a drop target, or plain (a UI element's tinted). */
function rowTone(data: NodeDescription, selected: boolean, dropTarget = false): string {
  // UI elements are tinted so a HUD subtree is distinguishable from world geometry. A SELECTED row drops
  // the tint for the standard indigo fill and white text: selection must never be ambiguous.
  return selected ? 'bg-primary/40 text-fg cursor-default'
    : dropTarget ? 'bg-primary/20 cursor-pointer'
      : `${isUINodeType(data.type) ? 'text-node-ui ' : 'text-fg '}hover:bg-fg/[0.06] cursor-pointer`;
}

/**
 * What a row shows after its indent: the disclosure chevron, the type glyph and name (dimmed while dormant or
 * off-feature), and the row's buttons. The tree's rows and the pinned parents above them both draw it, so the two
 * cannot drift apart. `name` replaces the name (the rename field).
 */
function SceneRowBody({ data, level, open, onToggle, name }: {
  data: NodeDescription; level: number; open: boolean; onToggle?: () => void; name?: React.ReactNode;
}) {
  // A node of a feature the project leaves out (Project ▸ Features) stays in the scene, but a published application
  // drops it: the row says so.
  const offFeature = useProjectFeatures().offFeatureOfNodeType(data.type);
  const experimental = experimentalFeatureOfNodeType(data.type);
  return (
    <>
      {/* Always occupied, so names line up whether or not a row can be opened. */}
      <span className='flex items-center justify-center w-[16px] shrink-0 text-muted hover:text-fg z-[1]'
            onClick={(e) => { e.stopPropagation(); if (data.children.length) onToggle?.(); }}>
        { data.children.length > 0 && <Chevron open={open} /> }
      </span>
      {/* Dormant nodes (spawnOnStart off) read as "present but asleep": the row is dimmed, but stays fully
          interactive — it is still authored here, and the only way to select it. */}
      {/* A locked copy's insides, shown while a part of it is selected, are greyed too: selectable, nothing more. */}
      <div className={`flex items-center min-w-0 flex-1 ${data.spawnOnStart === false || offFeature || data.inLockedCopy ? 'opacity-50' : ''}`}
           title={[offFeature ? `Not shipped: the ${offFeature.label} feature is off for this project (Project ▸ Features)`
             : data.spawnOnStart === false ? 'Dormant until a script spawns it' : '',
             data.inLockedCopy ? 'Inside a placed template: it is as its template has it. Change it in the template, or turn on Editable Children' : '',
             data.fromTemplate ? 'From its template: it keeps its name and place in the copy' : '',
             experimental ? experimentalTitle(experimental) : ''].filter(Boolean).join(String.fromCharCode(10)) || undefined}>
        <NodeTypeGlyph type={data.type} templateId={data.templateId} nodeId={data.id} role={plainNodeRole(level === 0, data.children.length)}
                       className='align-middle shrink-0' />
        { name ?? <span className={`truncate ${offFeature ? 'line-through' : ''} ${data.fromTemplate ? 'italic text-muted' : ''}`}>{data.name}</span> }
      </div>
      <NodeControls data={data} />
    </>
  );
}

/** Select `id` in the tree as a click on its row would (Studio's selection follows), and bring its row into view. */
function selectInTree(tree: TreeApi<NodeDescription>, id: string): void {
  tree.select(id);
  void tree.scrollTo(id)?.catch(() => undefined);
}

/** The tree's rename field: arborist's own submit/reset. */
function RenameInput({ node }: { node: NodeRendererProps<NodeDescription>['node'] }) {
  return <RenameField initial={node.data.name} onSubmit={(name) => node.submit(name)} onCancel={() => node.reset()} />;
}

/**
 * One row: type icon, script/template shortcuts, visibility toggle, dormant dimming and UI tint. The selected row
 * shows an arrow in its parent's guide column that selects the parent.
 * react-arborist's `style` (its indent, as padding) is re-derived below instead of applied, so the row can
 * add its own gutter and paint the guides behind a fill that runs the full width.
 */
function SceneNodeRow({ node, dragHandle }: NodeRendererProps<NodeDescription>) {
  const data = node.data;
  const selected = node.isSelected;
  // The parent this row's arrow selects: any row but the top one has one.
  const parent = selected && node.level > 0 && node.parent && !node.parent.isRoot ? node.parent : null;

  const handleDragStart = (event: React.DragEvent<HTMLDivElement>) => {
    // react-dnd carries moves within the tree; these are for targets outside it (the Assets explorer,
    // node-reference fields). The dedicated MIME tells a scene node from other text/plain drags.
    event.dataTransfer.setData('text/cleo-node', data.id);
    event.dataTransfer.setData('text/plain', data.id);
  };

  return (
    <div
      id={data.id}
      ref={dragHandle}
      onDoubleClick={() => { if (node.isEditable) void node.edit(); }}
      onDragStart={handleDragStart}
      style={{ paddingLeft: GUTTER + node.level * INDENT }}
      // The full row height, no margin: the indent guides run unbroken from row to row.
      className={`scene-item group relative flex items-center h-full pr-[6px] rounded-md overflow-hidden whitespace-nowrap ${
        rowTone(data, selected, node.willReceiveDrop)}`}>
      <IndentGuides level={node.level} upTo={parent ? node.level - 1 : node.level} />
      { parent && (
        <button type='button' title='Select its parent' aria-label='Select its parent'
                onClick={(e) => { e.stopPropagation(); selectInTree(node.tree, parent.id); }}
                onDoubleClick={(e) => e.stopPropagation()}
                className='absolute inset-y-0 z-[1] flex items-center justify-center w-[12px] text-muted hover:text-highlight'
                style={{ left: GUTTER + (node.level - 1) * INDENT + CHEVRON / 2 - 6 }}>
          <span className='w-[10px] h-[10px]'><ParentArrowIcon /></span>
        </button>
      ) }
      <SceneRowBody data={data} level={node.level} open={node.isOpen} onToggle={() => node.toggle()}
                    name={node.isEditing ? <RenameInput node={node} /> : undefined} />
    </div>
  );
}

/**
 * The selected node's parents pinned at the top of the tree, as sticky headers: each once its own row has scrolled
 * up out of view (pinnedParentCount), the root never. A click selects that parent and scrolls to its row.
 */
function PinnedParents({ parents, width, onSelect }: { parents: readonly NodeApi<NodeDescription>[]; width: number; onSelect: (id: string) => void }) {
  if (!parents.length) return null;
  return (
    <div className='absolute left-0 top-0 z-[2] bg-surface-raised border-b border-fg/10 shadow-sm' style={{ width }}>
      {parents.map(p => (
        <div key={p.id} onClick={() => onSelect(p.id)} title={`${p.data.name}: one of the selected node's parents`}
             style={{ height: ROW_HEIGHT, paddingLeft: GUTTER + p.level * INDENT }}
             className={`scene-item relative flex items-center pr-[6px] rounded-md overflow-hidden whitespace-nowrap ${rowTone(p.data, false)}`}>
          <IndentGuides level={p.level} />
          <SceneRowBody data={p.data} level={p.level} open />
        </div>
      ))}
    </div>
  );
}

/** Drop cursor drawn between rows: a capped line in Studio's indigo accent. The dot marks the level
 *  the row would land at. */
const DropCursor = ({ top, left, indent }: { top: number; left: number; indent: number }) => (
  <div style={{ position: 'absolute', pointerEvents: 'none', top: top - 3, left, right: indent }}
       className='flex items-center gap-[1px]'>
    <span className='w-[5px] h-[5px] rounded-full bg-highlight shrink-0' />
    <span className='flex-1 h-[2px] rounded-full bg-highlight' />
  </div>
);

export default function SceneInspector() {
  // `inspectedScene` is the running play scene while Simulating, so the tree shows the live simulation (spawns,
  // despawns, renames). Every structural edit below stays gated on isPlayMode, which Simulate keeps true.
  const { inspectedScene: editorScene, isSimulating, eventEmitter, isPlayMode, editorMode, editingTemplate, templateRootId,
          attachScriptToNode, activeTab, sceneList, openSceneId, selectedNode, instance, viewDimension, projectSettings,
          pointClouds, splatAssets, volumeScanAssets, videoAssets } = useCleoEngine()
  const [ nodes, setNodes ] = useState<NodeDescription | null>(null);
  const [ filter, setFilter ] = useState('');
  // A light's row glyph shows the light's colour (lightTints.tsx).
  const lightTints = useLightTints(editorScene, eventEmitter);
  // Play in window: the panel can show the running application's tree instead (playWindow/liveGame.ts).
  const windowPlaying = useWindowPlay().active;
  const liveView = useLiveGame().viewing && windowPlaying;
  const filtering = filter.trim() !== '';
  const [ view, setViewState ] = useState<SceneView>(readView);
  const viewRef = useRef(view);
  viewRef.current = view;
  const setView = (next: SceneView) => {
    setViewState(next);
    try { localStorage.setItem(VIEW_KEY, next); } catch { /* ignore */ }
  };
  const treeRef = useRef<TreeApi<NodeDescription> | undefined>(undefined);
  // react-arborist is virtualized, so it needs real pixel dimensions; the same element also scopes its
  // drag-and-drop backend, which would otherwise disable every native drop in Studio (see treeDnd).
  const { ref: viewportRef, element: viewportEl, size } = useElementSize<HTMLDivElement>();
  const dndManager = useScopedDndManager(viewportEl);
  // How far the tree is scrolled: which of the selected node's parents are pinned above it follows from it.
  const [ scrollTop, setScrollTop ] = useState(0);
  // Abandoning a rename by clicking into another field must not have the row take the keyboard back.
  useTreeFocusGuard(viewportEl, treeRef);

  // The scene tab's root row is labelled from SceneMeta; the engine node stays named 'root' because
  // Scene.parse re-finds the root by that literal name. Display only.
  // A Sequencer tab shows the same open scene, so it shows the same name.
  // So does a script tab over the scene (one opened from a template shows that template instead).
  const showsOpenScene = activeTab.kind === 'scene' || activeTab.kind === 'sequence' || (activeTab.kind === 'script' && !templateRootId);
  const sceneName = showsOpenScene ? sceneList.find(s => s.id === openSceneId)?.name : undefined;
  // Sequencer mode keys nodes and never restructures the scene: selection (and the eye, which keys) only.
  const structureLocked = editorMode === 'sequence';

  // Wherever a template's tree is shown (its tab, and a script tab opened from it) the inspector is rooted at the
  // template node itself, so the Studio camera/light (siblings under the real scene root) stay hidden. Mesh mode
  // keeps the real scene root: its root row is the drop target and the parent for the LOD level nodes.
  const treeRoot = useCallback((): Node | undefined =>
    templateRootId ? editorScene.getNodeById(templateRootId) : editorScene.root,
    [editorScene, templateRootId]);

  // The placed copies the selection is inside of, by a second click into one in the viewport (copyEditing.ts
  // pickTarget): their locked insides show, greyed and fixed, down to the selected part. As a key, so the tree is
  // rebuilt only when it moves into, out of or between copies, not on every selection.
  const selectedObject = selectedNode ? editorScene?.getNodeById(selectedNode) ?? null : null;
  const openCopiesKey = editorMode === 'scene' ? lockedCopiesAround(selectedObject).map(n => n.id).join(',') : '';

  const generateNodeList = useCallback((top: Node): NodeDescription => {
    const openCopies = new Set(openCopiesKey ? openCopiesKey.split(',') : []);
    const build = (node: Node, inLockedCopy: boolean): NodeDescription => {
      // Template instance roots collapse to a single leaf row in scene mode, unless their Editable Children is on, or
      // the selection is inside them. The mode guard is essential: in template mode the tree is rooted at the
      // template's own instance root, which carries the marker.
      const templateId = editorMode === 'scene' ? node.getVariable(TEMPLATE_ID_VAR) : undefined;
      const editableChildren = !!templateId && hasEditableChildren(node);
      const opened = !!templateId && !editableChildren && openCopies.has(node.id);
      return {
        id: node.id,
        name: node.name,
        type: node.nodeType,
        visible: node.visible,
        spawnOnStart: node.spawnOnStart,
        locked: isLockedSelf(node),
        templateId,
        editableChildren,
        fromTemplate: editorMode === 'scene' && isTemplateNode(node),
        scriptId: getScriptIdOf(node),
        ...(inLockedCopy ? { inLockedCopy } : {}),
        ...(opened ? { openedCopy: true } : {}),
        children: templateId && !editableChildren && !opened ? [] : shownChildren(node).map(c => build(c, inLockedCopy || opened)),
      }
    };
    return build(top, false);
  }, [editorMode, openCopiesKey]);

  useEffect(() => {
    const rebuild = () => {
      const r = treeRoot();
      if (!r) return;
      const list = generateNodeList(r);
      if (sceneName) list.name = sceneName;
      setNodes(list);
    };
    rebuild(); // also rebuild immediately when the mode / template root / scene name changes
    // Only structural changes (add/remove/rename/visibility) alter the tree; ignore the per-setter
    // transform/material events, or a gizmo drag rebuilds the tree 60x/sec.
    //
    // Coalesced: one rebuild per burst, not per event. A running application adds and removes nodes all the
    // time (every hit spawns several effects), and each event used to walk the whole tree and re-render
    // it synchronously. While playing the tree only needs to keep up loosely, so it waits longer.
    let pending = 0;
    const onSceneChanged = (e?: SceneChange) => {
      // A lock (utils/nodeLock.ts) changes its row's padlock; a copy's Editable Children shows or hides its children.
      const lock = e?.kind === 'variable' && (e.prop === LOCK_VAR || e.prop === EDITABLE_CHILDREN_VAR);
      if (e && e.kind !== 'structure' && e.kind !== 'visibility' && e.kind !== 'name' && !lock) return;
      if (pending) return;
      pending = window.setTimeout(() => { pending = 0; rebuild(); }, CleoEngine.authoringMode ? 0 : 250);
    };
    eventEmitter.on('SCENE_CHANGED', onSceneChanged);
    return () => { window.clearTimeout(pending); eventEmitter.off("SCENE_CHANGED", onSceneChanged) }; // Remove the listener on component unmount
  }, [eventEmitter, generateNodeList, treeRoot, sceneName]);

  const rootId = nodes?.id;
  const data = useMemo(() => (nodes ? [nodes] : []), [nodes]);
  // The Graph view filters here; the tree filters itself through `searchTerm` with the same test.
  const graphRoot = useMemo(() => (view === 'graph' && nodes ? filterSceneTree(nodes, filter) : null), [view, nodes, filter]);

  // --- collapse, shared by both views ---------------------------------------------------------------

  // Which nodes are collapsed, so closing a subtree in one view holds in the other. The tree reads it once,
  // when it mounts (it remounts on every switch), and reports each toggle back.
  //
  // Under a filter react-arborist keeps a SEPARATE open map, everything open, dropped when the filter
  // clears; the graph does the same with `filteredCollapsed`.
  const [ collapsed, setCollapsed ] = useState<ReadonlySet<string>>(() => new Set());
  const [ filteredCollapsed, setFilteredCollapsed ] = useState<ReadonlySet<string>>(() => new Set());
  useEffect(() => { if (!filtering) setFilteredCollapsed(prev => (prev.size ? new Set() : prev)); }, [filtering]);
  const treeOpenState = useMemo(() => Object.fromEntries([...collapsed].map(id => [id, false])), [collapsed]);

  const handleTreeToggle = (id: string) => {
    const tree = treeRef.current;
    if (!tree || tree.isFiltered) return;
    const open = tree.isOpen(id);
    setCollapsed(prev => {
      if (prev.has(id) !== open) return prev;
      const next = new Set(prev);
      if (open) next.delete(id); else next.add(id);
      return next;
    });
  };

  const toggleGraphCollapse = (id: string) => {
    (filtering ? setFilteredCollapsed : setCollapsed)(prev => {
      const next = new Set(prev);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  };

  // --- selection ------------------------------------------------------------------------------------

  // NOT the `selection` prop: it collapses the tree to a single row on every change, undoing a ctrl/shift
  // multi-selection the instant it is reported. The engine's selection is pushed in only when the tree
  // does not already hold it.
  const selectedRef = useRef<string | null>(selectedNode ?? null);
  selectedRef.current = selectedNode ?? null;

  // The node the tree last brought into view: once per selection, so a rebuild (an eye toggled, a rename) does not
  // drag the list back after the user has scrolled away from it.
  const revealedRef = useRef<string | null>(null);
  useEffect(() => {
    const tree = treeRef.current;
    if (!tree) return;
    if (!selectedNode) { revealedRef.current = null; if (tree.selectedIds.size) tree.deselectAll(); return; }
    // Selected elsewhere (the viewport, the graph, a tab coming back): its row opened and scrolled to, even when the
    // tree already holds it selected (a viewport click's set reaches the tree before the primary does).
    if (revealedRef.current !== selectedNode) {
      revealedRef.current = selectedNode;
      const id = selectedNode;
      void tree.scrollTo(id)?.then(() => keepClearOfPins(id)).catch(() => undefined);
    }
    if (tree.selectedIds.has(selectedNode)) return;
    // The row may sit inside a collapsed subtree: scrollTo opens its parents and waits for it to exist,
    // since tree.get only resolves nodes that are currently visible.
    const scrolled = tree.scrollTo(selectedNode);
    const select = () => {
      const t = treeRef.current;
      if (t && t.get(selectedNode)) t.select(selectedNode, { focus: false });
    };
    if (scrolled) scrolled.then(select).catch(() => undefined); else select();
    // dndManager/height are in here because the tree renders one pass after this panel does: without them
    // a selection made before it mounted would never reach it.
  }, [selectedNode, nodes, dndManager, size.height]);

  // --- the pinned parents --------------------------------------------------------------------------

  /** `id`'s parents in the tree, outermost first, the top row (the scene's or the template's root) left out. */
  const parentRowsOf = (tree: TreeApi<NodeDescription>, id: string): NodeApi<NodeDescription>[] => {
    const chain: NodeApi<NodeDescription>[] = [];
    for (let p = tree.get(id)?.parent; p && !p.isRoot && p.level > 0; p = p.parent) chain.unshift(p);
    return chain;
  };

  /** The selected node's parents pinned above the list now (none in the Graph view, under a rename, or with no selection). */
  const pinnedParents = (): NodeApi<NodeDescription>[] => {
    const tree = treeRef.current;
    if (!tree || !selectedNode || tree.isEditing) return [];
    const chain = parentRowsOf(tree, selectedNode);
    return chain.slice(0, pinnedParentCount(chain.map(p => p.rowIndex ?? -1), scrollTop, ROW_HEIGHT));
  };

  /** Scroll `id`'s row out from under its pinned parents, when a reveal left it there. */
  const keepClearOfPins = (id: string) => {
    const tree = treeRef.current;
    const list = tree?.listEl.current;
    const row = tree?.get(id)?.rowIndex;
    if (!tree || !list || row == null) return;
    const top = scrollClearOfPins(row, parentRowsOf(tree, id).map(p => p.rowIndex ?? -1), list.scrollTop, ROW_HEIGHT);
    if (top !== list.scrollTop) list.scrollTop = top;
  };

  /** A pinned parent clicked: selected as its row would be, and its row brought into view. */
  const selectPinned = (id: string) => {
    const tree = treeRef.current;
    if (tree) selectInTree(tree, id);
  };

  // The Graph view's selection. Held here, not in the view, so Delete, F2 and Edit ▸ Delete reach it.
  const [ graphSelected, setGraphSelected ] = useState<ReadonlySet<string>>(() => new Set(selectedNode ? [selectedNode] : []));
  const graphSelectedRef = useRef(graphSelected);
  graphSelectedRef.current = graphSelected;
  const [ graphEditingId, setGraphEditingId ] = useState<string | null>(null);

  useEffect(() => {
    if (view !== 'graph') return;
    if (!selectedNode) { setGraphSelected(prev => (prev.size ? new Set() : prev)); return; }
    if (graphSelectedRef.current.has(selectedNode)) return; // the graph's own click, echoed back
    setGraphSelected(new Set([selectedNode]));
    // Selected elsewhere (the viewport): open the subtree it sits in, as the tree's scrollTo does.
    const ancestors = new Set<string>();
    for (let p = editorScene?.getNodeById(selectedNode)?.parent; p; p = p.parent) ancestors.add(p.id);
    const reveal = (prev: ReadonlySet<string>) =>
      ([...prev].some(id => ancestors.has(id)) ? new Set([...prev].filter(id => !ancestors.has(id))) : prev);
    setCollapsed(reveal);
    setFilteredCollapsed(reveal);
  }, [view, selectedNode, editorScene]);

  // The selection set changed outside this panel: a Ctrl-click or box select in the viewport, Ctrl+A, the copies of a
  // duplicate. Show all of it, in whichever view is up, opening the subtrees its nodes sit in. The tree reports the
  // change back through onSelect; `applyingSetRef` makes that echo a no-op, since Studio already holds the set.
  const applyingSetRef = useRef(false);
  useEffect(() => subscribePanelSelection((ids, source) => {
    if (source === 'panel') return;
    if (viewRef.current === 'graph') {
      setGraphSelected(prev => (prev.size === ids.length && ids.every(id => prev.has(id)) ? prev : new Set(ids)));
      const ancestors = new Set<string>();
      for (const id of ids) for (let p = editorScene?.getNodeById(id)?.parent; p; p = p.parent) ancestors.add(p.id);
      const reveal = (prev: ReadonlySet<string>) =>
        ([...prev].some(id => ancestors.has(id)) ? new Set([...prev].filter(id => !ancestors.has(id))) : prev);
      setCollapsed(reveal);
      setFilteredCollapsed(reveal);
      return;
    }
    const tree = treeRef.current;
    if (!tree) return;
    const last = ids[ids.length - 1] ?? null;
    applyingSetRef.current = true;
    try {
      for (const id of ids) tree.openParents(id);
      tree.setSelection({ ids: [...ids], anchor: last, mostRecent: last });
    } finally {
      applyingSetRef.current = false;
    }
    // The last one picked brought into view (a box select in the viewport, a Ctrl-click on a far-off node).
    if (last) void tree.scrollTo(last)?.catch(() => undefined);
  }), [editorScene]);

  const selectNode = (id: string | null) => {
    // No selection during Play (the panels are hidden anyway); Simulate selects to inspect the live node.
    if (isPlayMode && !isSimulating) return;
    if (id === selectedRef.current) return; // the echo of the sync above, or a rebuild re-reporting the same row
    eventEmitter.emit('SELECT_NODE', id);
  };

  // react-arborist clears its selection as it mounts (its provider deselects whenever no `selection` prop
  // is given) and reports that through onSelect. Switching back from the Graph view remounts the tree, and
  // that report would clear Studio's selection. So an empty report during the mounting commit is
  // dropped: the ref callback flags a NEW tree api, the provider's effect runs next (children first), and
  // this panel's own effect, last in the commit, lowers the flag again.
  // Compared against the last api seen, not treeRef: arborist re-runs its imperative handle on every one of
  // its own renders, so the callback sees null and then the SAME api again, with no commit of this panel
  // to lower the flag after it.
  const treeMountingRef = useRef(false);
  const lastTreeApiRef = useRef<TreeApi<NodeDescription> | null>(null);
  const setTreeApi = useCallback((api: TreeApi<NodeDescription> | null | undefined) => {
    if (api && api !== lastTreeApiRef.current) {
      lastTreeApiRef.current = api;
      treeMountingRef.current = true;
    }
    treeRef.current = api ?? undefined;
  }, []);
  useEffect(() => { treeMountingRef.current = false; });

  const handleSelect = (selection: { id: string }[]) => {
    if (treeMountingRef.current && !selection.length) return;
    if (applyingSetRef.current) return; // the set Studio pushed in (above), reported back
    const tree = treeRef.current;
    // Every selected id, rows inside collapsed subtrees included: `selection` lists only the rows on screen.
    const ids = tree ? Array.from(tree.selectedIds) : selection.map(s => s.id);
    setPanelSelection(ids);
    // Studio's selected node: the row just clicked, else the one already selected if it still is, else the last.
    const recent = tree?.mostRecentNode?.id;
    const current = selectedRef.current;
    const primary = !ids.length ? null
      : recent && ids.includes(recent) ? recent
      : current && ids.includes(current) ? current
      : ids[ids.length - 1];
    selectNode(primary);
  };

  const handleGraphSelect = (ids: string[], primary: string | null) => {
    setGraphSelected(new Set(ids));
    setPanelSelection(ids);
    selectNode(primary);
  };

  /** The panel's selection, in whichever view is showing. */
  const panelSelected = (): string[] =>
    viewRef.current === 'graph' ? [...graphSelectedRef.current] : Array.from(treeRef.current?.selectedIds ?? []);

  // --- moving nodes ---------------------------------------------------------------------------------

  // Rows stay draggable even when they cannot be re-parented (a node with a body, the root): the same
  // gesture drops a node onto the Assets explorer to save it as a template. What a move may do is here.
  // `index` counts the parent's VISIBLE children with the dragged rows still in place, as react-arborist
  // reports it; 'append' lands them after the last child.
  const moveNodes = (dragIds: string[], parentId: string | null, index: number | 'append') => {
    if (isPlayMode || structureLocked) return;
    const parent = parentId ? editorScene?.getNodeById(parentId) : undefined;
    if (!parent) return; // a drop past the root row would make a sibling of the scene root
    // Dropped ONTO a placed copy whose children are locked: offered to its template (every copy gets it), after the
    // user agrees. Onto (or into) a copy whose children are editable, it becomes that copy's own.
    const intoCopy = copyLockApplies(editorMode, editingTemplate) ? addChildRefusal(parent) : null;
    const ontoCopy = !!intoCopy && !!parent.getVariable(TEMPLATE_ID_VAR);
    if (intoCopy && !ontoCopy) {
      Logger.warn(`Cannot move a node there: ${intoCopy}`, 'Studio');
      return;
    }

    const dragging = new Set(dragIds);
    const moving: Node[] = [];
    for (const id of dragIds) {
      const node = editorScene?.getNodeById(id);
      if (!node || id === rootId) continue;
      // Dragging a parent already carries its children; moving them too would flatten the subtree.
      if (node.parent && dragging.has(node.parent.id)) continue;
      if (node === parent || isAncestorOf(node, parent)) {
        Logger.warn('Cannot move a node to its child', 'Studio');
        continue;
      }
      const fixed = copyLockApplies(editorMode, editingTemplate) ? restructureRefusal(node) : null;
      if (fixed) { Logger.warn(`Cannot move "${node.name}": ${fixed}`, 'Studio'); continue; }
      moving.push(node);
    }
    if (!moving.length) return;
    if (ontoCopy) { void actionsRef.current?.addToTemplate(moving, parent); return; }

    // `index` counts the parent's VISIBLE children; addChild indexes the real children array, which also
    // holds terrain chunks and editor helpers. Anchoring on the sibling the rows land in front of
    // translates between the two, and the -1 accounts for addChild detaching the node before it splices
    // it back in.
    const siblings = shownChildren(parent);
    const anchor = index === 'append' ? undefined : siblings[index];
    let engineIndex = anchor ? parent.children.indexOf(anchor) : parent.children.length;
    for (const node of moving) {
      const from = node.parent === parent ? parent.children.indexOf(node) : -1;
      parent.addChild(node, from >= 0 && from < engineIndex ? engineIndex - 1 : engineIndex);
      engineIndex = parent.children.indexOf(node) + 1;
    }
  };

  // A drop ON a row is also reported as index 0, so the two cases are told apart by the cursor shown.
  const handleMove = ({ dragIds, parentId, index }: { dragIds: string[]; parentId: string | null; index: number }) =>
    moveNodes(dragIds, parentId, treeRef.current?.cursorOverFolder ? 'append' : index);

  // The graph names the card it was dropped on and which side: as that card's last child, or as the
  // sibling just before or after it.
  const handleGraphMove = ({ dragIds, targetId, zone }: GraphMove) => {
    if (zone === 'inside') { moveNodes(dragIds, targetId, 'append'); return; }
    const target = editorScene?.getNodeById(targetId);
    const parent = target?.parent;
    if (!target || !parent) return;
    const index = shownChildren(parent).indexOf(target);
    moveNodes(dragIds, parent.id, zone === 'before' ? index : index + 1);
  };

  // --- rename / delete ------------------------------------------------------------------------------

  const handleRename = ({ id, name }: { id: string; name: string }) => {
    if (structureLocked) return;
    const node = editorScene?.getNodeById(id);
    if (!node || name === node.name) return;
    const problem = validateNodeName(name);
    if (problem) { Logger.warn(problem, 'Studio'); return; }
    // Inside a placed template instance only the ROOT's name is the placement's own (an override that a
    // rebuild from the template restores). A child keeps the template's name, which is how it is found.
    const fixed = copyLockApplies(editorMode, editingTemplate) ? restructureRefusal(node) : null;
    if (fixed) {
      Logger.warn(`Cannot rename "${node.name}": ${fixed}`, 'Studio');
      return;
    }
    // No event of our own: the engine's name setter emits SCENE_CHANGED { kind: 'name' }, which rebuilds
    // this tree, refreshes the Properties panel and marks the tab unsaved.
    node.name = name;
  };

  const handleDelete = ({ ids }: { ids: string[] }) => {
    if (isPlayMode || structureLocked) return;
    const nodes: Node[] = [];
    for (const id of ids) {
      if (id === rootId) continue;
      const node = editorScene?.getNodeById(id);
      if (!node) continue;
      // The instance root itself is deletable; inside it, only what the copy added (Editable Children).
      const fixed = copyLockApplies(editorMode, editingTemplate) ? restructureRefusal(node) : null;
      if (fixed) {
        Logger.warn(`Cannot delete "${node.name}": ${fixed}`, 'Studio');
        continue;
      }
      nodes.push(node);
    }
    // One undo step for the lot (useSceneNodeActions).
    actionsRef.current?.remove(nodes);
  };
  const handleDeleteRef = useRef(handleDelete);
  handleDeleteRef.current = handleDelete;

  // The graph's rename gate: the tree's `disableEdit`, inverted.
  const canEditNode = (id: string) => !(isPlayMode || structureLocked || id === rootId || insideOpenCopy(id));
  /** Whether `id` is a row of a locked copy's insides, shown because a part of it is selected. */
  const insideOpenCopy = (id: string): boolean => {
    const find = (d: NodeDescription | null): NodeDescription | null => {
      if (!d) return null;
      if (d.id === id) return d;
      for (const c of d.children) { const hit = find(c); if (hit) return hit; }
      return null;
    };
    return !!find(nodes)?.inLockedCopy;
  };

  // --- the right-click menu -------------------------------------------------------------------------

  /** Rename in whichever view is showing. */
  const startRename = (id: string) => {
    if (!canEditNode(id)) return;
    if (viewRef.current === 'graph') { setGraphEditingId(id); return; }
    const tree = treeRef.current;
    if (!tree) return;
    if (tree.get(id)) { void tree.edit(id); return; }
    // Inside a collapsed subtree: open the way to it first.
    void tree.scrollTo(id)?.then(() => { void treeRef.current?.edit(id); }).catch(() => undefined);
  };

  /** Collapse or expand a node and every node below it that has children, in both views. */
  const setCollapsedBelow = (id: string, collapse: boolean) => {
    const start = editorScene?.getNodeById(id);
    if (!start) return;
    const ids: string[] = [];
    const walk = (n: Node) => { const kids = shownChildren(n); if (kids.length) { ids.push(n.id); kids.forEach(walk); } };
    walk(start);
    const tree = treeRef.current;
    if (tree && viewRef.current === 'tree') for (const k of ids) { if (collapse) tree.close(k); else tree.open(k); }
    const apply = (prev: ReadonlySet<string>) => {
      const next = new Set(prev);
      for (const k of ids) { if (collapse) next.add(k); else next.delete(k); }
      return next;
    };
    setCollapsed(apply);
    if (filtering) setFilteredCollapsed(apply);
  };

  /** Make `ids` the selection, `primary` Studio's selected node. */
  const selectMany = (ids: string[], primary: string | null) => {
    if (isPlayMode && !isSimulating) return;
    selectSet(eventEmitter, ids, primary);
  };

  const actions = useSceneNodeActions({ startRename, setCollapsedBelow, selectMany });
  const actionsRef = useRef(actions);
  actionsRef.current = actions;
  const contextMenu = useContextMenu('Node');

  // One handler for both views: the row or card under the pointer is the target. A row outside the selection is
  // selected first; inside it, the whole selection is the target. Empty space gets the panel's own menu.
  const handleContextMenu: React.MouseEventHandler<HTMLDivElement> = (event) => {
    if (isPlayMode && !isSimulating) return;
    // A rename field keeps the browser's own menu (cut, copy, paste of its text).
    if ((event.target as HTMLElement).closest('input, textarea')) return;
    const row = (event.target as HTMLElement).closest('.scene-item');
    const id = row?.id && editorScene?.getNodeById(row.id) ? row.id : null;
    if (!id) { contextMenu.open(event, actions.paneEntries()); return; }
    const selected = panelSelected();
    let targets: string[];
    if (selected.includes(id)) targets = [id, ...selected.filter(x => x !== id)];
    else {
      targets = [id];
      if (viewRef.current === 'graph') handleGraphSelect([id], id);
      else {
        const tree = treeRef.current;
        if (tree?.get(id)) tree.select(id, { focus: false });
        setPanelSelection([id]);
        selectNode(id);
      }
    }
    contextMenu.open(event, actions.nodeEntries(targets));
  };

  // --- drops from outside the tree ------------------------------------------------------------------

  // What this panel accepts from elsewhere in Studio. Node-to-node moves must NOT be listed: they
  // belong to react-arborist, and leaving them out stops both drag systems acting on one drop.
  const nativeDrag = (types: readonly string[]) =>
    types.includes(SCRIPT_MIME) ? 'script' : types.includes(NEW_NODE_MIME) ? 'new-node' : carriesScan(types) ? 'scan'
      : carriesVideo(types) ? 'video' : null;

  /*
   * Both handlers run in the CAPTURE phase and stop propagation, so these drags never reach the react-dnd
   * listeners on the tree container below: that backend force-sets dropEffect='none' for any drag it does
   * not own and throws "cannot hover while not dragging" on release.
   */
  const handleDragOver: React.DragEventHandler<HTMLDivElement> = (event) => {
    if (structureLocked || !nativeDrag(event.dataTransfer.types)) return;
    event.preventDefault();
    event.stopPropagation();
    event.dataTransfer.dropEffect = 'copy';
  };

  const handleDrop: React.DragEventHandler<HTMLDivElement> = (event) => {
    const kind = nativeDrag(event.dataTransfer.types);
    if (!kind || structureLocked) return;
    event.preventDefault();
    event.stopPropagation();
    // A Simulate session shows the running scene here: attaching a script writes the persistent script map
    // and a new node would land in a scene that is thrown away on Stop. Neither belongs in a session.
    if (isPlayMode) return;

    const targetElement = (event.target as HTMLElement).closest('.scene-item');

    // A script asset from the Assets explorer: attach it to the node it was dropped on (base type enforced
    // by attachScriptToNode). Read-only template-instance nodes are skipped.
    if (kind === 'script') {
      const scriptId = event.dataTransfer.getData(SCRIPT_MIME);
      const node = targetElement ? editorScene?.getNodeById(targetElement.id) : null;
      if (!node) { Logger.warn('Drop the script onto a node to attach it', 'Studio'); return; }
      if (copyLockApplies(editorMode, editingTemplate) && isLockedInCopy(node)) {
        Logger.warn('Cannot attach a script to a template instance (turn on its Editable Children)', 'Studio');
        return;
      }
      attachScriptToNode(node, scriptId);
      return;
    }

    // A new node from the Add section, or a scan from the Assets explorer: parent it under the row it was dropped on,
    // or under the tree root.
    const item = kind === 'new-node' ? findAddItem(event.dataTransfer.getData(NEW_NODE_MIME)) : undefined;
    const parent = targetElement ? editorScene?.getNodeById(targetElement.id) : treeRoot();
    if (!parent || (kind === 'new-node' && !item)) return;
    const closed = copyLockApplies(editorMode, editingTemplate) ? addChildRefusal(parent) : null;
    if (closed) {
      Logger.warn(`Cannot add a node there: ${closed}`, 'Studio');
      return;
    }

    // A point cloud or a splat capture: a node showing it, at its parent's origin (a scan keeps the positions it was
    // measured at), added and selected as the viewport's drop does.
    if (kind === 'scan') {
      const scan = scanOfDrop(event.dataTransfer);
      const asset = scan ? (scan.kind === 'pointCloud' ? pointClouds : scan.kind === 'volumeScan' ? volumeScanAssets : splatAssets).find(a => a.id === scan.id) : undefined;
      if (!scan || !asset) return;
      const node = scanNodeFor(scan.kind, asset.id, asset.name);
      parent.addChild(node);
      eventEmitter.emit('SCENE_CHANGED');
      eventEmitter.emit('SELECT_NODE', node.id);
      return;
    }
    // A video: a Video Screen of its shape at its parent's origin, or, dropped on a UI element, a UI Video in it.
    if (kind === 'video') {
      const videoId = videoOfDrop(event.dataTransfer);
      const asset = videoId ? videoAssets.find(v => v.id === videoId) : undefined;
      if (!asset) return;
      const node = nodeForDroppedVideo(asset, isUINodeType(parent.nodeType));
      parent.addChild(node);
      eventEmitter.emit('SCENE_CHANGED');
      eventEmitter.emit('SELECT_NODE', node.id);
      return;
    }
    if (!item) return;
    addItemTo(item, parent, { editorScene, eventEmitter, treeRoot: treeRoot(), copiesLock: copyLockApplies(editorMode, editingTemplate),
                              dimension: viewDimension, twoD: twoDOf(projectSettings) })
      .then(() => noteAdded(item.id)).catch(err => console.error(err));
  };

  // Edit ▸ Delete in the menu bar: the same as the Delete key below, through the tree, so it is undoable
  // and honours the same locks.
  useEffect(() => {
    const onDeleteSelected = () => {
      if (viewRef.current === 'graph') {
        const ids = [...graphSelectedRef.current];
        if (ids.length && !structureLocked) handleDeleteRef.current({ ids });
        return;
      }
      const tree = treeRef.current;
      if (!tree || tree.isEditing || structureLocked) return;
      const ids = Array.from(tree.selectedIds);
      if (ids.length) void tree.delete(ids);
    };
    eventEmitter.on('DELETE_SELECTED', onDeleteSelected);
    return () => { eventEmitter.off('DELETE_SELECTED', onDeleteSelected); };
  }, [eventEmitter, structureLocked]);

  // Delete and F2, on top of react-arborist's own keymap. Capture phase and stopping propagation, because
  // react-arborist treats any unrecognised key as type-ahead. Ignored while a field has focus.
  const handleKeyDown: React.KeyboardEventHandler<HTMLDivElement> = (event) => {
    // Ctrl+D / C / X / V / G act on the panel's selection (not while renaming: a field has the keys).
    if (!graphEditingId && !treeRef.current?.isEditing && actions.handleShortcut(event, panelSelected())) return;
    if (view === 'graph') {
      if (graphEditingId || (event.target as HTMLElement).closest('input')) return;
      const del = matchesKey(event, 'delete');
      if (!del && event.key !== 'F2') return;
      event.preventDefault();
      event.stopPropagation();
      if (structureLocked) return;
      if (del) {
        const ids = [...graphSelected];
        if (ids.length) handleDelete({ ids });
        return;
      }
      if (selectedNode && graphSelected.has(selectedNode) && canEditNode(selectedNode)) setGraphEditingId(selectedNode);
      return;
    }
    const tree = treeRef.current;
    if (!tree || tree.isEditing) return;
    if ((event.target as HTMLElement).closest('input')) return;
    const del = matchesKey(event, 'delete');
    if (!del && event.key !== 'F2') return;
    event.preventDefault();
    if (structureLocked) { event.stopPropagation(); return; }
    event.stopPropagation();
    if (del) {
      const ids = Array.from(tree.selectedIds);
      if (ids.length) void tree.delete(ids);
      return;
    }
    const node = tree.focusedNode;
    if (node?.isEditable) void tree.edit(node);
  };

  return (
    <div className='flex flex-col text-fg bg-surface-raised w-full h-full min-h-[40px] overflow-hidden'
         /* The Application tree is the running application's: the scene's keys, menu and drops act on the scene, so they are off. */
         data-node-shortcuts={liveView ? undefined : true}
         onDragOverCapture={liveView ? undefined : handleDragOver} onDropCapture={liveView ? undefined : handleDrop}
         onKeyDownCapture={liveView ? undefined : handleKeyDown}
         onContextMenu={liveView ? undefined : handleContextMenu}>
      {contextMenu.element}
      {structureLocked && (
        <div className='shrink-0 bg-sequence/20 px-2 py-1 text-ui-sm text-sequence'
          title="Sequencer mode keys nodes; it doesn't add, remove, move or rename them. Do that from the scene tab.">
          Select a node to key it. Drag one onto the Sequencer to give it a slot.
        </div>
      )}
      <div className='shrink-0 flex items-center gap-1 px-[5px] py-1'>
        <TextInput
          value={filter} placeholder='Filter nodes'
          onChange={setFilter}
          className='flex-1 min-w-0 bg-fg/[0.06] border-transparent focus-visible:border-transparent placeholder:text-dim rounded-md px-2 py-[3px] focus:bg-fg/[0.1] transition-colors' />
        {windowPlaying && (
          <Button
            variant='ghost' size='icon'
            active={liveView} aria-pressed={liveView}
            onClick={() => liveGame.setViewing(!liveView)}
            title={liveView ? 'Back to the scene' : "Application tree: the nodes of the application running in its window, live"}
            className='shrink-0 w-[24px] h-[24px] p-[4px] rounded-md'>
            <GameTreeIcon />
          </Button>
        )}
        {!liveView && <Button
          variant='ghost' size='icon'
          active={view === 'graph'} aria-pressed={view === 'graph'}
          onClick={() => setView(view === 'graph' ? 'tree' : 'graph')}
          title={view === 'graph' ? 'Back to the tree view' : 'Graph view: the hierarchy as a top-down node graph'}
          className='shrink-0 w-[24px] h-[24px] p-[4px] rounded-md'>
          <GraphViewIcon />
        </Button>}
      </div>
      {/* The graph is deliberately NOT inside viewportRef: the tree's react-dnd backend is scoped to that
          element, and it would cancel the graph's native drops (see treeDnd). */}
      <LightTintsProvider tints={lightTints}>
      { liveView ? <LiveGameTree filter={filter} />
        : view === 'graph'
        ? <div className='flex-1 min-h-0'>
            <SceneGraphView
              root={graphRoot}
              filter={filter}
              collapsed={filtering ? filteredCollapsed : collapsed}
              onToggleCollapse={toggleGraphCollapse}
              selectedIds={graphSelected}
              primaryId={selectedNode ?? null}
              onSelect={handleGraphSelect}
              editingId={graphEditingId}
              onStartRename={setGraphEditingId}
              onRename={(id, name) => { setGraphEditingId(null); handleRename({ id, name }); }}
              onCancelRename={() => setGraphEditingId(null)}
              canEdit={canEditNode}
              canMove={!isPlayMode && !structureLocked}
              onMove={handleGraphMove}
              canAddToTemplate={(dragIds, copyId) => !actionsRef.current?.addToTemplateWhy(dragIds, copyId)} />
          </div>
        : <div ref={viewportRef} className='relative flex-1 min-h-0'>
            {/* Above the list, not in it: the rows scroll under the strip, as under sticky headers. */}
            <PinnedParents parents={pinnedParents()} width={treeRef.current?.listEl.current?.clientWidth ?? size.width}
                           onSelect={selectPinned} />
            { dndManager && size.height > 0 &&
              <Tree<NodeDescription>
                ref={setTreeApi}
                data={data}
                dndManager={dndManager}
                width={size.width}
                height={size.height}
                rowHeight={ROW_HEIGHT}
                indent={INDENT}
                openByDefault
                initialOpenState={treeOpenState}
                onToggle={handleTreeToggle}
                onScroll={({ scrollOffset }) => setScrollTop(scrollOffset)}
                renderRow={SceneTreeRow}
                selectionFollowsFocus
                searchTerm={filter}
                searchMatch={(node, term) => nameMatches(node.data.name, term)}
                onSelect={handleSelect}
                onMove={handleMove}
                onRename={handleRename}
                onDelete={handleDelete}
                disableEdit={(d) => isPlayMode || structureLocked || d.id === rootId || !!d.inLockedCopy}
                // A locked copy's insides, shown while a part of it is selected: they stand where the template puts them.
                disableDrag={(d) => !!d.inLockedCopy}
                disableDrop={({ parentNode, dragNodes }) => isPlayMode || structureLocked || !editorScene?.getNodeById(parentNode.id)
                  || !!parentNode.data.inLockedCopy || !!parentNode.data.openedCopy
                  // ONTO a placed copy (it shows no children, so any drop in it is onto it): its template takes them. A copy
                  // whose children are editable takes them itself.
                  || (!!parentNode.data.templateId && !parentNode.data.editableChildren && !!actionsRef.current?.addToTemplateWhy(dragNodes.map(d => d.id), parentNode.id))}
                renderCursor={DropCursor}
                className='outline-none'>
                {SceneNodeRow}
              </Tree>
            }
          </div> }
      </LightTintsProvider>
    </div>
  )
}
