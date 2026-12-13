import { useEffect, useRef, useState } from 'react';
import { Button, Collapsable, FileButton, SegmentedControl, Select, Slider, Toggle } from '@cleo/app-kit/ui';
import { PanelBody } from '../../app/workspace';
import { DEFAULT_FACE_SETTINGS, FACE_FILE, faceFoundShare, packFace, type FaceCaptureSettings } from '../face/faceCapture';
import { DEFAULT_LIVE_SETTINGS, type LiveFaceSettings } from '../face/liveFace';
import { motionDuration } from '../motionDoc';
import { newReference } from '../reference/referenceDoc';
import { importVideo } from '../reference/videoImport';
import { putCreatorFile } from '@cleo/app-kit/creatorLibrary';
import { toast } from '@cleo/app-kit/feedback/toastStore';
import { placeFace, withoutFace } from '../face/facePlace';
import { videoTimeOf } from '../reference/referenceDoc';
import { rateLabel } from '../reference/videoDoc';
import { VIDEO_ACCEPT } from '../reference/videoImport';
import { useMotion } from './motionContext';
import { CameraRecorder } from './CameraRecorder';
import { WrinklesFields } from '@cleo/app-kit/materials/editor/WrinklesFields';
import type { CharacterWrinkles } from './useCharacterWrinkles';

// The Face tab: the face's own video (apart from the body's, in the Video tab), shown beside the character's head;
// the face read off it into face curves the motion's clip carries (`jawOpen`, `eyeBlinkLeft` ...), so the
// character's face plays them with the body; how those curves are shaped. The reading is kept beside the clip, so the
// settings reshape it without reading the video again.

type Rest = 'auto' | 'none' | 'frame';

export function FacePanel({ wrinkles }: { wrinkles?: CharacterWrinkles }) {
  return (
    <PanelBody>
      <FaceVideoSection />
      <FaceLiveSection />
      <FaceReadSection />
      <FaceShowSection />
      {wrinkles && <FaceWrinklesSection w={wrinkles} />}
      <FaceExportSection />
    </PanelBody>
  );
}

/**
 * Face ▸ Wrinkles: the character's wrinkle maps (CharacterDoc.face), creasing its skin as the face moves. Picked from
 * its files, uploaded, or made from its face shapes: the region mask baked, the creases generated.
 */
function FaceWrinklesSection({ w }: { w: CharacterWrinkles }) {
  return (
    <Collapsable title='Wrinkles' persistKey='cleo_creator_motion_face_wrinkles'>
      {!w.canWrinkle ? (
        <div className='text-ui-xs text-dim'>This character has no face shapes, so its face cannot wrinkle. A head with face shapes (morph targets) can.</div>
      ) : (
        <WrinklesFields wrinkles={w.wrinkles} onChange={w.set} images={w.images} over={w.over} doc='creator/motion#'
                        actions={(
                          <div className='flex flex-wrap items-center gap-1'>
                            <FileButton size='sm' accept='image/*' disabled={w.busy} title='A wrinkled normal map, in the same layout as the head’s own'
                                        onFiles={files => { if (files[0]) w.upload('normal', files[0]); }}>Upload map…</FileButton>
                            {w.wrinkles && (
                              <FileButton size='sm' accept='image/*' disabled={w.busy} title='A region mask: red, green, blue and alpha each mark a region'
                                          onFiles={files => { if (files[0]) w.upload('mask', files[0]); }}>Upload regions…</FileButton>
                            )}
                            <Button size='sm' disabled={w.busy} onClick={() => void w.make('creases')}
                                    title={w.wrinkles ? 'Make the wrinkled map again from the face shapes, in place of this one' : 'Make a wrinkled map from the face shapes: soft folds where they squeeze the skin'}>
                              {w.wrinkles ? 'Generate again' : 'Generate'}
                            </Button>
                            {w.wrinkles && (
                              <Button size='sm' disabled={w.busy} onClick={() => void w.make('regions')}
                                      title='Bake the region mask from the face shapes: each region where its controls move the skin'>Bake regions</Button>
                            )}
                          </div>
                        )} />
      )}
    </Collapsable>
  );
}

