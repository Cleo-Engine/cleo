import { useEffect, useMemo, useState } from 'react'
import { isPlayerTemplate, type PlayerSpawnNode } from 'cleo'
import Collapsable from '@cleo/app-kit/ui/Collapsable'
import { Hint, PropertyRow, PropertyTable, Select, ICON_CATEGORY_TEXT } from '@cleo/app-kit/ui'
import { useCleoEngine } from '../../EngineContext'
import { useAssetLibrary } from '../../AssetLibraryContext'
import { useNodeTick } from '../../properties/DeclaredSections'
import { PlayerSpawnIcon } from '../sectionIcons'
import { playerSpawnHint, playerSpawnStatus, type PlayerSpawnStatus } from '../../../utils/playerSpawnStatus'

// The Player Spawn inspector: which template the player is made from, chosen among the templates whose Controller
// a player drives (playerTemplate.ts), and whether it fits where the spawn stands. The fit is the viewport marker's
// finding (editorHelpers.ts ensurePlayerSpawnMarker), read on a short poll as OcclusionVolumeEditor reads its own.

export default function PlayerSpawnEditor(props: { node: PlayerSpawnNode }) {
  const node = props.node
  const { eventEmitter } = useCleoEngine()
  const { templates } = useAssetLibrary()
  const bump = useNodeTick(node)

  const players = useMemo(() => templates
    .filter(t => isPlayerTemplate(t.nodeJson))
    .sort((a, b) => a.name.localeCompare(b.name)), [templates])
  const current = node.templateId ? templates.find(t => t.id === node.templateId) : undefined

  const [status, setStatus] = useState<PlayerSpawnStatus | undefined>(() => playerSpawnStatus.get(node.id))
  useEffect(() => {
    const poll = () => setStatus(prev => {
      const next = playerSpawnStatus.get(node.id)
      return prev && next && prev.state === next.state && prev.blockedBy === next.blockedBy && prev.templateName === next.templateName ? prev : next
    })
    poll()
    const id = window.setInterval(poll, 250)
    return () => window.clearInterval(id)
  }, [node])

  /** The card's own write, announced with the node so it undoes. */
  const choose = (id: string) => {
    node.templateId = id || null
    eventEmitter.emit('SCENE_CHANGED', { kind: 'component', node })
    bump()
  }

  const stale = node.templateId && !current ? `${node.templateId} (missing)`
    : current && !isPlayerTemplate(current.nodeJson) ? `${current.name} (no player controller)` : null

  return (
    <Collapsable title='Player Spawn' doc='studio/node-inspector#player-spawn' icon={<PlayerSpawnIcon />} iconClassName={ICON_CATEGORY_TEXT.gameplay} persistKey='playerSpawn'>
      <div className='w-full p-2 flex flex-col gap-2'>
        <PropertyTable>
          <PropertyRow label='Player' divider={false}>
            <Select className='flex-1 min-w-0' value={node.templateId ?? ''}
              title='The template the player is made from: one whose Controller a player drives'
              onChange={e => choose(e.target.value)}>
              <option value=''>None</option>
              {stale && <option value={node.templateId!}>{stale}</option>}
              {players.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}
            </Select>
          </PropertyRow>
        </PropertyTable>
        <Hint>{players.length === 0 && !node.templateId
          ? 'No template has a Controller a player drives yet: make one from a Character and its player Controller.'
          : playerSpawnHint(status)}</Hint>
      </div>
    </Collapsable>
  )
}
