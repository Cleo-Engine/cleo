// Studio's side of "which projects receive the Creator's assets" (app-kit creatorLibrary/links.ts).
//
// Cleo Creator chooses the linked projects in its Settings, but it cannot read Studio's database from its own site,
// so Studio PUBLISHES its project list into the shared library (the 'directory' record): at boot, whenever the
// registry is written (utils/projects.ts saveProjects), and after a sync changes how many Creator assets the open
// project holds. The storage frame's page publishes it too, so the Creator on its own site sees a current list
// without a Studio tab open.
//
// The first time any Studio meets no link settings it MIGRATES: every project already holding Creator assets is
// linked (before, every project received everything), the rest are not. It runs before the directory is first
// published, and the Creator's Settings only offer projects from the directory, so a choice made there can never be
// written before the migration and stop it.
//
// Light on purpose: the frame's page imports this, and it must not pull the engine in (no utils/projects.ts).

import {
  creatorChannel, getCreatorLinks, hasCreatorLinks, initCreatorLinks, isProjectLinked, putStudioDirectory, updateCreatorLinks,
  type StudioProjectEntry,
} from '@cleo/app-kit/creatorLibrary'
import { idbGet } from '@cleo/app-kit/utils/idb'
import { projectPrefix } from '../../utils/projectScope'
import { PROJECT_REGISTRY_KEY } from '../../utils/storageKeys'
import type { ProjectRecord } from '../../utils/projects'
import type { CreatorLinks } from './creatorLinks'

/** The per-project record of what the Creator sync made (creatorSync.ts), under `p:<id>:`. */
export const CREATOR_LINKS_KEY = 'cleo_creator_links'

/** How many Creator assets a project holds: its sync's records, the ones kept as removed not counted. */
export async function creatorAssetCount(projectId: string): Promise<number> {
  try {
    const links = await idbGet<CreatorLinks>(projectPrefix(projectId) + CREATOR_LINKS_KEY)
    return links ? Object.values(links).filter(l => !l.removed).length : 0
  } catch { return 0 }
}

/** The projects that can open here: on the desktop only folder projects (utils/projects.ts `openable`). */
async function openableProjects(): Promise<ProjectRecord[]> {
  let list: ProjectRecord[] = []
  try { list = (await idbGet<ProjectRecord[]>(PROJECT_REGISTRY_KEY)) ?? [] } catch { /* no registry yet */ }
  const foldersOnly = !!(globalThis as any).cleoDesktop?.project
  return list.filter(p => !p.migrating && (!foldersOnly || !!p.folder))
}

/** The first link settings, when none are stored: the projects that hold Creator assets. A no-op after. */
export async function ensureCreatorLinks(): Promise<void> {
  if (await hasCreatorLinks()) return
  const holding: string[] = []
  for (const p of await openableProjects()) if (await creatorAssetCount(p.id) > 0) holding.push(p.id)
  await initCreatorLinks(holding)
  creatorChannel().post({ type: 'links' })
}

/** Publish the project list for the Creator (after migrating, see the header). */
export async function publishProjectDirectory(): Promise<void> {
  await ensureCreatorLinks()
  const projects: StudioProjectEntry[] = []
  for (const p of await openableProjects()) {
    const image = p.cover || p.thumbnail || undefined
    projects.push({
      id: p.id, name: p.name, updatedAt: p.updatedAt, folder: !!p.folder, creatorAssets: await creatorAssetCount(p.id),
      ...(image ? { image } : {}),
    })
  }
  await putStudioDirectory({ updatedAt: Date.now(), projects })
}

let timer: ReturnType<typeof setTimeout> | null = null
/** Publish the project list soon, once for a burst of changes. Never throws: the library may be unavailable. */
export function scheduleProjectDirectory(delayMs = 300): void {
  if (timer) clearTimeout(timer)
  timer = setTimeout(() => {
    timer = null
    publishProjectDirectory().catch(e => console.warn(`[Creator] could not publish the project list: ${e}`))
  }, delayMs)
}

/** Whether a project receives the Creator's assets. */
export async function isProjectLinkedToCreator(projectId: string): Promise<boolean> {
  return isProjectLinked(await getCreatorLinks(), projectId)
}

/** Link or unlink a project (Options ▸ Project ▸ General, the /Creator root's menu). */
export async function setProjectLinkedToCreator(projectId: string, on: boolean): Promise<void> {
  await updateCreatorLinks({ link: [{ project: projectId, on }] })
}