/** Face ▸ Video: which clip the face comes from. */
function FaceVideoSection() {
  const { doc, face, stageTime } = useMotion();
  const r = face.reference;
  const ref = doc.faceReference;
  const [linking, setLinking] = useState(false);
  const [filming, setFilming] = useState(false);
  const link = async (source: File | string | null, at = 0) => {
    setLinking(true);
    try { await face.link(source, at); } finally { setLinking(false); }
  };
  const video = r.video;
  return (
    <Collapsable title='Video' persistKey='cleo_creator_motion_face_video'>
      {ref ? (
        <div className='flex items-center gap-1'>
          <span className='min-w-0 flex-1 truncate text-ui-sm text-fg' title={r.name ?? undefined}>{r.name ?? 'Face video'}</span>
          <FileButton size='sm' accept={VIDEO_ACCEPT} disabled={linking} title='Use another video file for the face instead'
                      onFiles={files => { if (files[0]) void link(files[0]); }}>Replace…</FileButton>
          <Button size='sm' variant='remove' title='Stop using a face video (the clip stays in the library; the face read off it stays on the motion)'
                  onClick={() => void link(null)}>Unlink</Button>
        </div>
      ) : (
        <div className='flex items-center gap-1'>
          <FileButton accept={VIDEO_ACCEPT} disabled={linking} onFiles={files => { if (files[0]) void link(files[0]); }}
                      title='A video of the face: a close-up, lit from the front, reads best. It is kept in the library, under /Video'>
            {linking ? 'Adding…' : 'Load video…'}
          </FileButton>
          <Button disabled={linking || filming} title='Film the face with a camera on this computer'
                  onClick={() => setFilming(true)}>Film…</Button>
        </div>
      )}
      {video && (
        <div className='pt-1 text-ui-xs text-dim tabular-nums'>
          {video.width}×{video.height} · {rateLabel(video.fps)} fps · {video.duration.toFixed(2)} s{video.hasAudio ? ' · sound' : ''}
        </div>
      )}
      {r.busy && <div className='pt-1 text-ui-xs text-muted'>{r.busy}</div>}
      {r.error && <div className='pt-1 text-ui-xs text-danger-fg'>{r.error}</div>}
      <div className='flex items-center gap-1 pt-2'>
        <Select className='flex-1' value='' disabled={!r.library.length || linking}
                title='A clip already in the library (Assets ▸ /Video) for the face'
                onChange={e => { if (e.target.value) void link(e.target.value); }}>
          <option value=''>{r.library.length ? 'From the library…' : 'No clips in the library yet'}</option>
          {r.library.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}
        </Select>
        {ref && (
          <Button size='sm' disabled={linking || filming} title='Film a new face clip with a camera on this computer, in place of this one'
                  onClick={() => setFilming(true)}>Film…</Button>
        )}
      </div>
      {filming && <CameraRecorder onFile={async file => { await link(file, Math.max(0, stageTime())); }} onClose={() => setFilming(false)} />}
    </Collapsable>
  );
}

const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

/**
 * Face ▸ Live: the camera's face drives the character's as it comes; Record films a take from the playhead, the
 * motion playing along, and Stop makes it the face video, its face read already.
 */
