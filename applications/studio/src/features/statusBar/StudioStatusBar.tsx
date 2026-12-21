import { StatusBar } from '@cleo/app-kit/ui/StatusBar'
import ProblemsStatus from '@cleo/app-kit/feedback/ProblemsStatus'
import TasksStatus from '@cleo/app-kit/feedback/TasksStatus'
import NoticesStatus from '@cleo/app-kit/feedback/NoticesStatus'
import { useEngineHost } from '@cleo/app-kit/engine/EngineHost'
import { AddonSlot, AgentStatusSlot } from '../addons/AddonHost'
import { PlayStatus, SaveStatus, SelectionStatus } from './StudioStatusItems'

// Studio's bottom bar, under the dock in every mode and in Play (Editor.tsx). Left: the console's errors and warnings,
// the application running, the selection. Right: the addons' items (the agent link), the agents, the save, the work in
// the progress popup (its minimized cards come back from here) and the notices raised lately.

export default function StudioStatusBar() {
  const { eventEmitter } = useEngineHost()
  return (
    <StatusBar
      left={<>
        <ProblemsStatus onOpen={() => eventEmitter?.emit('FOCUS_BOTTOM_TAB', 'Logger')} />
        <PlayStatus />
        <SelectionStatus />
      </>}
      right={<>
        <AddonSlot name='statusbar' />
        <AgentStatusSlot />
        <SaveStatus />
        <TasksStatus />
        <NoticesStatus />
      </>}
    />
  )
}
