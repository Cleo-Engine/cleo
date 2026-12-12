import { useState } from 'react';
import { Button, Collapsable, FileButton, LinkIcon, NumberInput, SegmentedControl, Select, Slider, Toggle } from '@cleo/app-kit/ui';
import { PanelBody } from '../../app/workspace';
import { referenceSpan, videoFrameAt, videoTimeOf } from '../reference/referenceDoc';
import { rateLabel } from '../reference/videoDoc';
import { VIDEO_ACCEPT } from '../reference/videoImport';
import { useMotion } from './motionContext';
import { ReferenceCameraSections } from './ReferenceCameraSections';
import { FaceCaptureSection } from './FaceCaptureSection';
import { CameraRecorder } from './CameraRecorder';
import { footContacts, isFootPart, isStale, partColor, partOfBone, type TrackDoc } from '../reference/tracks';
import type { ReferenceMode } from './motionStage';

// The Video tab: a video the motion is made against, drawn over the viewport so the figure can be posed onto
// it frame by frame. Up front: the clip (a new file, or one already in the library under /Video), how
// see-through it is, mirrored or not, its sound; then the links between the figure's joints and the video
// (Map mode, tracking them, fitting the figure to them). Under Advanced: lining its time up with the motion's
// (offset, the rate it was filmed at, in and out), how it is drawn, the clip's analysis, and matching the
// stage camera to the one that filmed it.

const PROXIES = [[480, '480 px'], [720, '720 px'], [1080, '1080 px'], [0, 'Full size']] as const;

