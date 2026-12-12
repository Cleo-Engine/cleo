import { createContext, useContext } from 'react';
import type { Animation } from 'cleo/animation/animatedModel';
import type { BakedClip } from '../bakeMotion';
import type { BlendPreset } from '../blendCurve';
import type { CharacterDoc } from '../character';
import type { MotionDoc, MotionKey, MotionPose } from '../motionDoc';
import type { PuppetHandle } from '../puppet';
import type { MotionRig } from '../motionRig';
import type { PoseLibraryEntry } from '../poseAsset';
import type { MotionTransport, TransportState } from '../reference/transport';
import type { FrameGrid, MotionReference } from '../reference/referenceDoc';
import type { MotionStageSettings } from './motionStage';
import type { ReferenceState } from './useReference';
import type { FaceSourceState } from './useFaceSource';
import type { Rect } from '../reference/gate';
import type { ReferenceCamera, Vec3 } from '../reference/referenceCamera';
import type { CalibrationDoc, SolveResult } from '../reference/calibrate';
import type { AnalysisView } from '../reference/cv/analysisView';
import type { TrackPart } from '../reference/tracks';
import type { Extremity } from '../reference/cv/silhouette';

// The Motion Creator's shared state, for the panels around the viewport. Dockview unmounts a panel whose
// tab is hidden, so anything that must outlive one -- the selection, the playhead -- lives here.

/** `motion`: the figure at the playhead (what is posed); `clip`: one of the character's own clips previewed. */
export type View = 'motion' | 'clip';

