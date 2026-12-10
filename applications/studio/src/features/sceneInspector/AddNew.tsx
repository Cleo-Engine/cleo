import { useProjectFeatures, featureOfAddItem, experimentalFeatureOfAddItem, experimentalTitle } from '../projectFeatures/featureUi';
import ExperimentalTag from '../projectFeatures/ExperimentalTag';
import { useEffect, useMemo, useState } from 'react';
import { ICON_CATEGORY_TEXT, SegmentedControl, useDocEntry, useDocTooltip } from '@cleo/app-kit/ui';
import { useCleoEngine } from '../EngineContext';
import { AddCategory, AddContext, AddItem, NEW_NODE_MIME, addItemDocKey, addItemTo, addItemsIn, addMenuCategories } from './addCatalog';
import { twoDOf } from '../options/projectSettings';
import { addItemCategory } from './nodeCategories';
import { placeAtViewCentre } from '../viewportPlacement';
import { addChildRefusal, copyLockApplies } from '../../utils/copyEditing';

/** Which half of the catalog a palette shows. Two panels, one component. */
export type AddScope = 'scene' | 'ui';

// Remembered per palette, and in the scene palette per view: the 2D view's choice is its own.
const categoryKey = (scope: AddScope, dimension: '2D' | '3D') =>
  `cleo.addnew.category${scope === 'ui' ? '.ui' : dimension === '2D' ? '.2d' : ''}`;

// One grid cell. The grid sizes the cell, so a long label wraps to two lines instead of widening its
// column.
const CELL = 'flex flex-col items-center justify-start gap-1 h-[62px] p-1 rounded border border-control bg-control text-fg hover:bg-control-hover cursor-pointer';
const CELL_LABEL = 'text-ui-xs leading-tight text-center break-words line-clamp-2 w-full';

function AddCell({ item, locked, onAdd }: { item: AddItem, locked: boolean, onAdd: (item: AddItem) => void }) {
  // An experimental feature's item carries a flask in its corner, with its note as the flask's own tooltip.
  const experimental = experimentalFeatureOfAddItem(item.id);
  // What the node is: its row of the Add catalog docs, as a hover card (F1 opens it). The plain title is only for a
  // build whose docs lack the row.
  const entry = useDocEntry(undefined, addItemDocKey(item));
  const tip = useDocTooltip(entry);
  return (
    <button
      type='button'
      ref={tip.ref}
      {...tip.hoverProps}
      aria-describedby={tip.describedBy}
      className={`${CELL} ${experimental ? 'relative' : ''}`}
      title={entry ? undefined : experimental ? `${item.label} — ${experimentalTitle(experimental)}` : item.label}
      draggable={!locked}
      onDragStart={(e) => {
        // Not also text/plain: the scene tree's reparent path falls back to it and would try to resolve
        // this item id as a node id.
        e.dataTransfer.setData(NEW_NODE_MIME, item.id);
        e.dataTransfer.effectAllowed = 'copy';
      }}
      onClick={() => onAdd(item)}
    >
      {/* The glyph in its node's category colour (nodeCategories.ts), as the scene tree will show the node. */}
      <span className={`w-[28px] h-[28px] shrink-0 pointer-events-none flex items-center justify-center ${ICON_CATEGORY_TEXT[addItemCategory(item)]}`}><item.icon /></span>
      <span className={CELL_LABEL}>{item.label}</span>
      {experimental && <ExperimentalTag feature={experimental} variant='icon' className='absolute top-0.5 right-0.5' />}
      {tip.card}
    </button>
  );
}