export function ReferencePanel() {
  const {
    doc, setDoc, reference: r, linkVideo, setReference, stage, setStage, transport, stageTime, view,
  } = useMotion();
  const [linking, setLinking] = useState(false);
  const [filming, setFilming] = useState(false);
  const ref = doc.reference;
  const video = r.video;
  const link = async (source: File | string | null) => {
    setLinking(true);
    try { await linkVideo(source); } finally { setLinking(false); }
  };

  const libraryPicker = (
    <Select className='flex-1' value='' disabled={!r.library.length || linking}
            title='A clip already in the library (Assets ▸ /Video)'
            onChange={e => { if (e.target.value) void link(e.target.value); }}>
      <option value=''>{r.library.length ? 'From the library…' : 'No clips in the library yet'}</option>
      {r.library.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}
    </Select>
  );

  if (!ref) {
    return (
      <PanelBody>
        <Collapsable title='Video' persistKey='cleo_creator_motion_ref_video'>
          <div className='pb-2 text-ui-sm text-muted'>
            Film or find the action, then pose the figure over it: the video sits on top of the viewport and plays
            with the motion, frame for frame. You can also drop a video on the viewport.
          </div>
          <div className='flex items-center gap-1'>
            <FileButton accept={VIDEO_ACCEPT} disabled={linking} onFiles={files => { if (files[0]) void link(files[0]); }}
                        title='An .mp4, .mov or .webm (H.264, HEVC, VP9 or AV1). It is kept in the library, under /Video'>
              {linking ? 'Adding…' : 'Load video…'}
            </FileButton>
            <Button disabled={linking || filming} title='Film a clip with a camera on this computer (a face close-up for Face, or the action itself)'
                    onClick={() => setFilming(true)}>Film…</Button>
            {libraryPicker}
          </div>
          {filming && <CameraRecorder onFile={file => link(file)} onClose={() => setFilming(false)} />}
        </Collapsable>
      </PanelBody>
    );
  }

  const span = referenceSpan(ref);
  const filmedAt = video ? video.fps * ref.speed : 0;
  const t = stageTime();
  const frame = r.timestamps ? videoFrameAt(ref, r.timestamps, t) : null;
  const realFps = filmedAt;
  const fpsMatches = realFps > 0 && Math.abs(doc.fps - Math.round(realFps * 1000) / 1000) < 1e-3;

  return (
    <PanelBody>
      <Collapsable title='Video' persistKey='cleo_creator_motion_ref_video'>
        <div className='flex items-center gap-1'>
          <span className='min-w-0 flex-1 truncate text-ui-sm text-fg' title={r.name ?? undefined}>{r.name ?? 'Reference'}</span>
          <FileButton size='sm' accept={VIDEO_ACCEPT} disabled={linking} title='Use another video file instead'
                      onFiles={files => { if (files[0]) void link(files[0]); }}>Replace…</FileButton>
          <Button size='sm' disabled={linking || filming} title='Film a new clip with a camera on this computer, in place of this one'
                  onClick={() => setFilming(true)}>Film…</Button>
          <Button size='sm' variant='remove' title='Stop using a reference (the clip stays in the library)' onClick={() => void link(null)}>Unlink</Button>
        </div>
        {video && (
          <div className='pt-1 text-ui-xs text-dim tabular-nums'>
            {video.width}×{video.height} · {rateLabel(video.fps)} fps{r.vfr ? ' (variable)' : ''} · {video.duration.toFixed(2)} s
            {video.codec ? ` · ${video.codec}` : ''}{video.hasAudio ? ' · sound' : ''}
          </div>
        )}
        {r.vfr && <div className='pt-1 text-ui-xs text-warning'>Its frames are unevenly spaced (a phone’s variable frame rate): each is placed at its own time.</div>}
        {r.busy && <div className='pt-1 text-ui-xs text-muted'>{r.busy}</div>}
        {r.error && <div className='pt-1 text-ui-xs text-danger-fg'>{r.error}</div>}
        <div className='flex items-center gap-1 pt-2'>{libraryPicker}</div>
        {filming && <CameraRecorder onFile={file => link(file)} onClose={() => setFilming(false)} />}
      </Collapsable>

      <Collapsable title='Display' persistKey='cleo_creator_motion_ref_display'>
        <SegmentedControl<ReferenceMode> size='sm' value={stage.refMode} onChange={v => setStage({ ...stage, refMode: v })}
          options={[
            { value: 'over', label: 'On top', title: 'The video over the 3D view, see-through: pose the figure onto it' },
            { value: 'behind', label: 'Behind', title: 'The video behind the character, where no geometry is (the floor is hidden)' },
            { value: 'off', label: 'Hidden', title: 'Hide the video' },
          ]} />
        <div className={stage.refMode !== 'over' || stage.refDifference ? 'pointer-events-none opacity-50' : undefined}>
          <Slider label='Opacity' min={0.05} max={1} step={0.01} readout value={stage.refOpacity} onChange={v => setStage({ ...stage, refOpacity: v })} />
        </div>
        <Toggle label='Mirror' checked={stage.refFlip} onChange={v => setStage({ ...stage, refFlip: v })} />
        <Toggle label='Difference' checked={stage.refDifference} disabled={stage.refMode !== 'over'} onChange={v => setStage({ ...stage, refDifference: v })} />
        <Toggle label='Sound' checked={stage.refSound} disabled={!video?.hasAudio} onChange={v => setStage({ ...stage, refSound: v })} />
      </Collapsable>

      <TrackingSection />

      <FaceCaptureSection />

      <Collapsable title='Advanced' persistKey='cleo_creator_motion_ref_advanced' defaultOpen={false}>
      <Collapsable title='Timing' persistKey='cleo_creator_motion_ref_timing'>
        <Row label='Filmed at' title='The rate the camera filmed at: higher than the file’s for slow motion (a phone’s 240 fps clip plays at 30). The motion runs at real speed.'>
          <NumberInput className='w-20' value={Math.round(filmedAt * 1000) / 1000} step={1} disabled={!video}
                       onChange={v => video && v > 0 && setReference({ ...ref, speed: v / video.fps })} />
          <span className='text-ui-xs text-dim'>fps</span>
          {video && ref.speed !== 1 && <Button size='sm' variant='ghost' title='Filmed at the rate it plays at' onClick={() => setReference({ ...ref, speed: 1 })}>Real speed</Button>}
        </Row>
        <Row label='Offset' title='The video’s time at the motion’s start, seconds. Drag the Video lane on the Timeline to slide it.'>
          <NumberInput className='w-20' value={Math.round(ref.offset * 1000) / 1000} step={1 / Math.max(1, video?.fps ?? 30)}
                       onChange={v => setReference({ ...ref, offset: v })} />
          <span className='text-ui-xs text-dim'>s</span>
          <Button size='sm' variant='ghost' title='The frame at the playhead starts the motion'
                  onClick={() => { setReference({ ...ref, offset: videoTimeOf(ref, t) }); transport.seek(0); }}>Start here</Button>
        </Row>
        <Row label='In · out' title='The stretch of the video used, in its own seconds. Drag the Video lane’s ends to trim it.'>
          <NumberInput className='w-16' value={Math.round(ref.in * 1000) / 1000} step={0.04}
                       onChange={v => setReference({ ...ref, in: Math.min(ref.out - 0.04, Math.max(video?.start ?? 0, v)) })} />
          <NumberInput className='w-16' value={Math.round(ref.out * 1000) / 1000} step={0.04}
                       onChange={v => setReference({ ...ref, out: Math.max(ref.in + 0.04, Math.min((video?.start ?? 0) + (video?.duration ?? Infinity), v)) })} />
          <Button size='sm' variant='ghost' title='Trim to the playhead: the video starts or ends at the frame shown'
                  onClick={() => { const v = videoTimeOf(ref, t); setReference(v - ref.in < ref.out - v ? { ...ref, in: Math.min(v, ref.out - 0.04) } : { ...ref, out: Math.max(v, ref.in + 0.04) }); }}>Trim here</Button>
        </Row>
        <div className='pt-1 text-ui-xs text-dim tabular-nums'>
          On the timeline from {span.start.toFixed(2)} s to {span.end.toFixed(2)} s
          {frame !== null && view !== 'clip' ? ` · frame ${frame + 1}` : ''}
        </div>
        <Row label='Motion' title='The motion’s bake rate against the video’s real-time rate'>
          <span className='text-ui-xs text-muted tabular-nums'>{rateLabel(doc.fps)} fps</span>
          <Button size='sm' disabled={!video || fpsMatches} title={video ? `Bake the motion at the video’s real-time rate, ${rateLabel(Math.round(realFps * 1000) / 1000)} fps` : undefined}
                  onClick={() => setDoc({ ...doc, fps: Math.min(240, Math.max(10, Math.round(realFps * 1000) / 1000)) }, 'Frame rate')}>Match video</Button>
        </Row>
        <Toggle label='Keys snap to the video’s frames' checked={stage.refSnap} onChange={v => setStage({ ...stage, refSnap: v })} />
      </Collapsable>

      <Collapsable title='Picture' persistKey='cleo_creator_motion_ref_picture'>
        <Toggle label='Film gate' checked={stage.refGate} onChange={v => setStage({ ...stage, refGate: v })} />
        <Row label='Decode at' title='The width the video is decoded at for the viewport: smaller plays a 4K clip smoothly'>
          <Select className='w-28' value={String(stage.refProxy)} onChange={e => setStage({ ...stage, refProxy: Number(e.target.value) })}>
            {PROXIES.map(([w, label]) => <option key={w} value={w}>{label}</option>)}
          </Select>
        </Row>
      </Collapsable>

      <AnalysisSection />

      <ReferenceCameraSections />

      </Collapsable>
    </PanelBody>
  );
}

