import { useCallback, useRef } from 'react'
import { Logger } from 'cleo'
import { startTask, type StepStatus } from '@cleo/app-kit/feedback/progressStore'
import { toast } from '@cleo/app-kit/feedback/toastStore'
import { confirmDialog } from '@cleo/app-kit/feedback/dialogStore'
import { registerRuntimeDocPages } from '@cleo/app-kit/docs/docIndex'
import { useCleoEngine } from '../EngineContext'
import { committedVfs } from '../assets/VfsContext'
import { withSourceCredentials } from '../assetSources/sourceAccounts'
import type { SourceDragPayload } from '../assetSources/dragPayload'
import type { AssetSource, SourcePrefabDetails } from '../assetSources/types'
import { applyPrefabInstall, type InstallHost } from './applyInstall'
import { installedPrefabs, installedTemplate } from './installed'
import { projectPrefabLibraries as libraries } from './projectLibraries'
import { planChangesNothing, planPrefabInstall, plannedIdOf, type InstallTarget, type PackToInstall, type PrefabInstallPlan } from './installPlan'
import { compareVersions, placeableOf, primaryEntry, satisfiesRange, type PrefabPlacement } from './manifest'
import { readPrefabPack, type PrefabPack } from './packFile'

// Getting a prefab into the project, for a drop of its card (or its Add button): the prefab and every kit it builds on
// that the project lacks, downloaded from the same source, read, planned (installPlan.ts) and applied live
// (applyInstall.ts). A prefab the project already has at that version is placed again without a download. A prefab
// Cleo did not make lists its scripts and asks first: scripts are code, and they run when the application does.

/** What a prefab drop placed, or would place: the template, and how it enters the application. */
export interface PrefabIngestResult {
  readonly kind: 'prefab'
  readonly prefabId: string
  readonly name: string
  readonly reused: boolean
  /** The template to place (the entry the drop named, else the primary one), with its label and placement. */
  readonly place: { readonly templateId: string; readonly label: string; readonly placement: PrefabPlacement } | null
}

/** The source of Cleo's own prefabs (src/addons/cleoPrefabs): the one source whose prefabs install without asking. */
export const OFFICIAL_SOURCE_ID = 'cleo-prefabs'

/** The page id a prefab's own docs page is registered under, when Studio does not carry one for it. */
export const userDocsPage = (prefabId: string) => `prefabs/user/${prefabId}`

const isAbort = (e: unknown) => (e as Error)?.name === 'AbortError'

/** For a caller acting for the user (the AI agent): cancel with it, and hear why it failed instead of a null. */
export interface PrefabIngestOptions {
  readonly signal?: AbortSignal
  readonly throwErrors?: boolean
  /** What the progress card says as it changes, for a caller waiting from elsewhere (useSourceIngest's IngestProgress). */
  readonly onProgress?: (update: { stage: string; loaded?: number; total?: number }) => void
}

