import { addChildRefusal, hasEditableChildren, isLockedInCopy, restructureRefusal } from '../../utils/copyEditing'
import { useCallback, useMemo, useRef } from 'react'
import { Logger, Node, UINode, UIRootNode, isTextEntryEvent, type ColliderNode } from 'cleo'
import { wrapInPanel, wrapRefusal } from '../../utils/uiWrap'
import { DUPLICATE_OFFSET, shiftUIElements } from '../gameUi/uiArrange'

/** UI elements are grouped in a Panel round them (uiWrap.ts), never under a plain node, which would end their layout. */
const isUIElement = (n: Node) => n instanceof UINode && !(n instanceof UIRootNode)
const wrapsUI = (nodes: readonly Node[]) => nodes.length > 0 && nodes.every(isUIElement)
import type { MenuEntry } from '@cleo/app-kit/ui'
import { ICON_CATEGORY_TEXT } from '@cleo/app-kit/ui'
import { confirmDialog } from '@cleo/app-kit/feedback/dialogStore'
import { useCleoEngine } from '../EngineContext'
import { SCENE_TAB_ID } from '../engineContextTypes'
import { useHistory } from '../HistoryContext'
import { useFrameSelected } from '../viewport/useFrameSelected'
import { addItemTo, addMenuCategories, type AddDimension, type AddItem, type AddMenuScope } from './addCatalog'
import { noteAdded } from './addPrefs'
import { addItemCategory } from './nodeCategories'
import { twoDOf } from '../options/projectSettings'
import { featureOfAddItem, useProjectFeatures } from '../projectFeatures/featureUi'
import { usesNodeTransform } from '../../utils/usesNodeTransform'
import { copyLockApplies } from '../../utils/copyEditing'
import { TEMPLATE_ID_VAR, buildTemplateFromNode } from '../../utils/templates'
import { OVERRIDES_VAR } from '../../utils/templateOverrides'
import { changeCount } from '../../utils/copyReference'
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
import { actionTargets, selectSet } from './panelSelection'
import { DeleteIcon, ExportIcon, FrameIcon } from '../topbarIcons'
import { exportNodesAsGlb } from '../export/exportActions'
import { ColliderIcon, HiddenIcon, InstancedModelIcon, TemplateIcon, VisibleIcon } from './nodeIcons'
import { isInstancedModel, mergePlan } from '../instancedModels/instancedModelOps'
import { breakOutInstances, instancedActionHost, mergeIntoInstancedModel } from '../instancedModels/instancedActions'
import { selectedInstancesOf } from '../instancedModels/instanceStore'
import { addConvexHull, groupUnderColliderWithHull, hullPlan } from '../../utils/colliderOps'
import { chordLabel, matchesKey, useKeyBindings, type KeyActionId } from '../keymap/studioKeymap'
import { copiedTransformFrom, copyTransform, pasteTransform } from '../../utils/transformClipboard'
import { planAlign, planDistribute, type Axis } from '../../utils/alignNodes'
import { applyWorldMoves } from '../../utils/multiTransform'
import { LOCK_VAR, isLockedSelf, setLocked } from '../../utils/nodeLock'
import { MODEL_ID_VAR, LEGACY_MODEL_ID_VAR } from '../../utils/models'
import { endIsolation, isIsolated, isolate } from '../viewport/isolation'
import { PenIcon, ScriptIcon } from './sceneNodeParts'
import {
  AddChildIcon, CollapseAllIcon, CopyNodeIcon, CutIcon, DuplicateIcon, ExpandAllIcon, GroupIcon, NodePathIcon,
  EjectIcon, PasteIcon, RevertIcon, SaveTemplateIcon, SelectChildrenIcon, SwapIcon, TopLevelIcon, UnpackIcon, VariantIcon,
  LockIcon, AlignIcon, IsolateIcon,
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
  /** Make these the panel's selection, `primary` Studio's selected node. */
  selectMany?: (ids: string[], primary: string | null) => void
}


/**
 * The Add catalog by its categories, for the Add child submenu: UI elements only under a UI parent, never under
 * anything else; both on the panel's empty space in UI mode and a template. Nothing of a feature the project leaves
 * out.
 */
function addSubmenu(onPick: (item: AddItem) => void, scope: AddMenuScope, allowed: (item: AddItem) => boolean,
                    dimension: AddDimension): MenuEntry[] {
  return addMenuCategories(scope, allowed, dimension).map(({ category, items }) => ({
    kind: 'submenu' as const, label: category.label,
    items: items.map(item => {
      const Icon = item.icon
      // In its node's category colour (nodeCategories.ts), sized here: a coloured span is not the bare svg the menu's
      // icon column sizes.
      const icon = <span className={`inline-flex w-[14px] h-[14px] ${ICON_CATEGORY_TEXT[addItemCategory(item)]}`}><Icon /></span>
      return { kind: 'item' as const, label: item.label, icon, onSelect: () => onPick(item) }
    }),
  }))
}

