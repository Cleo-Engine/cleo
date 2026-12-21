import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import type * as Monaco from 'monaco-editor/esm/vs/editor/editor.api'
import type { Node, Scene } from 'cleo'
import { ensureMonaco } from '@cleo/app-kit/code/monacoSetup'
import { useCodeTheme } from '@cleo/app-kit/code/codeThemeStore'
import { codeEditorPrefsStore, editorOptionsFor, useCodeEditorPrefs } from '@cleo/app-kit/code/codeEditorPrefs'
import { cursorContextAt } from '@cleo/app-kit/code/cleoWorker'
import type { CursorContext } from '@cleo/app-kit/code/cleoTsAnalysis'
import { docTargetAt, registerScriptOpener } from '@cleo/app-kit/code/scriptDocs'
import { importEdit, type TextEdit } from '@cleo/app-kit/code/scriptImports'
import type { ScriptHelper } from '@cleo/app-kit/code/scriptHelpers'
import { setScriptStringSource } from '@cleo/app-kit/code/tsCompletions'
import { claimDocsKey, openDocs } from '@cleo/app-kit/docs/viewer/docsViewerStore'
import CodeEditorHeader from './CodeEditorHeader'
import ScriptEditorToolbar, { type CaretWhere } from './ScriptEditorToolbar'
import { subscribe, getRevision, externalSourceOf } from '../../scriptWorkspace/externalSourceStore'
import { syncScriptModels, scriptModelFor, scriptIdForModelUri } from './scriptModels'
import { subscribeScriptReveal, getScriptRevealSeq, takeScriptReveal, openScriptAt } from './scriptReveal'
import { subscribeRuntimeErrors, getRuntimeErrorsRevision, runtimeErrorsFor } from './runtimeErrors'
import { registerBeforeScriptSave } from './scriptSaveHooks'
import { chooseAnchor, scriptAnchor, scriptStringChoices, setScriptAnchor, setScriptPickContext, usersOf } from './scriptAnchors'
import { planAssetDrop, planNodeDrop, type DropPlan, type DroppedAsset, type NodeScriptType } from './scriptDrops'
import { attachScriptDebugging } from '../../scriptDebugger/monacoDebug'
import { BreakpointMenu, type BreakpointMenuTarget } from '../../scriptDebugger/BreakpointMenu'
import { scriptDebugger } from '../../scriptDebugger/debugSession'
import { useCleoEngine } from '../../EngineContext'
import { usePickContext } from '../../properties/PropertyField'
import '../../scriptDebugger/scriptDebugger.css'
import './scriptEditor.css'
import { getScriptIdOf, scriptClassName, scriptKindOfAsset, type ScriptAsset } from '../../../utils/scripts'
import { importSpecifierOf } from '../../../utils/scriptGraph'

// The Monaco code editor for a Script asset (the dedicated Script tab). A class-based script is a normal TS
// module, so Monaco's TypeScript worker types it against the engine's real declarations (monacoSetup /
// cleoTypes). The parent owns the working buffer; edits go out via `onChange` and are committed by Save.
//
// Beyond typing (see the app-kit modules it wires): engine-aware colours (semanticTokens), the docs for the
// name at the caret on F1 and in the hover (scriptDocs), helpers and overrides in the completion list
// (tsCompletions), names inside string arguments (scriptAnchors), nodes and assets dragged in (scriptDrops),
// Go to Definition into another script's tab, and the comfort switches (codeEditorPrefs).

/** What a drag over the editor may carry that it turns into code. */
const NODE_MIME = 'text/cleo-node'
const ASSET_MIMES = [
  'text/cleo-script', 'text/cleo-template', 'text/cleo-scene', 'text/cleo-sound-sample', 'text/cleo-model',
  'text/cleo-material', 'text/cleo-animation', 'text/cleo-music', 'text/cleo-dialogue', 'text/cleo-sequence',
  'text/cleo-particle-system', 'text/cleo-surface', 'text/cleo-tileset', 'text/cleo-ai-brain',
] as const
const DROP_MIMES: readonly string[] = [NODE_MIME, ...ASSET_MIMES]

type DropPayload = { kind: 'node'; id: string } | { kind: 'asset'; mime: string; id: string }

