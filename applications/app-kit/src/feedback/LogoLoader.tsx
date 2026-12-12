import { useEffect, useRef, useState, type CSSProperties } from 'react'
import { createPixelBuild, type PixelBuild } from './pixelBuildCanvas'
import './logoLoader.css'

// The Cleo logo as a progress bar: the whole logo shows dimmed and pixelated, and what has loaded turns
// sharp and lights up from the left, with a faint glow behind it (a gradient bar in Studio's colours,
// cut to the logo's silhouette and blurred). Without `progress`, a pixelated band of light sweeps across
// the dimmed logo instead. And light passes behind the glass: a band of it crosses every few seconds, glowing round
// the edges and through the glass, bent as glass bends it. The layers are described in logoLoader.css.
// The Creator's loader (`build`) has none of that: its logo gathers from scattered pixels instead (pixelBuild.ts).

/**
 * The refraction's filter (logoLoader.css, `.cleo-logo-light`): drifting noise that displaces the light seen through
 * the glass, as uneven glass bends it. Rendered with each loader (an element with `filter: url(#…)` and no such filter on the page is not
 * drawn at all in some browsers); identical copies, so whichever the page finds first is the same filter.
 */
export function GlassDefs() {
  return (
    <svg className='cleo-glass-defs' width='0' height='0' aria-hidden focusable='false'
         style={{ position: 'absolute', width: 0, height: 0, overflow: 'hidden' }}>
      <filter id='cleo-glass-refract' x='-10%' y='-10%' width='120%' height='120%' colorInterpolationFilters='sRGB'>
        <feTurbulence type='fractalNoise' baseFrequency='0.018 0.028' numOctaves={2} seed={7} result='noise'>
          <animate attributeName='baseFrequency' dur='10s' values='0.018 0.028;0.028 0.018;0.018 0.028' repeatCount='indefinite' />
        </feTurbulence>
        <feDisplacementMap in='SourceGraphic' in2='noise' scale={18} xChannelSelector='R' yChannelSelector='G' />
      </filter>
    </svg>
  )
}

export default function LogoLoader({ src, pixels = src, progress, clear = false, build = false, className = '' }: {
  /** The logo's URL: each app serves its own from public/brand/ (tools/brandIcons.mjs). */
  src: string
  /** The same logo a few dozen pixels across (brand/logo-pixel.png), drawn pixelated. Without it, nothing is. */
  pixels?: string
  /** 0..1, or undefined for the indeterminate sweep. */
  progress?: number
  /** Clear glass (the Creator's): the light behind it is pale, where Studio's blue glass has sky blue and violet. */
  clear?: boolean
  /**
   * Build the logo from its pixels (the Creator's) instead of the light scan: they gather from a sparse cloud into
   * place as a scan crosses, and blend into the sharp logo (PixelBuildLoader).
   */
  build?: boolean
  className?: string
}) {
  if (build) return <PixelBuildLoader src={src} pixels={pixels} progress={progress} className={className} />
  const sweep = progress === undefined
  const style = { '--cleo-logo': `url("${src}")` } as Record<string, string>
  if (!sweep) style['--cleo-progress'] = `${(Math.min(1, Math.max(0, progress)) * 100).toFixed(1)}%`
  // Nearest-neighbour scaling only for the small copy: on the full logo it would just alias the downscale.
  const sharp = <img src={src} alt='' draggable={false} />
  const blocky = <img className={pixels !== src ? 'cleo-logo-px' : undefined} src={pixels} alt='' draggable={false} />
  return (
    <div className={`cleo-logo-loader${sweep ? ' cleo-logo-sweep' : ''}${clear ? ' cleo-logo-clear' : ''} ${className}`}
         style={style as CSSProperties} aria-hidden>
      <GlassDefs />
      <div className='cleo-logo-glow'><div className='cleo-logo-window'><i /></div></div>
      <div className='cleo-logo-backlight'><i /></div>
      <img className='cleo-logo-size' src={src} alt='' draggable={false} />
      {/* The progress bar leaves the pixels to what is still loading; the sweep's band of light is them. */}
      <div className='cleo-logo-rest'>{sweep ? sharp : blocky}</div>
      <div className='cleo-logo-window'>{sweep ? blocky : sharp}</div>
      <div className='cleo-logo-light'><i /></div>
    </div>
  )
}

/**
 * LogoLoader's `build` mode: the logo built from its pixels on a canvas (pixelBuildCanvas.ts), following `progress`
 * or looping without it, over the halo (.cleo-logo-glow), which follows the part already sharp. No light crosses it.
 */
