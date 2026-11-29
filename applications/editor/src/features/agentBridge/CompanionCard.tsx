import { useEffect, useState, useSyncExternalStore } from 'react'
import { Button } from '@cleo/app-kit/ui/Button'
import { agentBridge } from './bridgeClient'
import { agentHostStore, ensureHost, noHostMessage } from './agentHost'
import {
  COMPANION_START_URL, companionBase, companionDownload, detectOs, formatSize, loadCompanionIndex, loopbackPermission,
  type CompanionIndex,
} from './companion'

// What the editor says while it has no agent host to link to and cannot start one itself: the web editor and the
// installed desktop app, whose host is the Cleo Companion (companion.ts). Shown in the Agent chip's popover and in
// the Claude panel. It tells what the link is waiting for -- the user to connect, the companion to run, the user's
// answer in the companion -- and offers what fits: Connect, the companion's start link, its download.

const LINK = 'text-highlight underline-offset-2 hover:underline'

/** Should the card stand in for the link's own status? Builds whose host the editor cannot start, while unlinked. */
export function showsCompanionCard(): boolean {
  const b = agentBridge.getSnapshot()
  if (agentBridge.mode === 'unsupported') return true
  if (b.state === 'connected') return false
  if (agentBridge.mode === 'web') return true
  return agentBridge.mode === 'desktop' && agentHostStore.getSnapshot().noCompanion
}

export default function CompanionCard({ onAction }: { onAction?: () => void }) {
  const b = useSyncExternalStore(agentBridge.subscribe, agentBridge.getSnapshot)
  const host = useSyncExternalStore(agentHostStore.subscribe, agentHostStore.getSnapshot)
  const [index, setIndex] = useState<CompanionIndex | null>(null)
  const [permission, setPermission] = useState<string>('unknown')
  const [started, setStarted] = useState(false)

  useEffect(() => {
    let live = true
    void loadCompanionIndex().then(i => { if (live) setIndex(i) })
    if (agentBridge.mode === 'web') void loopbackPermission().then(p => { if (live) setPermission(p) })
    return () => { live = false }
  }, [])

  const os = detectOs(navigator.userAgent, (navigator as any).userAgentData?.platform ?? navigator.platform)
  const download = companionDownload(companionBase(), index, os)
  const connect = () => { void ensureHost({ connect: true, go: true }); onAction?.() }
  const start = () => { setStarted(true); void ensureHost({ connect: true, go: true }); agentBridge.hurry() }

  if (agentBridge.mode === 'unsupported') return <div className='text-dim break-words'>{noHostMessage()}</div>

  const downloadLine = download ? (
    <div className='text-dim'>
      Not installed? <a className={LINK} href={download.url} target='_blank' rel='noopener noreferrer'>
        Download the Cleo Companion for {os === 'windows' ? 'Windows' : 'Linux'}</a> ({formatSize(download.file.bytes)}, version {index?.companion.version}).
    </div>
  ) : index && (os === 'mac' || os === 'other') ? (
    <div className='text-dim'>The Cleo Companion is built for Windows and Linux; it is not available for this system yet.</div>
  ) : null

  if (agentBridge.mode === 'desktop') {
    return (
      <div className='flex flex-col gap-2'>
        <div className='text-fg'>Install the Cleo Companion</div>
        <div className='text-dim'>The MCP server and Claude Code run in the Cleo Companion, a small app beside the editor.</div>
        {downloadLine ?? <div className='text-dim break-words'>{host.error}</div>}
        <div><Button size='sm' variant='primary' onClick={connect}>Check again</Button></div>
      </div>
    )
  }

  if (b.state === 'approval') {
    return (
      <div className='flex flex-col gap-2'>
        <div className='text-fg'>Allow this editor in the Cleo Companion</div>
        <div className='text-dim'>The companion is asking whether {location.host} may use this computer's agent host. Its window may be behind this one.</div>
      </div>
    )
  }

  if (b.state === 'denied' || b.state === 'unapproved' || b.state === 'rejected') {
    const why = b.state === 'denied'
      ? "The Cleo Companion did not let this editor in. Allow it again from the companion's tray (Allowed editors), then connect."
      : b.state === 'unapproved'
        ? "Nobody answered the Cleo Companion's question in time."
        : `This Cleo Companion does not take editors from ${location.origin}.`
    return (
      <div className='flex flex-col gap-2'>
        <div className='text-dim break-words'>{why}</div>
        {b.state !== 'rejected' && <div><Button size='sm' variant='primary' onClick={connect}>Connect</Button></div>}
      </div>
    )
  }

  // Not linked: not asked to connect yet, or knocking with nothing answering.
  const knocking = b.state === 'searching' || b.state === 'connecting'
  return (
    <div className='flex flex-col gap-2'>
      <div className='text-dim'>{noHostMessage()}</div>
      {permission === 'denied' ? (
        <div className='text-warning break-words'>
          This browser blocks the page from reaching apps on this computer. Allow local network access for this site in its site settings
          (the icon left of the address), then connect.
        </div>
      ) : knocking ? (
        <div className='text-fg'>
          The Cleo Companion is not running. <a className={LINK} href={COMPANION_START_URL} onClick={start}>Start it</a>
          {started ? ', or install it if it did not start.' : '.'}
        </div>
      ) : (
        <div className='text-dim'>The first time, the browser asks to let this page reach it, and the companion asks whether to allow this editor.</div>
      )}
      {downloadLine}
      {!knocking && <div><Button size='sm' variant='primary' onClick={connect}>Connect</Button></div>}
    </div>
  )
}
