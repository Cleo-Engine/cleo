import { useEffect, useState } from 'react'
import { videoTextureId, type UIVideoNode, type VideoNode } from 'cleo'
import Collapsable from '@cleo/app-kit/ui/Collapsable'
import { Button, DocScope, Hint, Select, cn, labelClass, ICON_CATEGORY_TEXT } from '@cleo/app-kit/ui'
import { useCleoEngine } from '../EngineContext'
import { useAssetLibrary } from '../AssetLibraryContext'
import { VideoIcon } from '../sceneInspector/nodeIcons'
import DeclaredSections from '../properties/DeclaredSections'
import { formatVideoLength, videoSummaryLine, type VideoAsset } from '../../utils/videoAssets'

// The Video card (docs/studio/video.md): the video it plays, what the file is, a Preview that plays it in the
// authoring scene (which keeps videos still, as it keeps sounds quiet), the texture id a material names to show it, then
// the declared rows. VideoPicker is the same picker for a UI Video's Element card.

function useVideoAssets(): VideoAsset[] {
  const library = useAssetLibrary() as unknown as { videoAssets?: VideoAsset[] }
  return library.videoAssets ?? []
}

/** "1:05", "0:00" before the file's length is known. */
const formatDuration = (seconds: number): string => formatVideoLength(Number.isFinite(seconds) && seconds > 0 ? seconds : 0)

/** The video a Video or UI Video plays: the project's videos, its poster, and what the file is. */
export function VideoPicker({ node, onChange }: { node: VideoNode | UIVideoNode; onChange: () => void }) {
  const { eventEmitter } = useCleoEngine()
  const assets = useVideoAssets()
  const asset = assets.find(a => a.id === node.videoId)
  return (
    <>
      <div className='flex items-center gap-2 mb-2'>
        <span className={cn(labelClass, 'w-[96px] shrink-0')}>Video</span>
        <Select value={node.videoId ?? ''} className='flex-1 min-w-0'
          onChange={e => {
            node.videoId = e.target.value || null
            eventEmitter.emit('SCENE_CHANGED', { kind: 'component', node })
            onChange()
          }}>
          <option value=''>None</option>
          {assets.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}
        </Select>
      </div>
      {!node.videoId && <Hint className='mb-2'>Pick the video it plays, or drop one from the Assets panel.</Hint>}
      {node.videoId && !asset && <Hint className='mb-2'>Its video is not in the project any more.</Hint>}
      {asset && (
        <div className='flex items-start gap-2 mb-2'>
          {asset.thumbnail && <img src={asset.thumbnail} alt='' className='w-[96px] shrink-0 rounded bg-surface-sunken' draggable={false} />}
          <p className='text-ui-sm text-muted tabular-nums'>{videoSummaryLine(asset.summary)}{asset.captions ? ', captions' : ''}</p>
        </div>
      )}
    </>
  )
}

/** Preview: play the video where the authoring scene keeps it still, and stop it. */
export function VideoPreview({ node }: { node: VideoNode | UIVideoNode }) {
  const [, bump] = useState(0)
  const playing = node.isPlaying
  const ready = node.ready
  // The playhead moves on its own while it plays, and the length arrives with the file.
  useEffect(() => {
    if (!playing && ready) return
    const t = setInterval(() => bump(x => x + 1), 250)
    return () => clearInterval(t)
  }, [playing, ready])
  if (!node.videoId) return null
  return (
    <div className='flex items-center gap-2 mb-2'>
      <span className={cn(labelClass, 'w-[96px] shrink-0')}>Preview</span>
      <Button size='sm' variant='ghost' title={playing ? 'Stop it, back at the start' : 'Play it here, with its sound (the application plays it on its own when it starts)'}
        onClick={() => { if (playing) node.stop(); else node.audition(); bump(x => x + 1) }}>
        {playing ? 'Stop' : 'Play'}
      </Button>
      <span className='text-ui-sm text-muted tabular-nums'>{formatDuration(node.playhead)} / {formatDuration(node.duration)}</span>
    </div>
  )
}

export function VideoEditor({ node }: { node: VideoNode }) {
  const [, bump] = useState(0)
  const changed = () => bump(x => x + 1)
  const parentShows = !!node.parent && ['model', 'decal'].includes(node.parent.nodeType)
  // Stopped when the card goes: a preview is not left playing behind the next selection.
  useEffect(() => () => { if (node.scene?.soundsEnabled === false && node.isPlaying) node.stop() }, [node])
  return (
    <DocScope page='studio/video'>
      <Collapsable title='Video' icon={<VideoIcon />} iconClassName={ICON_CATEGORY_TEXT.cinematics} persistKey='node.video' defaultOpen>
        <div className='w-full p-2'>
          <VideoPicker node={node} onChange={changed} />
          <VideoPreview node={node} />
          {node.videoId && (
            <p className='text-ui-sm text-muted mb-2'>
              A material shows it with the texture <code className='select-all text-ui'>{videoTextureId(node.videoId)}</code>.
            </p>
          )}
          {node.showIn !== 'none' && !parentShows && (
            <Hint className='mb-2'>Shows in takes the material of a Model or Decal it is under: put it under one, or name its texture in a material.</Hint>
          )}
          <DeclaredSections node={node} onChange={() => bump(x => x + 1)} />
        </div>
      </Collapsable>
    </DocScope>
  )
}