function PixelBuildLoader({ src, pixels, progress, className }: { src: string; pixels: string; progress?: number; className: string }) {
  const root = useRef<HTMLDivElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const build = useRef<PixelBuild | null>(null)
  const latest = useRef(progress)
  latest.current = progress
  useEffect(() => {
    const b = createPixelBuild(canvas.current!, { logo: src, pixels, host: root.current })
    b.setProgress(latest.current)
    build.current = b
    return () => { b.dispose(); build.current = null }
  }, [src, pixels])
  useEffect(() => { build.current?.setProgress(progress) }, [progress])
  // --cleo-progress is the builder's to set (how much is sharp), so it is not in this style.
  const style = { '--cleo-logo': `url("${src}")` } as CSSProperties
  return (
    <div ref={root} className={`cleo-logo-loader cleo-logo-build ${className}`} style={style} aria-hidden>
      <div className='cleo-logo-glow'><div className='cleo-logo-window'><i /></div></div>
      <img className='cleo-logo-size' src={src} alt='' draggable={false} />
      <canvas ref={canvas} className='cleo-logo-canvas' />
    </div>
  )
}

/**
 * The Cleo logo as a mark (a menu bar's logo button): the sharp logo, at full brightness. Each time
 * `scanning` turns on, the splash screen's pixelated band of light crosses it once -- the same layers and
 * the same sweep as LogoLoader's indeterminate mode, run a single time -- and `onScanEnd` reports the pass
 * done. `pixels` is a coarse copy of the logo (useCoarsePixels): the splash's 30-column one has less
 * than a pixel per block at button size.
 */
export function LogoMark({ src, pixels = src, scanning, onScanEnd, className = '' }: {
  src: string
  pixels?: string
  scanning: boolean
  onScanEnd?: () => void
  className?: string
}) {
  const style = { '--cleo-logo': `url("${src}")` } as Record<string, string>
  return (
    <div className={`cleo-logo-loader cleo-logo-sweep cleo-logo-mark${scanning ? ' cleo-logo-scanning' : ''} ${className}`}
         style={style as CSSProperties} aria-hidden
         onAnimationEnd={e => { if (e.animationName === 'cleo-logo-sweep') onScanEnd?.() }}>
      <GlassDefs />
      <div className='cleo-logo-glow'><div className='cleo-logo-window'><i /></div></div>
      <div className='cleo-logo-backlight'><i /></div>
      <img className='cleo-logo-size' src={src} alt='' draggable={false} />
      <div className='cleo-logo-rest'><img src={src} alt='' draggable={false} /></div>
      <div className='cleo-logo-window'><img className='cleo-logo-px' src={pixels} alt='' draggable={false} /></div>
      <div className='cleo-logo-light'><i /></div>
    </div>
  )
}

const coarseCache = new Map<string, Promise<string>>()

/** `src` drawn `columns` pixels across (halving down to it, so each pixel averages what it covers). */
function coarsen(src: string, columns: number): Promise<string> {
  const key = `${columns}|${src}`
  let promise = coarseCache.get(key)
  if (!promise) {
    promise = new Promise<string>((resolve, reject) => {
      const img = new Image()
      img.onload = () => {
        let source: CanvasImageSource = img
        let w = img.naturalWidth, h = img.naturalHeight
        while (w / 2 >= columns * 2) {
          const half = document.createElement('canvas')
          half.width = Math.round(w / 2); half.height = Math.round(h / 2)
          half.getContext('2d')!.drawImage(source, 0, 0, half.width, half.height)
          source = half; w = half.width; h = half.height
        }
        const out = document.createElement('canvas')
        out.width = columns
        out.height = Math.max(1, Math.round(columns * img.naturalHeight / img.naturalWidth))
        out.getContext('2d')!.drawImage(source, 0, 0, out.width, out.height)
        resolve(out.toDataURL('image/png'))
      }
      img.onerror = () => reject(new Error(`Could not load ${src}`))
      img.src = src
    })
    coarseCache.set(key, promise)
  }
  return promise
}

/**
 * A copy of the logo at `src` a few pixels across, for LogoMark's band: drawn pixelated over a small
 * logo, it reads as the splash's blocks do over a large one. The logo itself until the copy is ready.
 */
export function useCoarsePixels(src: string, columns = 8): string {
  const [url, setUrl] = useState(src)
  useEffect(() => {
    let live = true
    coarsen(src, columns).then(u => { if (live) setUrl(u) }, () => { /* the sharp logo stands in */ })
    return () => { live = false }
  }, [src, columns])
  return url
}