export interface MotionState {
  doc: MotionDoc;
  /** An edit, undoable (Edit ▸ Undo): edits under one `key` in quick succession are one step. */
  setDoc: (d: MotionDoc, label?: string, key?: string) => void;
  rig: MotionRig | null;
  /** The points the figure is posed by (puppet.ts). */
  handles: PuppetHandle[];
  /** The handle selected (clicked in the viewport), by id, or null. */
  handleId: string | null;
  setHandleId: (id: string | null) => void;
  /**
   * The figure at the playhead as a pose: the key's there, or the motion's blend there (then editing it
   * makes a key). Null before the skeleton has loaded.
   */
  framePose: MotionPose | null;
  /** The key the playhead is on, or null between keys. */
  frameKey: MotionKey | null;
  /**
   * Change the figure at the playhead -- the key there, or a key made there -- as one undoable step.
   * `key` coalesces a run of edits (a slider being dragged).
   */
  editFrame: (label: string, change: (pose: MotionPose) => MotionPose, key?: string) => void;
  /** The library's poses for this motion's subject. */
  libraryPoses: PoseLibraryEntry[];
  /** A library pose put on the frame at the playhead (linked: it follows the library until edited). */
  applyLibraryPose: (id: string) => void;
  /** The frame at the playhead kept as a new library pose. */
  saveFrameToLibrary: () => void;
  /** A library pose set to the figure at the playhead (every motion that uses it follows). */
  updateLibraryPose: (id: string) => void;
  /** The library pose last opened from the Assets explorer (shown picked in the Library tab). */
  libraryPick: string | null;
  setLibraryPick: (id: string | null) => void;
  view: View;
  setView: (v: View) => void;
  clip: BakedClip | null;
  /** The playhead, seconds (polled; the timeline reads `stageTime` per frame). */
  time: number;
  /** The playhead right now (the transport's). */
  stageTime: () => number;
  scrub: (t: number) => void;
  playing: boolean;
  togglePlay: () => void;
  /**
   * The motion's clock (reference/transport.ts): its time is the playhead, so the reference video and the
   * figure stay on one frame. `transportState` re-renders on its changes.
   */
  transport: MotionTransport;
  transportState: TransportState;
  /** Step `n` frames on the grid (the video's frames, else the bake rate); the clip view steps its clip. */
  stepFrames: (n: number) => void;
  toStart: () => void;
  toEnd: () => void;
  /** The frame grid keys snap to and the transport steps on. */
  grid: FrameGrid;
  /** The timeline's length: the clip, or the reference's out-point when later. */
  timelineEnd: number;
  /** The linked reference video, opened (useReference.ts). */
  reference: ReferenceState;
  /** The face's own video and the face read off it (the Face tab; useFaceSource.ts). */
  face: FaceSourceState;
  /** Download the character with this motion, its face included, as one animated .glb (export/animatedGlb.ts). */
  exportGlb: () => void;
  /** An export is being written. */
  exporting: boolean;
  /** Link a video (a new file, or a library clip by id); null: unlink. */
  linkVideo: (source: File | string | null) => Promise<void>;
  setReference: (r: MotionReference) => void;
  /** A key at the playhead holding the figure as it is there (the in-between kept as a key). */
  keyFromFrame: () => void;
  /** The stage's settings (the reference's display among them). */
  stage: MotionStageSettings;
  setStage: (s: MotionStageSettings) => void;
  /** Where the video's frame sits in the viewport (the film gate), and the viewport's size; null without a clip. */
  gate: Rect | null;
  viewSize: { w: number; h: number } | null;
  /** The viewport framed through the reference camera, with the video's lens. */
  lookThrough: boolean;
  setLookThrough: (on: boolean) => void;
  /** The reference camera as the viewport sees it now (an orbit with the video's lens), or null. */
  viewCamera: () => ReferenceCamera | null;
  /** Write the reference's camera (an explicit act: it re-publishes the motion). */
  setCamera: (c: ReferenceCamera) => void;
  /** What Reference ▸ Calibrate draws over the video: its lines and origin, Match pose's pins, or nothing. */
  calibrating: 'off' | 'lines' | 'pins';
  setCalibrating: (c: 'off' | 'lines' | 'pins') => void;
  /** The calibration being edited (the reference's, or the defaults for this clip), and the live solve. */
  calibration: CalibrationDoc | null;
  setCalibration: (c: CalibrationDoc, done: boolean) => void;
  solve: SolveResult | null;
  /** A joint waiting for a click on the frame (Match pose). */
  placingPin: string | null;
  setPlacingPin: (joint: string | null) => void;
  /** Every joint's world position in the pose on screen. */
  jointPositions: () => Map<string, Vec3>;
  /** The character's standing height in the stage's world, metres (the default for scale by height). */
  subjectHeight: number;
  /** The clip's analysis read with the stage's sensitivity: key candidates, holds, cuts, the subject's box. */
  analysisView: AnalysisView | null;
  /** A key (and a pose from the motion there) at every key-pose candidate inside the clip. */
  addKeysAtCandidates: () => void;
  /** Reference ▸ Tracking over the video. */
  showTracks: boolean;
  setShowTracks: (on: boolean) => void;
  /** The joint a new track follows (Add point), and whether a click on the frame starts one. */
  trackPart: TrackPart | undefined;
  setTrackPart: (p: TrackPart | undefined) => void;
  placingTrack: boolean;
  setPlacingTrack: (on: boolean) => void;
  /** The silhouette's furthest points on the frame shown, offered as tracks. */
  suggestions: Extremity[];
  suggestPoints: () => Promise<void>;
  /** IK foot goals from the foot tracks' contacts, in the keys inside them. */
  plantFeet: () => void;
  /** A link's joint by name on screen ("Left elbow"), as the figure's handle is called. */
  linkLabel: (part: TrackPart | undefined) => string;
  /** Change which joint a track follows (undoable). */
  setTrackPartOf: (trackId: string, part: TrackPart | undefined) => void;
  /** Remove a track (undoable). */
  removeTrack: (trackId: string) => void;
  /** Map mode: the figure and the video side by side, to link joints to points on the video. */
  mapMode: boolean;
  setMapMode: (on: boolean) => void;
  /** Pose the frame at the playhead so its linked joints land on their points (needs the reference camera). */
  fitFrame: () => void;
  /** The same in every key inside the video. */
  fitKeys: () => void;
  /** The reference camera from the linked joints on this frame and their points (four or more). */
  matchCameraFromLinks: () => void;
  /** The key selected on the timeline: its blend (the way into it) is the one being edited. */
  keyId: string | null;
  setKeyId: (id: string | null) => void;
  /** The part selected (the Parts tab, a part's lane on the timeline, the key's Parts section). */
  partId: string | null;
  setPartId: (id: string | null) => void;
  /** Whether the Parts tab is showing: a joint clicked in the viewport then joins or leaves the selected part. */
  setPartsOpen: (open: boolean) => void;
  /** Blend presets saved by the user, shared by every motion. */
  savedPresets: BlendPreset[];
  setSavedPresets: (p: BlendPreset[]) => void;
  /** The Character being animated, or null for the mannequin. */
  character: CharacterDoc | null;
  setCharacter: (c: CharacterDoc) => void;
  /** The file's own clip shown in the `clip` view, by its name in the file. */
  sourceClip: string | null;
  showSourceClip: (source: string) => void;
  sourceAnimations: Animation[];
  /** The playhead of the clip shown in the `clip` view, seconds. */
  clipTime: number;
  seekSourceClip: (t: number) => void;
  /** A key at the playhead with the character's clip as it is at `clipTime`. */
  poseFromSourceClip: () => void;
  /** Bring one of the right dock's tabs to the front, by panel id. */
  focusPanel: (id: string) => void;
  /** The humanoid slots the subject still lacks (motionRig.ts `missing`); Show me the figure fills them. */
  missingSlots: string[];
  /** The Show me the figure step is running (the viewport asks for the hips, the head, the hands, the feet). */
  mapping: boolean;
  setMapping: (on: boolean) => void;
  /** Forget the bones shown by hand: back to what the names and the skeleton's shape give. */
  clearMapping: () => void;
}

export const MotionCtx = createContext<MotionState | null>(null);
export const useMotion = () => useContext(MotionCtx)!;

/** Drag-and-drop type of a pose dragged from the Poses list onto the timeline: a motion pose's id, or `asset:<id>`. */
export const POSE_DRAG_TYPE = 'application/x-cleo-motion-pose';
/** The drag payload of a library pose. */
export const libraryDrag = (assetId: string) => `asset:${assetId}`;