export function useSceneNodeActions(host: SceneActionHost = {}) {
  const engine = useCleoEngine()
  const {
    inspectedScene: scene, editorMode, editingTemplate, templateRootId, isPlayMode, eventEmitter, scripts, scriptAssets, templates,
    addTemplate, enterTemplateEditor, enterScriptEditor, createScriptForNode, detachScriptFromNode,
    createVariantFromInstance, revertTemplateOverride, selectedNode, commitTemplate, reloadTab, tabs, dirtyTabs,
    activeTab, saveActiveTab, mainScene, withoutDirty, markTabDirty, assetLibs, setCopyEditableChildren,
    viewDimension, projectSettings,
  } = engine
  // Read when an undo replays an edit, long after the render that made it.
  const tabsNow = useRef({ tabs, dirtyTabs })
  tabsNow.current = { tabs, dirtyTabs }
  const history = useHistory()
  const { frameSelected } = useFrameSelected()
  // A feature the project leaves out (Project ▸ Features) offers none of its nodes in the Add menus.
  const features = useProjectFeatures()
  const addAllowed = useCallback((item: AddItem) => features.isOn(featureOfAddItem(item.id)), [features])
  // The menus show the live chords: a rebinding re-renders them.
  const keyBindings = useKeyBindings()

  // Structural edits are a scene tab's (in any of its sub-modes) or a template tab's. A preview tab (a skeleton,
  // a clip) shows a tree only to select in.
  const editable = !isPlayMode && editorMode !== 'sequence'
    && (['scene', 'landscape', 'tilemap', 'ui', 'template'] as string[]).includes(editorMode)
  // Read each render, not memoized on the scene: opening a scene parses it into the SAME Scene object with a new
  // root, so a root kept from before would be an empty, detached one (Ctrl+A and Paste at the top level saw nothing).
  const treeRoot: Node | undefined =
    templateRootId ? scene?.getNodeById(templateRootId) : scene?.root
  // A template's tree (its tab, or a script tab opened from it) is not a scene's.
  const ctx = useMemo((): OpContext | null => (treeRoot ? { treeRoot, sceneMode: !templateRootId } : null), [treeRoot, templateRootId])
  const maps = useMemo(() => ({ scripts }), [scripts])

  const lockedWhy = isPlayMode ? 'Not while the application runs'
    : editorMode === 'sequence' ? 'The Sequencer keys nodes; restructure them from the scene tab'
    : 'Only in a scene or a template'

  const nodesOf = useCallback((ids: readonly string[]): Node[] =>
    ids.map(id => scene?.getNodeById(id)).filter((n): n is Node => !!n), [scene])

  /**
   * Select `id` again on a later task, so the panels and the undo recorder's snapshot rebind to the new tree; with
   * `all`, select all of those with `id` as the primary (the copies of a duplicate or a paste).
   */
  const reselect = useCallback((id: string | null, all?: readonly string[]) => {
    eventEmitter.emit('SELECT_NODE', null)
    if (id) window.setTimeout(() => selectSet(eventEmitter, all?.length ? all : [id], id), 0)
  }, [eventEmitter])

  /** Make `ids` the selection, `primary` Studio's selected node: through the panel when it is the host. */
  const selectMany = useCallback((ids: string[], primary: string | null) => {
    if (host.selectMany) host.selectMany(ids, primary)
    else selectSet(eventEmitter, ids, primary)
  }, [host, eventEmitter])

  // --- the actions ----------------------------------------------------------------------------------

  const swap = useCallback((node: Node) => {
    if (!editable || !ctx) return
    const why = swapRefusal(node, ctx)
    if (why) { Logger.warn(why, 'Studio'); return }
    swapWithParent(node, history)
    reselect(node.id)
  }, [editable, ctx, history, reselect])

  const group = useCallback((nodes: Node[]) => {
    if (!editable || !ctx) return
    const ui = wrapsUI(nodes)
    const why = ui ? wrapRefusal(nodes, ctx) : groupRefusal(nodes, ctx)
    if (why) { Logger.warn(why, 'Studio'); return }
    const made = ui ? wrapInPanel(nodes, history) : groupUnderNewNode(nodes, history)
    if (!made) return
    reselect(made.id)
    window.setTimeout(() => host.startRename?.(made.id), 50)
  }, [editable, ctx, history, reselect, host])

  /**
   * A convex hull of the selected models, at the highest definition: into the Collider they are under, or, when they
   * are under none, into a new static Collider they are grouped under (its name ready to type, as Group's is).
   */
  const addHull = useCallback((nodes: Node[]) => {
    if (!editable || !ctx) return
    const plan = hullPlan(nodes, ctx)
    if (!plan) return
    if (plan.kind === 'refused') { Logger.warn(plan.why, 'Studio'); return }
    const changed = (collider: ColliderNode) => {
      eventEmitter.emit('PHYSICS_CHANGED')
      eventEmitter.emit('SCENE_CHANGED', { kind: 'physics', node: collider })
    }
    if (plan.kind === 'add') {
      if (!addConvexHull(plan.collider, plan.models, history, changed)) { Logger.warn('Nothing in them to make a hull of', 'Studio'); return }
      history.rebaseline([plan.collider])
      reselect(plan.collider.id)
      return
    }
    const collider = groupUnderColliderWithHull(plan.models, history, changed)
    if (!collider) return
    reselect(collider.id)
    window.setTimeout(() => host.startRename?.(collider.id), 50)
  }, [editable, ctx, eventEmitter, history, reselect, host])

  /** Placed copies of one model into one Instanced Model in their place (instancedModels/instancedActions.ts). */
  const mergeInstanced = useCallback((nodes: Node[]) => {
    if (!editable || !ctx) return
    const plan = mergePlan(nodes, engine.models)
    if (!plan) return
    if (plan.kind === 'refused') { Logger.warn(plan.reason, 'Studio'); return }
    const made = mergeIntoInstancedModel(instancedActionHost(() => scene, eventEmitter, history,
      { models: engine.models, materials: engine.materials, animations: engine.animations }), plan)
    if (made) reselect(made.id)
  }, [editable, ctx, engine.models, engine.materials, engine.animations, scene, eventEmitter, history, reselect])

  /** The selected instances of an Instanced Model, out into placed copies of its model. */
  const breakOutSelected = useCallback((node: Node) => {
    if (!editable || !isInstancedModel(node)) return
    const copies = breakOutInstances(instancedActionHost(() => scene, eventEmitter, history,
      { models: engine.models, materials: engine.materials, animations: engine.animations }), node, [...selectedInstancesOf(node.id)])
    if (copies.length) reselect(copies[copies.length - 1].id, copies.map(c => c.id))
  }, [editable, scene, eventEmitter, history, engine.models, engine.materials, engine.animations, reselect])

  const changedNode = useCallback((node: Node) => {
    eventEmitter.emit('SCENE_CHANGED', { kind: 'variable', node, prop: LOCK_VAR })
  }, [eventEmitter])

  /** Lock nodes against viewport picking, or unlock them: one undo step. */
  const lockNodes = useCallback((nodes: Node[], locked: boolean) => {
    if (!editable || !scene) return
    if (setLocked(nodes, locked, history, scene, changedNode)) history.rebaseline(nodes)
  }, [editable, scene, history, changedNode])

  /** Copy transform: the first node's place in the world and its scale. */
  const copyTransformOf = useCallback((node: Node) => {
    copyTransform(node)
    Logger.info(`Copied the transform of "${node.name}"`, 'Studio')
  }, [])

  /** Paste transform onto every node that may move: one undo step. */
  const pasteTransformOnto = useCallback((nodes: Node[]) => {
    if (!editable || !ctx) return
    const targets = topLevelOf(nodes).filter(n => !moveRefusal(n, ctx))
    if (pasteTransform(targets, history, scene ?? null)) history.rebaseline(targets)
  }, [editable, ctx, history, scene])

  /** Line the nodes up with the first (the one clicked) on an axis, or spread them evenly along it: one undo step. */
  const arrange = useCallback((nodes: Node[], how: { align: Axis; edge?: 'min' | 'center' | 'max' } | { distribute: Axis }) => {
    if (!editable || !ctx || !scene) return
    const movable = topLevelOf(nodes).filter(n => !moveRefusal(n, ctx))
    scene.root.updateTransforms(null)
    const axisName = 'XYZ'[('align' in how ? how.align : how.distribute)]
    const plan = 'align' in how
      ? planAlign(movable, nodes[0], how.align, how.edge ?? 'center')
      : planDistribute(movable, how.distribute)
    const label = 'align' in how ? `Align on ${axisName}` : `Distribute along ${axisName}`
    const moved = applyWorldMoves(history, scene, label, plan)
    if (moved.length) history.rebaseline(moved)
  }, [editable, ctx, scene, history])

  /** Every placed copy of the same template (or every placement of the same model) in the open document. */
  const sameAs = useCallback((node: Node, kind: 'template' | 'model'): Node[] => {
    if (!scene) return []
    const key = kind === 'template' ? TEMPLATE_ID_VAR : MODEL_ID_VAR
    const id = node.getVariable(key) ?? (kind === 'model' ? node.getVariable(LEGACY_MODEL_ID_VAR) : undefined)
    if (typeof id !== 'string') return []
    return Array.from(scene.nodes).filter(n => (n.getVariable(key) ?? (kind === 'model' ? n.getVariable(LEGACY_MODEL_ID_VAR) : undefined)) === id)
  }, [scene])

  /** Isolate (only these are drawn) or end isolation. */
  const toggleIsolate = useCallback((nodes: Node[]) => {
    if (!scene) return
    const quiet = (fn: () => void) => { withoutDirty(() => history.silently(fn)) }
    if (isIsolated(scene)) endIsolation(quiet)
    else isolate(scene, nodes, quiet)
  }, [scene, withoutDirty, history])

  const toTopLevel = useCallback((nodes: Node[]) => {
    if (!editable || !ctx) return
    const why = topLevelRefusal(nodes, ctx)
    if (why) { Logger.warn(why, 'Studio'); return }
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
    Logger.info(top.length === 1 ? `Copied "${top[0].name}"` : `Copied ${top.length} nodes`, 'Studio')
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
    const closed = ctx.sceneMode ? addChildRefusal(parent) : null
    if (closed) { Logger.warn(`Cannot paste there: ${closed}`, 'Studio'); return }
    const index = 'beside' in where ? parent.children.indexOf(where.beside) + 1 : undefined
    const made = pasteNodes(parent, maps, history, index)
    for (const n of made) {
      const why = uiPlacementRefusal(n, parent)
      if (why) Logger.warn(why, 'Studio')
    }
    if (made.length) reselect(made[made.length - 1].id, made.map(n => n.id))
  }, [editable, ctx, maps, history, host, reselect])

  const duplicate = useCallback(async (nodes: Node[]) => {
    if (!editable || !ctx) return
    const top = topLevelOf(nodes).filter(n => !moveRefusal(n, ctx))
    if (!top.length) return
    // A UI element's copy sits a little down and right of it, in the same step, so the two are told apart.
    history.beginBatch('Duplicate')
    let made: Node[] = []
    try {
      made = await duplicateNodes(top, maps, scriptAssets, history)
      const ui = made.filter(isUIElement) as UINode[]
      if (ui.length) shiftUIElements(ui, DUPLICATE_OFFSET, DUPLICATE_OFFSET, history, 'Duplicate')
    } finally {
      history.endBatch()
    }
    if (made.length) reselect(made[made.length - 1].id, made.map(n => n.id))
  }, [editable, ctx, maps, scriptAssets, history, host, reselect])

  /**
   * A copy of each of `nodes` (the topmost of them that may move) right after it, as one undo step, each paired with
   * its original; null when nothing could be copied. Nothing is selected: Shift+drag on the move gizmo selects the
   * copies itself once it has put them where the drag is.
   */
  const duplicateFor = useCallback(async (nodes: readonly Node[]): Promise<[Node, Node][] | null> => {
    if (!editable || !ctx) return null
    const top = topLevelOf(nodes).filter(n => n.parent && !moveRefusal(n, ctx))
    if (!top.length) return null
    const made = await duplicateNodes(top, maps, scriptAssets, history)
    return made.length === top.length ? top.map((n, i): [Node, Node] => [n, made[i]]) : null
  }, [editable, ctx, maps, scriptAssets, history])

  /** Whether `node` may be moved here (not the root, nor inside a placed template, nor Studio's own). */
  const movable = useCallback((node: Node): boolean => editable && !!ctx && !moveRefusal(node, ctx), [editable, ctx])

  const addChild = useCallback((parent: Node, item: AddItem) => {
    if (!editable || !scene) return
    addItemTo(item, parent, { editorScene: scene, eventEmitter, treeRoot, copiesLock: copyLockApplies(editorMode, editingTemplate),
                              dimension: viewDimension, twoD: twoDOf(projectSettings) })
      .then(() => noteAdded(item.id)).catch(err => console.error(err))
  }, [editable, scene, eventEmitter, treeRoot, editorMode, editingTemplate, viewDimension, projectSettings])

  /**
   * Show or hide nodes in Studio, as the eye does, as ONE undo step whatever their number. The writes go with recording
   * off and the step is pushed whole: the recorder would only catch the one node it took a snapshot of on selection.
   */
  const setVisible = useCallback((nodes: readonly Node[], visible: boolean) => {
    const changed = nodes.filter(n => n.authoredVisible !== visible && n !== scene?.root)
    if (!changed.length) return
    const ids = changed.map(n => n.id)
    const put = (v: boolean) => { for (const id of ids) { const n = scene?.getNodeById(id); if (n) n.visible = v } }
    history.silently(() => { for (const n of changed) n.visible = visible })
    history.push({
      label: changed.length === 1 ? `${visible ? 'Show' : 'Hide'} ${changed[0].name}` : visible ? 'Show' : 'Hide',
      undo: () => put(!visible),
      redo: () => put(visible),
    })
    history.rebaseline(changed)
  }, [scene, history])

  const saveAsTemplate = useCallback(async (node: Node) => {
    try {
      const template = await buildTemplateFromNode(node, maps, scriptAssets)
      addTemplate(template)
      Logger.info(`Template "${template.name}" created`, 'Studio')
    } catch (err) {
      Logger.error('Failed to create template: ' + err, 'Studio')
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
      () => Logger.info(`Copied "${path}"`, 'Studio'),
      () => Logger.warn('Could not reach the clipboard', 'Studio'))
  }, [treeRoot, scene])

  /** The template tab open on template `id`, if any. */
  const tabOf = (id: string) => tabsNow.current.tabs.find(t => t.kind === 'template' && t.templateId === id)

  /** Why dropping `dragIds` onto the placed copy `copyId` cannot add them to its template, or null. */
  const addToTemplateWhy = useCallback((dragIds: readonly string[], copyId: string): string | null => {
    const copyRoot = scene?.getNodeById(copyId)
    if (!copyRoot || !editable || editingTemplate) return 'Only in a scene'
    return addToTemplateRefusal(topLevelOf(nodesOf(dragIds)), copyRoot, templates)
  }, [scene, editable, editingTemplate, nodesOf, templates])

  /**
   * Dropped onto a placed copy: the nodes join its template, so every copy of it gets them, after the user agrees.
   * One undo step: the nodes leave the scene and the template takes them; undone, the template goes back first,
   * then the nodes come back where they were.
   */
  const addToTemplate = useCallback(async (dragged: Node[], copyRoot: Node) => {
    if (!editable || !scene || editingTemplate) return
    const top = topLevelOf(dragged)
    const why = addToTemplateRefusal(top, copyRoot, templates)
    if (why) { Logger.warn(why, 'Studio'); return }
    const tid = copyRoot.getVariable(TEMPLATE_ID_VAR) as string
    const before = templates.find(t => t.id === tid)!
    const open = tabOf(tid)
    if (open && tabsNow.current.dirtyTabs[open.id]) {
      Logger.warn(`"${before.name}" has unsaved edits in its tab: save or close it first`, 'Studio')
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
    Logger.info(`${one ? `"${top[0].name}" is` : `${top.length} nodes are`} now part of "${before.name}"`, 'Studio')
  }, [editable, scene, editingTemplate, templates, maps, scriptAssets, history, commitTemplate, reloadTab, reselect])

  /**
   * In a template's tab: take `node` out of the template (every copy loses it) and put it in the open scene at its
   * origin, as it stands in the template. The template must be saved first; it is saved again with the node gone.
   */
  const eject = useCallback(async (node: Node) => {
    if (!editable || !editingTemplate || !scene || !treeRoot) return
    const why = ejectRefusal(node, treeRoot)
      ?? (!activeTab.templateId || dirtyTabs[activeTab.id] ? 'Save the template first' : null)
    if (why) { Logger.warn(why, 'Studio'); return }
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
      Logger.warn(`"${template?.name ?? activeTab.title}" could not be saved: "${node.name}" was not placed in the scene`, 'Studio')
      return
    }
    // Not the active tab's scene: nothing records it or marks it, so it is marked here.
    const placed = withoutDirty(() => placeEjected(copied, mainScene.root, maps, pose))
    if (!placed) return
    markTabDirty(SCENE_TAB_ID, 'eject from template')
    Logger.info(`Ejected "${node.name}" from "${template?.name ?? activeTab.title}": it is "${placed.name}" in "${sceneTitle}", at its origin`, 'Studio')
    reselect(null)
  }, [editable, editingTemplate, scene, treeRoot, activeTab, dirtyTabs, templates, tabs, maps, scriptAssets, history,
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
    // In the scene, what a placed copy holds: its template's nodes keep their names and places, and only a copy with
    // Editable Children on takes new nodes (copyEditing.ts).
    const fixed = ctx.sceneMode ? restructureRefusal(node) : null
    const closed = ctx.sceneMode ? addChildRefusal(node) : null
    const besideClosed = ctx.sceneMode && node.parent ? addChildRefusal(node.parent) : null
    // Inside a copy whose children are locked (its root is the placement's own), and whether its script slot is locked.
    const insideLocked = ctx.sceneMode && !!node.parent && isLockedInCopy(node.parent)
    const slotLocked = ctx.sceneMode && isLockedInCopy(node)
    const anyChildren = nodes.some(n => n.children.length > 0)

    const inTemplateTab = editingTemplate
    const ejectWhy = !inTemplateTab ? null
      : !one ? 'One node at a time'
      : ejectRefusal(node, ctx.treeRoot) ?? (!activeTab.templateId || dirtyTabs[activeTab.id] ? 'Save the template first' : null)

    // The everyday rows: edit, place, look.
    const edit: MenuEntry[] = [
      item('Rename', <PenIcon />, () => host.startRename?.(node.id),
        off(!one ? 'One node at a time' : isRoot ? 'The root keeps its name' : fixed ?? (!host.startRename ? 'Rename it in the Scene panel' : null)),
        { shortcut: 'F2' }),
      item('Duplicate', <DuplicateIcon />, () => void duplicate(nodes), off(isRoot ? 'The root cannot be duplicated' : besideClosed), { shortcut: chordLabel('duplicate') }),
      item('Copy', <CopyNodeIcon />, () => void copy(nodes), isRoot ? 'The root cannot be copied' : null, { shortcut: chordLabel('copy') }),
      item('Paste', <PasteIcon />, () => paste(isRoot ? { parent: node } : { beside: node }),
        off(!hasCopiedNodes() ? 'Nothing copied' : !one ? 'One node at a time' : isRoot ? null : besideClosed),
        { shortcut: chordLabel('paste'), title: hasCopiedNodes() ? `Paste ${copiedNames().join(', ')} after "${node.name}"` : undefined }),
      item('Delete', <DeleteIcon />, () => remove(nodes), off(isRoot ? 'The root stays' : fixed), { shortcut: chordLabel('delete'), danger: true }),
      ...(inTemplateTab ? [item('Eject from template', <EjectIcon />, () => void eject(node), off(ejectWhy),
        { title: 'Out of the template and every copy of it, into the scene at its origin' })] : []),
    ]

    const hierarchy: MenuEntry[] = [
      item('Swap with parent', <SwapIcon />, () => swap(node),
        off(one ? swapRefusal(node, ctx) : 'One node at a time'),
        { title: one && node.parent ? `"${node.name}" takes the place of "${node.parent.name}", which goes under it` : undefined }),
      wrapsUI(nodes)
        ? item('Wrap in panel', <GroupIcon />, () => group(nodes), off(wrapRefusal(nodes, ctx)),
          { shortcut: chordLabel('group'), title: 'A transparent Panel round them, each staying where it is' })
        : item('Group under new node', <GroupIcon />, () => group(nodes), off(groupRefusal(nodes, ctx)), { shortcut: chordLabel('group') }),
    ]

    // Models only: a convex hull of them, into the Collider they are under, or a new Collider grouping them.
    const hull = hullPlan(nodes, ctx)
    if (hull) {
      const intoCollider = hull.kind === 'add' || (hull.kind === 'refused' && hull.underCollider)
      hierarchy.push(item(intoCollider ? 'Add convex hull' : 'Group under collider and add convex hull', <ColliderIcon />,
        () => addHull(nodes), off(hull.kind === 'refused' ? hull.why : null), {
          title: hull.kind === 'add' ? `A convex hull of ${one ? `"${node.name}"` : 'them'} in "${hull.collider.name}", at Very High definition`
            : hull.kind === 'group' ? `A new Collider in ${one ? 'its' : 'their'} place, holding ${one ? 'it' : 'them'} and a convex hull of ${one ? 'it' : 'them'}`
            : undefined,
        }))
    }

    // Placed copies of one model: into one Instanced Model drawing them all (instancedModels/instancedModelOps.ts).
    const merge = mergePlan(nodes, engine.models)
    if (merge) {
      hierarchy.push(item(one ? 'Convert to Instanced Model' : 'Merge into Instanced Model', <InstancedModelIcon />,
        () => mergeInstanced(nodes), off(merge.kind === 'refused' ? merge.reason : null), {
          title: merge.kind === 'merge' ? `One Instanced Model of "${merge.asset.name}" in ${one ? 'its' : 'their'} place, an instance where each stood` : undefined,
        }))
    }
    // The selected instances of an Instanced Model: placed copies again, each a node of its own.
    const pickedInstances = one && isInstancedModel(node) ? selectedInstancesOf(node.id) : []
    if (pickedInstances.length) {
      hierarchy.push(item(pickedInstances.length === 1 ? 'Break out instance' : `Break out ${pickedInstances.length} instances`,
        <InstancedModelIcon />, () => breakOutSelected(node), off(null),
        { title: 'Placed copies of the model where the selected instances stand, each a node of its own' }))
    }

    const view: MenuEntry[] = [
      item('Frame in viewport', <FrameIcon />, () => frameSelected(), isPlayMode ? 'Not while the application runs' : null, { shortcut: chordLabel('frame') }),
      item(visible ? 'Hide' : 'Show', visible ? <HiddenIcon /> : <VisibleIcon />, () => setVisible(nodes, !visible), isRoot ? 'The root is always shown' : null,
        { shortcut: chordLabel('hide') }),
    ]

    // Behind More options.
    const place: MenuEntry[] = [
      item('Move to top level', <TopLevelIcon />, () => toTopLevel(nodes), off(topLevelRefusal(nodes, ctx))),
      {
        kind: 'submenu', label: 'Add child', icon: <AddChildIcon />,
        disabled: !editable || !one || !!closed,
        title: !editable ? lockedWhy : !one ? 'One node at a time' : closed ?? undefined,
        items: addSubmenu(it => addChild(node, it), node instanceof UINode ? 'ui' : 'scene', addAllowed, viewDimension),
      },
      item('Cut', <CutIcon />, () => void cut(nodes), off(isRoot ? 'The root stays' : fixed), { shortcut: chordLabel('cut') }),
      item('Paste as child', <PasteIcon />, () => paste({ parent: node }),
        off(!hasCopiedNodes() ? 'Nothing copied' : !one ? 'One node at a time' : closed)),
    ]

    const isolated = isIsolated(scene)
    const locked = nodes.every(isLockedSelf)
    const viewRows: MenuEntry[] = [
      item(isolated ? 'End isolation' : 'Isolate', <IsolateIcon />, () => toggleIsolate(nodes), isRoot && !isolated ? 'The root holds everything' : null,
        { shortcut: chordLabel('isolate'), title: isolated ? 'Draw everything again' : 'Draw only these, with the scene\'s lights and sky' }),
      item(locked ? 'Unlock in viewport' : 'Lock in viewport', <LockIcon />, () => lockNodes(nodes, !locked),
        off(isRoot ? 'The root is never picked in the viewport' : insideLocked ? 'Inside a placed template' : null),
        { title: locked ? 'Clicks in the viewport reach it again' : 'Clicks and boxes in the viewport go through it; the Scene panel still selects it' }),
    ]

    const many = nodes.length >= 2
    const anyMovable = !isRoot && !insideLocked
    const alignWhy = !many ? 'Select two nodes or more' : !anyMovable ? 'Inside a placed template' : null
    const transformRows: MenuEntry[] = [
      item('Copy transform', <CopyNodeIcon />, () => copyTransformOf(node), isRoot ? 'The root has no transform to copy' : null,
        { shortcut: chordLabel('copyTransform'), title: `Where "${node.name}" stands in the world, how it is turned, and its scale` }),
      item('Paste transform', <PasteIcon />, () => pasteTransformOnto(nodes),
        off(!copiedTransformFrom() ? 'No transform copied' : isRoot ? 'The root stays' : insideLocked ? 'Inside a placed template' : null),
        { shortcut: chordLabel('pasteTransform'), title: copiedTransformFrom() ? `Put ${one ? 'it' : 'them'} where "${copiedTransformFrom()}" stood, turned and scaled as it was` : undefined }),
      {
        kind: 'submenu', label: 'Align', icon: <AlignIcon />, disabled: !!off(alignWhy), title: off(alignWhy) ?? `Line them up with "${node.name}"`,
        items: [
          ...([0, 1, 2] as Axis[]).map((axis): MenuEntry => ({ kind: 'item', label: `Centres on ${'XYZ'[axis]}`, onSelect: () => arrange(nodes, { align: axis }) })),
          { kind: 'item', label: 'Bottoms', onSelect: () => arrange(nodes, { align: 1, edge: 'min' }), title: `Their lowest points at "${node.name}"'s` },
          { kind: 'item', label: 'Tops', onSelect: () => arrange(nodes, { align: 1, edge: 'max' }) },
        ],
      },
      {
        kind: 'submenu', label: 'Distribute', icon: <AlignIcon />, disabled: nodes.length < 3 || !editable || !anyMovable,
        title: nodes.length < 3 ? 'Select three nodes or more' : !editable ? lockedWhy : !anyMovable ? 'Inside a placed template' : 'Space their centres evenly between the two furthest apart',
        items: ([0, 1, 2] as Axis[]).map((axis): MenuEntry => ({ kind: 'item', label: `Along ${'XYZ'[axis]}`, onSelect: () => arrange(nodes, { distribute: axis }) })),
      },
    ]

    const sameTemplate = sameAs(node, 'template')
    const sameModel = sameAs(node, 'model')
    const select: MenuEntry[] = [
      item('Select same template', <TemplateIcon />, () => selectMany(sameTemplate.map(n => n.id), node.id),
        sameTemplate.length ? null : 'Not a placed template', { title: sameTemplate.length ? `Every placed copy of its template here (${sameTemplate.length})` : undefined }),
      item('Select same model', <SelectChildrenIcon />, () => selectMany(sameModel.map(n => n.id), node.id),
        sameModel.length ? null : 'Not a placed model', { title: sameModel.length ? `Every placement of its model here (${sameModel.length})` : undefined }),
      item('Select children', <SelectChildrenIcon />, () => {
        const kids = nodes.flatMap(n => n.children.filter(c => !c.isEditorOwned && !c.name.startsWith('__')))
        selectMany(kids.map(k => k.id), kids[kids.length - 1]?.id ?? null)
      }, !anyChildren || isInstance ? 'No children' : null),
      item('Select all below', <SelectChildrenIcon />, () => {
        const all: Node[] = []
        const walk = (n: Node) => { for (const c of n.children) { if (c.isEditorOwned || c.name.startsWith('__')) continue; all.push(c); walk(c) } }
        nodes.forEach(walk)
        selectMany(all.map(k => k.id), all[all.length - 1]?.id ?? null)
      }, !anyChildren || isInstance ? 'No children' : null),
      item('Expand all below', <ExpandAllIcon />, () => nodes.forEach(n => host.setCollapsedBelow?.(n.id, false)), !host.setCollapsedBelow || !anyChildren || isInstance ? 'No children' : null),
      item('Collapse all below', <CollapseAllIcon />, () => nodes.forEach(n => host.setCollapsedBelow?.(n.id, true)), !host.setCollapsedBelow || !anyChildren || isInstance ? 'No children' : null),
    ]

    const templateRows: MenuEntry[] = isInstance ? [
      item('Edit template', <TemplateIcon />, () => enterTemplateEditor(templateId as string), template ? null : 'Its template is gone'),
      item('Make variant', <VariantIcon />, () => void createVariantFromInstance(node), off(!template ? 'Its template is gone' : null),
        { title: 'A variant of its template with this copy\'s changes, and this copy placed from it' }),
      item(hasEditableChildren(node) ? 'Lock children' : 'Editable children', <LockIcon />,
        () => void setCopyEditableChildren(node, !hasEditableChildren(node)), off(!template ? 'Its template is gone' : null),
        { title: hasEditableChildren(node)
          ? 'Lock its insides again: what it changed inside is kept'
          : 'Edit the nodes inside this copy and add nodes to them, kept with the copy through every template edit' }),
      item('Revert to template', <RevertIcon />, () => revertTemplateOverride(node, undefined, true), off(changeCount(node, assetLibs()) ? null : 'Nothing changed from the template')),
      item('Unpack template', <UnpackIcon />, () => void unpack(node), off(null), { title: 'Plain nodes from now on: no link to the template, its contents editable' }),
    ] : [
      item('Save as template', <SaveTemplateIcon />, () => void saveAsTemplate(node),
        isRoot ? 'The root cannot be a template' : !one ? 'One node at a time' : fixed,
        { title: `A template from "${node.name}", with its children, assets and scripts` }),
    ]

    const scriptRows: MenuEntry[] = scriptId ? [
      item('Edit script', <ScriptIcon />, () => enterScriptEditor(scriptId), null),
      item('Detach script', <ScriptIcon />, () => detachScriptFromNode(node), off(slotLocked ? 'Inside a placed template' : null)),
    ] : [
      item('Create script', <ScriptIcon />, () => { createScriptForNode(node) }, off(!one ? 'One node at a time' : slotLocked ? 'Inside a placed template' : isRoot ? 'The root takes no script' : null)),
    ]

    return [
      ...edit, { kind: 'separator' },
      ...hierarchy, { kind: 'separator' },
      ...view, { kind: 'separator' },
      {
        kind: 'more',
        items: [
          ...place, { kind: 'separator' },
          // Screen UI lays out by anchors, so moving its node transform does nothing: no transform rows for it.
          ...(nodes.every(usesNodeTransform) ? [...transformRows, { kind: 'separator' as const }] : []),
          ...viewRows, { kind: 'separator' },
          ...select, { kind: 'separator' },
          ...templateRows, ...scriptRows, { kind: 'separator' },
          item('Copy node path', <NodePathIcon />, () => copyPath(node), !one ? 'One node at a time' : isRoot ? 'The root has no path' : null,
            { title: 'Its name path from the root, as getChildByName reads it' }),
          item('Export as glTF…', <ExportIcon />, () => void exportNodesAsGlb(isRoot ? node.children.filter(c => !c.isEditorOwned && !c.name.startsWith('__')) : nodes,
            nodes.length === 1 ? node.name : 'selection', engine.assetLibs().materials), null,
            { title: 'Save them and everything under them as a .glb, for another tool to open' }),
        ],
      },
    ]
  }, [nodesOf, ctx, editable, lockedWhy, templates, host, selectMany, addHull, toggleIsolate, lockNodes, copyTransformOf, addAllowed, viewDimension,
    pasteTransformOnto, arrange, sameAs, scene, keyBindings, swap, group, toTopLevel, addChild, duplicate, copy, cut, paste, remove,
    frameSelected, isPlayMode, setVisible, enterTemplateEditor, createVariantFromInstance, revertTemplateOverride, unpack,
    saveAsTemplate, enterScriptEditor, detachScriptFromNode, createScriptForNode, copyPath, editorMode, editingTemplate, activeTab, dirtyTabs, eject,
    engine.models, mergeInstanced, breakOutSelected])

  /** The rows of a right-click on the panel's empty space. */
  const paneEntries = useCallback((): MenuEntry[] => {
    if (!ctx) return []
    return [
      { kind: 'submenu', label: 'Add', icon: <AddChildIcon />, disabled: !editable, title: editable ? undefined : lockedWhy,
        items: addSubmenu(it => addChild(ctx.treeRoot, it), editorMode === 'ui' || editorMode === 'template' ? 'both' : 'scene', addAllowed, viewDimension) },
      { kind: 'item', label: 'Paste', icon: <PasteIcon />, shortcut: chordLabel('paste'), onSelect: () => paste({ parent: ctx.treeRoot }),
        disabled: !editable || !hasCopiedNodes(), title: !editable ? lockedWhy : !hasCopiedNodes() ? 'Nothing copied' : undefined },
      { kind: 'separator' },
      { kind: 'item', label: 'Expand all', icon: <ExpandAllIcon />, onSelect: () => host.setCollapsedBelow?.(ctx.treeRoot.id, false), disabled: !host.setCollapsedBelow },
      { kind: 'item', label: 'Collapse all', icon: <CollapseAllIcon />, onSelect: () => host.setCollapsedBelow?.(ctx.treeRoot.id, true), disabled: !host.setCollapsedBelow },
    ]
  }, [ctx, editable, lockedWhy, addChild, paste, host, addAllowed, editorMode, viewDimension])

  /** The menu bar's Edit rows for Studio's selection. */
  const editMenuEntries = useCallback((): MenuEntry[] => {
    const ids = actionTargets(selectedNode)
    const nodes = nodesOf(ids)
    const node = nodes[0]
    const none = !node || !ctx
    const why = (r: string | null) => (none ? 'Nothing selected' : editable ? r : lockedWhy)
    return [
      { kind: 'item', label: 'Duplicate', icon: <DuplicateIcon />, shortcut: chordLabel('duplicate'), onSelect: () => void duplicate(nodes),
        disabled: !!why(node === ctx?.treeRoot ? 'The root cannot be duplicated' : null), title: why(null) ?? undefined },
      { kind: 'item', label: 'Copy', icon: <CopyNodeIcon />, shortcut: chordLabel('copy'), onSelect: () => void copy(nodes), disabled: none },
      { kind: 'item', label: 'Cut', icon: <CutIcon />, shortcut: chordLabel('cut'), onSelect: () => void cut(nodes), disabled: !!why(null) },
      { kind: 'item', label: 'Paste', icon: <PasteIcon />, shortcut: chordLabel('paste'),
        onSelect: () => { if (node && ctx) paste(node === ctx.treeRoot ? { parent: node } : { beside: node }); else if (ctx) paste({ parent: ctx.treeRoot }) },
        disabled: !ctx || !editable || !hasCopiedNodes(), title: !hasCopiedNodes() ? 'Nothing copied' : undefined },
      { kind: 'separator' },
      wrapsUI(nodes)
        ? { kind: 'item', label: 'Wrap in panel', icon: <GroupIcon />, shortcut: chordLabel('group'), onSelect: () => group(nodes),
          disabled: !!why(ctx ? wrapRefusal(nodes, ctx) : null), title: why(ctx ? wrapRefusal(nodes, ctx) : null) ?? undefined }
        : { kind: 'item', label: 'Group under new node', icon: <GroupIcon />, shortcut: chordLabel('group'), onSelect: () => group(nodes),
          disabled: !!why(ctx ? groupRefusal(nodes, ctx) : null), title: why(ctx ? groupRefusal(nodes, ctx) : null) ?? undefined },
      { kind: 'item', label: 'Swap with parent', icon: <SwapIcon />, onSelect: () => node && swap(node),
        disabled: !!why(node && ctx ? (nodes.length === 1 ? swapRefusal(node, ctx) : 'One node at a time') : null),
        title: why(node && ctx ? (nodes.length === 1 ? swapRefusal(node, ctx) : 'One node at a time') : null) ?? undefined },
    ]
  }, [selectedNode, nodesOf, ctx, editable, lockedWhy, duplicate, copy, cut, paste, group, swap])

  /**
   * The node shortcuts (Ctrl+A, D, C, X, V, G and Ctrl+Shift+C / V by default: Options ▸ Studio ▸ Keyboard) for a
   * keydown, acting on `ids`. Returns true when it took the key. Never while typing, and Copy / Cut leave a text
   * selection to the browser.
   */
  const handleShortcut = useCallback((e: KeyboardEvent | React.KeyboardEvent, ids: readonly string[]): boolean => {
    const native = 'nativeEvent' in e ? e.nativeEvent : e
    if (isTextEntryEvent(native)) return false
    const which = (['selectAll', 'duplicate', 'copy', 'cut', 'paste', 'group', 'copyTransform', 'pasteTransform'] as KeyActionId[])
      .find(id => matchesKey(native, id))
    if (!which) return false
    if ((which === 'copy' || which === 'cut') && (window.getSelection()?.toString() ?? '') !== '') return false
    const take = () => { e.preventDefault(); e.stopPropagation(); return true }
    if (which === 'selectAll') {
      // Select all: every node at the top level of the tree, so everything is outlined and an action takes it all.
      // Not the browser's select-all of the page's text: it only ever reaches here away from text fields, where a
      // stray highlight (a log line) would otherwise keep it from ever selecting nodes.
      // The root as it is NOW (a host that has not re-rendered since a scene opened holds the one before).
      const root = templateRootId ? scene?.getNodeById(templateRootId) : scene?.root
      if (!root || isPlayMode) return false
      const all = root.children.filter(c => !c.isEditorOwned && !c.name.startsWith('__')).map(c => c.id)
      if (!all.length) return false
      window.getSelection()?.removeAllRanges()
      selectMany(all, selectedNode && all.includes(selectedNode) ? selectedNode : all[all.length - 1])
      return take()
    }
    const nodes = nodesOf(ids)
    const node = nodes[0]
    switch (which) {
      case 'duplicate': if (!nodes.length) return false; void duplicate(nodes); break
      case 'copy': if (!nodes.length) return false; void copy(nodes); break
      case 'cut': if (!nodes.length) return false; void cut(nodes); break
      case 'paste':
        if (!hasCopiedNodes() || !ctx) return false
        paste(node && node !== ctx.treeRoot ? { beside: node } : { parent: node ?? ctx.treeRoot })
        break
      case 'group': if (!nodes.length) return false; group(nodes); break
      case 'copyTransform': if (!node || node === ctx?.treeRoot || !usesNodeTransform(node)) return false; copyTransformOf(node); break
      case 'pasteTransform': if (!nodes.length || !copiedTransformFrom() || !nodes.every(usesNodeTransform)) return false; pasteTransformOnto(nodes); break
    }
    return take()
  }, [nodesOf, duplicate, copy, cut, paste, group, ctx, scene, editorMode, templateRootId, isPlayMode, selectMany, selectedNode,
    copyTransformOf, pasteTransformOnto])

  return { nodeEntries, paneEntries, editMenuEntries, handleShortcut, remove, addToTemplate, addToTemplateWhy, duplicateFor, movable, setVisible, treeRoot }
}