/** Reference ▸ Analysis: the classical computer vision over the whole clip, and what it offers. */
function AnalysisSection() {
  const { reference: r, analysisView: a, addKeysAtCandidates, stage, setStage, rig, lookThrough } = useMotion();
  const busy = r.analyzing !== null;
  const frames = r.analysis?.times.length ?? 0;
  return (
    <Collapsable title='Analysis' persistKey='cleo_creator_motion_ref_analysis'>
      <div className='pb-1 text-ui-xs text-dim'>
        Reads the whole clip for where the action holds and turns (key poses), held frames, cuts, and the moving subject.
      </div>
      <div className='flex items-center gap-1'>
        <Button size='sm' disabled={busy || !r.player} onClick={() => void r.analyze()}
                title='Read the clip frame by frame (in the background): it is kept with the clip'>{r.analysis ? 'Analyze again' : 'Analyze'}</Button>
        {busy && (<>
          <div className='h-1.5 min-w-0 flex-1 overflow-hidden rounded bg-surface'>
            <div className='h-full bg-primary' style={{ width: `${Math.round((r.analyzing ?? 0) * 100)}%` }} />
          </div>
          <Button size='sm' variant='ghost' onClick={r.cancelAnalysis}>Cancel</Button>
        </>)}
      </div>
      {a && (<>
        <div className='pt-1 text-ui-xs text-dim tabular-nums'>
          {frames} frames · {a.candidates.length} key candidate{a.candidates.length === 1 ? '' : 's'}
          {a.onEvery > 1 ? ` · animated on ${a.onEvery === 2 ? 'twos' : a.onEvery === 3 ? 'threes' : `${a.onEvery}s`}` : ''}
          {a.cuts.length ? ` · ${a.cuts.length} cut${a.cuts.length === 1 ? '' : 's'}` : ''}
        </div>
        {a.cameraMoves && <div className='pt-1 text-ui-xs text-warning'>The camera moves in this clip: the subject is found against a still background, so its box is unreliable.</div>}
        <Slider label='Key sensitivity' min={0} max={1} step={0.05} readout value={stage.refKeySensitivity}
                onChange={v => setStage({ ...stage, refKeySensitivity: v })} />
        <Button size='sm' disabled={!rig || !a.candidates.length} title='A key with a pose from the motion at every candidate: pose each against its frame'
                onClick={addKeysAtCandidates}>Add keys at candidates</Button>
        <div className='pt-2 text-ui-sm text-muted'>Subject</div>
        <Toggle label='Show its box' checked={stage.refShowBox} onChange={v => setStage({ ...stage, refShowBox: v })} />
        <div className='flex items-center gap-1 pt-1' title={lookThrough || stage.refMode !== 'over' ? 'Cropping is for the Over display, not while looking through' : undefined}>
          <span className='w-16 shrink-0 text-ui-sm text-muted'>Crop</span>
          <SegmentedControl<'none' | 'union' | 'follow'> size='sm' value={stage.refCrop} onChange={v => setStage({ ...stage, refCrop: v })}
            options={[
              { value: 'none', label: 'Whole', title: 'The whole frame' },
              { value: 'union', label: 'Subject', title: 'Zoomed onto everywhere the subject goes: still' },
              { value: 'follow', label: 'Follow', title: 'Zoomed onto the subject, following it' },
            ]} />
        </div>
      </>)}
    </Collapsable>
  );
}

