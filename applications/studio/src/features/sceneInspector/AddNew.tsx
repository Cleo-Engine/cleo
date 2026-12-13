import React, { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ClockIcon, CloseIcon, FavouriteIcon, ICON_CATEGORY_TEXT, TextInput, sectionTitleClass, useContextMenu, type MenuEntry } from '@cleo/app-kit/ui';
import { motionEnabled } from '@cleo/app-kit/ui/motion';
import { useProjectFeatures, featureOfAddItem } from '../projectFeatures/featureUi';
import { useCleoEngine } from '../EngineContext';
import { AddContext, AddItem, addItemTo } from './addCatalog';
import { twoDOf } from '../options/projectSettings';
import { addGroupColour } from './nodeCategories';
import { placeAtViewCentre } from '../viewportPlacement';
import { addChildRefusal, copyLockApplies } from '../../utils/copyEditing';
import {
  ADD_CATEGORY_GLYPH, activeSectionAt, isCategorySection, moveHighlight, paletteSections, rememberedCategory,
  type AddScope, type HighlightMove, type PaletteSectionId,
} from './addPaletteModel';
import { forgetRecent, getAddPrefs, noteAdded, toggleFavourite, useAddPrefs } from './addPrefs';
import { ItemRow, RailButton } from './addPaletteParts';

export type { AddScope } from './addPaletteModel';

// The Add palettes (Scene Elements, UI Elements): a rail of the categories down the left, and beside it a search
// field over ONE list of every element, under a heading per category. A rail button scrolls the list to its
// category, and the rail lights the category the list is in. Recent and Favourites lead the list when they hold
// anything. The sections, the search's order and the arrow keys are addPaletteModel.ts; what is remembered of the
// person, addPrefs.ts.

// The category the list was last in, per palette, and in the scene palette per view: the 2D view's is its own.
const categoryKey = (scope: AddScope, dimension: '2D' | '3D') =>
  `cleo.addnew.category${scope === 'ui' ? '.ui' : dimension === '2D' ? '.2d' : ''}`;

const sectionGlyph = (id: PaletteSectionId): React.ComponentType =>
  isCategorySection(id) ? ADD_CATEGORY_GLYPH[id] : id === 'recent' ? ClockIcon : FavouriteIcon;

const sectionColour = (id: PaletteSectionId): string | undefined =>
  isCategorySection(id) ? ICON_CATEGORY_TEXT[addGroupColour(id)] : undefined;

