// What a script tab does just before its source is saved: format it, when Format on save is on. The editor
// registers it while mounted; the save path (hooks/useSaving.ts) awaits it before reading the tab's buffer, so
// the formatted text is what is saved.

type BeforeSave = () => Promise<void>

const hooks = new Map<string, BeforeSave>()

/** Run `fn` before `scriptId` saves, for as long as the returned function is not called. */
export function registerBeforeScriptSave(scriptId: string, fn: BeforeSave): () => void {
  hooks.set(scriptId, fn)
  return () => { if (hooks.get(scriptId) === fn) hooks.delete(scriptId) }
}

/** Awaited by the save path. A hook that fails does not stop the save. */
export async function beforeScriptSave(scriptId: string | null | undefined): Promise<void> {
  const fn = scriptId ? hooks.get(scriptId) : undefined
  if (!fn) return
  try { await fn() } catch { /* save what there is */ }
}