export function usePrefabIngest(): (source: AssetSource, payload: SourceDragPayload, options?: PrefabIngestOptions) => Promise<PrefabIngestResult | null> {
  const engine = useCleoEngine()
  const ref = useRef(engine)
  ref.current = engine

  return useCallback(async (source: AssetSource, payload: SourceDragPayload, options: PrefabIngestOptions = {}) => {
    const abort = new AbortController()
    if (options.signal?.aborted) abort.abort()
    else options.signal?.addEventListener('abort', () => abort.abort(), { once: true })
    let details: SourcePrefabDetails | undefined
    try {
      details = (await source.details('prefab', payload.itemId, abort.signal)).prefab
    } catch (e) {
      if (options.throwErrors) throw e
      toast.error(`The prefab "${payload.name}" could not be read from ${source.name}: ${(e as Error)?.message ?? e}`)
      return null
    }
    if (!details) {
      if (options.throwErrors) throw new Error(`${source.name} says nothing of the prefab "${payload.name}".`)
      toast.error(`${source.name} says nothing of the prefab "${payload.name}".`)
      return null
    }
    const entryKey = payload.entry ?? details.entries.find(e => e.primary)?.key ?? details.entries[0]?.key

    // Already in the project at this version (or newer): placed again from the library.
    const have = installedPrefabs(libraries()).get(payload.itemId)
    const entryFrom = details.entries.find(e => e.key === entryKey)?.from ?? payload.itemId
    const haveTemplate = entryKey ? installedTemplate(installedPrefabs(libraries()), entryFrom, entryKey) : undefined
    if (have && compareVersions(have.version, details.version) >= 0 && (!entryKey || haveTemplate)) {
      const entry = details.entries.find(e => e.key === entryKey)
      return {
        kind: 'prefab', prefabId: payload.itemId, name: have.name, reused: true,
        place: entry && haveTemplate ? { templateId: haveTemplate, label: entry.label, placement: entry.placement } : null,
      }
    }

    // Only Cleo's own source may vouch for a prefab: any other's, whatever it says, is asked about.
    if (!(details.official && source.id === OFFICIAL_SOURCE_ID)) {
      const ok = await confirmDialog({
        title: `Install ${payload.name}?`,
        message: `${source.name} did not get it from Cleo. Its scripts are code, and they run when the application does. Read them before you install it if you do not know who made it.`,
        details: details.scripts.map(s => `${s.path}${s.lines ? ` (${s.lines} lines)` : ''}`),
        confirmLabel: 'Install',
        tone: 'warning',
      })
      if (!ok) {
        if (options.throwErrors) throw new Error(`The user declined to install ${payload.name}: it is not Cleo's, and its scripts are code.`)
        return null
      }
    }

    const task = startTask({
      title: `${source.name}: ${payload.name}`,
      steps: [
        { name: 'Download', status: 'running' as StepStatus, detail: 'Starting' },
        { name: 'Install', status: 'pending' as StepStatus },
      ],
      cancellable: true,
      onCancel: () => abort.abort(),
    })
    try {
      const tell = (stage: string) => { try { options.onProgress?.({ stage }) } catch { /* the caller's listener is not the install's */ } }
      const packs = await downloadWithKits(source, payload, abort.signal, (detail, progress) => {
        task.setStep(0, { status: 'running', detail, progress })
        tell(detail ? `Downloading: ${detail}` : 'Downloading')
      })
      task.setStep(0, { status: 'done', progress: 1, detail: packs.length > 1 ? `${packs.length} prefabs` : 'Downloaded' })
      task.setStep(1, { status: 'running', detail: 'Adding its assets' })
      tell('Installing')

      const plan = planPrefabInstall(packs.map((p): PackToInstall => ({ manifest: p.manifest, bundle: p.bundle, sourceId: source.id })), target())
      await applyPrefabInstall(plan, host())
      for (const p of packs) if (p.readme && !(details.docsPage && p.manifest.id === payload.itemId))
        registerRuntimeDocPages(`prefab:${p.manifest.id}`, { [userDocsPage(p.manifest.id)]: p.readme })
      task.setStep(1, { status: 'done', detail: planChangesNothing(plan) ? 'Already in the project' : 'Installed' })
      report(plan)

      const main = packs[packs.length - 1]
      const key = entryKey ?? primaryEntry(main.manifest)?.key
      const placeable = key ? placeableOf(main.manifest, key) : undefined
      // A kit's template comes from this install, or from the kit as it already was in the project.
      const templateId = key && placeable
        ? plannedIdOf(plan, placeable.from ?? main.manifest.id, key)
          ?? (placeable.from ? installedTemplate(installedPrefabs(libraries()), placeable.from, key) : undefined)
        : undefined
      // The library takes the new records on its next render: placing waits for the template to be there.
      if (templateId) await untilTemplate(templateId)
      return {
        kind: 'prefab', prefabId: main.manifest.id, name: main.manifest.name, reused: false,
        place: placeable && templateId ? { templateId, label: placeable.label, placement: placeable.placement } : null,
      }
    } catch (e) {
      if (isAbort(e) || abort.signal.aborted) {
        task.setStep(0, { status: 'skipped', detail: 'Cancelled' })
        task.setStep(1, { status: 'skipped' })
        if (options.throwErrors) throw e
        return null
      }
      const message = (e as Error)?.message ?? String(e)
      Logger.error(`Could not install "${payload.name}" from ${source.name}: ${message}`, 'Prefabs')
      task.setStep(1, { status: 'failed', error: message })
      if (options.throwErrors) throw e
      toast.error(`The prefab "${payload.name}" could not be installed: ${message}`)
      return null
    } finally {
      task.finish()
    }
  }, [])

  function target(): InstallTarget {
    const e = ref.current
    const libs = libraries()
    return {
      libraries: libs,
      vfs: committedVfs()?.vfs ?? { version: 1, folders: [], entries: [] },
      inputMap: e.inputMap,
      disabledFeatures: e.projectSettings.features.disabled,
      textures: new Map((libs.images ?? []).map(i => [i.id, { size: i.byteSize, mime: i.mime }])),
      audio: new Map((libs.audioSources ?? []).map(a => [a.id, { size: a.byteSize, mime: a.mime }])),
    }
  }

  function host(): InstallHost {
    const e = ref.current
    const deps = committedVfs()?.depsRef.current
    if (!deps) throw new Error('the Assets explorer is not ready yet')
    return {
      deps,
      commitTemplate: t => { e.commitTemplate(t) },
      saveScriptSource: (id, source) => e.saveScriptSource(id, source),
      setInputMap: map => e.setInputMap(map),
      enableFeatures: ids => e.setProjectSettings(prev => ({
        ...prev, features: { ...prev.features, disabled: prev.features.disabled.filter((id: string) => !ids.includes(id)) },
      })),
      emit: event => e.eventEmitter.emit(event),
    }
  }
}

