import { useEffect, useRef } from 'react'
import type * as Monaco from 'monaco-editor/esm/vs/editor/editor.api'
import { ensureMonaco } from '@cleo/app-kit/code/monacoSetup'
import { useCodeTheme } from '@cleo/app-kit/code/codeThemeStore'
import CodeEditorHeader from './CodeEditorHeader'

// A Monaco editor for GLSL fragment-shader source (language registered in glslMonaco.ts via ensureMonaco).
// The parent owns the value; edits are pushed out via `onChange`, `onSubmit` is bound to Ctrl/Cmd+Enter,
// and `headerRight` puts controls in the header strip. The theme is Options ▸ Editor ▸ Code editor ▸ Theme.
//
// A value changed from outside (the Shader Graph rewriting the code) goes in as an edit over the part that
// changed, not a reload: the caret, the scroll position and Monaco's own undo history all survive it.
export default function GlslCodeEditor(props: {
  value: string,
  onChange: (src: string) => void,
  error?: string | null,
  /** A non-blocking note shown under the editor: the shader works, but something about it is limited. */
  warning?: string | null,
  readOnly?: boolean,
  onSubmit?: () => void,
  headerRight?: React.ReactNode,
  /** The caret moved: its offset into the source. */
  onCaret?: (offset: number) => void,
  /** Select this span and scroll it into view, each time `seq` changes. */
  reveal?: { span: [number, number]; seq: number } | null,
}) {
  const theme = useCodeTheme()
  const containerRef = useRef<HTMLDivElement>(null)
  const editorRef = useRef<Monaco.editor.IStandaloneCodeEditor | null>(null)
  const modelRef = useRef<Monaco.editor.ITextModel | null>(null)
  const monacoRef = useRef<typeof Monaco | null>(null)
  const onChangeRef = useRef(props.onChange)
  onChangeRef.current = props.onChange
  const onCaretRef = useRef(props.onCaret)
  onCaretRef.current = props.onCaret
  const readOnlyRef = useRef(!!props.readOnly)
  readOnlyRef.current = !!props.readOnly
  // The editor is created once, so the command handler below must read the current prop through a ref
  // rather than close over the one from first render.
  const onSubmitRef = useRef(props.onSubmit)
  onSubmitRef.current = props.onSubmit
  // Set while an outside value is being written in, so it is not echoed back out as typing.
  const applyingRef = useRef(false)

  useEffect(() => {
    if (!containerRef.current) return
    const monaco = ensureMonaco()
    monacoRef.current = monaco
    // A unique in-memory model per editor instance — GLSL needs no cross-file/type resolution.
    const uri = monaco.Uri.parse(`inmemory://glsl/${Math.random().toString(36).slice(2)}.glsl`)
    const model = monaco.editor.createModel(props.value, 'glsl', uri)
    modelRef.current = model
    const editor = monaco.editor.create(containerRef.current, {
      model,
      automaticLayout: true,
      minimap: { enabled: false },
      fixedOverflowWidgets: true,
      readOnly: readOnlyRef.current,
      theme: theme === 'light' ? 'cleo-light' : 'cleo-dark',
      fontSize: 13,
      scrollBeyondLastLine: false,
      tabSize: 2,
    })
    editorRef.current = editor
    // Monaco swallows the Ctrl/Cmd+Enter keystroke, so this does not also insert a newline.
    editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.Enter, () => { onSubmitRef.current?.() })
    const sub = model.onDidChangeContent(() => {
      if (!readOnlyRef.current && !applyingRef.current) onChangeRef.current(model.getValue())
    })
    const caret = editor.onDidChangeCursorPosition(e => {
      if (e.source === 'api' || applyingRef.current) return
      onCaretRef.current?.(model.getOffsetAt(e.position))
    })
    return () => { sub.dispose(); caret.dispose(); editor.dispose(); model.dispose(); editorRef.current = null; modelRef.current = null }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => { editorRef.current?.updateOptions({ readOnly: !!props.readOnly }) }, [props.readOnly])
  useEffect(() => { monacoRef.current?.editor.setTheme(theme === 'light' ? 'cleo-light' : 'cleo-dark') }, [theme])

  // Push external value changes into the model as one edit over the changed stretch, guarded against the
  // feedback loop from our own onChange.
  useEffect(() => {
    const model = modelRef.current
    const monaco = monacoRef.current
    if (!model || !monaco) return
    const current = model.getValue()
    const next = props.value
    if (current === next) return
    let start = 0
    while (start < current.length && start < next.length && current[start] === next[start]) start++
    let endCur = current.length, endNext = next.length
    while (endCur > start && endNext > start && current[endCur - 1] === next[endNext - 1]) { endCur--; endNext-- }
    const from = model.getPositionAt(start)
    const to = model.getPositionAt(endCur)
    applyingRef.current = true
    try {
      model.pushEditOperations([], [{
        range: new monaco.Range(from.lineNumber, from.column, to.lineNumber, to.column),
        text: next.slice(start, endNext),
      }], () => null)
      model.pushStackElement()
    } finally {
      applyingRef.current = false
    }
  }, [props.value])

  useEffect(() => {
    const editor = editorRef.current
    const model = modelRef.current
    const monaco = monacoRef.current
    const r = props.reveal
    if (!editor || !model || !monaco || !r) return
    const a = model.getPositionAt(r.span[0])
    const b = model.getPositionAt(r.span[1])
    const range = new monaco.Range(a.lineNumber, a.column, b.lineNumber, b.column)
    editor.setSelection(range)
    editor.revealRangeInCenterIfOutsideViewport(range)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.reveal?.seq])

  return (
    <div className='p-1'>
      <div className='border border-border rounded overflow-hidden'>
        <CodeEditorHeader right={props.headerRight} />
        <div ref={containerRef} className='w-full h-[320px]' aria-label='Shader source editor' />
      </div>
      {props.error && (
        <pre className='mt-1 whitespace-pre-wrap text-ui-sm text-danger bg-danger/10 border border-danger-border rounded p-2 max-h-[160px] overflow-auto'>{props.error}</pre>
      )}
      {/* Rendered independently of `error`, and styled as a warning rather than a failure: a shader can
          compile and run perfectly on WebGL2 while still not being portable to WebGPU. */}
      {props.warning && (
        <pre className='mt-1 whitespace-pre-wrap text-ui-sm text-warning bg-warning/10 border border-warning/40 rounded p-2 max-h-[160px] overflow-auto'>{props.warning}</pre>
      )}
    </div>
  )
}
