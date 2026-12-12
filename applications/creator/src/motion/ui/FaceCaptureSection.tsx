import { useEffect, useRef } from 'react';
import { Button, Collapsable, SegmentedControl, Slider, Toggle } from '@cleo/app-kit/ui';
import {
  DEFAULT_FACE_SETTINGS, faceCurves, faceFoundShare, type FaceCaptureRaw, type FaceCaptureSettings,
} from '../face/faceCapture';
import { motionDuration, newId, type MotionDoc } from '../motionDoc';
import { referenceSpan, videoTimeOf } from '../reference/referenceDoc';
import { useMotion } from './motionContext';

// Reference ▸ Face: the face in the clip read into face control curves (`jawOpen`, `eyeBlinkLeft` ...) that the
// motion's clip carries, so the character's face plays them with the body. The reading is kept beside the clip;
// the settings reshape it without reading the video again.

type Rest = 'auto' | 'none' | 'frame';

export function FaceCaptureSection() {
  const { doc, setDoc, faceCapture: fc, reference: r, stageTime } = useMotion();
  const ref = doc.reference;
  // The document now, for a read that finishes after other edits.
  const docRef = useRef(doc);
  docRef.current = doc;
  const mounted = useRef(true);
  useEffect(() => () => { mounted.current = false; }, []);
  if (!ref) return null;

  const raw = fc.raw;
  const face = doc.face;
  const busy = fc.progress !== null;
  const found = raw ? faceFoundShare(raw) : 0;
  const settings = face?.settings ?? DEFAULT_FACE_SETTINGS;
  const fromOtherClip = !!face && face.videoId !== ref.videoId;
  const moved = !!face && !fromOtherClip && (Math.abs(face.offset - ref.offset) > 1e-6 || Math.abs(face.speed - ref.speed) > 1e-9);
  const missesStretch = !!raw && (ref.in < raw.from - 1e-3 || ref.out > raw.to + 1e-3);

  /** The motion with the face placed on it under `s`. A motion of one key takes the face's length. */
  const placed = (d: MotionDoc, reading: FaceCaptureRaw, s: FaceCaptureSettings): MotionDoc => {
    let next = d;
    const end = referenceSpan(ref).end;
    if (motionDuration(d) <= 0 && end > 0 && d.keys.length) {
      const last = d.keys[d.keys.length - 1];
      next = { ...d, keys: [...d.keys, { ...last, id: newId(), time: end }] };
    }
    const curves = faceCurves(reading, s, { offset: ref.offset, speed: ref.speed, length: motionDuration(next) });
    return { ...next, face: { videoId: ref.videoId, settings: s, offset: ref.offset, speed: ref.speed, curves } };
  };
  const without = (d: MotionDoc): MotionDoc => { const { face: _, ...rest } = d; return rest; };

  const read = async () => {
    const reading = await fc.capture(ref.in, ref.out);
    if (!reading || !mounted.current || faceFoundShare(reading) <= 0) return;
    setDoc(placed(docRef.current, reading, docRef.current.face?.settings ?? DEFAULT_FACE_SETTINGS), 'Read the face');
  };
  const change = (patch: Partial<FaceCaptureSettings>, label: string, key?: string) => {
    if (!raw) return;
    setDoc(placed(doc, raw, { ...settings, ...patch }), label, key);
  };
  const rest: Rest = typeof settings.neutral === 'number' ? 'frame' : settings.neutral;
  const locked = !raw || fromOtherClip;

  return (
    <Collapsable title='Face' persistKey='cleo_creator_motion_ref_face'>
      <div className='flex items-center gap-1'>
        <Button size='sm' disabled={busy || !r.player}
                title='Read the face on every frame of the clip’s stretch (in to out). The reading is kept with the clip'
                onClick={() => void read()}>{raw ? 'Read again' : 'Read the face'}</Button>
        {busy && <Button size='sm' variant='ghost' title='Stop reading' onClick={fc.cancel}>Stop</Button>}
        <div className='flex-1' />
        {busy && <span className='text-ui-xs text-muted tabular-nums'>{Math.round((fc.progress ?? 0) * 100)}%</span>}
      </div>
      {fc.error && <div className='pt-1 text-ui-xs text-danger-fg'>{fc.error}</div>}
      {raw && !busy && (
        <div className='pt-1 text-ui-xs text-dim tabular-nums'>
          Face found on {Math.round(found * 100)}% of {raw.times.length} frames{face && !fromOtherClip ? ` · ${face.curves.length} channels move` : ''}
        </div>
      )}
      {raw && !busy && found <= 0 && <div className='pt-1 text-ui-xs text-warning'>No face was found in this clip: try a closer shot of the face.</div>}
      {missesStretch && !busy && <div className='pt-1 text-ui-xs text-warning'>The clip’s stretch reaches past what was read: read it again to cover it.</div>}
      {fromOtherClip && <div className='pt-1 text-ui-xs text-warning'>This motion’s face was read from another clip: read this one to replace it.</div>}
      <Toggle label='Use on this motion' checked={!!face} disabled={!face && (!raw || found <= 0)}
              title='The clip carries the face’s curves'
              onChange={on => { if (!on) setDoc(without(doc), 'Remove the face'); else if (raw) setDoc(placed(doc, raw, settings), 'Use the face'); }} />
      {face && (
        <div className={locked ? 'pointer-events-none opacity-50' : undefined} title={locked ? 'Read the face from this clip to change these' : undefined}>
          <Slider label='Strength' min={0} max={2} step={0.05} readout value={settings.strength}
                  onChange={v => change({ strength: v }, 'Face strength', 'faceStrength')} />
          <Slider label='Smoothing' min={0} max={1} step={0.05} readout value={settings.smoothing}
                  onChange={v => change({ smoothing: v }, 'Face smoothing', 'faceSmoothing')} />
          <Slider label='Detail' min={0} max={1} step={0.05} readout value={settings.detail}
                  onChange={v => change({ detail: v }, 'Face detail', 'faceDetail')} />
          <Toggle label='Swap sides' checked={settings.mirror}
                  title='Left for right: for a mirrored (selfie) recording, or when the sides come out swapped'
                  onChange={v => change({ mirror: v }, 'Face sides', 'faceMirror')} />
          <div className='flex items-center gap-1 pt-1' title='The face at rest, taken off every channel'>
            <span className='w-16 shrink-0 text-ui-sm text-muted'>Rest</span>
            <SegmentedControl<Rest> size='sm' value={rest}
              onChange={v => change({ neutral: v === 'frame' ? Math.max(0, videoTimeOf(ref, stageTime())) : v }, 'Face rest', 'faceRest')}
              options={[
                { value: 'auto', label: 'Auto', title: 'Each channel’s quietest values in the clip' },
                { value: 'frame', label: 'This frame', title: 'The face on the frame at the playhead is the face at rest' },
                { value: 'none', label: 'None', title: 'Take nothing off: the tracker’s values as read' },
              ]} />
          </div>
          {moved && (
            <div className='flex items-center gap-1 pt-1 text-ui-xs text-warning'>
              <span className='flex-1'>The clip moved on the timeline since the face was placed.</span>
              <Button size='sm' title='Place the face where the clip is now' onClick={() => change({}, 'Place the face')}>Place again</Button>
            </div>
          )}
        </div>
      )}
    </Collapsable>
  );
}