/** Resolves once the template library holds `id` (it takes new records on the next render), or after two seconds. */
async function untilTemplate(id: string): Promise<void> {
  const until = performance.now() + 2000
  while (performance.now() < until) {
    if (committedVfs()?.depsRef.current.templates.some(t => t.id === id)) return
    await new Promise(resolve => setTimeout(resolve, 16))
  }
}

/**
 * The prefab `payload` names and every kit it builds on that the project lacks (or has too old a version of), each
 * downloaded from `source`, kits first.
 */
async function downloadWithKits(source: AssetSource, payload: SourceDragPayload, signal: AbortSignal,
                                 progress: (detail: string, fraction?: number) => void): Promise<PrefabPack[]> {
  const installed = installedPrefabs(libraries())
  const fetched = new Map<string, PrefabPack>()
  const order: PrefabPack[] = []
  const mb = (n: number) => `${(n / 1048576).toFixed(1)} MB`
  const one = async (id: string, variant: string, name: string): Promise<PrefabPack> => {
    const download = await withSourceCredentials(source, credentials => source.download(
      { kind: 'prefab', itemId: id, variant },
      (loaded, total) => progress(`${name}: ${total > 0 ? `${mb(loaded)} of ${mb(total)}` : mb(loaded)}`, total > 0 ? loaded / total : undefined),
      signal, credentials,
    ), signal)
    if (download.kind !== 'prefab') throw new Error(`${source.name} sent something that is not a prefab for "${name}".`)
    return readPrefabPack(download.bytes)
  }
  const visit = async (id: string, variant: string, name: string, chain: readonly string[]): Promise<void> => {
    if (fetched.has(id)) return
    if (chain.includes(id)) throw new Error(`${name} builds on itself through ${chain.join(' > ')}.`)
    const pack = await one(id, variant, name)
    fetched.set(id, pack)
    for (const r of pack.manifest.requires ?? []) {
      const have = installed.get(r.id)
      if (have && satisfiesRange(have.version, r.range)) continue
      await visit(r.id, 'latest', r.name ?? r.id, [...chain, id])
    }
    order.push(pack)
  }
  await visit(payload.itemId, payload.variant, payload.name, [])
  return order
}

/** Tell the user what the install did beyond adding files: actions added, names changed, edits kept. */
function report(plan: PrefabInstallPlan): void {
  const main = plan.packs[plan.packs.length - 1]
  if (!main) return
  const lines: string[] = []
  const added = plan.assets.filter(a => a.op === 'add').length
  const updated = plan.assets.filter(a => a.op === 'update').length
  if (main.status === 'install') lines.push(`${main.name} is in ${main.root}.`)
  else if (main.status === 'update') lines.push(`${main.name} is updated to ${main.version}${updated ? ` (${updated} files)` : ''}.`)
  if (plan.inputAdded.length) lines.push(`Input actions added: ${plan.inputAdded.map(a => a.split('/').pop()).join(', ')}.`)
  if (plan.features.length) lines.push(`Features turned back on: ${plan.features.join(', ')}.`)
  if (plan.renamed.length) lines.push(`Renamed, as the project has templates of those names: ${plan.renamed.map(r => `${r.from} > ${r.to}`).join(', ')}.`)
  if (lines.length && added + updated > 0) toast.success(lines.join(' '))
  if (plan.kept.length) toast.warning(`Kept as you edited them, although ${main.name} ${main.version} changes them: ${plan.kept.map(k => k.name).join(', ')}.`)
  for (const c of plan.inputConflicts) Logger.warn(`The prefab reads the action ${c} as another kind than your project's: it was left as yours.`, 'Prefabs')
  for (const w of plan.warnings) Logger.warn(w, 'Prefabs')
}
