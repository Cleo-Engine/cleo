import { useEffect, useMemo, useState } from 'react'
import { Logger, parseWebVtt } from 'cleo'
import { toast } from '@cleo/app-kit/feedback/toastStore'
import { Button, FileButton, Modal, ModalFooter, ModalHeader, cn, hintClass, labelClass, valueClass } from '@cleo/app-kit/ui'
import { useAssetLibrary } from '../AssetLibraryContext'
import { VideoIcon } from '../sceneInspector/nodeIcons'
import { getScan } from '../../utils/scanStore'
import { formatBytes } from '../../utils/scanAssets'
import {
  CAPTION_EXTS, codecLabel, formatFrameRate, formatVideoLength, videoPlaybackWarning, type VideoAsset,
} from '../../utils/videoAssets'
import { closeVideoDetails, useOpenVideoDetails } from './videoDetailsStore'
import { readCaptionsFile } from './videoImport'

// A video asset's details, opened from the Assets panel: the video itself (played from its stored file, its captions
// shown over it), what the file holds, and its captions, which can be added from a .vtt or .srt file, replaced or
// removed. Mounted by the Assets panel; which video is open is videoDetailsStore's.

export default function VideoDetailsModal() {
  const id = useOpenVideoDetails()
  const { videoAssets, updateVideoAsset } = useAssetLibrary()
  const asset = id ? videoAssets.find(v => v.id === id) : undefined
  // The asset was deleted while its details were open.
  useEffect(() => { if (id && !asset) closeVideoDetails() }, [id, asset])
  if (!asset) return null
  return <VideoDetails key={asset.id} asset={asset} update={next => updateVideoAsset(next.id, next)} />
}

/** An object URL over a stored file or text, revoked when it changes or the window closes. */
function useObjectUrl(make: () => Promise<Blob | null> | Blob | null, deps: unknown[]): string | null {
  const [url, setUrl] = useState<string | null>(null)
  useEffect(() => {
    let live = true, made: string | null = null
    void Promise.resolve(make()).then(blob => {
      if (!live || !blob) return
      made = URL.createObjectURL(blob)
      setUrl(made)
    })
    return () => { live = false; if (made) URL.revokeObjectURL(made); setUrl(null) }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps)
  return url
}

function VideoDetails({ asset, update }: { asset: VideoAsset; update: (next: VideoAsset) => void }) {
  const s = asset.summary
  const fileUrl = useObjectUrl(async () => {
    const row = await getScan(asset.id)
    if (!row || row.kind !== 'video') return null
    return row.blob.type || !asset.source?.format ? row.blob : new Blob([row.blob], { type: asset.source.format })
  }, [asset.id, asset.bytes])
  const captionsUrl = useObjectUrl(() => (asset.captions ? new Blob([asset.captions], { type: 'text/vtt' }) : null), [asset.captions])
  const cues = useMemo(() => (asset.captions ? parseWebVtt(asset.captions).length : 0), [asset.captions])
  const warning = videoPlaybackWarning(s)

  const takeCaptions = async (files: File[]) => {
    const file = files[0]
    if (!file) return
    try {
      const captions = await readCaptionsFile(file)
      update({ ...asset, captions })
      Logger.info(`${asset.name}: captions from ${file.name} (${parseWebVtt(captions).length} cues)`, 'Studio')
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      toast.error(message)
      Logger.warn(message, 'Studio')
    }
  }
  const removeCaptions = () => {
    const { captions: _gone, ...rest } = asset
    update(rest)
  }

  const rows: [string, string][] = [
    ['Size', `${s.width} × ${s.height}${s.rotation ? ` (turned ${s.rotation}°)` : ''}`],
    ['Length', formatVideoLength(s.duration)],
    ['Frame rate', `${formatFrameRate(s.fps)} fps`],
    ['Video', codecLabel(s.codec)],
    ['Sound', s.hasAudio ? codecLabel(s.audioCodec ?? null) : 'none'],
    ['File', `${asset.source?.file ?? asset.name} (${formatBytes(asset.bytes)})`],
  ]

  return (
    <Modal onClose={closeVideoDetails} className='w-[560px] max-w-[95vw]'>
      <ModalHeader title={<span className='inline-flex items-center gap-2'><span className='inline-flex w-4 h-4 shrink-0 text-cat-cinematics'><VideoIcon /></span>{asset.name}</span>} doc='studio/video'
        aside={`video, ${formatVideoLength(s.duration)}`} />
      <div className='px-4 py-3 space-y-3'>
        <div className='rounded bg-black overflow-hidden flex items-center justify-center' style={{ aspectRatio: `${s.width} / ${s.height}`, maxHeight: '45vh' }}>
          {fileUrl
            ? (
              <video key={fileUrl} src={fileUrl} poster={asset.thumbnail ?? undefined} controls playsInline className='w-full h-full'>
                {captionsUrl && <track key={captionsUrl} kind='captions' src={captionsUrl} default label='Captions' />}
              </video>
            )
            : asset.thumbnail
              ? <img src={asset.thumbnail} alt='' className='w-full h-full object-contain' draggable={false} />
              : <span className={hintClass}>No picture</span>}
        </div>
        {warning && <p className='text-ui text-warning'>This video may not play everywhere: {warning}.</p>}
        <div className='grid grid-cols-[96px_1fr] gap-x-3 gap-y-1 text-ui'>
          {rows.map(([label, value]) => (
            <div key={label} className='contents'>
              <span className={labelClass}>{label}</span>
              <span className={cn(valueClass, 'truncate')} title={value}>{value}</span>
            </div>
          ))}
          <span className={labelClass}>Captions</span>
          <span className={valueClass}>{asset.captions ? `${cues} cue${cues === 1 ? '' : 's'}` : 'none'}</span>
        </div>
      </div>
      <ModalFooter className='justify-between'>
        <div className='flex gap-2'>
          <FileButton accept={CAPTION_EXTS.join(',')} onFiles={files => void takeCaptions(files)}
            title='Read captions from a WebVTT (.vtt) or SubRip (.srt) file'>
            {asset.captions ? 'Replace Captions…' : 'Add Captions…'}
          </FileButton>
          {asset.captions && <Button onClick={removeCaptions} title='Remove its captions'>Remove Captions</Button>}
        </div>
        <Button variant='primary' onClick={closeVideoDetails}>Close</Button>
      </ModalFooter>
    </Modal>
  )
}
