import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Filemanager, WillowDark, getMenuOptions } from '@svar-ui/react-filemanager'
import { Locale } from '@svar-ui/react-core'
import type { IApi, IFileMenuOption, IParsedEntity, TContextMenuType, TMode } from '@svar-ui/react-filemanager'
// filemanager.css @imports the SVAR stylesheet itself, so the skin's rules deterministically follow it.
import './filemanager.css'
import { Button, Select, TextInput } from '../ui'
import { ancestorsOf, baseOf } from './paths'
import type { FmEntity } from './fileManagerSync'
import { ROOT_FIXED_ACTIONS, fixNavigationSelection, guardRoots, promoteRoots, rootOfBrowsed } from './fileManagerRoots'

// The asset explorer's view, shared by the Cleo Studio (its project's assets) and Cleo Creator (its
// library): SVAR's file manager in the Cleo skin, with one 28 px toolbar row of our own -- the app's
// controls, search, the details pane and the view modes. SVAR's toolbar is hidden (filemanager.css).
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
  const menuOptionsRef = useRef(menuOptions)
  menuOptionsRef.current = menuOptions
  const rootMenuOptions = useCallback((mode: TContextMenuType, item?: { id: string }): IFileMenuOption[] => {
    const options = (menuOptionsRef.current ?? getMenuOptions)(mode, item as any) as IFileMenuOption[]
    if (!item || !rootsRef.current.includes(item.id)) return options
    const kept = options.filter(o => !ROOT_FIXED_ACTIONS.has(String((o as { id?: string }).id)))
    // No separator at either end or twice in a row once the actions around it are gone.
    const isRule = (o: IFileMenuOption) => (o as { comp?: string }).comp === 'separator'
    return kept.filter((o, i) => !isRule(o) || (i > 0 && i < kept.length - 1 && !isRule(kept[i - 1])))
  }, [])

  // With no tree on screen (Split view, or a panel too narrow for it) the roots are reached from the toolbar.
  const [narrow, setNarrow] = useState(false)
  useEffect(() => {
    const el = wrapperRef.current
    if (!el) return
    const ro = new ResizeObserver(() => setNarrow(el.clientWidth < SVAR_NARROW_PX))
    ro.observe(el)
    return () => ro.disconnect()
  }, [wrapperRef])

  // Built once, on mount: see `data`.
  const initialData = useMemo(() => data, [])  // eslint-disable-line react-hooks/exhaustive-deps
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

  // A card label is ellipsized at 80px and SVAR renders no title of its own. Written on hover, not up
  // front: card elements are React-reused across renames and would keep a stale title.
  useEffect(() => {
    const el = wrapperRef.current
    if (!el) return
    const onOver = (e: Event) => {
      const card = (e.target as HTMLElement | null)?.closest?.('.wx-cards .wx-item[data-id]') as HTMLElement | null
      if (!card || card.closest('.wx-breadcrumbs')) return // the breadcrumb bar reuses .wx-item
      const raw = card.getAttribute('data-id') ?? ''
      const path = raw.startsWith(':') ? raw.slice(1) : raw // setID prefixes every DOM id with ':'
      if (!path.startsWith('/')) return
      const name = baseOf(path)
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
      const id = item?.getAttribute('data-id')?.replace(/^:/, '')
      const run = id ? actionsRef.current?.[id] : undefined
      if (run) run()
    }
    document.addEventListener('click', onClick, true)
    return () => document.removeEventListener('click', onClick, true)
  }, [])

  // SVAR names the root "My files" in its store and shows it through the `filemanager` locale group, root
  // only. Filemanager's own Locale is `optional`, so these words, from outside it, win.
  const words = useMemo(() => rootLabel ? { filemanager: { 'My files': rootLabel } } : null, [rootLabel])

  const modeButtons: { mode: TMode; title: string; icon: React.ReactNode }[] = [
    { mode: 'table', title: 'Table view', icon: <svg className='w-3 h-3' viewBox='0 0 24 24' fill='none' stroke='currentColor' strokeWidth='2' strokeLinecap='round'><path d='M4 6h16M4 12h16M4 18h16' /></svg> },
    { mode: 'cards', title: 'Cards view', icon: <svg className='w-3 h-3' viewBox='0 0 24 24' fill='none' stroke='currentColor' strokeWidth='2'><rect x='3' y='3' width='7' height='7' rx='1' /><rect x='14' y='3' width='7' height='7' rx='1' /><rect x='3' y='14' width='7' height='7' rx='1' /><rect x='14' y='14' width='7' height='7' rx='1' /></svg> },
    { mode: 'panels', title: 'Split view', icon: <svg className='w-3 h-3' viewBox='0 0 24 24' fill='none' stroke='currentColor' strokeWidth='2'><rect x='3' y='4' width='8' height='16' rx='1' /><rect x='13' y='4' width='8' height='16' rx='1' /></svg> },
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
      {/* The explorer's entire chrome is ONE 28px row; every saved pixel goes to the card area below. */}
      <div className='h-[28px] flex items-center gap-1.5 px-2 border-b border-border-subtle shrink-0 bg-surface-sunken'>
        {toolbarStart}
        {roots.length > 0 && treeHidden && (
          <Select
            id={`${idPrefix}-root`}
            className='shrink-0 w-[128px] h-[20px] py-0 text-ui-sm'
            value={browsedRoot === '/' || roots.includes(browsedRoot) ? browsedRoot : '/'}
            onChange={e => goToRoot(e.target.value)}
            title='Which root to browse: the folder tree is hidden in this view'>
            <option value='/'>{rootLabel ?? 'My files'}</option>
            {roots.map(root => <option key={root} value={root}>{baseOf(root)}</option>)}
          </Select>
        )}
        <TextInput
          id={`${idPrefix}-search`}
          className='shrink min-w-[80px] w-[200px] h-[20px] py-0 text-ui-sm placeholder:text-dim'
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
          className='shrink-0 w-[24px] h-[20px] p-0'
          onClick={togglePreview}
          title='Show the details pane for the selected asset'>
          <svg className='w-3.5 h-3.5' viewBox='0 0 24 24' fill='none' stroke='currentColor' strokeWidth='2' strokeLinecap='round' strokeLinejoin='round'>
            <path d='M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z' /><circle cx='12' cy='12' r='3' />
          </svg>
        </Button>
        <div id={`${idPrefix}-view-modes`} className='shrink-0 flex items-center gap-0.5 p-[2px] rounded bg-surface border border-border-subtle'>
          {modeButtons.map(b => (
            <Button key={b.mode}
              data-mode={b.mode}
              variant='ghost'
              size='icon'
              active={viewMode === b.mode}
              className='w-[24px] h-[16px] p-0 rounded-sm'
              onClick={() => setMode(b.mode)}
              title={b.title}>
              {b.icon}
            </Button>
          ))}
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