export default function AddNew({ scope = 'scene' }: { scope?: AddScope }) {
  const { editorScene, selectedNode, editorMode, editingTemplate, eventEmitter, templateRootId, viewDimension, projectSettings } = useCleoEngine();
  // A feature the project leaves out (Project ▸ Features) offers none of its nodes.
  const features = useProjectFeatures();
  const prefs = useAddPrefs();
  const allowed = useMemo(() => (item: AddItem) => features.isOn(featureOfAddItem(item.id)), [features]);

  // Recent as shown, held while the pointer is over the list: a click moves its element to the front of Recent, and
  // the rows must not change places under the next click.
  const overList = useRef(false);
  const [recent, setRecent] = useState(prefs.recent);
  useEffect(() => { if (!overList.current) setRecent(prefs.recent); }, [prefs.recent]);

  const [query, setQuery] = useState('');
  const q = query.trim();
  const searching = q !== '';

  // The palette's OWN scope decides its categories, not the Studio mode; the hosting panel picks the half. A category
  // with nothing to offer (every item of a feature the project leaves out, or of the other view's dimension) is not
  // listed: the 2D view offers the 2D category first and no 3D-only node.
  const browse = useMemo(
    () => paletteSections({ scope, dimension: viewDimension, allowed, recent, favourites: prefs.favourites, query: '' }),
    [scope, viewDimension, allowed, recent, prefs.favourites]);
  const sections = useMemo(
    () => (searching ? paletteSections({ scope, dimension: viewDimension, allowed, recent, favourites: prefs.favourites, query: q }) : browse),
    [searching, scope, viewDimension, allowed, recent, prefs.favourites, q, browse]);
  const categories = useMemo(() => browse.map(s => s.id).filter(isCategorySection), [browse]);
  const categoriesRef = useRef(categories);
  categoriesRef.current = categories;
  const found = useMemo(() => new Set(sections.map(s => s.id)), [sections]);

  // A placed template instance (and its children) is read-only in Scene mode unless its Editable Children is on;
  // adding nodes would parent them into the locked subtree, so adding is off (browsing and searching are not).
  const selectedNodeObj = editorScene && selectedNode ? editorScene.getNodeById(selectedNode) : null;
  const locked = copyLockApplies(editorMode, editingTemplate) && !!addChildRefusal(selectedNodeObj);

  // The document being edited: a template tab's template, else the scene. With nothing selected, a new node goes
  // there, never above a template's root.
  const treeRoot = (editingTemplate && templateRootId ? editorScene?.getNodeById(templateRootId) : null) ?? editorScene?.root;
  const ctx: AddContext = { editorScene, eventEmitter, treeRoot, copiesLock: copyLockApplies(editorMode, editingTemplate),
                            dimension: viewDimension, twoD: twoDOf(projectSettings) };

  // Clicking parents onto the selection; with no selection the fallback is the document's root, which is only a
  // routing hop for a UI element, since `addItemTo` retargets it to (or creates) a screen Canvas anyway. Through a
  // ref, so the memoised rows keep one callback.
  const addRef = useRef<(item: AddItem) => void>(() => {});
  addRef.current = (item: AddItem) => {
    const parent = selectedNodeObj ?? treeRoot;
    if (locked || !parent) return;
    // With nothing selected the node goes where you are looking (the middle of the view); a child stays on its parent.
    addItemTo(item, parent, ctx)
      .then(node => { noteAdded(item.id); if (parent === treeRoot) placeAtViewCentre(node, parent, item); })
      .catch(err => console.error(err));
  };
  const onAdd = useCallback((item: AddItem) => addRef.current(item), []);

  // Right-click on an element: pin it, or take it out of Recent.
  const menu = useContextMenu('Element');
  const openMenu = menu.open;
  const onMenu = useCallback((e: React.MouseEvent, item: AddItem, section: PaletteSectionId) => {
    const pinned = getAddPrefs().favourites.includes(item.id);
    const entries: MenuEntry[] = [{
      kind: 'item',
      label: pinned ? 'Remove from Favourites' : 'Add to Favourites',
      icon: <FavouriteIcon fill={pinned ? 'currentColor' : 'none'} />,
      onSelect: () => toggleFavourite(item.id),
    }];
    if (section === 'recent') entries.push({
      kind: 'item', label: 'Remove from Recent', icon: <ClockIcon />,
      onSelect: () => { forgetRecent(item.id); setRecent(getAddPrefs().recent); },
    });
    openMenu(e, entries);
  }, [openMenu]);

  // ---- Where the list is ----------------------------------------------------------------------------------------

  const scrollerRef = useRef<HTMLDivElement>(null);
  const railRef = useRef<HTMLElement>(null);
  const railButtons = useRef(new Map<PaletteSectionId, HTMLButtonElement>());
  const [active, setActive] = useState<PaletteSectionId | null>(null);
  const activeRef = useRef(active);
  activeRef.current = active;
  const searchingRef = useRef(searching);
  searchingRef.current = searching;
  const key = categoryKey(scope, viewDimension);
  const keyRef = useRef(key);
  keyRef.current = key;
  // A rail click's section, held as the active one until the person scrolls: a short last section never reaches the
  // top, where the scroll position alone would make it active.
  const pinned = useRef<PaletteSectionId | null>(null);
  const release = useCallback(() => { pinned.current = null; }, []);

  const settle = useCallback((id: PaletteSectionId | null) => {
    if (id === activeRef.current) return;
    activeRef.current = id;
    setActive(id);
    // Recent and Favourites are the top of the list, which the first category also opens at.
    const category = id && (isCategorySection(id) ? id : categoriesRef.current[0]);
    if (category && !searchingRef.current) {
      try { localStorage.setItem(keyRef.current, category); } catch { /* ignore */ }
    }
  }, []);

  const sectionEl = (id: PaletteSectionId) =>
    Array.from(scrollerRef.current?.querySelectorAll<HTMLElement>('[data-section]') ?? []).find(el => el.dataset.section === id) ?? null;

  /** The section the list is in, from where it is scrolled. */
  const measure = useCallback(() => {
    const el = scrollerRef.current;
    if (!el || pinned.current) return;
    const nodes = Array.from(el.querySelectorAll<HTMLElement>('[data-section]'));
    const atBottom = el.scrollTop > 0 && el.scrollTop + el.clientHeight >= el.scrollHeight - 2;
    const at = activeSectionAt(nodes.map(n => n.offsetTop), el.scrollTop, atBottom);
    settle(at >= 0 ? (nodes[at].dataset.section as PaletteSectionId) : null);
  }, [settle]);

  // Measured on each scroll event, which the browser already sends at most once a frame (a dozen sections to read).
  const onScroll = measure;

  /** Scroll the list to a section: a rail click (`smooth` when the chrome animates), or putting the list back. */
  const scrollToSection = useCallback((id: PaletteSectionId | null, smooth: boolean) => {
    const el = scrollerRef.current;
    if (!el) return;
    // The first category, or nothing remembered: the top, so Recent and Favourites show above it.
    if (!id || (!searchingRef.current && id === categoriesRef.current[0])) {
      pinned.current = null;
      el.scrollTop = 0;
      measure();
      return;
    }
    const target = sectionEl(id);
    if (!target) { measure(); return; }
    pinned.current = id;
    settle(id);
    if (smooth && motionEnabled()) el.scrollTo({ top: target.offsetTop, behavior: 'smooth' });
    else el.scrollTop = target.offsetTop;
  }, [measure, settle]);

  // Back where the list was when it opens, when the view switches (each view remembers its own), and when a hidden
  // dock tab shows again: dockview lays a hidden tab out at zero height, which loses its scroll position.
  const restoredFor = useRef<string | null>(null);
  useLayoutEffect(() => {
    const el = scrollerRef.current;
    if (!el) return;
    const restore = () => {
      if (restoredFor.current !== key) {
        restoredFor.current = key;
        let stored: string | null = null;
        try { stored = localStorage.getItem(key); } catch { /* ignore */ }
        scrollToSection(rememberedCategory(stored, categoriesRef.current), false);
      } else scrollToSection(activeRef.current, false);
    };
    let hidden = el.clientHeight === 0;
    if (!hidden) restore();
    const observer = new ResizeObserver(() => {
      const zero = el.clientHeight === 0;
      if (hidden && !zero) restore();
      hidden = zero;
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [key, scrollToSection]);

  // A search starts at the top, and each new query too; clearing it goes back to where the list was before.
  const beforeSearch = useRef<PaletteSectionId | null>(null);
  const wasSearching = useRef(false);
  useLayoutEffect(() => {
    const el = scrollerRef.current;
    if (!el) return;
    if (searching) {
      if (!wasSearching.current) beforeSearch.current = activeRef.current;
      pinned.current = null;
      el.scrollTop = 0;
      measure();
    } else if (wasSearching.current) scrollToSection(beforeSearch.current, false);
    wasSearching.current = searching;
  }, [q]); // eslint-disable-line react-hooks/exhaustive-deps

  // Sections come and go (Recent's first add, a feature turned off): keep the lit one true.
  useLayoutEffect(() => { if (restoredFor.current === key) measure(); }, [sections]); // eslint-disable-line react-hooks/exhaustive-deps

  // The lit rail button stays in view: the rail scrolls when the panel is too short for every category.
  useEffect(() => {
    const rail = railRef.current, button = active ? railButtons.current.get(active) : null;
    if (!rail || !button) return;
    const top = button.offsetTop - 4, bottom = button.offsetTop + button.offsetHeight + 4;
    if (top < rail.scrollTop) rail.scrollTop = top;
    else if (bottom > rail.scrollTop + rail.clientHeight) rail.scrollTop = bottom - rail.clientHeight;
  }, [active]);

  // ---- The keyboard ---------------------------------------------------------------------------------------------

  const uid = useId();
  const listId = `${uid}-list`;
  const rowId = (index: number) => `${uid}-row-${index}`;
  const searchRef = useRef<HTMLInputElement>(null);
  const [focused, setFocused] = useState(false);
  const [highlight, setHighlight] = useState(0);
  useEffect(() => setHighlight(0), [q]);

  const offsets = useMemo(() => {
    const out: number[] = [];
    let at = 0;
    for (const s of sections) { out.push(at); at += s.items.length; }
    return out;
  }, [sections]);
  const counts = useMemo(() => sections.map(s => s.items.length), [sections]);
  const total = counts.reduce((a, b) => a + b, 0);
  const at = Math.min(highlight, Math.max(0, total - 1));
  const itemAt = (index: number): AddItem | null => {
    for (let s = sections.length - 1; s >= 0; s--)
      if (index >= offsets[s]) return sections[s].items[index - offsets[s]] ?? null;
    return null;
  };

  // How many rows across the list is laid out: the grid's own columns, which follow the panel's width.
  const columns = () => {
    const grid = scrollerRef.current?.querySelector<HTMLElement>('[data-grid]');
    return grid ? getComputedStyle(grid).gridTemplateColumns.split(' ').filter(Boolean).length : 1;
  };

  const onSearchKey = (e: React.KeyboardEvent<HTMLInputElement>) => {
    const move: HighlightMove | null = e.key === 'ArrowDown' ? 'down' : e.key === 'ArrowUp' ? 'up'
      : e.key === 'ArrowLeft' ? 'left' : e.key === 'ArrowRight' ? 'right' : null;
    if (move) {
      const input = e.currentTarget;
      // Left and right move the caret while there is text that way.
      if (move === 'left' && (input.selectionStart !== 0 || input.selectionEnd !== 0)) return;
      if (move === 'right' && (input.selectionStart !== input.value.length || input.selectionEnd !== input.value.length)) return;
      e.preventDefault();
      release();
      const next = moveHighlight(counts, at, move, columns());
      setHighlight(next);
      document.getElementById(rowId(next))?.scrollIntoView({ block: 'nearest' });
      return;
    }
    if (e.key === 'Enter') {
      e.preventDefault();
      const item = itemAt(at);
      if (item) onAdd(item);
      return;
    }
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      if (query) setQuery('');
      else e.currentTarget.blur();
    }
  };

  // Ctrl+F anywhere in the palette goes to its search.
  const onPanelKey = (e: React.KeyboardEvent) => {
    if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'f') {
      e.preventDefault();
      searchRef.current?.focus();
      searchRef.current?.select();
    }
  };

  // Every item of this half belongs to a feature the project leaves out (the Game UI feature, for the UI palette).
  if (categories.length === 0)
    return <div className='text-ui-sm text-muted px-2 py-1'>Nothing to add: the project leaves this feature out (Project ▸ Features).</div>;

  return (
    <div className='flex flex-col h-full min-h-0' onKeyDown={onPanelKey}>
      {locked && <div className='shrink-0 text-ui-sm text-warning bg-warning/15 px-2 py-1'>Template instance — edit the template to add nodes.</div>}
      <div className='flex flex-1 min-h-0'>
        <nav ref={railRef} aria-label='Categories'
          className='relative shrink-0 flex flex-col items-center gap-0.5 w-[32px] py-1 overflow-y-auto overflow-x-hidden [scrollbar-width:none] border-r border-fg/[0.06]'>
          {browse.map((s, i) => {
            const Glyph = sectionGlyph(s.id);
            // A rule between the person's own sections and the catalog's.
            const rule = i > 0 && isCategorySection(s.id) && !isCategorySection(browse[i - 1].id);
            return (
              <React.Fragment key={s.id}>
                {rule && <span aria-hidden className='shrink-0 w-[14px] h-px my-0.5 bg-fg/[0.12]' />}
                <RailButton
                  label={s.label}
                  doc={s.doc}
                  glyph={<Glyph />}
                  colourClass={sectionColour(s.id)}
                  active={active === s.id}
                  disabled={searching && !found.has(s.id)}
                  onClick={() => scrollToSection(s.id, true)}
                  buttonRef={(el) => { if (el) railButtons.current.set(s.id, el); else railButtons.current.delete(s.id); }}
                />
              </React.Fragment>
            );
          })}
        </nav>
        <div className='flex flex-col flex-1 min-w-0 min-h-0'>
          <div className='relative shrink-0 flex items-center px-[5px] py-1'>
            <TextInput
              ref={searchRef}
              value={query}
              onChange={setQuery}
              placeholder='Search elements'
              spellCheck={false}
              role='combobox'
              aria-expanded
              aria-controls={listId}
              aria-autocomplete='list'
              aria-activedescendant={focused && total ? rowId(at) : undefined}
              onKeyDown={onSearchKey}
              onFocus={() => setFocused(true)}
              onBlur={() => setFocused(false)}
              className='flex-1 min-w-0 select-text bg-fg/[0.06] border-transparent focus-visible:border-transparent placeholder:text-dim rounded-md pl-2 pr-6 py-[3px] focus:bg-fg/[0.1] transition-colors' />
            {query && (
              <button type='button' aria-label='Clear the search' title='Clear the search'
                onClick={() => { setQuery(''); searchRef.current?.focus(); }}
                className='absolute right-[9px] top-1/2 -translate-y-1/2 w-[16px] h-[16px] p-[2px] rounded text-muted hover:text-fg hover:bg-fg/[0.08]'>
                <CloseIcon />
              </button>
            )}
          </div>
          <div
            ref={scrollerRef}
            id={listId}
            role='listbox'
            aria-label={scope === 'ui' ? 'UI elements' : 'Scene elements'}
            onScroll={onScroll}
            onWheel={release}
            onPointerDown={release}
            onPointerEnter={() => { overList.current = true; }}
            onPointerLeave={() => { overList.current = false; setRecent(getAddPrefs().recent); }}
            className='relative flex-1 min-h-0 overflow-y-auto overflow-x-hidden pb-1'>
            {sections.map((s, si) => {
              const Glyph = sectionGlyph(s.id);
              return (
                <section key={s.id} data-section={s.id} aria-label={s.label}>
                  <div className={`sticky top-0 z-[1] flex items-center gap-1.5 h-[22px] px-2 bg-bg ${sectionTitleClass}`}>
                    <span className={`w-[12px] h-[12px] shrink-0 ${sectionColour(s.id) ?? ''}`}><Glyph /></span>
                    <span className='truncate'>{s.label}</span>
                    {searching && <span className='ml-auto tabular-nums'>{s.items.length}</span>}
                  </div>
                  <div data-grid role='group' aria-label={s.label}
                    className='grid grid-cols-[repeat(auto-fill,minmax(116px,1fr))] gap-x-0.5 gap-y-px px-1 pb-1.5'>
                    {s.items.map((item, i) => (
                      <ItemRow
                        key={item.id}
                        item={item}
                        section={s.id}
                        rowId={rowId(offsets[si] + i)}
                        highlighted={focused && offsets[si] + i === at}
                        locked={locked}
                        onAdd={onAdd}
                        onMenu={onMenu}
                      />
                    ))}
                  </div>
                </section>
              );
            })}
            {searching && sections.length === 0 && (
              <div className='px-2 py-2 text-ui-sm text-muted'>Nothing matches “{q}”.</div>
            )}
          </div>
        </div>
      </div>
      {menu.element}
    </div>
  );
}
