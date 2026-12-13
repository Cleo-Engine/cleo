import { useEffect, useRef, type MutableRefObject } from 'react';
import { mat4, vec3 } from 'gl-matrix';
import type { Camera } from 'cleo';
import { projectToScreen } from 'cleo/core/uiLayout';
import type { ReferencePlayer } from '../reference/referencePlayer';
import type { MotionStage } from './motionStage';

// The face video beside the character's head (Face ▸ Show), in the main view: never behind the character, the
// way the body's video is. Every frame the face's place in the scene (MotionStage.faceWorld) is projected through
// the main view's camera; the picture stands to the side of the head with more room (or the side asked for), as
// tall as `size` heads on screen, within 120..420 pixels, a short line from it to the face. It shows the face
// clip's frame of the playhead, or the camera while Live is on. It never takes the pointer.

export interface FacePictureProps {
  stage: MutableRefObject<MotionStage | null>;
  /** The main view's camera. */
  camera: () => Camera | null;
  /** The main view within this overlay's box (CSS pixels from its top left); null: the whole box. */
  view?: () => { x: number; y: number; w: number; h: number } | null;
  /** The face clip's player, or null. */
  player: ReferencePlayer | null;
  /** The camera's picture while Live is on: drawn instead of the clip. */
  live: HTMLVideoElement | null;
  /** Show the live picture as a mirror (it is filmed as the camera sees it). */
  liveMirror?: boolean;
  visible: boolean;
  /** Heads tall. */
  size: number;
  side: 'auto' | 'left' | 'right';
}

const MIN_H = 120, MAX_H = 420, GAP = 14;
const VP = mat4.create();
const TOP = vec3.create();

export function FacePicture({ stage, camera, view, player, live, liveMirror = true, visible, size, side }: FacePictureProps) {
  const root = useRef<HTMLDivElement>(null);
  const frame = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const line = useRef<SVGLineElement>(null);
  const props = useRef({ camera, view, player, live, liveMirror, visible, size, side });
  props.current = { camera, view, player, live, liveMirror, visible, size, side };

  useEffect(() => {
    let raf = 0;
    let drawnVersion = -1;
    const tick = () => {
      raf = requestAnimationFrame(tick);
      const p = props.current, el = root.current, box = frame.current, c = canvas.current, ln = line.current;
      if (!el || !box || !c || !ln) return;
      // What to show: the live camera, or the clip's frame (none yet: nothing).
      const shown = p.live && p.live.readyState >= 2 && p.live.videoWidth ? { src: p.live as CanvasImageSource, w: p.live.videoWidth, h: p.live.videoHeight, version: -2, mirror: !!p.liveMirror }
        : p.player?.current ? { src: p.player.current.canvas as CanvasImageSource, w: p.player.current.width, h: p.player.current.height, version: p.player.current.version, mirror: false }
        : null;
      const face = stage.current?.faceWorld();
      const cam = p.camera();
      const r = el.getBoundingClientRect();
      const v = p.view?.() ?? { x: 0, y: 0, w: r.width, h: r.height };
      const off = () => { box.style.display = 'none'; ln.style.display = 'none'; };
      if (!p.visible || !shown || !face || !cam || v.w < 50 || v.h < 50) { off(); return; }
      mat4.multiply(VP, cam.projectionMatrix, cam.viewMatrix);
      const at = projectToScreen(VP, face.at, v.w, v.h);
      vec3.set(TOP, face.at[0], face.at[1] + face.height / 2, face.at[2]);
      const top = projectToScreen(VP, TOP, v.w, v.h);
      if (!at.inFront || !top.inFront) { off(); return; }
      const headH = Math.max(8, Math.abs(at.y - top.y) * 2);
      const h = Math.min(MAX_H, Math.max(MIN_H, headH * p.size), v.h - 2 * GAP);
      const w = h * (shown.w / Math.max(1, shown.h));
      const right = p.side === 'right' || (p.side === 'auto' && at.x < v.w / 2);
      const reach = headH * 0.55 + GAP;
      let x = right ? at.x + reach : at.x - reach - w;
      let y = at.y - h / 2;
      x = Math.min(Math.max(GAP, x), v.w - w - GAP);
      y = Math.min(Math.max(GAP, y), v.h - h - GAP);
      box.style.display = 'block';
      box.style.left = `${v.x + x}px`; box.style.top = `${v.y + y}px`;
      box.style.width = `${w}px`; box.style.height = `${h}px`;
      // The line from the picture's near edge to the face.
      ln.style.display = 'block';
      ln.setAttribute('x1', String(v.x + (right ? x : x + w))); ln.setAttribute('y1', String(v.y + y + h / 2));
      ln.setAttribute('x2', String(v.x + at.x + (right ? reach - GAP : GAP - reach) * 0.4)); ln.setAttribute('y2', String(v.y + at.y));
      // The picture: redrawn when the frame changes (every frame while live).
      const cw = Math.round(w * devicePixelRatio), ch = Math.round(h * devicePixelRatio);
      if (c.width !== cw || c.height !== ch) { c.width = cw; c.height = ch; drawnVersion = -1; }
      if (shown.version === -2 || shown.version !== drawnVersion) {
        const ctx = c.getContext('2d');
        if (ctx) {
          ctx.save();
          if (shown.mirror) { ctx.translate(cw, 0); ctx.scale(-1, 1); }
          ctx.drawImage(shown.src, 0, 0, cw, ch);
          ctx.restore();
        }
        drawnVersion = shown.version;
      }
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [stage]);

  return (
    <div ref={root} className='pointer-events-none absolute inset-0 overflow-hidden' data-cleo-face-picture=''>
      <svg className='absolute inset-0 h-full w-full'>
        <line ref={line} stroke='currentColor' strokeWidth={1.5} strokeDasharray='4 3' className='text-primary' style={{ display: 'none' }} />
      </svg>
      <div ref={frame} className='absolute overflow-hidden rounded-md border-2 border-primary/80 bg-black shadow-lg' style={{ display: 'none' }}>
        <canvas ref={canvas} className='block h-full w-full' />
      </div>
    </div>
  );
}
