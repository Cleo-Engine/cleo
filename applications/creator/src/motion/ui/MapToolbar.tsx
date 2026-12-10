import { CameraIcon, CloseIcon, EyeIcon, FigureIcon, KeysIcon, TargetIcon, TrackPointsIcon, UnlinkIcon } from '@cleo/app-kit/ui';
import { PaneButton } from './VideoMapPane';

// Map mode's buttons, over the video's top-right: follow the links through the clip, offer points to link,
// the camera from the links and looking through it, fitting the figure (this frame, every key), and taking
// the picked joint's link away. Icons only; each says what it does on hover.

export interface MapToolbarProps {
  /** Tracking progress (0..1) while it runs, else null. */
  busy: number | null;
  canTrack: boolean;
  onTrack: () => void;
  onCancelTrack: () => void;
  onSuggest: () => void;
  onMatch: () => void;
  lookThrough: boolean;
  hasCamera: boolean;
  onLookThrough: (on: boolean) => void;
  onFitFrame: () => void;
  onFitKeys: () => void;
  canUnlink: boolean;
  onUnlink: () => void;
}

const glyph = (icon: React.ReactNode) => <span className='block h-3.5 w-3.5'>{icon}</span>;

export function MapToolbar(p: MapToolbarProps) {
  return (<>
    {p.busy !== null ? (
      <PaneButton title='Tracking (in the background): click to stop' onClick={p.onCancelTrack} active>
        {glyph(<CloseIcon />)}
        <span className='tabular-nums'>{Math.round(p.busy * 100)}%</span>
      </PaneButton>
    ) : (
      <PaneButton title='Track: follow the links through the clip, from every frame they were set on (a link changed since is followed again on its own)'
                  disabled={!p.canTrack} onClick={p.onTrack}>
        {glyph(<TrackPointsIcon />)}
      </PaneButton>
    )}
    <PaneButton title='Suggest: the subject’s furthest points on this frame (head, hands, feet); click one to link the picked joint there' onClick={p.onSuggest}>
      {glyph(<TargetIcon />)}
    </PaneButton>
    <span className='mx-0.5 h-4 w-px bg-border' />
    <PaneButton title='Match camera: the video’s camera from the links on this frame (four or more, spread over the body), the figure posed as the video shows it'
                onClick={p.onMatch}>
      {glyph(<CameraIcon />)}
    </PaneButton>
    <PaneButton title={p.hasCamera ? 'Look through: the figure seen from the video’s camera, as the frame beside it' : 'Look through: no camera yet (Match camera first)'}
                active={p.lookThrough} disabled={!p.hasCamera} onClick={() => p.onLookThrough(!p.lookThrough)}>
      {glyph(<EyeIcon />)}
    </PaneButton>
    <span className='mx-0.5 h-4 w-px bg-border' />
    <PaneButton title='Fit this frame: pose the figure at the playhead so its linked joints land on their points (a key is made here if there is none)'
                onClick={p.onFitFrame}>
      {glyph(<FigureIcon />)}
    </PaneButton>
    <PaneButton title='Fit every key: the same in each key inside the video, as one step' onClick={p.onFitKeys}>
      {glyph(<KeysIcon />)}
    </PaneButton>
    <PaneButton title='Unlink: the picked joint’s link goes, on every frame' disabled={!p.canUnlink} onClick={p.onUnlink}>
      {glyph(<UnlinkIcon />)}
    </PaneButton>
  </>);
}
