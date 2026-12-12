// Putting a face reading on a motion: its curves placed on the motion's timeline through the face video's timing.
// Shared by Face ▸ Read the face, the settings that reshape it, and a live take when it stops.

import { motionDuration, newId, type MotionDoc } from '../motionDoc';
import { referenceSpan, type MotionReference } from '../reference/referenceDoc';
import { faceCurves, type FaceCaptureRaw, type FaceCaptureSettings } from './faceCapture';

/**
 * `doc` with the face of `reading` on it, under `settings`, placed through `ref` (the face video's timing). A motion
 * of one key gets a second at the clip's end, so it lasts as long as the face.
 */
export function placeFace(doc: MotionDoc, reading: FaceCaptureRaw, settings: FaceCaptureSettings, ref: MotionReference): MotionDoc {
  let next = doc;
  const end = referenceSpan(ref).end;
  if (motionDuration(doc) <= 0 && end > 0 && doc.keys.length) {
    const last = doc.keys[doc.keys.length - 1];
    next = { ...doc, keys: [...doc.keys, { ...last, id: newId(), time: end }] };
  }
  const curves = faceCurves(reading, settings, { offset: ref.offset, speed: ref.speed, length: motionDuration(next) });
  return { ...next, face: { videoId: ref.videoId, settings, offset: ref.offset, speed: ref.speed, curves } };
}

/** `doc` without its face. */
export function withoutFace(doc: MotionDoc): MotionDoc {
  const { face: _, ...rest } = doc;
  return rest;
}
