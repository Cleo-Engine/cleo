import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Filemanager, WillowDark, getMenuOptions } from '@svar-ui/react-filemanager'
import { Locale } from '@svar-ui/react-core'
import type { IApi, IFileMenuOption, IParsedEntity, TContextMenuType, TMode } from '@svar-ui/react-filemanager'
// filemanager.css @imports the SVAR stylesheet itself, so the skin's rules deterministically follow it.
import './filemanager.css'
import { Button, SegmentedControl, Select, TextInput, cn } from '../ui'
import { ancestorsOf, baseOf } from './paths'
import type { FmEntity } from './fileManagerSync'
import { ROOT_FIXED_ACTIONS, fixNavigationSelection, guardRoots, promoteRoots, rootOfBrowsed } from './fileManagerRoots'
import { TOOLBAR_FIELD, TOOLBAR_ICON } from './AssetToolbar'
import { confirmDialog, promptDialog } from '../feedback/dialogStore'

// The asset explorer's view, shared by the Cleo Studio (its project's assets) and Cleo Creator (its
// library): SVAR's file manager in the Cleo skin, with one 30 px toolbar row of our own -- the app's
// controls, search, the details pane and the view modes. SVAR's toolbar is hidden (filemanager.css).
//
// The look is Studio's own, not SVAR's: the toolbar is built from the app-kit controls at the height of the
// other panels' toolbars, and filemanager.css draws the tree, cards, table, menus and dialogs with the
// tokens and type scale the rest of the apps use.
//
// What the tree MEANS stays with the app: `data` (frozen at mount; later changes go through the store,
// see fileManagerSync.ts), what a rename or a delete does (the `init` intercepts), icons and thumbnails.

export interface AssetExplorerProps {
  /** The tree at mount. Never re-read: re-passing `data` re-initialises SVAR's store and collapses it. */
  data: FmEntity[]
  /** The store, once SVAR hands it over; `init` is where the app installs its intercepts. */
  apiRef: React.MutableRefObject<IApi | null>
  init: (api: IApi) => void
  /** localStorage key the view mode (cards, table, split) is kept under. */
  modeKey: string
  previews?: (file: Partial<IParsedEntity>) => string | null
  icons?: (file: Partial<IParsedEntity>) => string
  menuOptions?: (mode: TContextMenuType, item?: { id: string }) => IFileMenuOption[]
  /**
   * Context-menu items of the app's own, by option id. SVAR's performAction is a closed switch over its
   * built-in ids, so a custom option's click is caught at the document instead.
   */
  menuActions?: Record<string, () => void>
  /** Toolbar content before the search field (an Add menu, hidden file inputs). */
  toolbarStart?: React.ReactNode
  /** Toolbar content after it (status, audits), before the details and view-mode buttons. */
  toolbarEnd?: React.ReactNode
  /** The element around the file manager, for an app's own drop or hover handlers. */
  wrapperRef?: React.RefObject<HTMLDivElement>
  /** DOM id prefix of the toolbar's controls (`<prefix>-search`, `-preview-toggle`, `-view-modes`). */
  idPrefix?: string
  /** The root folder's name in the tree and the breadcrumbs ("Valley Files"). SVAR's own is "My files". */
  rootLabel?: string
  /**
   * Top-level folders shown as roots of their own beside the root folder, in this order, named after themselves
   * (Studio: '/Poly Haven', '/Creator'). Their ids, and the app's paths, do not change (fileManagerRoots.ts).
   */
  roots?: readonly string[]
  /**
   * The folder to reopen at, kept across remounts: read when SVAR hands over its store, written whenever the
   * browsed folder changes and once more on unmount. A host whose panel is torn down and rebuilt (Studio's dock,
   * on a mode change) passes one it owns; without it every mount opens at the root.
   */
  pathRef?: React.MutableRefObject<string>
}

/** Below this width SVAR slides its folder tree away (its Layout's own breakpoint). */
const SVAR_NARROW_PX = 768
const NO_ROOTS: readonly string[] = []

/**
 * A table row's height: a list row's, as in the scene tree and the menus. SVAR's table sizes every row at a fixed
 * 42 px it gives no prop for, but its grid takes a `rowHeight` off each row's data and lays out (and scrolls) by
 * it, so every node carries this one: the data at mount, and every node an action makes (`create-file`, below;
 * a copy, move or rename keeps the node's fields). SVAR's own "Back to parent folder" row has no data of ours to
 * carry it (filemanager.css draws it).
 */
