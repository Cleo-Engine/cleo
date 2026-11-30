import { useCallback, useMemo, useRef } from 'react'
import { Logger, Node, UINode, isTextEntryEvent } from 'cleo'
import type { MenuEntry } from '@cleo/app-kit/ui'
import { confirmDialog } from '@cleo/app-kit/feedback/dialogStore'
import { useCleoEngine } from '../EngineContext'
import { SCENE_TAB_ID } from '../engineContextTypes'
import { useHistory } from '../HistoryContext'
import { useFrameSelected } from '../viewport/useFrameSelected'
import { ADD_CATEGORIES, ADD_ITEMS, UI_CATEGORIES, addItemTo, type AddItem } from './addCatalog'
import { TEMPLATE_ID_VAR, buildTemplateFromNode, isWithinTemplateInstance } from '../../utils/templates'
import { OVERRIDES_VAR, overrideCount } from '../../utils/templateOverrides'
import { getScriptIdOf } from '../../utils/scripts'
import {
  swapWithParent, swapRefusal, groupUnderNewNode, groupRefusal, moveToTopLevel, topLevelRefusal, topLevelOf,
  moveRefusal, uiPlacementRefusal, namePathFrom, type OpContext,
} from '../../utils/sceneNodeOps'
import { copyNodes, pasteNodes, duplicateNodes, hasCopiedNodes, copiedNames, captureNodes } from '../../utils/nodeClipboard'
import {
  addToTemplateRefusal, ejectRefusal, placeEjected, recordTemplateAdd, relativePose, templateChildFrom, withChildAdded,
} from '../../utils/templateEdits'
import type { Template } from '../../utils/templates'
import { actionTargets } from './panelSelection'
import { DeleteIcon, FrameIcon } from '../topbarIcons'
import { HiddenIcon, TemplateIcon, VisibleIcon } from './nodeIcons'
import { PenIcon, ScriptIcon } from './sceneNodeParts'
import {
  AddChildIcon, CollapseAllIcon, CopyNodeIcon, CutIcon, DuplicateIcon, ExpandAllIcon, GroupIcon, NodePathIcon,
  EjectIcon, PasteIcon, RevertIcon, SaveTemplateIcon, SelectChildrenIcon, SwapIcon, TopLevelIcon, UnpackIcon, VariantIcon,
} from './menuIcons'

// The Scene panel's node actions, in one place: its right-click menu (tree, graph and viewport), the menu bar's
// Edit entries and their shortcuts all read them from here, so a refusal is decided once and reads the same
// everywhere. Each row comes back disabled with its reason as the tooltip rather than missing, so the menu always
// has the same shape and says why a thing cannot be done. The right-click menu shows the everyday rows and keeps
// the rest behind its More options row.

/** What only the panel can do for an action: rename in its own view, collapse its rows, select several. */
export interface SceneActionHost {
  startRename?: (id: string) => void
  /** Collapse (true) or expand (false) the node and everything below it. */
  setCollapsedBelow?: (id: string, collapsed: boolean) => void
  /** Make these the panel's selection, `primary` the editor's selected node. */
  selectMany?: (ids: string[], primary: string | null) => void
}

const IS_MAC = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform)
const MOD = IS_MAC ? '⌘' : 'Ctrl+'

/** The Add catalog by its categories, for the Add child submenu; the UI ones under a UI parent only. */
function addSubmenu(onPick: (item: AddItem) => void, ui: boolean): MenuEntry[] {
  return ADD_CATEGORIES
    .filter(c => ui || !UI_CATEGORIES.includes(c.value))
    .map(c => ({
      kind: 'submenu' as const, label: c.label,
      items: ADD_ITEMS.filter(i => i.category === c.value).map(item => {
        const Icon = item.icon
        return { kind: 'item' as const, label: item.label, icon: <Icon />, onSelect: () => onPick(item) }
      }),
    }))
}

