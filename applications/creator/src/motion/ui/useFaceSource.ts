// The Face tab's video: the clip the face is read from (or filmed live), apart from the body's reference video.
// Opened like the body's (useReference.ts: its player, frames, thumbnails, sound), kept with its own timing on the
// motion (`MotionDoc.faceReference`), and the face read off it kept beside it (useFaceCapture.ts).

import { useEffect, useMemo, useRef, useState } from 'react';
import { toast } from '@cleo/app-kit/feedback/toastStore';
import { getCreatorAsset } from '@cleo/app-kit/creatorLibrary';
import type { MotionDoc } from '../motionDoc';
import { newReference, type MotionReference } from '../reference/referenceDoc';
import { importVideo } from '../reference/videoImport';
import { normaliseVideoDoc } from '../reference/videoDoc';
import { useFaceCapture, type FaceCaptureState } from '../face/useFaceCapture';
import { useReference, type ReferenceState } from './useReference';
import { LiveFace } from '../face/liveFace';

/** Face ▸ Live: the camera driving the face, as the panel reads it. */
export interface LiveFaceState {
  /** The camera, the tracker loop and the take being recorded (one for the workspace, made on first use). */
  face: LiveFace | null;
  active: boolean;
  recording: boolean;
  /** Whether the last frame read had a face. */
  found: boolean;
  error: string | null;
  start: () => Promise<void>;
  stop: () => Promise<void>;
  /** The live state changed (a recording started or stopped): read it again. */
  refresh: () => void;
}

export interface FaceSourceState {
  /** The face video, opened (null player until it is). */
  reference: ReferenceState;
  /** The face read off it. */
  capture: FaceCaptureState;
  /** Use a video for the face: a new file, or a library clip by id; null: stop using one. `at`: where its first frame lands. */
  link: (source: File | string | null, at?: number) => Promise<string | null>;
  setReference: (r: MotionReference) => void;
  live: LiveFaceState;
}

export function useFaceSource(doc: MotionDoc, docRef: { current: MotionDoc }, setDoc: (d: MotionDoc, label?: string, key?: string) => void,
                              proxyWidth: number): FaceSourceState {
  const reference = useReference(doc.faceReference?.videoId, proxyWidth);
  const capture = useFaceCapture(doc.faceReference?.videoId, reference.player?.blob ?? null);
  const setDocRef = useRef(setDoc);
  setDocRef.current = setDoc;

  // Face ▸ Live: one camera for the workspace, so a take keeps recording while the panel is hidden.
  const liveRef = useRef<LiveFace | null>(null);
  const [liveStatus, setLiveStatus] = useState({ active: false, recording: false, found: false, error: null as string | null });
  const refresh = () => {
    const l = liveRef.current;
    setLiveStatus(s => {
      const next = { active: !!l?.active, recording: !!l?.isRecording, found: !!l?.found, error: s.error };
      return next.active === s.active && next.recording === s.recording && next.found === s.found ? s : next;
    });
  };
  const refreshRef = useRef(refresh);
  refreshRef.current = refresh;
  useEffect(() => () => { void liveRef.current?.stop(); }, []);
  const live = useMemo<LiveFaceState>(() => ({
    face: liveRef.current, ...liveStatus,
    start: async () => {
      const l = liveRef.current ??= new LiveFace();
      // The readouts follow the face a few times a second, not every frame.
      let last = 0;
      l.onFrame = () => { const now = performance.now(); if (now - last > 200) { last = now; refreshRef.current(); } };
      try {
        setLiveStatus(s => ({ ...s, error: null }));
        await l.start();
      } catch (e) {
        await l.stop();
        setLiveStatus(s => ({ ...s, error: `The camera could not be opened: ${String((e as Error)?.message ?? e)}` }));
      }
      refreshRef.current();
    },
    stop: async () => { await liveRef.current?.stop(); refreshRef.current(); },
    refresh: () => refreshRef.current(),
  }), [liveStatus]);

  return useMemo<FaceSourceState>(() => {
    const setReference = (r: MotionReference) => setDocRef.current({ ...docRef.current, faceReference: r }, 'Face video timing', 'faceReference');
    const link = async (source: File | string | null, at = 0): Promise<string | null> => {
      if (source === null) {
        const { faceReference: _, ...rest } = docRef.current;
        setDocRef.current(rest, 'Unlink the face video');
        return null;
      }
      try {
        let id: string, start: number, duration: number;
        if (typeof source === 'string') {
          if (docRef.current.faceReference?.videoId === source) return source;
          const meta = await getCreatorAsset(source);
          const vd = meta && !meta.deleted ? normaliseVideoDoc(meta.doc) : null;
          if (!vd) throw new Error('That clip is not in the library any more.');
          ({ start, duration } = vd);
          id = source;
        } else {
          const made = await importVideo(source);
          id = made.id;
          ({ start, duration } = made.doc);
          toast.success(`${made.name} is in the library, under /Video.`);
        }
        // Its first frame at `at` on the motion's timeline.
        const r = newReference(id, start, duration);
        setDocRef.current({ ...docRef.current, faceReference: { ...r, offset: r.offset - at * r.speed } }, 'Link a face video');
        return id;
      } catch (e) {
        toast.error(String((e as Error)?.message ?? e), { title: 'Could not use the video' });
        return null;
      }
    };
    return { reference, capture, link, setReference, live };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reference, capture, live]);
}
