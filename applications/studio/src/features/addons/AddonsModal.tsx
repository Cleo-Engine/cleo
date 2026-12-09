import { Button, DocScope, Modal, ModalFooter, ModalHeader, SectionTitle, Toggle } from '@cleo/app-kit/ui'
import { confirmDialog } from '@cleo/app-kit/feedback/dialogStore'
import { openDocs } from '@cleo/app-kit/docs/viewer/docsViewerStore'
import { BookIcon } from '@cleo/app-kit/ui'
import { useCleoEngine } from '../EngineContext'
import ExperimentalTag from '../projectFeatures/ExperimentalTag'
import DesktopOnlyTag from './DesktopOnlyTag'
import { addonsByCategory } from './registry'
import { addonOffPrompt, dependentsOf, missingRequirements, withAddon, withoutAddon } from './dependencies'
import type { AddonManifest } from './types'
import { AddonLogo } from './AddonLogo'

// Project ▸ Addons: Studio addons this project turns on (Project Settings ▸ addons, so the choice travels
// with the project). A change applies at once: AddonHost loads or stops the addon.

export default function AddonsModal({ onClose }: { onClose: () => void }) {
  const { projectSettings, setProjectSettings } = useCleoEngine()
  const enabled = projectSettings.addons.enabled

  const set = async (addon: AddonManifest, on: boolean) => {
    // Turning one off turns off what runs on it: say so, with what each of them ends.
    const prompt = on ? null : addonOffPrompt(addon, dependentsOf(addon.id).filter(d => enabled.includes(d.id)))
    if (prompt && !await confirmDialog({
      title: `Turn ${addon.name} off?`, message: prompt, confirmLabel: 'Turn off', tone: 'warning',
    })) return
    setProjectSettings(prev => ({
      ...prev,
      addons: { ...prev.addons, enabled: on ? withAddon(prev.addons.enabled, addon.id) : withoutAddon(prev.addons.enabled, addon.id) },
    }))
  }

  return (
    <Modal onClose={onClose} className='w-[520px] max-w-[95vw]'>
      <DocScope page='studio/addons'>
        <ModalHeader title='Addons' doc='studio/addons#built-in-addons' />
        <div className='px-4 py-3 flex flex-col gap-4'>
          {addonsByCategory().map(group => (
            <div key={group.id} className='flex flex-col gap-3 min-w-0'>
              {/* Each category is a heading of the addons page: "### Editor" is #editor, "### AI" is #ai. */}
              <SectionTitle title={group.label} doc={`studio/addons#${group.id}`} />
              {group.addons.map(addon => <AddonRow key={addon.id} addon={addon} enabled={enabled} onSet={set} />)}
            </div>
          ))}
        </div>
        <ModalFooter>
          <Button onClick={onClose}>Close</Button>
        </ModalFooter>
      </DocScope>
    </Modal>
  )
}

function AddonRow({ addon, enabled, onSet }: {
  addon: AddonManifest
  enabled: readonly string[]
  onSet: (addon: AddonManifest, on: boolean) => Promise<void>
}) {
  // An addon whose requirement is off is off, and cannot be turned on until that one is.
  const missing = missingRequirements(addon.id, enabled)
  const on = enabled.includes(addon.id) && missing.length === 0
  return (
    <div className='flex items-start gap-3 min-w-0'>
      <Toggle checked={on} disabled={missing.length > 0} onChange={next => void onSet(addon, next)} doc={false}
        title={missing.length > 0 ? `Needs the ${missing.map(m => m.name).join(' and ')} addon`
          : on ? `Turn ${addon.name} off for this project` : `Turn ${addon.name} on for this project`} />
      <div className='flex-1 min-w-0'>
        <div className='flex items-baseline gap-2'>
          {addon.logo && <AddonLogo addon={addon} className='w-3.5 h-3.5 self-center -mr-0.5' />}
          <span className='text-ui font-semibold text-fg'>{addon.name}</span>
          <span className='text-ui-xs text-dim'>{addon.version} · {addon.author}</span>
          {addon.experimental && <ExperimentalTag />}
          <DesktopOnlyTag addon={addon} className='self-center' />
        </div>
        <div className='text-ui-sm text-muted'>{addon.description}</div>
        {missing.length > 0 && <div className='text-ui-xs text-dim'>Needs the {missing.map(m => m.name).join(' and ')} addon.</div>}
      </div>
      <Button size='sm' variant='ghost' title={`Open the ${addon.name} documentation`} aria-label={`${addon.name} documentation`}
        onClick={() => openDocs({ page: addon.docPage })}>
        <span className='inline-block w-3.5 h-3.5'><BookIcon /></span>
      </Button>
    </div>
  )
}
