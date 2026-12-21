import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { DialogueNode, parseDialogue, captionStore } from 'cleo'
import type { DialogueData } from 'cleo'
import { useCleoEngine } from '../EngineContext'
import { useDocument } from '../DocumentContext'
import { useHistory } from '../HistoryContext'
import type { DialogueAsset } from '../../utils/dialogueAssets'
import { adoptDraft, useSessionDraft } from '../recovery/useSessionDraft'

// The dialogue tab's working copy: edited here (every change an undo step), saved back into the library by Ctrl+S,
// which re-embeds it into the Dialogue nodes that link it. A preview node plays the working copy (voices unplaced,
// captions shown over the tab whatever the project's caption setting) so a line can be heard and read as it is shaped.

export interface DialogueSession {
  asset: DialogueAsset | null
  dialogue: DialogueData | null
  edit: (change: (d: DialogueData) => DialogueData, opts?: { label?: string; coalesce?: string }) => void
  rename: (name: string) => void
  /** The line selected (its id), for the voice lane and the Line card. */
  lineId: string | null
  selectLine: (id: string | null) => void
  preview: {
    playing: boolean
    /** Play from a line (its id), or the selected one; one line with `only`. */
    play: (from?: string, only?: boolean) => void
    stop: () => void
    /** Seconds into the line playing, or null: the voice lane's playhead. */
    lineTime: () => number | null
    /** The line playing (its id), or null. */
    lineId: () => string | null
  }
}

const DialogueContext = createContext<DialogueSession | null>(null)

export function useDialogue(): DialogueSession {
  const ctx = useContext(DialogueContext)
  if (!ctx) throw new Error('useDialogue outside DialogueEditorProvider')
  return ctx
}

export function DialogueEditorProvider({ children }: { children: React.ReactNode }) {
  const { editingDialogueId, dialogueAssets, saveDialogueAsset, activeTab, registerDialogueApply } = useCleoEngine()
  const { markTabDirty } = useDocument()
  const { push } = useHistory()

  const [asset, setAsset] = useState<DialogueAsset | null>(null)
  const assetRef = useRef<DialogueAsset | null>(null)
  assetRef.current = asset
  const loadedIdRef = useRef<string | null>(null)
  const [lineId, selectLine] = useState<string | null>(null)

  useEffect(() => {
    if (!editingDialogueId) { loadedIdRef.current = null; setAsset(null); return }
    if (loadedIdRef.current === editingDialogueId) return
    const found = dialogueAssets.find(d => d.id === editingDialogueId)
    if (!found) return
    loadedIdRef.current = editingDialogueId
    const copy = adoptDraft('dialogue', editingDialogueId, () => ({ ...structuredClone(found), dialogue: parseDialogue(found.dialogue) }))
    setAsset(copy)
    selectLine(copy.dialogue.lines[0]?.id ?? null)
  }, [editingDialogueId, dialogueAssets])
  useSessionDraft('dialogue', asset?.id, asset)

  const tabId = activeTab.kind === 'dialogue' ? activeTab.id : null
  const dirty = useCallback(() => { if (tabId) markTabDirty(tabId, 'dialogue-edit') }, [tabId, markTabDirty])

  // ---- The preview: a node of its own, driven here ---------------------------------------------
  const nodeRef = useRef<DialogueNode | null>(null)
  const [playing, setPlaying] = useState(false)
  const startedRef = useRef(0)
  useEffect(() => {
    if (!playing) return
    // Captions show over the tab while it previews, whatever the project's setting; put back after.
    const before = captionStore.settings
    captionStore.settings = { ...before, enabled: true }
    let raf = 0
    const tick = () => {
      const n = nodeRef.current
      if (n) { n.frame(false); if (!n.isPlaying) setPlaying(false) }
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => { cancelAnimationFrame(raf); captionStore.settings = before }
  }, [playing])
  useEffect(() => () => { nodeRef.current?.stop(false); nodeRef.current = null }, [editingDialogueId])

  const apply = useCallback((next: DialogueAsset) => { setAsset(next); dirty() }, [dirty])

  const edit = useCallback((change: (d: DialogueData) => DialogueData, opts: { label?: string; coalesce?: string } = {}) => {
    const before = assetRef.current
    if (!before) return
    const after = { ...before, dialogue: parseDialogue(change(structuredClone(before.dialogue))) }
    apply(after)
    push({
      label: opts.label ?? 'Dialogue',
      undo: () => apply(before),
      redo: () => apply(after),
      ...(opts.coalesce ? { coalesceKey: `dialogue:${before.id}:${opts.coalesce}` } : {}),
    })
  }, [apply, push])

  const rename = useCallback((name: string) => {
    const before = assetRef.current
    if (!before) return
    const after = { ...before, name: name || 'Dialogue' }
    apply(after)
    push({ label: 'Rename', undo: () => apply(before), redo: () => apply(after), coalesceKey: `dialogue:${before.id}:name` })
  }, [apply, push])

  const preview = useMemo<DialogueSession['preview']>(() => ({
    playing,
    play: (from, only) => {
      const a = assetRef.current
      if (!a) return
      nodeRef.current?.stop(false)
      const node = new DialogueNode('preview', { dialogue: a.dialogue, dialogueName: a.name, spatial: false, captions: true })
      nodeRef.current = node
      startedRef.current = performance.now()
      const first = from ?? lineId ?? undefined
      if (only && first) node.playLine(first)
      else { node.dialogue = { ...a.dialogue, mode: 'sequence' }; node.audition(first) }
      setPlaying(true)
    },
    stop: () => { nodeRef.current?.stop(false); setPlaying(false) },
    lineTime: () => {
      const n = nodeRef.current as any
      const p = n?._playing
      return p ? p.elapsed : null
    },
    lineId: () => nodeRef.current?.currentLine?.id ?? null,
  }), [playing, lineId])

  const save = useCallback(() => { if (assetRef.current) saveDialogueAsset(assetRef.current) }, [saveDialogueAsset])
  useEffect(() => {
    if (!tabId) return
    registerDialogueApply({ tabId, apply: save })
    return () => registerDialogueApply(null)
  }, [tabId, save, registerDialogueApply])

  const value = useMemo<DialogueSession>(() => ({
    asset, dialogue: asset?.dialogue ?? null, edit, rename, lineId, selectLine, preview,
  }), [asset, edit, rename, lineId, preview])
  return <DialogueContext.Provider value={value}>{children}</DialogueContext.Provider>
}
