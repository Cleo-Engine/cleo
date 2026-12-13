import { useEffect, useMemo, useState } from 'react'
import { Button, DocScope, Modal, ModalFooter, ModalHeader, NumberInput, SectionTitle, SegmentedControl, Toggle, hintClass } from '@cleo/app-kit/ui'
import { cellsAcross, describeChoice, usePendingImageImport, type ImageImportChoice, type ImageImportKind } from './imageImport'

// The review an image gets on its way into a 2D project (sprites/imageImport.ts): what it becomes, how it is cut and
// how big its pixels are, with the grid drawn over it. One image at a time, as a model's review is; the choice can be
// kept for the rest of the batch.

const KINDS: { value: ImageImportKind; label: string; title: string }[] = [
  { value: 'texture', label: 'Texture', title: 'A texture only: for a material, a backdrop, or a tileset made later' },
  { value: 'sprite', label: 'Sprite', title: 'One sprite: the whole image, sized by its pixels per unit' },
  { value: 'sheet', label: 'Sheet', title: "A sheet cut into a grid: a tileset's tiles or a character's frames, each a sprite or a tile" },
]

const PREVIEW_W = 380, PREVIEW_H = 240

export default function ImageImportModal() {
  const pending = usePendingImageImport()
  const [index, setIndex] = useState(0)
  const [choices, setChoices] = useState<ImageImportChoice[]>([])
  const [choice, setChoice] = useState<ImageImportChoice | null>(null)
  const [keepForRest, setKeepForRest] = useState(false)

  // A new request starts over at its first image.
  useEffect(() => {
    setIndex(0); setChoices([]); setKeepForRest(false)
    setChoice(pending ? pending.defaults(pending.items[0]) : null)
  }, [pending])

  const item = pending?.items[index]
  const scale = useMemo(() => (item ? Math.min(PREVIEW_W / item.width, PREVIEW_H / item.height, 8) : 1), [item])
  if (!pending || !item || !choice) return null

  const rest = pending.items.length - index - 1
  const patch = (p: Partial<ImageImportChoice>) => setChoice(c => (c ? { ...c, ...p } : c))
  const cancel = () => { pending.items.forEach(i => URL.revokeObjectURL(i.url)); pending.resolve(null) }
  const accept = () => {
    let done = [...choices, choice]
    // The rest of the batch the same way, each cut by its own guess (a strip and a tileset differ).
    if (keepForRest && rest > 0) {
      for (const next of pending.items.slice(index + 1)) {
        const own = pending.defaults(next)
        done.push({ ...own, kind: choice.kind === 'sheet' && own.kind !== 'sheet' ? 'sprite' : choice.kind,
                    pixelsPerUnit: choice.pixelsPerUnit, pixelArt: choice.pixelArt })
      }
    }
    if (done.length >= pending.items.length) {
      pending.items.forEach(i => URL.revokeObjectURL(i.url))
      pending.resolve(done.slice(0, pending.items.length))
      return
    }
    setChoices(done)
    setIndex(index + 1)
    setChoice(pending.defaults(pending.items[index + 1]))
  }

  const w = Math.round(item.width * scale), h = Math.round(item.height * scale)
  const cols = cellsAcross(item.width, choice.tileWidth), rows = cellsAcross(item.height, choice.tileHeight)
  const lines: string[] = []
  if (choice.kind === 'sheet') {
    for (let c = 1; c < cols; c++) lines.push(`M${c * choice.tileWidth * scale} 0V${rows * choice.tileHeight * scale}`)
    for (let r = 1; r < rows; r++) lines.push(`M0 ${r * choice.tileHeight * scale}H${cols * choice.tileWidth * scale}`)
  }
  const guessed = item.guess.kind === 'single' ? 'one sprite' : item.guess.kind === 'tiles' ? 'a tileset' : 'a sheet of frames'

  return (
    <DocScope page='studio/tilemap-2d' section='importing-images'>
      <Modal onClose={cancel} className='w-[440px]'>
        <ModalHeader title='Import image' doc='studio/tilemap-2d#importing-images'
          aside={<span title={item.file.name}>{item.file.name}{pending.items.length > 1 ? ` (${index + 1} of ${pending.items.length})` : ''}</span>} />
        <div className='px-4 py-3 space-y-3 text-ui'>
          <div className='flex items-center justify-center bg-surface-sunken border border-control rounded'
               style={{ height: PREVIEW_H + 16, backgroundImage: 'repeating-conic-gradient(#0000 0 25%, #ffffff10 0 50%)', backgroundSize: '16px 16px' }}>
            <div className='relative' style={{ width: w, height: h }}>
              <img src={item.url} width={w} height={h} alt='' draggable={false}
                   style={{ imageRendering: choice.pixelArt ? 'pixelated' : 'auto', display: 'block' }} />
              {lines.length > 0 && (
                <svg className='absolute inset-0 pointer-events-none' width={w} height={h}>
                  <path d={lines.join('')} stroke='rgb(167 139 250 / 0.85)' strokeWidth={1} shapeRendering='crispEdges' fill='none' />
                </svg>
              )}
            </div>
          </div>
          <p className='text-ui-sm text-muted'>{item.width} × {item.height} px; it reads as {guessed}.</p>

          <div>
            <SectionTitle title='Makes' className='mb-1' />
            <SegmentedControl<ImageImportKind> size='sm' grow options={KINDS} value={choice.kind}
              onChange={kind => patch(kind === 'sheet' && choice.kind !== 'sheet' && item.guess.kind === 'single'
                ? { kind, tileWidth: Math.min(16, item.width), tileHeight: Math.min(16, item.height) }
                : { kind })} />
          </div>

          {choice.kind === 'sheet' && (
            <div>
              <SectionTitle title='Cell size' className='mb-1' />
              <div className='flex items-center gap-2'>
                <NumberInput min={1} max={item.width} step={1} value={choice.tileWidth} className='w-[70px]'
                             onChange={v => patch({ tileWidth: Math.max(1, Math.min(item.width, Math.round(v))) })} />
                <span className='text-muted'>×</span>
                <NumberInput min={1} max={item.height} step={1} value={choice.tileHeight} className='w-[70px]'
                             onChange={v => patch({ tileHeight: Math.max(1, Math.min(item.height, Math.round(v))) })} />
                <span className='text-muted'>px</span>
                <Button size='sm' className='ml-auto' disabled={item.guess.kind === 'single'}
                        title={item.guess.kind === 'single' ? 'The image reads as one sprite: no grid to go back to'
                          : `Back to the grid read from the image: ${item.guess.tileWidth} × ${item.guess.tileHeight} px`}
                        onClick={() => patch({ tileWidth: item.guess.tileWidth, tileHeight: item.guess.tileHeight })}>Guess</Button>
              </div>
            </div>
          )}

          {choice.kind === 'sheet' && (
            <Toggle label='Animations: a clip a row' checked={!!choice.animations} onChange={animations => patch({ animations })}
              title="A character's sheet: also make a sprite animation, each row of frames a clip as long as its pictures run" />
          )}

          {choice.kind !== 'texture' && (
            <div className='flex items-center gap-2'>
              <SectionTitle title='Pixels per unit' />
              <NumberInput min={1} max={4096} step={1} value={choice.pixelsPerUnit} className='w-[70px] ml-auto'
                           onChange={v => patch({ pixelsPerUnit: Math.max(1, Math.round(v)) })} />
            </div>
          )}
          <Toggle label='Pixel art: no filtering, no mipmaps' checked={choice.pixelArt} onChange={pixelArt => patch({ pixelArt })} />
          <p className='text-ui-sm text-muted'>{describeChoice(choice, item.width, item.height)}</p>
          {rest > 0 && (
            <Toggle label={`The same for the other ${rest} image${rest === 1 ? '' : 's'}`} checked={keepForRest} onChange={setKeepForRest} />
          )}
          {keepForRest && rest > 0 && choice.kind === 'sheet' && (
            <p className={hintClass}>Each is cut by the grid read from its own pixels; one that reads as a single sprite stays one.</p>
          )}
        </div>
        <ModalFooter>
          <Button onClick={cancel}>Cancel</Button>
          <Button variant='success' className='font-semibold' onClick={accept}>
            {rest > 0 && !keepForRest ? 'Import, next' : 'Import'}
          </Button>
        </ModalFooter>
      </Modal>
    </DocScope>
  )
}
