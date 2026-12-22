import React, { useState } from 'react'
import { Button, Field, Hint, Section, TextInput, Toggle, cn } from '@cleo/app-kit/ui'
import { OPTION_LABEL } from '@cleo/app-kit/ui/OptionsShell'
import { Glyph } from '@cleo/app-kit/ui/icons'
import { useCleoEngine } from '../EngineContext'
import { DeleteIcon } from '../topbarIcons'
import { embedOf } from './projectSettings'
import { normalizeOrigin, type EmbedConfig, type EmbedPermission } from '../../player/embed/protocol'

// Options ▸ Project ▸ Publishing ▸ Embedding: whether a web page may put the published application in a frame and drive
// it through cleo-embed.js (the player's embed/ folder), which pages, and what they may do. One section of the
// Publishing page (PublishingOptions.tsx), so the publish window shows it too, for a web publish. The explanations
// live in docs/studio/options.md › Project › Publishing › Embedding.

const PlusIcon = () => <Glyph><path d='M12 5v14M5 12h14' /></Glyph>

/** A small square icon button with its tooltip. */
function IconButton({ title, onClick, children }: { title: string; onClick: () => void; children: React.ReactNode }) {
  return <Button size='icon' variant='ghost' className='h-7 w-7 p-1' title={title} onClick={onClick}>{children}</Button>
}

/** The permission switches, in the order the page shows them, with their labels (docs rows of the same names). */
const PERMISSION_ROWS: { key: EmbedPermission; label: string }[] = [
  { key: 'scenes', label: 'Switch scenes' },
  { key: 'write', label: 'Change the scene' },
  { key: 'camera', label: 'Move the camera' },
  { key: 'events', label: 'Send events' },
  { key: 'data', label: 'Send data' },
  { key: 'capture', label: 'Capture the view' },
]

/** The Embedding section of Options ▸ Project ▸ Publishing: the switch, the pages allowed and what they may do. */
export default function EmbedOptions() {
  const { projectSettings, setProjectSettings } = useCleoEngine()
  const embed = embedOf(projectSettings)
  const [newOrigin, setNewOrigin] = useState('')
  const set = (patch: Partial<EmbedConfig>) =>
    setProjectSettings(prev => ({ ...prev, embed: { ...embedOf(prev), ...patch } }))
  const off = !embed.enabled

  const addOrigin = () => {
    const origin = normalizeOrigin(newOrigin)
    if (!origin) return
    if (!embed.allowedOrigins.includes(origin)) set({ allowedOrigins: [...embed.allowedOrigins, origin] })
    setNewOrigin('')
  }

  return (
    <Section title='Embedding'>
      <Field label='Embedding' labelClassName={OPTION_LABEL}>
        <span className='flex flex-1'><Toggle checked={embed.enabled} onChange={v => set({ enabled: v })} /></span>
      </Field>
      <div className={cn('flex flex-col gap-1', off && 'pointer-events-none opacity-60')}>
        <Field label='Allowed pages' labelClassName={OPTION_LABEL} as='div'>
          <span className='flex-1 text-ui-xs text-muted'>
            {embed.allowedOrigins.length ? `${embed.allowedOrigins.length} allowed` : 'None yet'}
          </span>
        </Field>
        <div className='flex flex-col gap-1 pl-2'>
          <Hint>The web addresses whose pages may drive the application, as https://dashboard.example.com. A page from anywhere else gets no answer.</Hint>
          {embed.allowedOrigins.map(origin => (
            <div key={origin} className='flex items-center gap-2'>
              <span className='flex-1 truncate text-xs' title={origin}>{origin === '*' ? '* (any page)' : origin}</span>
              <IconButton title={`Stop ${origin === '*' ? 'any page' : origin} from driving the application`}
                onClick={() => set({ allowedOrigins: embed.allowedOrigins.filter(o => o !== origin) })}><DeleteIcon /></IconButton>
            </div>
          ))}
          <div className='flex items-center gap-1'>
            <TextInput className='flex-1' placeholder='https://dashboard.example.com' value={newOrigin} maxLength={300}
              onChange={setNewOrigin} onKeyDown={e => { if (e.key === 'Enter') addOrigin() }} />
            <IconButton title='Allow this page' onClick={addOrigin}><PlusIcon /></IconButton>
          </div>
          {embed.allowedOrigins.includes('*') && (
            <Hint>Any page can drive this application. Keep that for testing: name the pages that embed it before you share it.</Hint>
          )}
        </div>
        <div className='pt-1 text-ui-xs text-dim'>What the page may do</div>
        {PERMISSION_ROWS.map(row => (
          <Field key={row.key} label={row.label} labelClassName={OPTION_LABEL}>
            <span className='flex flex-1'>
              <Toggle checked={embed.permissions[row.key]}
                onChange={v => set({ permissions: { ...embed.permissions, [row.key]: v } })} />
            </span>
          </Field>
        ))}
      </div>
    </Section>
  )
}
