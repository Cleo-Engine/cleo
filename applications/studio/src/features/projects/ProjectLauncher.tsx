import { useState } from 'react'
import ProjectsBrowser from './ProjectsBrowser'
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

  return (
    <div className='relative h-screen w-screen'>
      <BareTitleBar />
      <LauncherPage title='CLEO ENGINE' subtitle='Studio' version={VERSION_LABEL} className='h-full w-full'
        frameClassName='h-[380px]'
        prompt={message ?? (openable.length
          ? 'Open a project to continue.'
          : 'Create your first project, or start from one of the examples.')}>
        <ProjectsBrowser projects={list} onChanged={setList} />
      </LauncherPage>
    </div>
  )
}
