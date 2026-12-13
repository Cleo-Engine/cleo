import { useEffect, useState, type ReactNode, type RefObject } from 'react';
import { Button, FileButton, SegmentedControl, Toggle } from '@cleo/app-kit/ui';
import { toast } from '@cleo/app-kit/feedback/toastStore';
import { classifyImport, importFiles } from '../../core/creatorImports';
import { RIGGED_ACCEPT } from '../../core/riggedImport';
import { VIDEO_ACCEPT } from '../reference/videoImport';

// The small things the Motion Creator lays over its viewport: the start card, the hint along the bottom,
// the question after a hips drag, and the drop target for files.

const START_KEY = 'cleo_creator_motion_start_seen';

/**
 * The start card, until it is dismissed or the figure is first posed: the three steps of the happy path,
 * each a button that does it (or a file dropped anywhere on the viewport).
 */
export function MotionStart({ show, character, video, onDone }: {
  show: boolean;
  /** The subject's name, when it is not the mannequin. */
  character: string | null;
  /** The reference video's name, when there is one. */
  video: string | null;
  onDone?: () => void;
}) {
  const [seen, setSeen] = useState(() => localStorage.getItem(START_KEY) === '1');
  if (seen || !show) return null;
  const dismiss = () => { try { localStorage.setItem(START_KEY, '1'); } catch { /* quota */ } setSeen(true); onDone?.(); };
  const step = (n: number, done: boolean, title: string, body: ReactNode) => (
    <div className='flex gap-2'>
      <span className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-ui-xs ${done ? 'bg-accent/30 text-accent-fg' : 'bg-control text-muted'}`}>{n}</span>
      <div className='min-w-0'>
        <div className='text-ui-sm text-fg'>{title}</div>
        <div className='text-ui-xs text-muted'>{body}</div>
      </div>
    </div>
  );
  return (
    <div data-cleo-overlay className='absolute left-2 top-10 z-20 w-[340px] rounded-md border border-border bg-surface-raised/95 p-3 shadow-lg'>
      <div className='flex flex-col gap-2'>
        {step(1, !!character, character ? `Posing ${character}` : 'Your character', <>
          <span>Drop a .glb, .gltf or .fbx on the viewport (rigged, or not yet: the Rig tab rigs it), or </span>
          <FileButton size='sm' variant='ghost' multiple accept={RIGGED_ACCEPT} className='h-5 px-1 align-baseline'
                      onFiles={files => void importFiles(files)}>import one</FileButton>
          <span>. Or keep the mannequin.</span>
        </>)}
        {step(2, !!video, video ? `Over ${video}` : 'A reference video (optional)', <>
          <span>Drop a video to pose over, frame by frame, or </span>
          <FileButton size='sm' variant='ghost' accept={VIDEO_ACCEPT} className='h-5 px-1 align-baseline'
                      onFiles={files => void importFiles(files)}>choose one</FileButton>
          <span>.</span>
        </>)}
        {step(3, false, 'Pose it like an action figure', 'Drag a hand, a foot, the head or the hips. Move the playhead and pose again: each pose is a key.')}
      </div>
      <div className='flex justify-end pt-2'>
        <Button size='sm' onClick={dismiss}>Got it</Button>
      </div>
    </div>
  );
}

/** One line along the bottom of the viewport: what can be done from here. */
export function HintStrip({ text }: { text: string | null }) {
  if (!text) return null;
  return (
    <div className='pointer-events-none absolute bottom-2 left-1/2 z-10 -translate-x-1/2 whitespace-nowrap rounded bg-surface/80 px-2 py-0.5 text-ui-xs text-muted'>
      {text}
    </div>
  );
}

/**
 * After a hips drag, with a foot not pinned: were the feet meant to stay planted (a crouch, a lean) or to come
 * along (the whole figure moved)? Switching re-poses the same drag. "Always" stops the question.
 */
export function HipsPrompt({ choice, onChoose, onAlways, onClose }: {
  choice: 'planted' | 'body';
  onChoose: (c: 'planted' | 'body') => void;
  onAlways: (c: 'planted' | 'body') => void;
  onClose: () => void;
}) {
  const [always, setAlways] = useState(false);
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [onClose]);
  return (
    <div data-cleo-overlay className='absolute bottom-9 left-1/2 z-20 flex -translate-x-1/2 items-center gap-2 rounded-md border border-border bg-surface-raised/95 px-2 py-1 shadow-lg'>
      <span className='text-ui-sm text-muted'>The feet</span>
      <SegmentedControl<'planted' | 'body'> size='sm' value={choice} onChange={c => { onChoose(c); if (always) onAlways(c); }}
        options={[{ value: 'planted', label: 'Stay planted', title: 'The hips moved over the feet: a crouch, a lean, a shift of weight' },
                  { value: 'body', label: 'Move with the body', title: 'The whole figure moved, feet and all' }]} />
      <Toggle label='Always' checked={always} onChange={v => { setAlways(v); if (v) onAlways(choice); }} />
      <Button size='sm' variant='ghost' onClick={onClose}>Done</Button>
    </div>
  );
}

/** The Studio model a character was made from changed there: update it, or not now (asked again on its next change). */
export function StudioChangedBar({ name, busy, onUpdate, onDismiss }: { name: string; busy: boolean; onUpdate: () => void; onDismiss: () => void }) {
  return (
    <div data-cleo-overlay className='absolute left-1/2 top-2 z-20 flex -translate-x-1/2 items-center gap-2 rounded-md border border-border bg-surface-raised/95 px-2 py-1 shadow-lg'>
      <span className='text-ui-sm text-fg'>{name} changed in Studio.</span>
      <Button size='sm' variant='primary' disabled={busy} onClick={onUpdate}
              title='Write the model anew from Studio; its clips, materials and face are kept'>{busy ? 'Updating…' : 'Update'}</Button>
      <Button size='sm' variant='ghost' disabled={busy} onClick={onDismiss} title='Keep it as it is; asked again when the model next changes'>Not now</Button>
    </div>
  );
}

/**
 * Files dropped on the viewport: a model becomes the character (to rig, if it is static), a video the reference
 * (core/creatorImports.ts). Only drags that carry files are taken; a pose dragged from the Library is left
 * to the timeline. Returns whether files are being dragged over it (for the drop outline).
 */
export function useViewportDrop(viewportRef: RefObject<HTMLDivElement>): boolean {
  const [over, setOver] = useState(false);
  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return;
    let depth = 0;
    const hasFiles = (e: DragEvent) => !!e.dataTransfer && Array.from(e.dataTransfer.types).includes('Files');
    const enter = (e: DragEvent) => { if (!hasFiles(e)) return; depth++; setOver(true); };
    const leave = (e: DragEvent) => { if (!hasFiles(e)) return; depth = Math.max(0, depth - 1); if (!depth) setOver(false); };
    const overFn = (e: DragEvent) => { if (!hasFiles(e)) return; e.preventDefault(); if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy'; };
    const drop = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      depth = 0;
      setOver(false);
      const files = Array.from(e.dataTransfer?.files ?? []);
      const c = classifyImport(files);
      if (!c.kind) { toast.info(c.reason); return; }
      void importFiles(files);
    };
    el.addEventListener('dragenter', enter);
    el.addEventListener('dragleave', leave);
    el.addEventListener('dragover', overFn);
    el.addEventListener('drop', drop);
    return () => {
      el.removeEventListener('dragenter', enter);
      el.removeEventListener('dragleave', leave);
      el.removeEventListener('dragover', overFn);
      el.removeEventListener('drop', drop);
    };
  }, [viewportRef]);
  return over;
}

/** The outline shown while files are dragged over the viewport. */
export function DropOutline({ show }: { show: boolean }) {
  if (!show) return null;
  return (
    <div className='pointer-events-none absolute inset-2 z-30 flex items-center justify-center rounded-lg border-2 border-dashed border-accent bg-accent/10'>
      <span className='rounded bg-surface/90 px-3 py-1.5 text-ui text-fg'>Drop a model to pose (or rig) it, or a video to pose over</span>
    </div>
  );
}
