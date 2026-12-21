import { useEffect, useState } from 'react'
import ProjectsBrowser from './ProjectsBrowser'
import { projectsWithRecovery } from '../recovery/recoveryStore'
import { recoveredList } from '../recovery/recoveryNotice'
import { ProjectRecord, foldersOnly } from '../../utils/projects'
import { VERSION_LABEL } from '../../version'
import { LauncherPage } from '@cleo/app-kit/launcher/Launcher'
import { BareTitleBar } from '@cleo/app-kit/ui'

/**
 * The full-screen picker shown before the workspace exists: what Studio starts on unless a project opens at startup
 * (Options ▸ Project ▸ General ▸ Open at startup), and where it lands when no project can be opened. Nothing here may
 * touch scoped storage — no project is open yet, and `scoped()` throws by design until one is.
 *
 * In the desktop app's frameless window it carries a bare title bar (drag, minimize, maximize, close): without one
 * the window could not be moved or closed from here, and Studio now starts here.
 */
export default function ProjectLauncher({ projects, message }: { projects: ProjectRecord[]; message?: string }) {
  const [list, setList] = useState(projects)
  const openable = list.filter(p => !foldersOnly() || p.folder)
  // Projects holding unsaved work a crash took away (features/recovery): opening one brings it back. The store is
  // read without a project open, which this screen requires (no scoped keys).
  const [recovering, setRecovering] = useState<string[]>([])
  useEffect(() => {
    let alive = true
    void projectsWithRecovery().then(ids => { if (alive) setRecovering([...ids]) }).catch(() => {})
    return () => { alive = false }
  }, [])
  const waiting = openable.filter(p => recovering.includes(p.id)).map(p => `"${p.name}"`)
  const recoveryNote = waiting.length
    ? ` Unsaved changes are waiting in ${recoveredList(waiting)}: open ${waiting.length === 1 ? 'it' : 'one'} to get them back.`
    : ''

  return (
    <div className='relative h-screen w-screen'>
      <BareTitleBar />
      <LauncherPage title='CLEO ENGINE' subtitle='Studio' version={VERSION_LABEL} className='h-full w-full'
        frameClassName='h-[380px]'
        prompt={message ?? (openable.length
          ? `Open a project to continue.${recoveryNote}`
          : 'Create your first project, or start from one of the examples.')}>
        <ProjectsBrowser projects={list} onChanged={setList} />
      </LauncherPage>
    </div>
  )
}