function FaceLiveSection() {
  const { doc, setDoc, face, transport, stageTime } = useMotion();
  const live = face.live;
  const l = live.face;
  const [settings, setSettings] = useState<LiveFaceSettings>(() => ({ ...(l?.processor.settings ?? DEFAULT_LIVE_SETTINGS) }));
  const [saving, setSaving] = useState(false);
  const [now, setNow] = useState(0);
  const docRef = useRef(doc);
  docRef.current = doc;
  const startAt = useRef(0);
  useEffect(() => { if (l) l.processor.settings = settings; }, [l, settings]);
  useEffect(() => {
    if (!live.recording) return;
    const id = window.setInterval(() => setNow(performance.now() / 1000), 250);
    return () => window.clearInterval(id);
  }, [live.recording]);

  const record = async () => {
    if (!l) return;
    startAt.current = Math.max(0, stageTime());
    await l.record();
    live.refresh();
    // The motion plays along from the playhead, so the face is acted against the body.
    if (motionDuration(docRef.current) > startAt.current + 0.05) transport.play();
  };
  const stop = async () => {
    if (!l) return;
    transport.pause();
    setSaving(true);
    try {
      const take = await l.stopRecording();
      live.refresh();
      if (!take) return;
      const made = await importVideo(take.file);
      // The scores read while filming are the clip's reading: kept beside it, so it is never read again.
      await putCreatorFile(made.id, { name: FACE_FILE, mime: 'application/octet-stream', blob: packFace(take.reading) });
      const r = newReference(made.id, made.doc.start, made.doc.duration);
      const fref = { ...r, offset: r.offset - startAt.current * r.speed };
      const s = { ...(docRef.current.face?.settings ?? DEFAULT_FACE_SETTINGS), mirror: settings.mirror };
      setDoc(placeFace({ ...docRef.current, faceReference: fref }, take.reading, s, fref), 'Record a face take');
      toast.success(`${made.name} is the face video now, in the library under /Video.`);
    } catch (e) {
      toast.error(String((e as Error)?.message ?? e), { title: 'Could not keep the take' });
    } finally {
      setSaving(false);
    }
  };
  const since = l?.recordingSince ?? null;
  return (
    <Collapsable title='Live' persistKey='cleo_creator_motion_face_live'>
      <div className='flex items-center gap-1'>
        <Button size='sm' disabled={saving || live.recording} active={live.active}
                title={live.active ? 'Stop the camera' : 'The camera on this computer drives the character’s face as you move yours'}
                onClick={() => void (live.active ? live.stop() : live.start())}>{live.active ? 'Stop camera' : 'Start camera'}</Button>
        {live.active && (live.recording
          ? <Button size='sm' disabled={saving} title='Stop: the take becomes the face video, its face read already' onClick={() => void stop()}>{saving ? 'Saving…' : 'Stop'}</Button>
          : <Button size='sm' disabled={saving} title='Film a take from the playhead, the motion playing along' onClick={() => void record()}>Record</Button>)}
        {live.recording && since !== null && (
          <span className='flex items-center gap-1 text-ui-xs text-danger-fg tabular-nums' title='Recording'>
            <span className='inline-block h-2 w-2 rounded-full' style={{ backgroundColor: 'currentColor' }} />{clock(Math.max(0, now - since))}
          </span>
        )}
        <div className='flex-1' />
        {live.active && <span className={live.found ? 'text-ui-xs text-success' : 'text-ui-xs text-warning'}>{live.found ? 'Face found' : 'No face'}</span>}
      </div>
      {live.error && <div className='pt-1 text-ui-xs text-danger-fg'>{live.error}</div>}
      {live.active && (
        <>
          <div className='flex items-center gap-1 pt-1'>
            <span className='w-16 shrink-0 text-ui-sm text-muted'>Rest</span>
            <Button size='sm' variant='ghost' title='Your face as it is now is the face at rest: relax it first' onClick={() => { l?.processor.restNow(); live.refresh(); }}>Rest now</Button>
            <Button size='sm' variant='ghost' active={!l?.processor.restFixed} title='Each channel’s resting value, followed as you go'
                    onClick={() => { l?.processor.restAuto(); live.refresh(); }}>Auto</Button>
          </div>
          <Slider label='Strength' min={0} max={2} step={0.05} readout value={settings.strength} onChange={v => setSettings({ ...settings, strength: v })} />
          <Slider label='Smoothing' min={0} max={1} step={0.05} readout value={settings.smoothing} onChange={v => setSettings({ ...settings, smoothing: v })} />
          <Toggle label='Swap sides' checked={settings.mirror} title='Left for right, when the sides come out swapped'
                  onChange={v => setSettings({ ...settings, mirror: v })} />
        </>
      )}
    </Collapsable>
  );
}