/** The drop's payload, read while the drop event lasts (DataTransfer empties after it). */
function readPayload(dt: DataTransfer): DropPayload | null {
  const node = dt.getData(NODE_MIME)
  if (node) return { kind: 'node', id: node }
  for (const mime of ASSET_MIMES) {
    const id = dt.getData(mime)
    if (id) return { kind: 'asset', mime, id }
  }
  return null
}

/** Where the drop or the caret is, when the worker cannot say: outside the class, so only a name is written. */
const UNKNOWN_PLACE: CursorContext = { where: 'module', members: [], memberIndent: '  ', overridable: [] }

/** A script's default-exported class name, as its source declares it. */
function exportedClassOf(asset: ScriptAsset): string {
  return /export\s+default\s+(?:abstract\s+)?class\s+([A-Za-z_$][\w$]*)/.exec(asset.source)?.[1] ?? scriptClassName(asset.name)
}

// Installed once for every script tab: names inside strings (from the tab's anchor), and Go to Definition into
// another script's tab (an engine declaration opens the docs).
let globalsInstalled = false
function installGlobals(monaco: typeof Monaco): void {
  if (globalsInstalled) return
  globalsInstalled = true
  setScriptStringSource((arg, uri) => scriptStringChoices(arg, scriptIdForModelUri(uri)))
  registerScriptOpener(monaco, (uri, line) => {
    const id = scriptIdForModelUri(uri)
    return id ? openScriptAt(id, line, { inEditor: true }) : false
  })
}
export default function MonacoScriptEditor(props: {
  scriptId: string
  initialSource: string
  onChange: (src: string) => void
  readOnly?: boolean
  /** The script library and each script's module id, so imports between scripts type-check. */
  assets?: readonly ScriptAsset[]
  pathOf?: (assetId: string) => string | undefined
  /** The saved source, restored into the shared model when this tab closes with unsaved edits. */
  savedSource?: string
}) {
  const theme = useCodeTheme()
  const containerRef = useRef<HTMLDivElement>(null)
  const editorRef = useRef<Monaco.editor.IStandaloneCodeEditor | null>(null)
  const monacoRef = useRef<typeof Monaco | null>(null)
  const onChangeRef = useRef(props.onChange)
  onChangeRef.current = props.onChange
  const readOnlyRef = useRef(!!props.readOnly)
  readOnlyRef.current = !!props.readOnly
  const savedSourceRef = useRef(props.savedSource)
  savedSourceRef.current = props.savedSource
  // Bumped when the script workspace (VSCode) reports an edit to this script from disk.
  const externalRevision = useSyncExternalStore(subscribe, getRevision, getRevision)
  // While an external edit is being written into the model the content listener must not report it back
  // out as a user edit, which would re-dirty the tab being reconciled.
  const applyingExternalRef = useRef(false)
  // The script's module id (its path), read by the debugger's margin when it needs it: a rename in the
  // explorer changes it while the tab stays open.
  const moduleIdRef = useRef<string | undefined>(undefined)
  moduleIdRef.current = props.pathOf?.(props.scriptId)
  const [breakpointMenu, setBreakpointMenu] = useState<BreakpointMenuTarget | null>(null)
  const prefs = useCodeEditorPrefs()

  // The node references start from (scriptAnchors.ts): recomputed as the scenes change. Only the tree beside the
  // editor counts: the scene, or the template the script was opened from (scriptHost.ts), whose nodes are the
  // ones that can be dragged in. The application scene is another document then.
  const engine = useCleoEngine()
  const { inspectedScene, editorScene, selectedNode, eventEmitter, templateRootId } = engine
  const scenes = useMemo(() => [...new Set([inspectedScene, editorScene].filter(Boolean))] as Scene[], [inspectedScene, editorScene])
  const [sceneTick, setSceneTick] = useState(0)
  useEffect(() => {
    let timer = 0
    const bump = () => { window.clearTimeout(timer); timer = window.setTimeout(() => setSceneTick(t => t + 1), 150) }
    eventEmitter.on('SCENE_CHANGED', bump)
    return () => { window.clearTimeout(timer); eventEmitter.off('SCENE_CHANGED', bump) }
  }, [eventEmitter])
  const users = useMemo(() => usersOf(scenes, props.scriptId), [scenes, props.scriptId, sceneTick])
  const [pinned, setPinned] = useState<string | null>(null)
  const anchor = chooseAnchor(users, selectedNode, pinned)
  setScriptAnchor(props.scriptId, anchor)
  const pickCtx = usePickContext()
  // Names inside strings come from the same tree: a template's from its root down.
  setScriptPickContext(pickCtx, editorScene, templateRootId ? editorScene?.getNodeById(templateRootId) ?? null : null)
  // What drops read at drop time: the latest engine state, not the one the editor was created with.
  const engineRef = useRef(engine)
  engineRef.current = engine
  const scenesRef = useRef(scenes)
  scenesRef.current = scenes
  const pathOfRef = useRef(props.pathOf)
  pathOfRef.current = props.pathOf

  // The functions below run from the editor's own handlers (set up once, below): they read state through refs.

  /** The docs for the name at the caret, else the scripting docs' first page. */
  const openDocsAtCaret = async () => {
    const editor = editorRef.current
    const monaco = monacoRef.current
    const model = editor?.getModel()
    const pos = editor?.getPosition()
    if (!editor || !monaco || !model || !pos) return
    openDocs((await docTargetAt(monaco, model, model.getOffsetAt(pos))) ?? { page: 'scripting/README' })
  }

  /** Edits against the model as it is, as one undo step; the caret then at `caret` (an offset after them). */
  const applyEdits = (edits: readonly TextEdit[], caret?: number, undoStops = true) => {
    const editor = editorRef.current
    const monaco = monacoRef.current
    const model = editor?.getModel()
    if (!editor || !monaco || !model) return
    const range = (e: TextEdit) => {
      const a = model.getPositionAt(e.start)
      const b = model.getPositionAt(e.end)
      return new monaco.Range(a.lineNumber, a.column, b.lineNumber, b.column)
    }
    if (undoStops) editor.pushUndoStop()
    editor.executeEdits('cleo-script-editor', edits.map(e => ({ range: range(e), text: e.text, forceMoveMarkers: true })))
    if (undoStops) editor.pushUndoStop()
    if (caret !== undefined) {
      const p = model.getPositionAt(caret)
      editor.setPosition(p)
      editor.revealPositionInCenterIfOutsideViewport(p)
    }
  }

  const findNodeById = (id: string): Node | null => {
    for (const scene of scenesRef.current) {
      const n = scene.getNodeById(id)
      if (n) return n
    }
    return null
  }

  /** The class script a node runs, as a type to import; none for this script itself or a module. */
  const scriptTypeOf = (node: Node): NodeScriptType | undefined => {
    const id = getScriptIdOf(node)
    if (!id || id === props.scriptId) return undefined
    const asset = engineRef.current.scriptAssets.find(a => a.id === id)
    const path = pathOfRef.current?.(id)
    if (!asset || !path || scriptKindOfAsset(asset) !== 'class') return undefined
    return { className: exportedClassOf(asset), specifier: importSpecifierOf(path) }
  }

  /** The asset a drag carries, as scriptDrops writes it. */
  const droppedAsset = (mime: string, id: string): DroppedAsset | null => {
    const e = engineRef.current
    const named = (list: readonly { id: string; name: string }[]): DroppedAsset | null => {
      const name = list.find(x => x.id === id)?.name
      return name ? { kind: 'other', name } : null
    }
    switch (mime) {
      case 'text/cleo-script': {
        const a = e.scriptAssets.find(x => x.id === id)
        const path = pathOfRef.current?.(id)
        if (!a || !path || id === props.scriptId) return null
        const module = scriptKindOfAsset(a) === 'module'
        return { kind: 'script', className: module ? scriptClassName(a.name) : exportedClassOf(a), specifier: importSpecifierOf(path), module }
      }
      case 'text/cleo-template': { const t = e.templates.find(x => x.id === id); return t ? { kind: 'template', name: t.name } : null }
      case 'text/cleo-scene': { const s = e.sceneList.find(x => x.id === id); return s ? { kind: 'scene', name: s.name } : null }
      case 'text/cleo-sound-sample': return named(e.soundSamples)
      case 'text/cleo-model': return named(e.models)
      case 'text/cleo-material': return named(e.materials)
      case 'text/cleo-animation': return named(e.animations)
      case 'text/cleo-music': return named(e.musicAssets)
      case 'text/cleo-dialogue': return named(e.dialogueAssets)
      case 'text/cleo-sequence': return named(e.sequences)
      case 'text/cleo-particle-system': return named(e.particleSystems)
      case 'text/cleo-surface': return named(e.surfaces)
      case 'text/cleo-tileset': return named(e.tilesets)
      case 'text/cleo-ai-brain': return named(e.aiBrains)
    }
    return null
  }

  /** A node or asset dropped at `position`: the code scriptDrops writes for it, as one undo step. */
  const dropAt = async (payload: DropPayload, position: Monaco.IPosition) => {
    const editor = editorRef.current
    const monaco = monacoRef.current
    const model = editor?.getModel()
    if (!editor || !monaco || !model) return
    const offset = model.getOffsetAt(position)
    const version = model.getVersionId()
    const ctx = (await cursorContextAt(monaco, model, offset)) ?? UNKNOWN_PLACE
    // Typed into while the worker read the drop point: its offsets no longer hold.
    if (model.isDisposed() || model.getVersionId() !== version) return
    const source = model.getValue()
    let plan: DropPlan | null = null
    if (payload.kind === 'node') {
      const target = findNodeById(payload.id)
      if (!target) return
      plan = planNodeDrop({ source, offset, ctx, anchor: scriptAnchor(props.scriptId), target, targetScript: scriptTypeOf(target) })
    } else {
      const asset = droppedAsset(payload.mime, payload.id)
      if (asset) plan = planAssetDrop(source, offset, ctx, asset)
    }
    if (!plan) return
    applyEdits(plan.edits, plan.caret)
    editor.focus()
  }

  /** Where the caret is, for the helpers menu: in a method, between members, or outside the class. */
  const caretWhere = async (): Promise<CaretWhere> => {
    const editor = editorRef.current
    const monaco = monacoRef.current
    const model = editor?.getModel()
    const pos = editor?.getPosition()
    if (!editor || !monaco || !model || !pos) return 'module'
    return (await cursorContextAt(monaco, model, model.getOffsetAt(pos)))?.where ?? 'module'
  }

  /** A helper from the menu, at the caret (on a line of its own), with the imports it needs. */
  const insertHelper = (h: ScriptHelper) => {
    const editor = editorRef.current
    const model = editor?.getModel()
    if (!editor || !model || readOnlyRef.current) return
    editor.focus()
    editor.pushUndoStop()
    const imports = h.imports ? importEdit(model.getValue(), h.imports) : null
    if (imports) applyEdits([imports], undefined, false)
    let snippet = h.snippet.replace(/^((?: {2})+)/gm, m => '\t'.repeat(m.length / 2))
    const pos = editor.getPosition()
    if (pos && model.getLineContent(pos.lineNumber).trim()) {
      editor.setPosition({ lineNumber: pos.lineNumber, column: model.getLineMaxColumn(pos.lineNumber) })
      snippet = `\n${snippet}`
    }
    const snippets = editor.getContribution('snippetController2') as unknown as { insert(template: string, opts?: { undoStopBefore?: boolean; undoStopAfter?: boolean }): void } | null
    snippets?.insert(snippet, { undoStopBefore: false, undoStopAfter: true })
  }

  // Created once: ScriptTabView re-keys this component per script, so there is one editor+model per script.
  useEffect(() => {
    if (!containerRef.current) return
    const monaco = ensureMonaco()
    monacoRef.current = monaco
    // Every script gets a model at its project path (scriptModels.ts), so `import … from './Util'` or
    // '@/Shared/Math' resolves against the scripts it names. This tab BORROWS the one for its script. A
    // script the explorer has not indexed yet falls back to a private model; either way a file:/// URI
    // (not inmemory://), so `import … from 'cleo'` resolves against the engine types (cleoTypes.ts).
    if (props.assets && props.pathOf) syncScriptModels(monaco, props.assets, props.pathOf)
    const shared = scriptModelFor(monaco, props.scriptId)
    const uri = shared?.uri ?? monaco.Uri.parse(`file:///cleo/${props.scriptId}.ts`)
    const model = shared ?? monaco.editor.getModel(uri) ?? monaco.editor.createModel(props.initialSource, 'typescript', uri)
    if (model.getValue() !== props.initialSource) model.setValue(props.initialSource)

    installGlobals(monaco)
    const editor = monaco.editor.create(containerRef.current, {
      model,
      automaticLayout: true,
      fixedOverflowWidgets: true,
      readOnly: readOnlyRef.current,
      theme: theme === 'light' ? 'cleo-light' : 'cleo-dark',
      fontSize: 13,
      scrollBeyondLastLine: false,
      tabSize: 2,
      // Standalone themes leave semantic colours off: on, engine names take theirs (semanticTokens.ts).
      'semanticHighlighting.enabled': true,
      // Drops are this component's (below): a node becomes a reference, not its id pasted as text.
      dropIntoEditor: { enabled: false },
      ...editorOptionsFor(codeEditorPrefsStore.getSnapshot()),
    })
    editorRef.current = editor

    // F1 is the docs for the name at the caret (the docs viewer asks this editor first), never Monaco's
    // command palette, which F1 would open as well.
    editor.addCommand(monaco.KeyCode.F1, () => {})
    const unclaimF1 = claimDocsKey(() => {
      if (!editor.hasTextFocus()) return false
      void openDocsAtCaret()
      return true
    })

    // Format on save: the save path awaits this before it reads the buffer (scriptSaveHooks.ts).
    const unhookSave = registerBeforeScriptSave(props.scriptId, async () => {
      if (!codeEditorPrefsStore.getSnapshot().formatOnSave || readOnlyRef.current) return
      await editor.getAction('editor.action.formatDocument')?.run()
    })

    // Nodes and assets dragged in, caught before Monaco's own drop handling (capture phase).
    const dom = containerRef.current
    const dropCaret = editor.createDecorationsCollection()
    const carries = (dt: DataTransfer | null) => !!dt && DROP_MIMES.some(t => dt.types.includes(t))
    const pointAt = (e: DragEvent) => editor.getTargetAtClientPoint(e.clientX, e.clientY)?.position ?? null
    const onDragOver = (e: DragEvent) => {
      if (readOnlyRef.current || !carries(e.dataTransfer)) return
      e.preventDefault()
      e.stopPropagation()
      e.dataTransfer!.dropEffect = 'copy'
      const p = pointAt(e)
      if (p) dropCaret.set([{ range: new monaco.Range(p.lineNumber, p.column, p.lineNumber, p.column), options: { beforeContentClassName: 'cleo-drop-caret' } }])
    }
    const onDragLeave = (e: DragEvent) => { if (!dom.contains(e.relatedTarget as globalThis.Node | null)) dropCaret.clear() }
    const onDrop = (e: DragEvent) => {
      if (readOnlyRef.current || !carries(e.dataTransfer)) return
      e.preventDefault()
      e.stopPropagation()
      dropCaret.clear()
      const payload = readPayload(e.dataTransfer!)
      const p = pointAt(e) ?? editor.getPosition()
      if (payload && p) void dropAt(payload, p)
    }
    dom.addEventListener('dragover', onDragOver, true)
    dom.addEventListener('dragleave', onDragLeave, true)
    dom.addEventListener('drop', onDrop, true)

    const sub = model.onDidChangeContent(() => {
      if (!readOnlyRef.current && !applyingExternalRef.current) onChangeRef.current(model.getValue())
    })

    // Breakpoints in the margin, the line a stopped application is on, values under the mouse (scriptDebugger/).
    const debugging = attachScriptDebugging(editor, monaco, {
      moduleId: () => moduleIdRef.current,
      onGutterMenu: (line, at) => { const id = moduleIdRef.current; if (id) setBreakpointMenu({ moduleId: id, line, at }) },
      onTextChanged: () => scriptDebugger().sourcesChanged(),
    })

    return () => {
      dom.removeEventListener('dragover', onDragOver, true)
      dom.removeEventListener('dragleave', onDragLeave, true)
      dom.removeEventListener('drop', onDrop, true)
      unclaimF1()
      unhookSave()
      debugging.dispose()
      sub.dispose()
      editor.dispose()
      editorRef.current = null
      // A shared model stays for the other scripts that import this one, holding the SAVED source.
      if (shared) { if (savedSourceRef.current !== undefined && model.getValue() !== savedSourceRef.current) model.setValue(savedSourceRef.current) }
      else model.dispose()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Keep the other scripts' models current while this tab is open: a module saved elsewhere, or a
  // script moved in the explorer, changes what this one's imports resolve to.
  useEffect(() => {
    const monaco = monacoRef.current
    if (monaco && props.assets && props.pathOf) syncScriptModels(monaco, props.assets, props.pathOf)
  }, [props.assets, props.pathOf])

  // External-workspace edits are applied as an edit operation rather than setValue, so the undo stack
  // and (roughly) the cursor survive.
  useEffect(() => {
    const editor = editorRef.current
    const model = editor?.getModel()
    if (!editor || !model) return
    const incoming = externalSourceOf(props.scriptId)
    if (incoming === undefined || incoming === model.getValue()) return

    applyingExternalRef.current = true
    try {
      const selections = editor.getSelections()
      model.pushEditOperations(selections, [{ range: model.getFullModelRange(), text: incoming }], () => selections)
    } finally {
      applyingExternalRef.current = false
    }
  }, [externalRevision, props.scriptId])

  // "Show line N" — a Console link to a script error, the debugger stopping here. Applied on mount (the tab
  // was opened for it) and whenever another request for this script arrives while it is open.
  const revealSeq = useSyncExternalStore(subscribeScriptReveal, getScriptRevealSeq, getScriptRevealSeq)
  useEffect(() => {
    const editor = editorRef.current
    const monaco = monacoRef.current
    const model = editor?.getModel()
    if (!editor || !monaco || !model) return
    const reveal = takeScriptReveal(props.scriptId)
    if (!reveal) return
    const line = Math.min(reveal.line, model.getLineCount())
    editor.revealLineInCenter(line)
    editor.setPosition({ lineNumber: line, column: model.getLineFirstNonWhitespaceColumn(line) || 1 })
    editor.focus()
    // A brief highlight, so the eye finds the line the view jumped to.
    const flash = editor.createDecorationsCollection([{
      range: new monaco.Range(line, 1, line, 1),
      options: { isWholeLine: true, className: 'cleo-line-flash' },
    }])
    const timer = setTimeout(() => flash.clear(), 1500)
    return () => { clearTimeout(timer); flash.clear() }
  }, [revealSeq, props.scriptId])

  // The lines where this script failed in the last run (runtimeErrors.ts), as error markers across the
  // whole line: a script error's column is approximate (types are stripped without padding).
  const errorsRevision = useSyncExternalStore(subscribeRuntimeErrors, getRuntimeErrorsRevision, getRuntimeErrorsRevision)
  const moduleId = props.pathOf?.(props.scriptId)
  useEffect(() => {
    const monaco = monacoRef.current
    const model = editorRef.current?.getModel()
    if (!monaco || !model) return
    const lines = model.getLineCount()
    const markers = runtimeErrorsFor(moduleId).filter(e => e.line <= lines).map(e => ({
      severity: monaco.MarkerSeverity.Error,
      message: e.count > 1 ? `${e.message} (${e.count} times in the last run)` : e.message,
      source: 'Last run',
      startLineNumber: e.line,
      startColumn: model.getLineFirstNonWhitespaceColumn(e.line) || 1,
      endLineNumber: e.line,
      endColumn: model.getLineMaxColumn(e.line),
    }))
    monaco.editor.setModelMarkers(model, 'cleo-runtime', markers)
    // The marks belong to this tab; a shared model outlives it.
    return () => { if (!model.isDisposed()) monaco.editor.setModelMarkers(model, 'cleo-runtime', []) }
  }, [errorsRevision, moduleId])

  useEffect(() => { editorRef.current?.updateOptions({ readOnly: !!props.readOnly }) }, [props.readOnly])
  useEffect(() => { monacoRef.current?.editor.setTheme(theme === 'light' ? 'cleo-light' : 'cleo-dark') }, [theme])
  useEffect(() => { editorRef.current?.updateOptions(editorOptionsFor(prefs)) }, [prefs])

  return (
    <div className='flex flex-col h-full'>
      <CodeEditorHeader right={
        <ScriptEditorToolbar
          users={users}
          anchor={anchor}
          // Selected too: the selection outranks the pin, and the Scene panel then shows which node it is.
          onPin={id => { setPinned(id); eventEmitter.emit('SELECT_NODE', id) }}
          caretWhere={caretWhere}
          onInsertHelper={insertHelper}
          onDocsAtCaret={() => void openDocsAtCaret()}
        />
      } />
      <div ref={containerRef} className='flex-1 min-h-0 w-full' aria-label='Script editor' />
      <BreakpointMenu target={breakpointMenu} onClose={() => setBreakpointMenu(null)} />
    </div>
  )
}
