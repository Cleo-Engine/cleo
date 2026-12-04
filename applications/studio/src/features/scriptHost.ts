// Which document a script tab stands over. A script tab is code only, with the Scene panel beside it so a node
// dragged from it becomes a reference (scriptDrops.ts); that panel shows the tab the script was opened from: a
// template tab, whose nodes are the ones a template's script reaches, or the scene. The engine is put behind that
// tab's scene while the script tab is up, and an edit made in the panel dirties that tab.
import { SCENE_TAB_ID, type EditorTab } from './engineContextTypes'

/** The host a script tab opened while `active` is up gets: a template, the host of a script tab, else the scene. */
export function hostForScriptOpen(active: EditorTab | undefined): string {
  if (!active) return SCENE_TAB_ID
  if (active.kind === 'template') return active.id
  if (active.kind === 'script') return active.scriptHostTabId ?? SCENE_TAB_ID
  return SCENE_TAB_ID
}

/**
 * The tab whose scene `tab` shows: for a script tab its host, when that is a template tab still open with its
 * session built (`hasRuntime`); otherwise the tab itself (a script tab over the scene shows the scene).
 */
export function shownTabOf(tab: EditorTab, tabs: readonly EditorTab[], hasRuntime: (tabId: string) => boolean): EditorTab {
  if (tab.kind !== 'script' || !tab.scriptHostTabId) return tab
  const host = tabs.find(t => t.id === tab.scriptHostTabId)
  return host && host.kind === 'template' && hasRuntime(host.id) ? host : tab
}

/**
 * Which document `tab` puts on screen: the scene tab's id for the open scene (the scene tab, a Sequencer tab, a
 * script tab over the scene), else the id of the tab whose session scene it shows. Two tabs with one key show
 * the same scene, so going between them keeps the selection.
 */
export function shownSceneKey(tab: EditorTab, tabs: readonly EditorTab[], hasRuntime: (tabId: string) => boolean): string {
  const shown = shownTabOf(tab, tabs, hasRuntime)
  return shown.kind === 'scene' || shown.kind === 'sequence' || shown.kind === 'script' ? SCENE_TAB_ID : shown.id
}