/** Face ▸ Read the face, and the settings that shape what was read. */
function FaceReadSection() {
  const { doc, setDoc, face: source, stageTime } = useMotion();
  const fc = source.capture;
  const ref = doc.faceReference;
  // The document now, for a read that finishes after other edits.
  const docRef = useRef(doc);
  docRef.current = doc;
  const mounted = useRef(true);
  useEffect(() => () => { mounted.current = false; }, []);

  const raw = fc.raw;
  const face = doc.face;
  const busy = fc.progress !== null;
  const found = raw ? faceFoundShare(raw) : 0;
  const settings = face?.settings ?? DEFAULT_FACE_SETTINGS;
  const fromOtherClip = !!face && !!ref && face.videoId !== ref.videoId;
  const moved = !!face && !!ref && !fromOtherClip && (Math.abs(face.offset - ref.offset) > 1e-6 || Math.abs(face.speed - ref.speed) > 1e-9);
  const missesStretch = !!raw && !!ref && (ref.in < raw.from - 1e-3 || ref.out > raw.to + 1e-3);

  const read = async () => {
    if (!ref) return;
    const reading = await fc.capture(ref.in, ref.out);
    const now = docRef.current.faceReference;
    if (!reading || !mounted.current || !now || faceFoundShare(reading) <= 0) return;
    setDoc(placeFace(docRef.current, reading, docRef.current.face?.settings ?? DEFAULT_FACE_SETTINGS, now), 'Read the face');
  };
  const change = (patch: Partial<FaceCaptureSettings>, label: string, key?: string) => {
    if (!raw || !ref) return;
    setDoc(placeFace(doc, raw, { ...settings, ...patch }, ref), label, key);
  };
  const rest: Rest = typeof settings.neutral === 'number' ? 'frame' : settings.neutral;
  const locked = !raw || !ref || fromOtherClip;

  return (
    <Collapsable title='Read' persistKey='cleo_creator_motion_face_read'>
      <div className='flex items-center gap-1'>
        <Button size='sm' disabled={busy || !source.reference.player || !ref}
                title={ref ? 'Read the face on every frame of the clip’s stretch (in to out). The reading is kept with the clip' : 'Pick a face video first'}
                onClick={() => void read()}>{raw ? 'Read again' : 'Read the face'}</Button>
        {busy && <Button size='sm' variant='ghost' title='Stop reading' onClick={fc.cancel}>Stop</Button>}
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
      <Toggle label='Use on this motion' checked={!!face} disabled={!face && (!raw || found <= 0 || !ref)}
              title='The clip carries the face’s curves'
              onChange={on => { if (!on) setDoc(withoutFace(doc), 'Remove the face'); else if (raw && ref) setDoc(placeFace(doc, raw, settings, ref), 'Use the face'); }} />
      {face && (
        <div className={locked ? 'pointer-events-none opacity-50' : undefined} title={locked ? 'Read the face from the face video to change these' : undefined}>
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
              onChange={v => change({ neutral: v === 'frame' && ref ? Math.max(0, videoTimeOf(ref, stageTime())) : v === 'frame' ? 'auto' : v }, 'Face rest', 'faceRest')}
              options={[
                { value: 'auto', label: 'Auto', title: 'Each channel’s quietest values in the clip' },
                { value: 'frame', label: 'This frame', title: 'The face on the frame at the playhead is the face at rest' },
                { value: 'none', label: 'None', title: 'Take nothing off: the tracker’s values as read' },
              ]} />
          </div>
          {moved && (
            <div className='flex items-center gap-1 pt-1 text-ui-xs text-warning'>
              <span className='flex-1'>The face video moved on the timeline since the face was placed.</span>
              <Button size='sm' title='Place the face where the face video is now' onClick={() => change({}, 'Place the face')}>Place again</Button>
            </div>
          )}
        </div>
      )}
    </Collapsable>
  );
}

/** Face ▸ Show: the face video beside the character's head, and its sound. */
function FaceShowSection() {
  const { stage, setStage } = useMotion();
  return (
    <Collapsable title='Show' persistKey='cleo_creator_motion_face_show'>
      <Toggle label='Beside the head' checked={stage.facePicture}
              title='The face video next to the character’s head, in the main view, on the frame of the playhead'
              onChange={v => setStage({ ...stage, facePicture: v })} />
      <div className={stage.facePicture ? undefined : 'pointer-events-none opacity-50'}>
        <Slider label='Size' min={0.8} max={3} step={0.1} readout value={stage.facePictureSize}
                onChange={v => setStage({ ...stage, facePictureSize: v })} />
        <div className='flex items-center gap-1 pt-1'>
          <span className='w-16 shrink-0 text-ui-sm text-muted'>Side</span>
          <SegmentedControl<'auto' | 'left' | 'right'> size='sm' value={stage.facePictureSide} onChange={v => setStage({ ...stage, facePictureSide: v })}
            options={[
              { value: 'auto', label: 'Auto', title: 'The side of the head with more room in the view' },
              { value: 'left', label: 'Left', title: 'Left of the head' },
              { value: 'right', label: 'Right', title: 'Right of the head' },
            ]} />
        </div>
      </div>
      <Toggle label='Sound' checked={stage.faceSound} title='The face video’s sound while the motion plays'
              onChange={v => setStage({ ...stage, faceSound: v })} />
    </Collapsable>
  );
}

/** Face ▸ Export: where the face goes. Studio gets it with the saved motion; a file takes the character with it. */
function FaceExportSection() {
  const { doc, rig, exportGlb, exporting } = useMotion();
  const curves = doc.face?.curves.length ?? 0;
  return (
    <Collapsable title='Export' persistKey='cleo_creator_motion_face_export'>
      <p className='text-ui-sm text-muted'>
        {curves
          ? `Saved as an asset, the motion reaches Studio with its face: in its own clip as well, named after the motion with “ face” added, for a face to play alone (${curves} curves).`
          : 'No face on this motion yet: read one off a face video, or record one live.'}
      </p>
      <Button size='sm' disabled={!rig || exporting} onClick={exportGlb}
              title='The character with this motion, its face included, as one .glb: opens in a 3D package, a viewer or Studio'>
        Download animated character (.glb)
      </Button>
    </Collapsable>
  );
}