export function useSceneNodeActions(host: SceneActionHost = {}) {
  const engine = useCleoEngine()
  const {
    inspectedScene: scene, editorMode, templateRootId, isPlayMode, eventEmitter, scripts, scriptAssets, templates,
    addTemplate, enterTemplateEditor, enterScriptEditor, createScriptForNode, detachScriptFromNode,
    createVariantFromInstance, revertTemplateOverride, selectedNode, commitTemplate, reloadTab, tabs, dirtyTabs,
    activeTab, saveActiveTab, mainScene, withoutDirty, markTabDirty,
  } = engine
  // Read when an undo replays an edit, long after the render that made it.
  const tabsNow = useRef({ tabs, dirtyTabs })
  tabsNow.current = { tabs, dirtyTabs }
  const history = useHistory()
  const { frameSelected } = useFrameSelected()

  // Structural edits are a scene tab's (in any of its sub-modes) or a template tab's. A preview tab (a skeleton,
  // a clip) shows a tree only to select in.
  const editable = !isPlayMode && editorMode !== 'sequence'
    && (['scene', 'landscape', 'tilemap', 'ui', 'template'] as string[]).includes(editorMode)
  const treeRoot = useMemo((): Node | undefined =>
    (editorMode === 'template' && templateRootId) ? scene?.getNodeById(templateRootId) : scene?.root,
  [scene, editorMode, templateRootId])
  const ctx = useMemo((): OpContext | null => (treeRoot ? { treeRoot, sceneMode: editorMode !== 'template' } : null), [treeRoot, editorMode])
  const maps = useMemo(() => ({ scripts }), [scripts])

  const lockedWhy = isPlayMode ? 'Not while the game runs'
    : editorMode === 'sequence' ? 'The Sequencer keys nodes; restructure them from the scene tab'
    : 'Only in a scene or a template'

  const nodesOf = useCallback((ids: readonly string[]): Node[] =>
    ids.map(id => scene?.getNodeById(id)).filter((n): n is Node => !!n), [scene])

  /** Select `id` again on a later task, so the panels and the undo recorder's snapshot rebind to the new tree. */
  const reselect = useCallback((id: string | null) => {
    eventEmitter.emit('SELECT_NODE', null)
    if (id) window.setTimeout(() => eventEmitter.emit('SELECT_NODE', id), 0)
  }, [eventEmitter])

  // --- the actions ----------------------------------------------------------------------------------

  const swap = useCallback((node: Node) => {
    if (!editable || !ctx) return
    const why = swapRefusal(node, ctx)
    if (why) { Logger.warn(why, 'Editor'); return }
    swapWithParent(node, history)
    reselect(node.id)
  }, [editable, ctx, history, reselect])

  const group = useCallback((nodes: Node[]) => {
    if (!editable || !ctx) return
    const why = groupRefusal(nodes, ctx)
    if (why) { Logger.warn(why, 'Editor'); return }
    const made = groupUnderNewNode(nodes, history)
    if (!made) return
    reselect(made.id)
    window.setTimeout(() => host.startRename?.(made.id), 50)
  }, [editable, ctx, history, reselect, host])

  const toTopLevel = useCallback((nodes: Node[]) => {
    if (!editable || !ctx) return
    const why = topLevelRefusal(nodes, ctx)
    if (why) { Logger.warn(why, 'Editor'); return }
    moveToTopLevel(nodes, ctx.treeRoot, history)
    reselect(selectedNode ?? null)
  }, [editable, ctx, history, reselect, selectedNode])

  const remove = useCallback((nodes: Node[]) => {
    if (!editable || !ctx || !scene) return
    const top = topLevelOf(nodes).filter(n => !moveRefusal(n, ctx))
    if (!top.length) return
    history.beginBatch(top.length === 1 ? `Delete ${top[0].name}` : 'Delete')
    try {
      // removeNode, not Node.remove(): the scene unwinds its own bookkeeping around the tree link.
      for (const n of top) scene.removeNode(n)
    } finally { history.endBatch() }
  }, [editable, ctx, scene, history])

  const copy = useCallback(async (nodes: Node[]) => {
    const top = topLevelOf(nodes).filter(n => n !== treeRoot)
    if (!top.length) return
    await copyNodes(top, maps, scriptAssets)
    Logger.info(top.length === 1 ? `Copied "${top[0].name}"` : `Copied ${top.length} nodes`, 'Editor')
  }, [treeRoot, maps, scriptAssets])

  const cut = useCallback(async (nodes: Node[]) => {
    if (!editable || !ctx) return
    const top = topLevelOf(nodes).filter(n => !moveRefusal(n, ctx))
    if (!top.length) return
    await copyNodes(top, maps, scriptAssets)
    remove(top)
  }, [editable, ctx, maps, scriptAssets, remove])

  /** Paste under `parent`, or beside `beside` (right after it, under its parent). */
  const paste = useCallback((where: { parent: Node } | { beside: Node }) => {
    if (!editable || !ctx || !hasCopiedNodes()) return
    const parent = 'parent' in where ? where.parent : where.beside.parent
    if (!parent) return
    if (ctx.sceneMode && isWithinTemplateInstance(parent)) { Logger.warn('Cannot paste into a placed template', 'Editor'); return }
    const index = 'beside' in where ? parent.children.indexOf(where.beside) + 1 : undefined
    const made = pasteNodes(parent, maps, history, index)
    for (const n of made) {
      const why = uiPlacementRefusal(n, parent)
      if (why) Logger.warn(why, 'Editor')
    }
    if (made.length) { host.selectMany?.(made.map(n => n.id), made[made.length - 1].id); reselect(made[made.length - 1].id) }
  }, [editable, ctx, maps, history, host, reselect])

  const duplicate = useCallback(async (nodes: Node[]) => {
    if (!editable || !ctx) return
    const top = topLevelOf(nodes).filter(n => !moveRefusal(n, ctx))
    if (!top.length) return
    const made = await duplicateNodes(top, maps, scriptAssets, history)
    if (made.length) { host.selectMany?.(made.map(n => n.id), made[made.length - 1].id); reselect(made[made.length - 1].id) }
  }, [editable, ctx, maps, scriptAssets, history, host, reselect])

  const addChild = useCallback((parent: Node, item: AddItem) => {
    if (!editable || !scene) return
    addItemTo(item, parent, { editorScene: scene, eventEmitter }).catch(err => console.error(err))
  }, [editable, scene, eventEmitter])

  const setVisible = useCallback((nodes: Node[], visible: boolean) => {
    for (const n of nodes) n.visible = visible
  }, [])

  const saveAsTemplate = useCallback(async (node: Node) => {
    try {
      const template = await buildTemplateFromNode(node, maps, scriptAssets)
      addTemplate(template)
      Logger.info(`Template "${template.name}" created`, 'Editor')
    } catch (err) {
      Logger.error('Failed to create template: ' + err, 'Editor')
    }
  }, [maps, scriptAssets, addTemplate])

  const unpack = useCallback(async (node: Node) => {
    if (!editable) return
    await history.transaction(`Unpack ${node.name}`, async track => {
      await track(node)
      node.removeVariable(TEMPLATE_ID_VAR)
      node.removeVariable(OVERRIDES_VAR)
      eventEmitter.emit('SCENE_CHANGED', { kind: 'variable', node })
    })
    reselect(node.id)
  }, [editable, history, eventEmitter, reselect])

  const copyPath = useCallback((node: Node) => {
    const root = treeRoot ?? scene?.root
    if (!root) return
    const path = namePathFrom(root, node)
    void navigator.clipboard?.writeText(path).then(
      () => Logger.info(`Copied "${path}"`, 'Editor'),
      () => Logger.warn('Could not reach the clipboard', 'Editor'))
  }, [treeRoot, scene])

  /** The template tab open on template `id`, if any. */
  const tabOf = (id: string) => tabsNow.current.tabs.find(t => t.kind === 'template' && t.templateId === id)

  /** Why dropping `dragIds` onto the placed copy `copyId` cannot add them to its template, or null. */
  const addToTemplateWhy = useCallback((dragIds: readonly string[], copyId: string): string | null => {
    const copyRoot = scene?.getNodeById(copyId)
    if (!copyRoot || !editable || editorMode === 'template') return 'Only in a scene'
    return addToTemplateRefusal(topLevelOf(nodesOf(dragIds)), copyRoot, templates)
  }, [scene, editable, editorMode, nodesOf, templates])

  /**
   * Dropped onto a placed copy: the nodes join its template, so every copy of it gets them, after the user agrees.
   * One undo step: the nodes leave the scene and the template takes them; undone, the template goes back first,
   * then the nodes come back where they were.
   */
  const addToTemplate = useCallback(async (dragged: Node[], copyRoot: Node) => {
    if (!editable || !scene || editorMode === 'template') return
    const top = topLevelOf(dragged)
    const why = addToTemplateRefusal(top, copyRoot, templates)
    if (why) { Logger.warn(why, 'Editor'); return }
    const tid = copyRoot.getVariable(TEMPLATE_ID_VAR) as string
    const before = templates.find(t => t.id === tid)!
    const open = tabOf(tid)
    if (open && tabsNow.current.dirtyTabs[open.id]) {
      Logger.warn(`"${before.name}" has unsaved edits in its tab: save or close it first`, 'Editor')
      return
    }
    const copies = Array.from(scene.nodes).filter(n => n.getVariable(TEMPLATE_ID_VAR) === tid).length
    const one = top.length === 1
    const what = one ? `"${top[0].name}"` : `${top.length} nodes`
    const ok = await confirmDialog({
      title: `Add ${what} to "${before.name}"?`,
      message: `${one ? 'It joins' : 'They join'} the template, so every placed copy of "${before.name}" gets ${one ? 'it' : 'them'}: `
        + `the ${copies === 1 ? 'one' : copies} in this scene, and those in other scenes as they open. `
        + `${one ? 'It stands' : 'They stand'} where ${one ? 'it is' : 'they are'} now, relative to this copy.\n\n`
        + `Undo takes ${one ? 'it' : 'them'} back out of the template.`,
      confirmLabel: 'Add to template',
    })
    if (!ok) return
    let updated: Template = before
    for (const n of top) updated = withChildAdded(updated, templates, await templateChildFrom(n, updated, relativePose(n, copyRoot), maps, scriptAssets))
    const label = one ? `Add ${top[0].name} to ${before.name}` : `Add to ${before.name}`
    // The library and every copy, and a template tab open on it with nothing unsaved (its scene shows the template).
    const apply = (t: Template) => {
      commitTemplate(t)
      const tab = tabOf(tid)
      if (tab && !tabsNow.current.dirtyTabs[tab.id]) reloadTab(tab.id)
    }
    // The copy is rebuilt in its place: found there again, by its index among what is left.
    const parent = copyRoot.parent
    const sibling = (parent?.children ?? []).filter(c => !top.includes(c))
    const index = sibling.indexOf(copyRoot)
    recordTemplateAdd(scene, top, history, apply, before, updated, label)
    reselect(parent && index >= 0 ? parent.children.filter(c => !top.includes(c))[index]?.id ?? null : null)
    Logger.info(`${one ? `"${top[0].name}" is` : `${top.length} nodes are`} now part of "${before.name}"`, 'Editor')
  }, [editable, scene, editorMode, templates, maps, scriptAssets, history, commitTemplate, reloadTab, reselect])

  /**
   * In a template's tab: take `node` out of the template (every copy loses it) and put it in the open scene at its
   * origin, as it stands in the template. The template must be saved first; it is saved again with the node gone.
   */
  const eject = useCallback(async (node: Node) => {
    if (!editable || editorMode !== 'template' || !scene || !treeRoot) return
    const why = ejectRefusal(node, treeRoot)
      ?? (!activeTab.templateId || dirtyTabs[activeTab.id] ? 'Save the template first' : null)
    if (why) { Logger.warn(why, 'Editor'); return }
    const template = templates.find(t => t.id === activeTab.templateId)
    const sceneTitle = tabs.find(t => t.id === SCENE_TAB_ID)?.title ?? 'Scene'
    const ok = await confirmDialog({
      title: `Eject "${node.name}" from "${template?.name ?? activeTab.title}"?`,
      message: `It leaves the template and every placed copy of it, and goes into the scene "${sceneTitle}" at its origin, `
        + `as it is in the template. The template is saved without it.\n\n`
        + `Undo in this tab puts it back in the template (save to apply it); the one in the scene stays.`,
      confirmLabel: 'Eject',
      tone: 'warning',
    })
    if (!ok) return
    const [copied] = await captureNodes([node], maps, scriptAssets)
    if (!copied) return
    const pose = relativePose(node, treeRoot)
    history.beginBatch(`Eject ${node.name}`)
    try { scene.removeNode(node) } finally { history.endBatch() }
    if (!await saveActiveTab()) {
      Logger.warn(`"${template?.name ?? activeTab.title}" could not be saved: "${node.name}" was not placed in the scene`, 'Editor')
      return
    }
    // Not the active tab's scene: nothing records it or marks it, so it is marked here.
    const placed = withoutDirty(() => placeEjected(copied, mainScene.root, maps, pose))
    if (!placed) return
    markTabDirty(SCENE_TAB_ID, 'eject from template')
    Logger.info(`Ejected "${node.name}" from "${template?.name ?? activeTab.title}": it is "${placed.name}" in "${sceneTitle}", at its origin`, 'Editor')
    reselect(null)
  }, [editable, editorMode, scene, treeRoot, activeTab, dirtyTabs, templates, tabs, maps, scriptAssets, history,
    saveActiveTab, withoutDirty, mainScene, markTabDirty, reselect])

  // --- the menus ------------------------------------------------------------------------------------

  /** The rows of a right-click on `ids` (the first is the row clicked). */
  const nodeEntries = useCallback((ids: readonly string[]): MenuEntry[] => {
    const nodes = nodesOf(ids)
    const node = nodes[0]
    if (!node || !ctx) return []
    const one = nodes.length === 1
    const isRoot = node === ctx.treeRoot
    const off = (why: string | null) => (editable ? why : lockedWhy)
    const item = (label: string, icon: React.ReactNode, onSelect: () => void, why: string | null, extra: Partial<Extract<MenuEntry, { kind: 'item' }>> = {}): MenuEntry =>
      ({ kind: 'item', label, icon, onSelect, disabled: !!why, title: why ?? extra.title, ...extra, ...(why ? { title: why } : {}) })

    const templateId = node.getVariable(TEMPLATE_ID_VAR)
    const isInstance = ctx.sceneMode && typeof templateId === 'string'
    const template = isInstance ? templates.find(t => t.id === templateId) : undefined
    const scriptId = getScriptIdOf(node)
    const visible = nodes.every(n => n.visible)
    const interior = ctx.sceneMode && !!node.parent && isWithinTemplateInstance(node.parent)
    const anyChildren = nodes.some(n => n.children.length > 0)

    const inTemplateTab = editorMode === 'template'
    const ejectWhy = !inTemplateTab ? null
      : !one ? 'One node at a time'
      : ejectRefusal(node, ctx.treeRoot) ?? (!activeTab.templateId || dirtyTabs[activeTab.id] ? 'Save the template first' : null)

    // The everyday rows: edit, place, look.
    const edit: MenuEntry[] = [
      item('Rename', <PenIcon />, () => host.startRename?.(node.id),
        off(!one ? 'One node at a time' : isRoot ? 'The root keeps its name' : interior ? 'Inside a placed template: rename it in the template' : !host.startRename ? 'Rename it in the Scene panel' : null),
        { shortcut: 'F2' }),
      item('Duplicate', <DuplicateIcon />, () => void duplicate(nodes), off(isRoot ? 'The root cannot be duplicated' : interior ? 'Inside a placed template' : null), { shortcut: `${MOD}D` }),
      item('Copy', <CopyNodeIcon />, () => void copy(nodes), isRoot ? 'The root cannot be copied' : null, { shortcut: `${MOD}C` }),
      item('Paste', <PasteIcon />, () => paste(isRoot ? { parent: node } : { beside: node }),
        off(!hasCopiedNodes() ? 'Nothing copied' : !one ? 'One node at a time' : interior ? 'Inside a placed template' : null),
        { shortcut: `${MOD}V`, title: hasCopiedNodes() ? `Paste ${copiedNames().join(', ')} after "${node.name}"` : undefined }),
      item('Delete', <DeleteIcon />, () => remove(nodes), off(isRoot ? 'The root stays' : interior ? 'Inside a placed template' : null), { shortcut: 'Del', danger: true }),
      ...(inTemplateTab ? [item('Eject from template', <EjectIcon />, () => void eject(node), off(ejectWhy),
        { title: 'Out of the template and every copy of it, into the scene at its origin' })] : []),
    ]

    const hierarchy: MenuEntry[] = [
      item('Swap with parent', <SwapIcon />, () => swap(node),
        off(one ? swapRefusal(node, ctx) : 'One node at a time'),
        { title: one && node.parent ? `"${node.name}" takes the place of "${node.parent.name}", which goes under it` : undefined }),
      item('Group under new node', <GroupIcon />, () => group(nodes), off(groupRefusal(nodes, ctx)), { shortcut: `${MOD}G` }),
    ]

    const view: MenuEntry[] = [
      item('Frame in viewport', <FrameIcon />, () => frameSelected(), isPlayMode ? 'Not while the game runs' : null, { shortcut: 'F' }),
      item(visible ? 'Hide' : 'Show', visible ? <HiddenIcon /> : <VisibleIcon />, () => setVisible(nodes, !visible), isRoot ? 'The root is always shown' : null),
    ]

    // Behind More options.
    const place: MenuEntry[] = [
      item('Move to top level', <TopLevelIcon />, () => toTopLevel(nodes), off(topLevelRefusal(nodes, ctx))),
      {
        kind: 'submenu', label: 'Add child', icon: <AddChildIcon />,
        disabled: !editable || !one || interior || isInstance,
        title: !editable ? lockedWhy : !one ? 'One node at a time' : (interior || isInstance) ? 'Inside a placed template: add it in the template' : undefined,
        items: addSubmenu(it => addChild(node, it), node instanceof UINode),
      },
      item('Cut', <CutIcon />, () => void cut(nodes), off(isRoot ? 'The root stays' : interior ? 'Inside a placed template' : null), { shortcut: `${MOD}X` }),
      item('Paste as child', <PasteIcon />, () => paste({ parent: node }),
        off(!hasCopiedNodes() ? 'Nothing copied' : !one ? 'One node at a time' : (interior || isInstance) ? 'Inside a placed template' : null)),
    ]

    const select: MenuEntry[] = [
      item('Select children', <SelectChildrenIcon />, () => {
        const kids = nodes.flatMap(n => n.children.filter(c => !c.isEditorOwned && !c.name.startsWith('__')))
        host.selectMany?.(kids.map(k => k.id), kids[kids.length - 1]?.id ?? null)
      }, !host.selectMany ? 'Select them in the Scene panel' : !anyChildren || isInstance ? 'No children' : null),
      item('Select all below', <SelectChildrenIcon />, () => {
        const all: Node[] = []
        const walk = (n: Node) => { for (const c of n.children) { if (c.isEditorOwned || c.name.startsWith('__')) continue; all.push(c); walk(c) } }
        nodes.forEach(walk)
        host.selectMany?.(all.map(k => k.id), all[all.length - 1]?.id ?? null)
      }, !host.selectMany ? 'Select them in the Scene panel' : !anyChildren || isInstance ? 'No children' : null),
      item('Expand all below', <ExpandAllIcon />, () => nodes.forEach(n => host.setCollapsedBelow?.(n.id, false)), !host.setCollapsedBelow || !anyChildren || isInstance ? 'No children' : null),
      item('Collapse all below', <CollapseAllIcon />, () => nodes.forEach(n => host.setCollapsedBelow?.(n.id, true)), !host.setCollapsedBelow || !anyChildren || isInstance ? 'No children' : null),
    ]

    const templateRows: MenuEntry[] = isInstance ? [
      item('Edit template', <TemplateIcon />, () => enterTemplateEditor(templateId as string), template ? null : 'Its template is gone'),
      item('Make variant', <VariantIcon />, () => void createVariantFromInstance(node), off(!template ? 'Its template is gone' : null),
        { title: 'A variant of its template with this copy\'s changes, and this copy placed from it' }),
      item('Revert overrides', <RevertIcon />, () => revertTemplateOverride(node, undefined, true), off(overrideCount(node) ? null : 'Nothing overridden')),
      item('Unpack template', <UnpackIcon />, () => void unpack(node), off(null), { title: 'Plain nodes from now on: no link to the template, its contents editable' }),
    ] : [
      item('Save as template', <SaveTemplateIcon />, () => void saveAsTemplate(node),
        isRoot ? 'The root cannot be a template' : !one ? 'One node at a time' : interior ? 'Inside a placed template' : null,
        { title: `A template from "${node.name}", with its children, assets and scripts` }),
    ]

    const scriptRows: MenuEntry[] = scriptId ? [
      item('Edit script', <ScriptIcon />, () => enterScriptEditor(scriptId), null),
      item('Detach script', <ScriptIcon />, () => detachScriptFromNode(node), off(interior || isInstance ? 'Inside a placed template' : null)),
    ] : [
      item('Create script', <ScriptIcon />, () => { createScriptForNode(node) }, off(!one ? 'One node at a time' : interior || isInstance ? 'Inside a placed template' : isRoot ? 'The root takes no script' : null)),
    ]

    return [
      ...edit, { kind: 'separator' },
      ...hierarchy, { kind: 'separator' },
      ...view, { kind: 'separator' },
      {
        kind: 'more',
        items: [
          ...place, { kind: 'separator' },
          ...select, { kind: 'separator' },
          ...templateRows, ...scriptRows, { kind: 'separator' },
          item('Copy node path', <NodePathIcon />, () => copyPath(node), !one ? 'One node at a time' : isRoot ? 'The root has no path' : null,
            { title: 'Its name path from the root, as getChildByName reads it' }),
        ],
      },
    ]
  }, [nodesOf, ctx, editable, lockedWhy, templates, host, swap, group, toTopLevel, addChild, duplicate, copy, cut, paste, remove,
    frameSelected, isPlayMode, setVisible, enterTemplateEditor, createVariantFromInstance, revertTemplateOverride, unpack,
    saveAsTemplate, enterScriptEditor, detachScriptFromNode, createScriptForNode, copyPath, editorMode, activeTab, dirtyTabs, eject])

  /** The rows of a right-click on the panel's empty space. */
  const paneEntries = useCallback((): MenuEntry[] => {
    if (!ctx) return []
    return [
      { kind: 'submenu', label: 'Add', icon: <AddChildIcon />, disabled: !editable, title: editable ? undefined : lockedWhy,
        items: addSubmenu(it => addChild(ctx.treeRoot, it), editorMode === 'ui' || editorMode === 'template') },
      { kind: 'item', label: 'Paste', icon: <PasteIcon />, shortcut: `${MOD}V`, onSelect: () => paste({ parent: ctx.treeRoot }),
        disabled: !editable || !hasCopiedNodes(), title: !editable ? lockedWhy : !hasCopiedNodes() ? 'Nothing copied' : undefined },
      { kind: 'separator' },
      { kind: 'item', label: 'Expand all', icon: <ExpandAllIcon />, onSelect: () => host.setCollapsedBelow?.(ctx.treeRoot.id, false), disabled: !host.setCollapsedBelow },
      { kind: 'item', label: 'Collapse all', icon: <CollapseAllIcon />, onSelect: () => host.setCollapsedBelow?.(ctx.treeRoot.id, true), disabled: !host.setCollapsedBelow },
    ]
  }, [ctx, editable, lockedWhy, addChild, paste, host])

  /** The menu bar's Edit rows for the editor's selection. */
  const editMenuEntries = useCallback((): MenuEntry[] => {
    const ids = actionTargets(selectedNode)
    const nodes = nodesOf(ids)
    const node = nodes[0]
    const none = !node || !ctx
    const why = (r: string | null) => (none ? 'Nothing selected' : editable ? r : lockedWhy)
    return [
      { kind: 'item', label: 'Duplicate', icon: <DuplicateIcon />, shortcut: `${MOD}D`, onSelect: () => void duplicate(nodes),
        disabled: !!why(node === ctx?.treeRoot ? 'The root cannot be duplicated' : null), title: why(null) ?? undefined },
      { kind: 'item', label: 'Copy', icon: <CopyNodeIcon />, shortcut: `${MOD}C`, onSelect: () => void copy(nodes), disabled: none },
      { kind: 'item', label: 'Cut', icon: <CutIcon />, shortcut: `${MOD}X`, onSelect: () => void cut(nodes), disabled: !!why(null) },
      { kind: 'item', label: 'Paste', icon: <PasteIcon />, shortcut: `${MOD}V`,
        onSelect: () => { if (node && ctx) paste(node === ctx.treeRoot ? { parent: node } : { beside: node }); else if (ctx) paste({ parent: ctx.treeRoot }) },
        disabled: !ctx || !editable || !hasCopiedNodes(), title: !hasCopiedNodes() ? 'Nothing copied' : undefined },
      { kind: 'separator' },
      { kind: 'item', label: 'Group under new node', icon: <GroupIcon />, shortcut: `${MOD}G`, onSelect: () => group(nodes),
        disabled: !!why(ctx ? groupRefusal(nodes, ctx) : null), title: why(ctx ? groupRefusal(nodes, ctx) : null) ?? undefined },
      { kind: 'item', label: 'Swap with parent', icon: <SwapIcon />, onSelect: () => node && swap(node),
        disabled: !!why(node && ctx ? (nodes.length === 1 ? swapRefusal(node, ctx) : 'One node at a time') : null),
        title: why(node && ctx ? (nodes.length === 1 ? swapRefusal(node, ctx) : 'One node at a time') : null) ?? undefined },
    ]
  }, [selectedNode, nodesOf, ctx, editable, lockedWhy, duplicate, copy, cut, paste, group, swap])

  /**
   * The node shortcuts (Ctrl+D, C, X, V, G) for a keydown, acting on `ids`. Returns true when it took the key.
   * Never while typing, and Copy / Cut leave a text selection to the browser.
   */
  const handleShortcut = useCallback((e: KeyboardEvent | React.KeyboardEvent, ids: readonly string[]): boolean => {
    const native = 'nativeEvent' in e ? e.nativeEvent : e
    if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey || isTextEntryEvent(native)) return false
    const key = e.key.toLowerCase()
    if (!['d', 'c', 'x', 'v', 'g'].includes(key)) return false
    if ((key === 'c' || key === 'x') && (window.getSelection()?.toString() ?? '') !== '') return false
    const nodes = nodesOf(ids)
    const node = nodes[0]
    switch (key) {
      case 'd': if (!nodes.length) return false; void duplicate(nodes); break
      case 'c': if (!nodes.length) return false; void copy(nodes); break
      case 'x': if (!nodes.length) return false; void cut(nodes); break
      case 'v':
        if (!hasCopiedNodes() || !ctx) return false
        paste(node && node !== ctx.treeRoot ? { beside: node } : { parent: node ?? ctx.treeRoot })
        break
      case 'g': if (!nodes.length) return false; group(nodes); break
    }
    e.preventDefault()
    e.stopPropagation()
    return true
  }, [nodesOf, duplicate, copy, cut, paste, group, ctx])

  return { nodeEntries, paneEntries, editMenuEntries, handleShortcut, remove, addToTemplate, addToTemplateWhy }
}