/**
 * Video ▸ Tracking: the links between the figure's joints and points on the video -- made in Map mode (or one
 * at a time here), followed through the clip, and what they are for: fitting the figure, planting its feet.
 */
function TrackingSection() {
  const {
    reference: r, rig, handles, showTracks, setShowTracks, trackPart, setTrackPart, placingTrack, setPlacingTrack, suggestions, suggestPoints,
    plantFeet, doc, linkLabel, setTrackPartOf, removeTrack, mapMode, setMapMode, fitFrame, fitKeys, stage, setStage,
  } = useMotion();
  const tracks = r.tracks.tracks;
  const busy = r.tracking !== null;
  const fps = r.video?.fps ?? 30;
  // The joints a link can follow: the figure's handles, by the part they are kept as.
  const joints = rig ? handles.map(h => ({ part: partOfBone(rig, h.bone), label: h.label })) : [];
  const options = (part: string | undefined) => {
    const list = part && !joints.some(j => j.part === part) ? [...joints, { part, label: linkLabel(part) }] : joints;
    return [<option key='' value=''>Not linked</option>, ...list.map(j => <option key={j.part} value={j.part}>{j.label}</option>)];
  };
  const summary = (t: TrackDoc) => {
    const pts = r.tracks.result?.points[t.id];
    if (!pts) return 'not tracked yet';
    if (isStale(r.tracks, t)) return 'changed: track again';
    let found = 0;
    for (let i = 0; i < pts.length; i += 2) if (Number.isFinite(pts[i])) found++;
    const share = `${Math.round((found / Math.max(1, pts.length / 2)) * 100)}% followed`;
    return isFootPart(t.part) ? `${share} · ${footContacts(pts, fps).length} contacts` : share;
  };
  const stale = tracks.filter(t => t.seeds.length && isStale(r.tracks, t)).length;
  return (
    <Collapsable title='Tracking' persistKey='cleo_creator_motion_ref_tracking'>
      <div className='pb-1 text-ui-xs text-dim'>
        Link the figure’s joints to where they are on the video, follow them through the clip, and fit the figure to them.
      </div>
      <div className='flex items-center gap-1'>
        <Button size='sm' active={mapMode} onClick={() => setMapMode(!mapMode)}
                title='The figure and the frame side by side (M): pick a joint, click where it is on the video'>
          <span className='block h-3.5 w-3.5'><LinkIcon /></span>{mapMode ? 'Mapping' : 'Map'}
        </Button>
        <div className='flex-1' />
        <Button size='sm' disabled={!tracks.length || busy || !r.player} onClick={() => void r.trackAll()}
                title='Follow the links through the clip (in the background), from every frame each was set on; those changed since are followed again'>
          {busy ? 'Tracking…' : stale && stale < tracks.length ? `Track ${stale}` : 'Track'}
        </Button>
        {busy && <Button size='sm' variant='ghost' onClick={r.cancelTracking} title='Stop tracking'>Stop</Button>}
      </div>
      {busy && (
        <div className='mt-1 h-1.5 overflow-hidden rounded bg-surface'>
          <div className='h-full bg-primary' style={{ width: `${Math.round((r.tracking ?? 0) * 100)}%` }} />
        </div>
      )}
      {tracks.length > 0 && (
        <div className='flex flex-col pt-1'>
          {tracks.map(t => (
            <div key={t.id} className='flex items-center gap-1 text-ui-sm'>
              <span className='inline-block h-2.5 w-2.5 shrink-0 rounded-full' style={{ background: partColor(t.part) }} />
              <Select className='w-32' value={t.part ?? ''} title='The joint this link follows' onChange={e => setTrackPartOf(t.id, e.target.value || undefined)}>
                {options(t.part)}
              </Select>
              <span className='min-w-0 flex-1 truncate text-ui-xs text-dim' title={`${t.seeds.length} frame${t.seeds.length === 1 ? '' : 's'} set by hand`}>{summary(t)}</span>
              <Button size='sm' variant='remove' onClick={() => removeTrack(t.id)} title='Remove the link'>Remove</Button>
            </div>
          ))}
        </div>
      )}
      <div className='flex items-center gap-1 pt-1'>
        <Button size='sm' disabled={!doc.reference?.camera} onClick={fitFrame}
                title={doc.reference?.camera ? 'Pose the figure at the playhead so its linked joints land on their points' : 'Needs the video’s camera (Map ▸ Match camera, Calibrate or Match pose)'}>Fit this frame</Button>
        <Button size='sm' disabled={!doc.reference?.camera} onClick={fitKeys}
                title={doc.reference?.camera ? 'The same in every key inside the video, as one step' : 'Needs the video’s camera'}>Fit every key</Button>
        <div className='flex-1' />
        <Button size='sm' disabled={!r.tracks.result || !doc.reference?.camera}
                title={doc.reference?.camera ? 'In every key where a tracked foot is planted, put the foot’s IK goal where it stands' : 'Needs the reference camera (Camera, Calibrate or Match pose)'}
                onClick={plantFeet}>Plant feet</Button>
      </div>
      <Toggle label='Place the body first' checked={stage.fitPlaceBody} onChange={v => setStage({ ...stage, fitPlaceBody: v })} />
      <Toggle label='Show the tracks' checked={showTracks} onChange={on => { setShowTracks(on); if (!on) setPlacingTrack(false); }} />
      <div className='flex items-center gap-1 pt-1'>
        <Select className='min-w-0 flex-1' value={trackPart ?? ''} onChange={e => setTrackPart(e.target.value || undefined)} title='The joint the next point follows'>
          {options(trackPart)}
        </Select>
        <Button size='sm' active={placingTrack} disabled={mapMode} title='Then click it on the frame over the figure (in Map mode, click the video beside it)'
                onClick={() => { setShowTracks(true); setPlacingTrack(!placingTrack); }}>
          {placingTrack ? 'Click the frame…' : 'Add point'}
        </Button>
        <Button size='sm' variant='ghost' disabled={!r.player} title='The subject’s furthest points on this frame (head, hands, feet, a tail): click one to link it'
                onClick={() => { if (!mapMode) setShowTracks(true); void suggestPoints(); }}>Suggest</Button>
      </div>
      {suggestions.length > 0 && <div className='pt-1 text-ui-xs text-dim'>{suggestions.length} suggestions on the frame: click one to link {mapMode ? 'the picked joint' : `the ${linkLabel(trackPart).toLowerCase()}`} there.</div>}
    </Collapsable>
  );
}

function Row({ label, title, children }: { label: string; title?: string; children: React.ReactNode }) {
  return (
    <div className='flex items-center gap-1 pt-1' title={title}>
      <span className='w-16 shrink-0 text-ui-sm text-muted'>{label}</span>
      {children}
    </div>
  );
}