export default function AddNew({ scope = 'scene' }: { scope?: AddScope }) {
  const { editorScene, selectedNode, editorMode, editingTemplate, eventEmitter, templateRootId, viewDimension, projectSettings } = useCleoEngine();
  // A feature the project leaves out (Project ▸ Features) offers none of its nodes.
  const features = useProjectFeatures();

  // The palette's OWN scope decides its categories, not the Studio mode; the hosting panel picks the half. A category
  // with nothing to offer (every item of a feature the project leaves out, or of the other view's dimension) is not
  // shown: the 2D view offers the 2D category first and no 3D-only node.
  const allowed = useMemo(() => (item: AddItem) => features.isOn(featureOfAddItem(item.id)), [features]);
  const categories = useMemo(
    () => addMenuCategories(scope === 'ui' ? 'ui' : 'scene', allowed, viewDimension).map(e => e.category),
    [scope, allowed, viewDimension]);

  // Validated against the VISIBLE list, not the whole catalog: a stored value can be valid for the other
  // palette, or name a since-renamed category, and match nothing here.
  const key = categoryKey(scope, viewDimension);
  const remembered = (): AddCategory => {
    const stored = localStorage.getItem(key) as AddCategory | null;
    return stored && categories.some(c => c.value === stored) ? stored : (categories[0]?.value ?? 'gameplay');
  };
  const [category, setCategory] = useState<AddCategory>(remembered);

  // Back to what was last chosen in this view when the view switches, and when the choice stops being offered.
  useEffect(() => { setCategory(remembered()); }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (categories.length && !categories.some(c => c.value === category)) setCategory(remembered());
  }, [categories, category]); // eslint-disable-line react-hooks/exhaustive-deps

  const selectCategory = (next: AddCategory) => {
    setCategory(next);
    try { localStorage.setItem(key, next); } catch { /* ignore */ }
  };

  // A placed template instance (and its children) is read-only in Scene mode unless its Editable Children is on;
  // adding nodes would parent them into the locked subtree, so the whole group is disabled.
  const selectedNodeObj = editorScene && selectedNode ? editorScene.getNodeById(selectedNode) : null;
  const locked = copyLockApplies(editorMode, editingTemplate) && !!addChildRefusal(selectedNodeObj);

  // The document being edited: a template tab's template, else the scene. With nothing selected, a new node goes
  // there, never above a template's root.
  const treeRoot = (editingTemplate && templateRootId ? editorScene?.getNodeById(templateRootId) : null) ?? editorScene?.root;
  const ctx: AddContext = { editorScene, eventEmitter, treeRoot, copiesLock: copyLockApplies(editorMode, editingTemplate),
                            dimension: viewDimension, twoD: twoDOf(projectSettings) };

  // Clicking parents onto the selection; with no selection the fallback is the document's root, which is only a
  // routing hop for a UI element, since `addItemTo` retargets it to (or creates) a screen Canvas anyway.
  const onAdd = (item: AddItem) => {
    const parent = selectedNodeObj ?? treeRoot;
    if (!parent) return;
    // With nothing selected the node goes where you are looking (the middle of the view); a child stays on its parent.
    addItemTo(item, parent, ctx).then(node => { if (parent === treeRoot) placeAtViewCentre(node, parent, item) }).catch(err => console.error(err));
  };

  const items = addItemsIn(category, allowed, viewDimension);

  // Every item of this half belongs to a feature the project leaves out (the Game UI feature, for the UI palette).
  if (categories.length === 0)
    return <div className='text-ui-sm text-muted px-2 py-1'>Nothing to add: the project leaves this feature out (Project ▸ Features).</div>;

  return (
    <>
      {locked && <div className='text-ui-sm text-warning bg-warning/15 px-2 py-1'>Template instance — edit the template to add nodes.</div>}
      <fieldset disabled={locked} className={`border-0 m-0 p-0 min-w-0 ${locked ? 'opacity-50' : ''}`}>
        <div className='flex flex-col gap-1.5 p-1.5'>
          {/* Two columns in the scene palette: it has seven categories and two of them are two-word
              labels, which clip at three-up in a narrow panel. The UI palette has three short ones. */}
          <SegmentedControl
            size='sm'
            className={`grid gap-1 w-full ${scope === 'ui' ? 'grid-cols-3' : 'grid-cols-2'}`}
            itemClassName='text-center leading-tight'
            options={categories}
            value={category}
            onChange={selectCategory}
          />
          <div className='grid grid-cols-[repeat(auto-fill,minmax(64px,1fr))] gap-1'>
            {items.map(item => <AddCell key={item.id} item={item} locked={locked} onAdd={onAdd} />)}
          </div>
        </div>
      </fieldset>
    </>
  );
}
