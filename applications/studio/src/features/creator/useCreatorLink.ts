import { useCallback, useEffect, useState } from 'react'
import { creatorChannel, unlinkPrompt } from '@cleo/app-kit/creatorLibrary'
import { confirmDialog } from '@cleo/app-kit/feedback/dialogStore'
import { loadProjects } from '../../utils/projects'
import { activeProjectId } from '../../utils/projectScope'
import { creatorAssetCount, isProjectLinkedToCreator, setProjectLinkedToCreator } from './creatorProjects'

/**
 * Whether the open project receives Cleo Creator's assets (app-kit creatorLibrary/links.ts), kept live (the Creator's
 * Settings change it too), and the switch: Options ▸ Project ▸ General and the /Creator root's menu. `linked` is null
 * until read, or when the library is unavailable. Unlinking a project that holds Creator assets asks first, in the
 * words the Creator's Settings use.
 */
export function useCreatorProjectLink(): { linked: boolean | null; setLinked: (on: boolean) => Promise<void> } {
  const projectId = activeProjectId()
  const [linked, setState] = useState<boolean | null>(null)
  useEffect(() => {
    let alive = true
    const read = () => {
      if (!projectId) { setState(null); return }
      isProjectLinkedToCreator(projectId).then(v => { if (alive) setState(v) }, () => { if (alive) setState(null) })
    }
    read()
    const off = creatorChannel().subscribe(msg => { if (msg?.type === 'links') read() })
    return () => { alive = false; off() }
  }, [projectId])
  const setLinked = useCallback(async (on: boolean) => {
    if (!projectId) return
    if (!on) {
      const count = await creatorAssetCount(projectId)
      if (count > 0) {
        const name = (await loadProjects()).find(p => p.id === projectId)?.name || 'This project'
        const { title, message } = unlinkPrompt(name, count)
        if (!await confirmDialog({ title, message, tone: 'warning', confirmLabel: 'Unlink' })) return
      }
    }
    setState(on)
    await setProjectLinkedToCreator(projectId, on)
  }, [projectId])
  return { linked, setLinked }
}
