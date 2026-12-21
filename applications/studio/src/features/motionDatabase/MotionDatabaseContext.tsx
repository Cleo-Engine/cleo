import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import type { MotionDatabase } from 'cleo'
import { useCleoEngine } from '../EngineContext'
import { useDocument } from '../DocumentContext'
import { useHistory } from '../HistoryContext'
import type { MotionDatabaseAsset } from '../../utils/motionDatabases'
import { adoptDraft, useSessionDraft } from '../recovery/useSessionDraft'

/** A motion database tab's unsaved working copy (sessionDrafts.ts). */
export type MotionDatabaseDraft = { database: MotionDatabase; name: string }

// The motion database authoring session: the working copy of the `.motiondb` open in the active tab. Shaped like the
// sprite effect editor's: an immutable working copy, every edit an undo step, the library touched only on save (and
// the machines playing it follow the library).

interface MotionDatabaseSession {
  asset: MotionDatabaseAsset | null
  database: MotionDatabase | null
  name: string
  commit: (next: MotionDatabase, label: string, coalesceKey?: string) => void
  rename: (name: string) => void
  save: () => void
  dirty: boolean
  /** The entry shown on the Timeline and played in the viewport, by index (a clip can be in several entries). */
  selected: number | null
  select: (index: number | null) => void
  /** Drive is steering the character: the Timeline's player leaves it alone until it stops. */
  driving: boolean
  setDriving: (on: boolean) => void
}

const EMPTY: MotionDatabaseSession = {
  asset: null, database: null, name: '', commit: () => {}, rename: () => {}, save: () => {}, dirty: false,
  selected: null, select: () => {}, driving: false, setDriving: () => {},
}

const MotionDatabaseContext = createContext<MotionDatabaseSession>(EMPTY)

export function useMotionDatabaseSession(): MotionDatabaseSession {
  return useContext(MotionDatabaseContext)
}

const clone = <T,>(x: T): T => JSON.parse(JSON.stringify(x))

export function MotionDatabaseProvider({ children }: { children: React.ReactNode }) {
  const { motionDatabases, editingMotionDatabaseId, saveMotionDatabase, registerMotionDatabaseApply, activeTab } = useCleoEngine()
  const { markTabDirty, dirtyTabs } = useDocument()
  const { push } = useHistory()

  const [database, setDatabase] = useState<MotionDatabase | null>(null)
  const [name, setName] = useState('')
  const [selected, setSelected] = useState<number | null>(null)
  const [driving, setDriving] = useState(false)
  const loadedIdRef = useRef<string | null>(null)
  const [loadedId, setLoadedId] = useState<string | null>(null)
  const dbRef = useRef<MotionDatabase | null>(null)
  dbRef.current = database

  const asset = editingMotionDatabaseId ? motionDatabases.find(d => d.id === editingMotionDatabaseId) ?? null : null
  const tabId = activeTab.kind === 'motionDatabase' ? activeTab.id : null

  useEffect(() => {
    if (!asset) { loadedIdRef.current = null; dbRef.current = null; setDatabase(null); setLoadedId(null); setSelected(null); setDriving(false); return }
    if (loadedIdRef.current === asset.id) return
    loadedIdRef.current = asset.id
    setSelected(null)
    setDriving(false)
    // Its unsaved working copy when it has one (left by a tab switch, or brought back after a crash).
    const adopted = adoptDraft<MotionDatabaseDraft>('motionDatabase', asset.id, () => ({ database: clone(asset.database), name: asset.name }))
    dbRef.current = adopted.database
    setDatabase(adopted.database)
    setName(adopted.name)
    setLoadedId(asset.id)
  }, [asset])

  useSessionDraft('motionDatabase', loadedId, useMemo<MotionDatabaseDraft | null>(() => (database ? { database, name } : null), [database, name]))

  const restore = useCallback((next: MotionDatabase, label: string) => {
    dbRef.current = next
    setDatabase(next)
    if (tabId) markTabDirty(tabId, label)
  }, [tabId, markTabDirty])

  const commit = useCallback((next: MotionDatabase, label: string, coalesceKey?: string) => {
    const before = dbRef.current
    if (!before || next === before) return
    restore(next, label)
    push({ label, coalesceKey, undo: () => restore(before, label), redo: () => restore(next, label) })
  }, [restore, push])

  const rename = useCallback((next: string) => {
    setName(next)
    if (tabId) markTabDirty(tabId, 'Rename')
  }, [tabId, markTabDirty])

  const save = useCallback(() => {
    const current = dbRef.current
    if (!asset || !current) return
    saveMotionDatabase({ ...asset, name: name.trim() || asset.name, database: clone(current) })
  }, [asset, name, saveMotionDatabase])

  useEffect(() => {
    if (!tabId || !asset) return
    registerMotionDatabaseApply({ tabId, apply: save })
    return () => registerMotionDatabaseApply(null)
  }, [tabId, asset, save, registerMotionDatabaseApply])

  // An undo that takes entries away leaves no selection past the end.
  const shown = selected !== null && database && selected < database.entries.length ? selected : null

  const value = useMemo<MotionDatabaseSession>(() => ({
    asset, database, name, commit, rename, save, dirty: !!(tabId && dirtyTabs[tabId]),
    selected: shown, select: setSelected, driving, setDriving,
  }), [asset, database, name, commit, rename, save, tabId, dirtyTabs, shown, driving])

  return <MotionDatabaseContext.Provider value={value}>{children}</MotionDatabaseContext.Provider>
}
