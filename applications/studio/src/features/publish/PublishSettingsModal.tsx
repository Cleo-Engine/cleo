import { useEffect, useMemo, useState, type ReactElement } from 'react'
import { Button, DocScope, Modal, ModalFooter, ModalHeader, cn } from '@cleo/app-kit/ui'
import { readBackendPreference } from '@cleo/app-kit/renderer/backendPreference'
import { useCleoEngine } from '../EngineContext'
import { useAssetLibrary } from '../AssetLibraryContext'
import PublishingOptions, { useProjectName } from '../options/PublishingOptions'
import { AlertIcon, DesktopIcon, InfoIcon, InstallerIcon, WebIcon } from '../topbarIcons'
import { awaitTextureImage, textureImage } from '../../utils/textureReady'
import { useSourceCredits } from '../assetSources/useSourceCredits'
import {
  checkPublishSettings, publishAllowed, type PublishCheck, type PublishIconState, type PublishTarget,
} from './publishChecks'

// Every publish (Project ▸ Publish ▸ Web, Desktop or Desktop installer) opens on this window first: the project's
// Publishing options, the same page as Options ▸ Project ▸ Publishing (less Embedding, for a desktop publish), with
// what the application will be made of checked above them. Publish goes ahead with the settings as they stand when it
// is pressed; an error keeps it off. MenuBar awaits the answer (confirmPublishSettings).

const TITLES: Record<PublishTarget, string> = {
  web: 'Publish for the web',
  desktop: 'Publish a desktop application',
  installer: 'Build a desktop installer',
}

const ICONS: Record<PublishTarget, () => ReactElement> = { web: WebIcon, desktop: DesktopIcon, installer: InstallerIcon }

/** The icon image as a publish will read it: chosen or not, gone, still decoding, or its size. */
function useIconState(textureId: string): PublishIconState {
  const { textures } = useCleoEngine()
  const known = !!textureId && textures.some(t => t.id === textureId)
  const [read, setRead] = useState<{ id: string; state: PublishIconState } | null>(null)
  useEffect(() => {
    if (!textureId || !known) return
    const now = textureImage(textureId)
    if (now) { setRead({ id: textureId, state: { state: 'ready', width: now.naturalWidth, height: now.naturalHeight } }); return }
    let live = true
    void awaitTextureImage(textureId).then(image => {
      if (!live) return
      setRead({ id: textureId, state: image ? { state: 'ready', width: image.naturalWidth, height: image.naturalHeight } : { state: 'missing' } })
    })
    return () => { live = false }
  }, [textureId, known])
  if (!textureId) return { state: 'none' }
  if (!known) return { state: 'missing' }
  return read?.id === textureId ? read.state : { state: 'loading' }
}

function CheckRow({ check }: { check: PublishCheck }) {
  const tone = check.severity === 'error' ? 'text-danger-fg' : check.severity === 'warning' ? 'text-warning' : 'text-muted'
  return (
    <li className={cn('flex items-start gap-2 text-ui-sm leading-snug', tone)}>
      <span className='mt-px block w-3.5 h-3.5 shrink-0' aria-hidden>{check.severity === 'info' ? <InfoIcon /> : <AlertIcon />}</span>
      <span className={check.severity === 'info' ? 'text-muted' : 'text-fg'}>{check.message}</span>
    </li>
  )
}

export interface PublishSettingsModalProps {
  target: PublishTarget
  /** True to publish with the settings as they now stand, false to stop. */
  onAnswer: (publish: boolean) => void
}

export default function PublishSettingsModal({ target, onAnswer }: PublishSettingsModalProps) {
  const { editorScene, sceneList, mainSceneId, projectSettings, scriptAssets } = useCleoEngine()
  const { templates } = useAssetLibrary()
  const projectName = useProjectName()
  const icon = useIconState(projectSettings.identity.icon)
  const sourceCredits = useSourceCredits()

  const checks = useMemo(() => checkPublishSettings({
    target, scenes: sceneList, hasOpenScene: !!editorScene, mainSceneId, settings: projectSettings, projectName,
    scripts: scriptAssets, templates, editorBackend: readBackendPreference(), icon, sourceCredits,
  }), [target, sceneList, editorScene, mainSceneId, projectSettings, projectName, scriptAssets, templates, icon, sourceCredits])
  const allowed = publishAllowed(checks)
  const errors = checks.filter(c => c.severity === 'error').length
  const warnings = checks.filter(c => c.severity === 'warning').length

  // Escape stops, as Cancel does. Captured, so the viewport and the menus under the window do not take it too.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      e.preventDefault(); e.stopPropagation()
      onAnswer(false)
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [onAnswer])

  const Icon = ICONS[target]
  return (
    <Modal onClose={() => onAnswer(false)} className='w-[720px] max-w-[95vw] flex flex-col overflow-hidden'>
      <DocScope page='studio/publishing'>
        <ModalHeader
          title={<span className='flex items-center gap-2'><span className='block w-4 h-4' aria-hidden><Icon /></span>{TITLES[target]}</span>}
          doc='studio/publishing#checking-the-settings'
          aside={errors ? `${errors} to fix` : warnings ? `${warnings} to look at` : undefined} />
        {checks.length > 0 && (
          <ul className='px-4 py-2 flex flex-col gap-1 border-b border-control bg-surface-sunken/40' aria-label='Checks'>
            {checks.map((c, i) => <CheckRow key={i} check={c} />)}
          </ul>
        )}
        <div className='min-h-0 max-h-[62vh] overflow-y-auto'>
          <DocScope page='studio/options' section='publishing'>
            <PublishingOptions target={target} />
          </DocScope>
        </div>
        <ModalFooter>
          <Button onClick={() => onAnswer(false)}>Cancel</Button>
          <Button variant='primary' className='font-semibold' disabled={!allowed} onClick={() => onAnswer(true)}
            title={allowed ? 'Publish with these settings' : 'Fix what is marked above first'}>
            Publish
          </Button>
        </ModalFooter>
      </DocScope>
    </Modal>
  )
}