export const TABLE_ROW_PX = 24

/** SVAR's Rename and Delete, as options of our own (see `rootMenuOptions`). */
const OWN_ID: Record<string, string> = { rename: 'cleo-rename', delete: 'cleo-delete' }
/** The option in their place: SVAR's label and glyph, no `hotkey` (SVAR would bind it), the keys as Studio's menus show them. */
const OWN_OPTIONS: Record<string, (o: IFileMenuOption) => IFileMenuOption> = {
  rename: o => ({ ...o, id: OWN_ID.rename, hotkey: undefined, subtext: 'F2' } as IFileMenuOption),
  delete: o => ({ ...o, id: OWN_ID.delete, hotkey: undefined, subtext: 'Del' } as IFileMenuOption),
}


export function AssetExplorer(props: AssetExplorerProps) {
  const { data, apiRef, init, modeKey, previews, icons, menuOptions, menuActions, toolbarStart, toolbarEnd, idPrefix = 'asset', rootLabel } = props
  const roots = props.roots ?? NO_ROOTS
  const ownWrapper = useRef<HTMLDivElement>(null)
  const wrapperRef = props.wrapperRef ?? ownWrapper
  const rootsRef = useRef(roots)
  rootsRef.current = roots
  /** The root the active panel is in: '/' or one of `roots`. */
  const [browsedRoot, setBrowsedRoot] = useState('/')

  // Stable for SVAR (it memoizes on its props); reads the latest `init` through a ref.
  const initRef = useRef(init)
  initRef.current = init
  const pathRefRef = useRef(props.pathRef)
  pathRefRef.current = props.pathRef
  const onInit = useCallback((api: IApi) => {
    apiRef.current = api
    initRef.current(api)
    // Registered after the app's: an intercept goes to the FRONT of its chain, so these run first.
    guardRoots(api, id => rootsRef.current.includes(id))
    fixNavigationSelection(api)
    // Every node made later is a table row of the same height (TABLE_ROW_PX).
    api.intercept('create-file', (cfg: any) => {
      if (cfg?.file && cfg.file.rowHeight === undefined) cfg.file = { ...cfg.file, rowHeight: TABLE_ROW_PX }
    })
    api.on('set-path', () => setBrowsedRoot(rootOfBrowsed(api)))
    api.on('set-active-panel', () => setBrowsedRoot(rootOfBrowsed(api)))
    promoteRoots(api, rootsRef.current)
    // Back where the last mount was. A fresh store always opens at '/', so a folder that still exists is opened in
    // the tree (and its ancestors) and browsed; one deleted meanwhile leaves the root.
    const kept = pathRefRef.current
    if (kept) {
      const path = kept.current
      if (path && path !== '/' && (api.getFile(path) as { type?: string } | undefined)?.type === 'folder') {
        for (const folder of [...ancestorsOf(path), path]) api.exec('open-tree-folder', { id: folder, mode: true } as any)
        api.exec('set-path', { id: path } as any)
        setBrowsedRoot(rootOfBrowsed(api))
      }
      api.on('set-path', (cfg: { id?: string }) => { if (cfg?.id) kept.current = cfg.id })
    }
  }, [apiRef])
  // On the way out, the folder actually on screen: a rename, move or delete changes it without a `set-path`.
  useEffect(() => () => {
    const api = apiRef.current, kept = pathRefRef.current
    if (!api || !kept) return
    try {
      const state = api.getState() as { panels?: { path?: string }[]; activePanel?: number }
      const path = state.panels?.[state.activePanel ?? 0]?.path
      if (typeof path === 'string' && path) kept.current = path
    } catch { /* a store already torn down keeps the last recorded folder */ }
  }, [apiRef])
  useEffect(() => {
    const api = apiRef.current
    if (api) { promoteRoots(api, roots); setBrowsedRoot(rootOfBrowsed(api)) }
  }, [roots, apiRef])

  // A root offers no rename, cut, copy or delete (and so no hotkey for them either: SVAR's hotkeys look for the
  // option in this same menu).
  //
  // Rename and Delete become options of our own (`renameItem`, `deleteItems`), so they ask in Studio's dialogs
  // rather than SVAR's: those are drawn inside the panel (dockview's panel is their containing block), where a
  // short bottom bar cut them off. With no `hotkey` SVAR binds no key to them; the keys are ours (`onKeyDown`).
  // The item the menu was opened on is kept for them: SVAR hands it to the menu, never to the click.
  const menuItemRef = useRef<string | null>(null)
  const menuOptionsRef = useRef(menuOptions)
  menuOptionsRef.current = menuOptions
  const rootMenuOptions = useCallback((mode: TContextMenuType, item?: { id: string }): IFileMenuOption[] => {
    menuItemRef.current = mode === 'multiselect' || mode === 'body' ? null : item?.id ?? null
    const options = ((menuOptionsRef.current ?? getMenuOptions)(mode, item as any) as IFileMenuOption[])
      .map(o => OWN_OPTIONS[String((o as { id?: string }).id)]?.(o) ?? o)
    if (!item || !rootsRef.current.includes(item.id)) return options
    const fixed = new Set([...ROOT_FIXED_ACTIONS].map(id => OWN_ID[id] ?? id))
    const kept = options.filter(o => !fixed.has(String((o as { id?: string }).id)))
    // No separator at either end or twice in a row once the actions around it are gone.
    const isRule = (o: IFileMenuOption) => (o as { comp?: string }).comp === 'separator'
    return kept.filter((o, i) => !isRule(o) || (i > 0 && i < kept.length - 1 && !isRule(kept[i - 1])))
  }, [])

  /** The panel's selection, from the store. */
  const selection = useCallback((): string[] => {
    const api = apiRef.current
    const state = api?.getState() as { panels?: { selected?: string[] }[]; activePanel?: number } | undefined
    return [...(state?.panels?.[state.activePanel ?? 0]?.selected ?? [])]
  }, [apiRef])

  /** Rename one item, asked in Studio's dialog. The app's `rename-file` intercept still decides what the name may be. */
  const renameItem = useCallback(async (id: string) => {
    const api = apiRef.current
    const file = api?.getFile(id) as { name?: string; type?: string } | null | undefined
    if (!api || !file || rootsRef.current.includes(id)) return
    const name = file.name ?? baseOf(id)
    const folder = file.type === 'folder'
    const next = await promptDialog({
      title: folder ? `Rename the folder "${name}"` : `Rename "${name}"`,
      defaultValue: name,
      confirmLabel: 'Rename',
      validate: v => (v.trim() ? null : 'A name cannot be empty'),
    })
    if (next === null || next.trim() === name) return
    api.exec('rename-file', { id, name: next.trim() } as any)
  }, [apiRef])

  /** Delete items, asked in Studio's dialog. The app's `delete-files` intercept may still ask about what uses them. */
  const deleteItems = useCallback(async (ids: string[]) => {
    const api = apiRef.current
    const targets = ids.filter(id => !rootsRef.current.includes(id) && api?.getFile(id))
    if (!api || !targets.length) return
    const folders = targets.filter(id => (api.getFile(id) as { type?: string } | null)?.type === 'folder')
    const ok = await confirmDialog({
      title: targets.length === 1 ? `Delete "${baseOf(targets[0])}"?` : `Delete ${targets.length} items?`,
      message: folders.length ? 'A folder is deleted with everything in it.' : undefined,
      details: targets.length > 1 ? targets.map(id => baseOf(id) + (folders.includes(id) ? '/' : '')) : undefined,
      confirmLabel: 'Delete',
      tone: 'danger',
    })
    if (ok) api.exec('delete-files', { ids: targets } as any)
  }, [apiRef])

  /** What a Delete chosen in the menu applies to: the item it was opened on, or the selection that item is part of. */
  const menuDeleteTargets = useCallback((): string[] => {
    const selected = selection()
    const item = menuItemRef.current
    return !item || selected.includes(item) ? selected : [item]
  }, [selection])

  // Our menu options' clicks, beside the app's own (see `menuActions`).
  const ownActions = useMemo<Record<string, () => void>>(() => ({
    [OWN_ID.rename]: () => { const id = menuItemRef.current ?? selection()[0]; if (id) void renameItem(id) },
    [OWN_ID.delete]: () => { void deleteItems(menuDeleteTargets()) },
  }), [renameItem, deleteItems, menuDeleteTargets, selection])
  const ownActionsRef = useRef(ownActions)
  ownActionsRef.current = ownActions

  // Their keys: F2 (and SVAR's own Ctrl+R) to rename the one selected item, Delete for the selection. Capture
  // phase on the wrapper, ahead of SVAR's handler on the file manager inside it; never while typing in a field.
  const renameRef = useRef(renameItem)
  renameRef.current = renameItem
  const deleteRef = useRef(deleteItems)
  deleteRef.current = deleteItems
  useEffect(() => {
    const el = wrapperRef.current
    if (!el) return
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null
      if (target?.closest?.('input, textarea, select, [contenteditable="true"]')) return
      const ctrl = e.ctrlKey || e.metaKey
      const rename = (e.key === 'F2' && !ctrl) || (ctrl && !e.shiftKey && e.key.toLowerCase() === 'r')
      const remove = e.key === 'Delete' && !ctrl
      if (!rename && !remove) return
      e.preventDefault()
      e.stopPropagation()
      const selected = selection()
      if (rename) { if (selected.length === 1) void renameRef.current(selected[0]) }
      else if (selected.length) void deleteRef.current(selected)
    }
    el.addEventListener('keydown', onKeyDown, true)
    return () => el.removeEventListener('keydown', onKeyDown, true)
  }, [wrapperRef, selection])

  // With no tree on screen (Split view, or a panel too narrow for it) the roots are reached from the toolbar.
  const [narrow, setNarrow] = useState(false)
  useEffect(() => {
    const el = wrapperRef.current
    if (!el) return
    const ro = new ResizeObserver(() => setNarrow(el.clientWidth < SVAR_NARROW_PX))
    ro.observe(el)
    return () => ro.disconnect()
  }, [wrapperRef])

  // Built once, on mount: see `data`. Each node a table row of TABLE_ROW_PX.
  const initialData = useMemo(() => data.map(e => ({ ...e, rowHeight: TABLE_ROW_PX })), [])  // eslint-disable-line react-hooks/exhaustive-deps
  const initialMode = useMemo<TMode>(() => {
    try { return (localStorage.getItem(modeKey) as TMode) || 'cards' } catch { return 'cards' }
  }, [modeKey])

  const [previewOpen, setPreviewOpen] = useState(false)
  const [viewMode, setViewMode] = useState<TMode>(initialMode)
  const [search, setSearch] = useState('')
  const searchStartedRef = useRef(false)
  useEffect(() => {
    if (!searchStartedRef.current) { searchStartedRef.current = true; return }
    const t = window.setTimeout(() => apiRef.current?.exec('filter-files', { text: search }), 200)
    return () => window.clearTimeout(t)
  }, [search, apiRef])

  const togglePreview = () => {
    const next = !previewOpen
    setPreviewOpen(next)
    apiRef.current?.exec('show-preview', { mode: next })
  }
  const setMode = (mode: TMode) => {
    setViewMode(mode)
    apiRef.current?.exec('set-mode', { mode })
    try { localStorage.setItem(modeKey, mode) } catch { /* ignore */ }
  }

  // A card label is ellipsized at 80px, a tree folder's at the sidebar's edge, and SVAR renders no title of its
  // own. Written on hover, not up front: the elements are React-reused across renames and would keep a stale title.
  useEffect(() => {
    const el = wrapperRef.current
    if (!el) return
    const onOver = (e: Event) => {
      const card = (e.target as HTMLElement | null)?.closest?.('.wx-cards .wx-item[data-id], .wx-sidebar li.wx-folder[data-id]') as HTMLElement | null
      if (!card || card.closest('.wx-breadcrumbs')) return // the breadcrumb bar reuses .wx-item
      const raw = card.getAttribute('data-id') ?? ''
      const path = raw.startsWith(':') ? raw.slice(1) : raw // setID prefixes every DOM id with ':'
      if (!path.startsWith('/')) return
      // A root's row reads its label ("Valley Files"), not its id.
      const name = card.querySelector(':scope > .wx-name')?.textContent?.trim() || baseOf(path)
      if (card.getAttribute('title') !== name) card.setAttribute('title', name)
    }
    el.addEventListener('mouseover', onOver)
    return () => el.removeEventListener('mouseover', onOver)
  }, [wrapperRef])

  // The app's custom menu items (see `menuActions`). Read through a ref: the listener registers once.
  const actionsRef = useRef(menuActions)
  actionsRef.current = menuActions
  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      const item = (e.target as HTMLElement).closest?.('[data-id]') as HTMLElement | null
      // Menu options only: a card's or a row's data-id is its path, and paths start with '/'.
      if (!item?.closest('.wx-menu')) return
      const id = item.getAttribute('data-id')?.replace(/^:/, '')
      const run = id ? actionsRef.current?.[id] ?? ownActionsRef.current[id] : undefined
      if (run) run()
    }
    document.addEventListener('click', onClick, true)
    return () => document.removeEventListener('click', onClick, true)
  }, [])

  // SVAR names the root "My files" in its store and shows it through the `filemanager` locale group, root
  // only. Filemanager's own Locale is `optional`, so these words, from outside it, win.
  const words = useMemo(() => rootLabel ? { filemanager: { 'My files': rootLabel } } : null, [rootLabel])

  // One joined strip, as every group of view buttons in the apps is.
  const modeOptions: { value: TMode; title: string; label: React.ReactNode }[] = [
    { value: 'table', title: 'Table view', label: <svg className='w-3.5 h-3.5' viewBox='0 0 24 24' fill='none' stroke='currentColor' strokeWidth='1.8' strokeLinecap='round'><path d='M4 6h16M4 12h16M4 18h16' /></svg> },
    { value: 'cards', title: 'Cards view', label: <svg className='w-3.5 h-3.5' viewBox='0 0 24 24' fill='none' stroke='currentColor' strokeWidth='1.8'><rect x='3' y='3' width='7' height='7' rx='1' /><rect x='14' y='3' width='7' height='7' rx='1' /><rect x='3' y='14' width='7' height='7' rx='1' /><rect x='14' y='14' width='7' height='7' rx='1' /></svg> },
    { value: 'panels', title: 'Split view', label: <svg className='w-3.5 h-3.5' viewBox='0 0 24 24' fill='none' stroke='currentColor' strokeWidth='1.8'><rect x='3' y='4' width='8' height='16' rx='1' /><rect x='13' y='4' width='8' height='16' rx='1' /></svg> },
  ]

  const treeHidden = viewMode === 'panels' || narrow
  const goToRoot = (root: string) => {
    const api = apiRef.current
    if (!api) return
    const { activePanel } = api.getState() as { activePanel?: number }
    api.exec('set-path', { id: root, panel: activePanel ?? 0 } as any)
  }

  return (
    <div className='w-full h-full flex flex-col text-ui'>
      {/* The explorer's entire chrome is ONE row, a toolbar of the other panels' height; every other pixel goes
          to the card area below. */}
      <div className='h-[30px] flex items-center gap-1.5 px-2 border-b border-border-subtle shrink-0 bg-surface-sunken'>
        {toolbarStart}
        {roots.length > 0 && treeHidden && (
          <Select
            id={`${idPrefix}-root`}
            className={cn(TOOLBAR_FIELD, 'w-[128px]')}
            value={browsedRoot === '/' || roots.includes(browsedRoot) ? browsedRoot : '/'}
            onChange={e => goToRoot(e.target.value)}
            title='Which root to browse: the folder tree is hidden in this view'>
            <option value='/'>{rootLabel ?? 'My files'}</option>
            {roots.map(root => <option key={root} value={root}>{baseOf(root)}</option>)}
          </Select>
        )}
        <TextInput
          id={`${idPrefix}-search`}
          className={cn(TOOLBAR_FIELD, 'shrink min-w-[80px] w-[200px] placeholder:text-dim')}
          placeholder='Search'
          value={search}
          onChange={setSearch}
        />
        {toolbarEnd ?? <span className='ml-auto' />}
        <Button
          id={`${idPrefix}-preview-toggle`}
          variant='ghost'
          size='icon'
          active={previewOpen}
          className={TOOLBAR_ICON}
          onClick={togglePreview}
          title='Show the details pane for the selected asset'>
          <svg className='w-3.5 h-3.5' viewBox='0 0 24 24' fill='none' stroke='currentColor' strokeWidth='1.8' strokeLinecap='round' strokeLinejoin='round'>
            <path d='M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z' /><circle cx='12' cy='12' r='3' />
          </svg>
        </Button>
        <div id={`${idPrefix}-view-modes`} className='shrink-0 flex'>
          <SegmentedControl<TMode> joined size='sm' value={viewMode} onChange={setMode}
            className='h-[22px]' itemClassName='w-[26px] py-0' options={modeOptions} />
        </div>
      </div>

      <div ref={wrapperRef} className='cleo-fm relative flex-1 min-h-0'>
        <WillowDark fonts={false}>
          <Locale words={words}>
            <Filemanager
              data={initialData}
              mode={initialMode}
              preview={false}
              previews={previews}
              icons={icons}
              menuOptions={rootMenuOptions}
              init={onInit}
            />
          </Locale>
        </WillowDark>
      </div>
    </div>
  )
}
